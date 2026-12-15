/**
 * Derived-product record validation — SURVEM-PS-20
 * (D-277/D-278/D-283/D-284). Split from
 * lib/cloud-validate.ts by the 500-line rule; same
 * contract: named problems, never a throw.
 */
import {
  CLOUD_DTM_CELL_RULES,
  CLOUD_GROUND_SELECTIONS,
  CLOUD_MAX_DTM_CELLS,
  CLOUD_MAX_SECTION_POINTS,
  CLOUD_MAX_STORED_POINTS,
  CLOUD_PRODUCT_KINDS,
  deriveUnclassifiedWarning,
  isGeographicCloudCrs,
  type CloudGroundSelection,
  type CloudProductRecord,
  type CloudStats,
} from "./cloud-types";
import {
  CLOUD_HASH_PATTERN,
  checkCommon,
  checkKeys,
  isCount,
  isFinite,
  isId,
  isObject,
  isPositiveFinite,
} from "./cloud-validate";

const PRODUCT_RECORD_KEYS = [
  "id", "projectId", "datasetId", "datasetVersion", "cloudId",
  "originalHash", "kind", "crs", "heightKind",
  "heightBasisUncertain", "unclassifiedWarning", "dtmParams",
  "dtmResult", "sectionParams", "sectionResult", "createdBy",
  "createdAt",
] as const;

/** Validate a derived-product record. Empty list = consistent. */
export function validateCloudProductShape(
  record: CloudProductRecord,
  nowMs: number = Date.now(),
  sourceStats?: Pick<CloudStats, "classCounts">,
): string[] {
  const errors: string[] = [];
  const bad = (detail: string) => errors.push(detail);
  if (!isObject(record)) return ["cloud product record is not an object"];
  checkKeys(bad, "cloud product record", record, PRODUCT_RECORD_KEYS);
  checkCommon(bad, "cloudProducts", record, nowMs);
  if (!isId(record.cloudId)) {
    bad("cloudId must be a bounded non-empty string");
  }
  if (
    typeof record.originalHash !== "string" ||
    !CLOUD_HASH_PATTERN.test(record.originalHash)
  ) {
    bad("originalHash must be a lowercase SHA-256 hex digest");
  }
  if (
    !(CLOUD_PRODUCT_KINDS as readonly string[]).includes(record.kind)
  ) {
    bad("kind must be dtm-grid or cross-section");
  }
  if (typeof record.unclassifiedWarning !== "boolean") {
    bad("unclassifiedWarning must be a boolean");
  }
  // Derive/grid products assume metres: degrees refuse.
  if (isGeographicCloudCrs(record.crs)) {
    bad(
      "cloud-geographic-crs: DTM/section derivation assumes metres, but EPSG:4326 coordinates are degrees — reproject first, no silent conversion (D-281)",
    );
  }
  // Warning is derived from source stats (D-277), never
  // caller-asserted; checked wherever the source is known
  // (save layer + DB trigger; sync rows rely on the trigger).
  if (sourceStats !== undefined &&
      typeof record.unclassifiedWarning === "boolean") {
    const params: unknown = record.kind === "dtm-grid"
      ? record.dtmParams : record.sectionParams;
    const selection: unknown = isObject(params)
      ? params.groundSelection : undefined;
    if (typeof selection === "string" &&
        (CLOUD_GROUND_SELECTIONS as readonly string[]).includes(selection)) {
      const expected = deriveUnclassifiedWarning(
        sourceStats.classCounts,
        selection as CloudGroundSelection,
      );
      if (record.unclassifiedWarning !== expected) {
        bad(
          `unclassifiedWarning must be ${expected} for this source cloud and ground selection (derived from stats.classCounts, D-277) — it cannot claim classified when classCounts carry only ASPRS 0/1, nor hide an all-points derivation`,
        );
      }
    }
  }
  if (record.kind === "dtm-grid") {
    if (record.sectionParams !== null || record.sectionResult !== null) {
      bad("section params/result must be null for a dtm-grid product");
    }
    validateDtm(bad, record);
  } else if (record.kind === "cross-section") {
    if (record.dtmParams !== null || record.dtmResult !== null) {
      bad("dtm params/result must be null for a cross-section product");
    }
    validateSection(bad, record);
  }
  return errors;
}

