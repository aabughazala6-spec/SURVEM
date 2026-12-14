/**
 * Leveling run converter — SURVEM-PS-12 P-03 (D-145).
 *
 * PURE, round-trip tested. Split from `sync-convert-records.ts`
 * by the 500-line rule. Same
 * transport rules as the other converters (ids unchanged,
 * epoch-ms <-> timestamptz, absent-optional <-> NULL, closed
 * enums enforced), with one strengthening declared here: the
 * jsonb payloads (setups, corrections, elevations, warnings,
 * units) are validated field by field and reconstructed, never
 * passed through as opaque JSON — a corrupt setup entry is a
 * named refusal before sending (§5.8). Unknown keys inside
 * those payloads are refused by name for the same reason.
 */

import {
  LEVELING_DISTRIBUTION_METHODS,
  LEVELING_RUN_STATUSES,
  LEVELING_TYPES,
  MAX_LEVELING_SETUPS,
  type LevelingRun,
  type LevelingSetup,
  type LevelingStationCorrection,
  type LevelingStationElevation,
} from "./leveling-types";
import {
  asCloudRow,
  epochToIso,
  isoToEpoch,
  optString,
  reqBoolean,
  reqEnum,
  reqFiniteNumber,
  reqString,
  type CloudRow,
} from "./sync-convert-shared";
import { SyncError } from "./sync-types";
import { HEIGHT_KINDS } from "./types";

type Direction = "local" | "cloud";
const ENTITY = "levelingRuns" as const;

function fail(
  direction: Direction,
  recordId: string | undefined,
  problem: string,
): never {
  throw new SyncError(
    direction === "local" ? "invalid-local-record" : "invalid-cloud-record",
    `${ENTITY} record${recordId !== undefined ? ` ${recordId}` : ""} cannot sync: ${problem}`,
    { entity: ENTITY, ...(recordId !== undefined ? { recordId } : {}) },
  );
}

function asEntry(
  direction: Direction,
  id: string,
  field: string,
  value: unknown,
  allowedKeys: readonly string[],
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    fail(direction, id, `${field} must be an object`);
  }
  const entry = value as Record<string, unknown>;
  for (const key of Object.keys(entry)) {
    if (!allowedKeys.includes(key)) {
      fail(direction, id, `${field} has unknown keys`);
    }
  }
  return entry;
}

function asArray(
  direction: Direction,
  id: string,
  field: string,
  value: unknown,
): unknown[] {
  if (!Array.isArray(value)) {
    fail(direction, id, `${field} must be an array`);
  }
  return value as unknown[];
}

function validateSetups(
  direction: Direction,
  id: string,
  value: unknown,
): LevelingSetup[] {
  const rows = asArray(direction, id, "setups", value);
  if (rows.length < 1) {
    fail(direction, id, "leveling needs at least 1 setup");
  }
  if (rows.length > MAX_LEVELING_SETUPS) {
    fail(
      direction,
      id,
      `leveling has more than ${MAX_LEVELING_SETUPS} setups`,
    );
  }
  return rows.map((row) => {
    const setup = asEntry(direction, id, "setup", row, [
      "fromCode",
      "toCode",
      "backsightM",
      "foresightM",
      "distanceM",
      "intermediates",
      "observationId",
    ]);
    const intermediates = asArray(
      direction,
      id,
      "intermediates",
      setup.intermediates,
    ).map((item) => {
      const intermediate = asEntry(direction, id, "intermediate", item, [
        "code",
        "readingM",
      ]);
      return {
        code: reqString(direction, ENTITY, id, "code", intermediate.code),
        readingM: reqFiniteNumber(
          direction,
          ENTITY,
          id,
          "readingM",
          intermediate.readingM,
        ),
      };
    });
    const distanceM =
      setup.distanceM === undefined || setup.distanceM === null
        ? undefined
        : reqFiniteNumber(direction, ENTITY, id, "distanceM", setup.distanceM);
    if (distanceM !== undefined && distanceM <= 0) {
      fail(direction, id, "distanceM must be positive");
    }
    const observationId = optString(
      direction,
      ENTITY,
      id,
      "observationId",
      setup.observationId,
    );
    return {
      fromCode: reqString(direction, ENTITY, id, "fromCode", setup.fromCode),
      toCode: reqString(direction, ENTITY, id, "toCode", setup.toCode),
      backsightM: reqFiniteNumber(
        direction,
        ENTITY,
        id,
        "backsightM",
        setup.backsightM,
      ),
      foresightM: reqFiniteNumber(
        direction,
        ENTITY,
        id,
        "foresightM",
        setup.foresightM,
      ),
      ...(distanceM !== undefined ? { distanceM } : {}),
      intermediates,
      ...(observationId !== undefined ? { observationId } : {}),
    };
  });
}

function validateCorrections(
  direction: Direction,
  id: string,
  value: unknown,
): LevelingStationCorrection[] {
  return asArray(direction, id, "corrections", value).map((row) => {
    const entry = asEntry(direction, id, "correction", row, [
      "code",
      "correctionM",
      "isTurningPoint",
    ]);
    return {
      code: reqString(direction, ENTITY, id, "code", entry.code),
      correctionM: reqFiniteNumber(
        direction,
        ENTITY,
        id,
        "correctionM",
        entry.correctionM,
      ),
      isTurningPoint: reqBoolean(
        direction,
        ENTITY,
        id,
        "isTurningPoint",
        entry.isTurningPoint,
      ),
    };
  });
}

function validateElevations(
  direction: Direction,
  id: string,
  field: "adjustedElevations" | "unadjustedElevations",
  value: unknown,
): LevelingStationElevation[] {
  return asArray(direction, id, field, value).map((row) => {
    const entry = asEntry(direction, id, "station", row, [
      "code",
      "elevationM",
      "isTurningPoint",
    ]);
    return {
      code: reqString(direction, ENTITY, id, "code", entry.code),
      elevationM: reqFiniteNumber(
        direction,
        ENTITY,
        id,
        "elevationM",
        entry.elevationM,
      ),
      isTurningPoint: reqBoolean(
        direction,
        ENTITY,
        id,
        "isTurningPoint",
        entry.isTurningPoint,
      ),
    };
  });
}

function validateWarnings(
  direction: Direction,
  id: string,
  value: unknown,
): string[] {
  return asArray(direction, id, "warnings", value).map((warning) =>
    reqString(direction, ENTITY, id, "warning", warning),
  );
}

function validateUnits(
  direction: Direction,
  id: string,
  value: unknown,
): { distance: "metres" } {
  const units = asEntry(direction, id, "units", value, ["distance"]);
  return {
    distance: reqEnum(direction, ENTITY, id, "distance", units.distance, [
      "metres",
    ] as const),
  };
}

export function levelingRunToCloud(run: LevelingRun): CloudRow {
  const id = reqString("local", ENTITY, undefined, "id", run.id);
  const totalDistanceM =
    run.totalDistanceM === null
      ? null
      : reqFiniteNumber(
          "local",
          ENTITY,
          id,
          "totalDistanceM",
          run.totalDistanceM,
        );
  if (totalDistanceM !== null && totalDistanceM <= 0) {
    fail("local", id, "totalDistanceM must be positive");
  }
  return {
    id,
    dataset_id: reqString("local", ENTITY, id, "datasetId", run.datasetId),
    name: reqString("local", ENTITY, id, "name", run.name),
    type: reqEnum("local", ENTITY, id, "type", run.type, LEVELING_TYPES),
    start_code: reqString("local", ENTITY, id, "startCode", run.startCode),
    start_elevation_m: reqFiniteNumber(
      "local",
      ENTITY,
      id,
      "startElevationM",
      run.startElevationM,
    ),
    closing_code: reqString(
      "local",
      ENTITY,
      id,
      "closingCode",
      run.closingCode,
    ),
    closing_elevation_m: reqFiniteNumber(
      "local",
      ENTITY,
      id,
      "closingElevationM",
      run.closingElevationM,
    ),
    height_kind: reqEnum(
      "local",
      ENTITY,
      id,
      "heightKind",
      run.heightKind,
      HEIGHT_KINDS,
    ),
    setups: validateSetups("local", id, run.setups),
    misclosure_m: reqFiniteNumber(
      "local",
      ENTITY,
      id,
      "misclosureM",
      run.misclosureM,
    ),
    total_distance_m: totalDistanceM,
    distribution_method: reqEnum(
      "local",
      ENTITY,
      id,
      "distributionMethod",
      run.distributionMethod,
      LEVELING_DISTRIBUTION_METHODS,
    ),
    tolerance_m: reqFiniteNumber(
      "local",
      ENTITY,
      id,
      "toleranceM",
      run.toleranceM,
    ),
    exceeds_tolerance: reqBoolean(
      "local",
      ENTITY,
      id,
      "exceedsTolerance",
      run.exceedsTolerance,
    ),
    corrections: validateCorrections("local", id, run.corrections),
    adjusted_elevations: validateElevations(
      "local",
      id,
      "adjustedElevations",
      run.adjustedElevations,
    ),
    unadjusted_elevations: validateElevations(
      "local",
      id,
      "unadjustedElevations",
      run.unadjustedElevations,
    ),
    warnings: validateWarnings("local", id, run.warnings),
    status: reqEnum(
      "local",
      ENTITY,
      id,
      "status",
      run.status,
      LEVELING_RUN_STATUSES,
    ),
    created_by: reqString("local", ENTITY, id, "createdBy", run.createdBy),
    created_at: epochToIso(ENTITY, id, "createdAt", run.createdAt),
    updated_at: epochToIso(ENTITY, id, "updatedAt", run.updatedAt),
    dataset_version: reqFiniteNumber(
      "local",
      ENTITY,
      id,
      "datasetVersion",
      run.datasetVersion,
    ),
    crs:
      run.crs === null
        ? null
        : reqString("local", ENTITY, id, "crs", run.crs),
    units: validateUnits("local", id, run.units),
    computed_at: epochToIso(ENTITY, id, "computedAt", run.computedAt),
  };
}