function validateGroundSelection(
  bad: (detail: string) => void,
  label: string,
  params: Record<string, unknown>,
): void {
  const selection = params.groundSelection;
  if (
    typeof selection !== "string" ||
    !(CLOUD_GROUND_SELECTIONS as readonly string[]).includes(selection)
  ) {
    bad(`${label}.groundSelection is outside the declared list (D-278)`);
    return;
  }
  if (selection === "lowest-in-cell") {
    if (!isPositiveFinite(params.groundCellSizeM)) {
      bad(`${label}.groundCellSizeM must be positive for lowest-in-cell`);
    }
  } else if (params.groundCellSizeM !== null) {
    bad(`${label}.groundCellSizeM must be null unless lowest-in-cell`);
  }
}

function validateDtm(
  bad: (detail: string) => void,
  record: CloudProductRecord,
): void {
  const params: unknown = record.dtmParams;
  const result: unknown = record.dtmResult;
  if (!isObject(params) || !isObject(result)) {
    bad("dtmParams and dtmResult must be objects for a dtm-grid product");
    return;
  }
  checkKeys(bad, "dtmParams", params, [
    "cellSizeM", "cellRule", "groundSelection", "groundCellSizeM",
  ]);
  if (!isPositiveFinite(params.cellSizeM)) {
    bad("dtmParams.cellSizeM must be positive");
  }
  if (
    typeof params.cellRule !== "string" ||
    !(CLOUD_DTM_CELL_RULES as readonly string[]).includes(params.cellRule)
  ) {
    bad("dtmParams.cellRule must be min, mean or median (D-284)");
  }
  validateGroundSelection(bad, "dtmParams", params);
  checkKeys(bad, "dtmResult", result, [
    "originEasting", "originNorthing", "cellSizeM", "columns",
    "rows", "cells", "emptyCellCount", "inputPointCount",
    "groundPointCount",
  ]);
  if (!isFinite(result.originEasting) || !isFinite(result.originNorthing)) {
    bad("dtmResult origin must be finite");
  }
  if (result.cellSizeM !== params.cellSizeM) {
    bad("dtmResult.cellSizeM must equal dtmParams.cellSizeM");
  }
  const columnsOk = isCount(result.columns, CLOUD_MAX_DTM_CELLS) &&
    result.columns >= 1;
  const rowsOk = isCount(result.rows, CLOUD_MAX_DTM_CELLS) &&
    result.rows >= 1;
  if (!columnsOk || !rowsOk) {
    bad("dtmResult columns/rows must be positive integers");
  }
  if (
    columnsOk && rowsOk &&
    (result.columns as number) * (result.rows as number) >
      CLOUD_MAX_DTM_CELLS
  ) {
    bad(`dtmResult grid exceeds the ${CLOUD_MAX_DTM_CELLS}-cell cap (D-272)`);
  }
  validateDtmCells(bad, result, columnsOk && rowsOk);
  if (
    !isCount(result.inputPointCount, CLOUD_MAX_STORED_POINTS) ||
    result.inputPointCount < 1
  ) {
    bad("dtmResult.inputPointCount must be a positive bounded count");
  }
  if (
    !isCount(result.groundPointCount, CLOUD_MAX_STORED_POINTS) ||
    result.groundPointCount < 1 ||
    (isCount(result.inputPointCount, CLOUD_MAX_STORED_POINTS) &&
      result.groundPointCount > result.inputPointCount)
  ) {
    bad("dtmResult.groundPointCount must be positive and not exceed inputPointCount");
  }
}

function validateDtmCells(
  bad: (detail: string) => void,
  result: Record<string, unknown>,
  dimsOk: boolean,
): void {
  const cells: unknown = result.cells;
  if (!Array.isArray(cells)) {
    bad("dtmResult.cells must be an array");
    return;
  }
  if (cells.length > CLOUD_MAX_DTM_CELLS) {
    bad(`dtmResult.cells exceeds the ${CLOUD_MAX_DTM_CELLS}-cell cap (D-272)`);
  }
  if (
    dimsOk &&
    cells.length !==
      (result.columns as number) * (result.rows as number)
  ) {
    bad("dtmResult.cells length must equal columns * rows");
  }
  let empty = 0;
  for (const cell of cells) {
    if (cell === null) empty += 1;
    else if (!isFinite(cell)) {
      bad("dtmResult.cells entries must be finite numbers or null (D-284)");
      break;
    }
  }
  if (result.emptyCellCount !== empty) {
    bad("dtmResult.emptyCellCount must count the null cells (D-284)");
  }
  if (cells.length > 0 && empty === cells.length) {
    bad("dtmResult cells must not be all empty — ground points fill a cell (D-284)");
  }
}