export function levelingRunFromCloud(value: unknown): LevelingRun {
  const row = asCloudRow(ENTITY, value);
  const id = reqString("cloud", ENTITY, undefined, "id", row.id);
  const totalDistanceM =
    row.total_distance_m === null || row.total_distance_m === undefined
      ? null
      : reqFiniteNumber(
          "cloud",
          ENTITY,
          id,
          "total_distance_m",
          row.total_distance_m,
        );
  if (totalDistanceM !== null && totalDistanceM <= 0) {
    fail("cloud", id, "totalDistanceM must be positive");
  }
  return {
    id,
    datasetId: reqString("cloud", ENTITY, id, "dataset_id", row.dataset_id),
    name: reqString("cloud", ENTITY, id, "name", row.name),
    type: reqEnum("cloud", ENTITY, id, "type", row.type, LEVELING_TYPES),
    startCode: reqString("cloud", ENTITY, id, "start_code", row.start_code),
    startElevationM: reqFiniteNumber(
      "cloud",
      ENTITY,
      id,
      "start_elevation_m",
      row.start_elevation_m,
    ),
    closingCode: reqString(
      "cloud",
      ENTITY,
      id,
      "closing_code",
      row.closing_code,
    ),
    closingElevationM: reqFiniteNumber(
      "cloud",
      ENTITY,
      id,
      "closing_elevation_m",
      row.closing_elevation_m,
    ),
    heightKind: reqEnum(
      "cloud",
      ENTITY,
      id,
      "height_kind",
      row.height_kind,
      HEIGHT_KINDS,
    ),
    setups: validateSetups("cloud", id, row.setups),
    misclosureM: reqFiniteNumber(
      "cloud",
      ENTITY,
      id,
      "misclosure_m",
      row.misclosure_m,
    ),
    totalDistanceM,
    distributionMethod: reqEnum(
      "cloud",
      ENTITY,
      id,
      "distribution_method",
      row.distribution_method,
      LEVELING_DISTRIBUTION_METHODS,
    ),
    toleranceM: reqFiniteNumber(
      "cloud",
      ENTITY,
      id,
      "tolerance_m",
      row.tolerance_m,
    ),
    exceedsTolerance: reqBoolean(
      "cloud",
      ENTITY,
      id,
      "exceeds_tolerance",
      row.exceeds_tolerance,
    ),
    corrections: validateCorrections("cloud", id, row.corrections),
    adjustedElevations: validateElevations(
      "cloud",
      id,
      "adjustedElevations",
      row.adjusted_elevations,
    ),
    unadjustedElevations: validateElevations(
      "cloud",
      id,
      "unadjustedElevations",
      row.unadjusted_elevations,
    ),
    warnings: validateWarnings("cloud", id, row.warnings),
    status: reqEnum(
      "cloud",
      ENTITY,
      id,
      "status",
      row.status,
      LEVELING_RUN_STATUSES,
    ),
    createdBy: reqString("cloud", ENTITY, id, "created_by", row.created_by),
    createdAt: isoToEpoch(ENTITY, id, "created_at", row.created_at),
    updatedAt: isoToEpoch(ENTITY, id, "updated_at", row.updated_at),
    datasetVersion: reqFiniteNumber(
      "cloud",
      ENTITY,
      id,
      "dataset_version",
      row.dataset_version,
    ),
    crs:
      row.crs === null || row.crs === undefined
        ? null
        : reqString("cloud", ENTITY, id, "crs", row.crs),
    units: validateUnits("cloud", id, row.units),
    computedAt: isoToEpoch(ENTITY, id, "computed_at", row.computed_at),
  };
}