function validateSection(
  bad: (detail: string) => void,
  record: CloudProductRecord,
): void {
  const params: unknown = record.sectionParams;
  const result: unknown = record.sectionResult;
  if (!isObject(params) || !isObject(result)) {
    bad(
      "sectionParams and sectionResult must be objects for a cross-section product",
    );
    return;
  }
  checkKeys(bad, "sectionParams", params, [
    "line", "stripWidthM", "groundSelection", "groundCellSizeM",
  ]);
  const line: unknown = params.line;
  let lineLength = 0;
  if (!Array.isArray(line) || line.length < 2 || line.length > 10_000) {
    bad("sectionParams.line must carry 2..10000 vertices (D-283)");
  } else {
    let previous: [number, number] | null = null;
    for (const vertex of line) {
      if (
        !Array.isArray(vertex) || vertex.length !== 2 ||
        !isFinite(vertex[0]) || !isFinite(vertex[1])
      ) {
        bad("sectionParams.line vertices must be [easting, northing] pairs");
        previous = null;
        break;
      }
      const point: [number, number] = [vertex[0], vertex[1]];
      if (previous !== null) {
        lineLength += Math.hypot(
          point[0] - previous[0],
          point[1] - previous[1],
        );
      }
      previous = point;
    }
    if (previous !== null && !(lineLength > 0)) {
      bad("sectionParams.line must have positive length");
    }
  }
  if (!isPositiveFinite(params.stripWidthM)) {
    bad("sectionParams.stripWidthM must be positive");
  }
  validateGroundSelection(bad, "sectionParams", params);
  checkKeys(bad, "sectionResult", result, [
    "points", "inputPointCount", "lengthM",
  ]);
  if (
    !isCount(result.inputPointCount, CLOUD_MAX_STORED_POINTS) ||
    result.inputPointCount < 1
  ) {
    bad("sectionResult.inputPointCount must be a positive bounded count");
  }
  if (!isPositiveFinite(result.lengthM)) {
    bad("sectionResult.lengthM must be positive");
  } else if (
    lineLength > 0 &&
    Math.abs(result.lengthM - lineLength) >
      1e-6 * Math.max(1, lineLength)
  ) {
    bad("sectionResult.lengthM must equal the section line length");
  }
  const points: unknown = result.points;
  if (!Array.isArray(points)) {
    bad("sectionResult.points must be an array");
    return;
  }
  if (points.length > CLOUD_MAX_SECTION_POINTS) {
    bad(
      `sectionResult.points exceeds the ${CLOUD_MAX_SECTION_POINTS}-point cap (D-272)`,
    );
  }
  let previousChainage = -Infinity;
  for (const point of points) {
    if (!isObject(point)) {
      bad("sectionResult.points entries must be objects");
      return;
    }
    checkKeys(bad, "section point", point, [
      "chainageM", "offsetM", "elevation", "classification",
    ]);
    if (
      !isFinite(point.chainageM) || point.chainageM < 0 ||
      (isPositiveFinite(result.lengthM) &&
        point.chainageM > result.lengthM + 1e-6) ||
      !isFinite(point.offsetM) ||
      (isPositiveFinite(params.stripWidthM) &&
        Math.abs(point.offsetM) > params.stripWidthM / 2 + 1e-6) ||
      !isFinite(point.elevation) ||
      !isCount(point.classification, 255)
    ) {
      bad(
        "sectionResult.points entries must lie on the line, inside the strip, with a class 0..255",
      );
      return;
    }
    if ((point.chainageM as number) < previousChainage) {
      bad("sectionResult.points must be sorted by chainage (D-283)");
      return;
    }
    previousChainage = point.chainageM as number;
  }
}
