/**
 * Volume record internal-consistency validation —
 * SURVEM-PS-17 P-03 (D-220/D-221).
 *
 * A stored volume IS the quantity evidence, so save and
 * sync must not persist a self-contradictory one (surface
 * M4 pattern): this module validates everything checkable
 * without re-reading the surfaces — enum membership,
 * method/field pairing (comparison fields set exactly for
 * two-surface, datum exactly for datum-plane), approval
 * mark shape + version binding (validateApprovalMark),
 * unknown-basis flag agreement, and result arithmetic
 * (net = fill − cut, areas ordered, outside areas the
 * declared differences, fragment cap). Poison is a named
 * problem, never a throw. The sync converter runs it in
 * both directions; migration 0010 carries the matching
 * structural CHECKs and cross-row trigger. Pure: no Dexie.
 */
import { isCrsId } from "./crs-types";
import { validateApprovalMark } from "./review-state";
import { HEIGHT_KINDS } from "./types";
import {
  VOLUME_MAX_DATASET_VERSION,
  VOLUME_MAX_FRAGMENTS,
  VOLUME_METHODS,
  VOLUME_PURPOSES,
  isSaneVolumeTimestamp,
  type VolumeRecord,
} from "./volume-types";

function isNonNegativeFinite(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0
  );
}

function isVersion(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= VOLUME_MAX_DATASET_VERSION
  );
}

/** Declared id bound (review M6): UUIDs and actor ids are
 *  far below this; an unbounded id is poison, not identity. */
export const VOLUME_ID_MAX_LENGTH = 256;

function isId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= VOLUME_ID_MAX_LENGTH &&
    !/[\s\u0000-\u001f\u007f]/.test(value)
  );
}

const VOLUME_RECORD_KEYS = new Set([
  "id", "projectId", "datasetId", "method", "purpose",
  "baseSurfaceId", "baseDatasetId", "baseDatasetVersion",
  "comparisonSurfaceId", "comparisonDatasetId",
  "comparisonDatasetVersion", "datumLevelM", "crs",
  "heightKind", "unknownHeightBasis", "baseApproval",
  "comparisonApproval", "results", "createdBy", "createdAt",
]);

const VOLUME_RESULT_KEYS = new Set([
  "cutM3", "fillM3", "netM3", "intersectionAreaM2",
  "baseHullAreaM2", "comparisonHullAreaM2",
  "outsideBaseAreaM2", "outsideComparisonAreaM2",
  "fragmentCount",
]);

function close(actual: number, expected: number): boolean {
  return (
    Math.abs(actual - expected) <=
    1e-6 * Math.max(1, Math.abs(expected))
  );
}

/**
 * Validate a volume's internal consistency. Returns the
 * list of violations (empty = consistent). `volume` is
 * typed, but every field is re-checked at runtime: cloud
 * rows and poisoned local rows do not honour TypeScript.
 */
export function validateVolumeShape(
  volume: VolumeRecord,
  nowMs: number = Date.now(),
): string[] {
  const errors: string[] = [];
  const bad = (detail: string) => errors.push(detail);
  if (
    volume === null ||
    typeof volume !== "object" ||
    Array.isArray(volume)
  ) {
    return ["volume record is not an object"];
  }
  for (const key of Object.keys(volume)) {
    if (!VOLUME_RECORD_KEYS.has(key)) {
      bad(`volume record carries unknown key "${key}"`);
    }
  }
  if (!isId(volume.id)) bad("id must be a bounded non-empty string");
  if (!isId(volume.projectId)) bad("projectId must be a bounded non-empty string");
  if (!isId(volume.datasetId)) bad("datasetId must be a bounded non-empty string");
  if (!isId(volume.baseSurfaceId)) {
    bad("baseSurfaceId must be a bounded non-empty string");
  }
  if (!isId(volume.baseDatasetId)) {
    bad("baseDatasetId must be a bounded non-empty string");
  }
  if (volume.datasetId !== volume.baseDatasetId) {
    bad("datasetId must be the base surface dataset (primary scope)");
  }
  if (!isVersion(volume.baseDatasetVersion)) {
    bad("baseDatasetVersion is outside the declared version bound");
  }
  if (!(VOLUME_METHODS as readonly string[]).includes(volume.method)) {
    bad(`method "${String(volume.method)}" is not a declared method`);
  }
  if (!(VOLUME_PURPOSES as readonly string[]).includes(volume.purpose)) {
    bad(`purpose "${String(volume.purpose)}" is not a declared purpose`);
  }
  if (volume.method === "two-surface") {
    if (!isId(volume.comparisonSurfaceId)) {
      bad("two-surface volume must name its comparison surface");
    }
    if (!isId(volume.comparisonDatasetId)) {
      bad("two-surface volume must name its comparison dataset");
    }
    if (!isVersion(volume.comparisonDatasetVersion)) {
      bad("comparisonDatasetVersion is outside the declared version bound");
    }
    if (volume.datumLevelM !== null) {
      bad("two-surface volume carries no datum level");
    }
    if (
      volume.comparisonSurfaceId !== null &&
      volume.comparisonSurfaceId === volume.baseSurfaceId
    ) {
      bad("base and comparison are the same surface (D-212)");
    }
    if (volume.comparisonApproval === null) {
      bad("two-surface volume carries the comparison approval mark");
    }
  } else if (volume.method === "datum-plane") {
    if (
      volume.comparisonSurfaceId !== null ||
      volume.comparisonDatasetId !== null ||
      volume.comparisonDatasetVersion !== null ||
      volume.comparisonApproval !== null
    ) {
      bad("datum-plane volume carries no comparison surface or mark");
    }
    if (
      typeof volume.datumLevelM !== "number" ||
      !Number.isFinite(volume.datumLevelM)
    ) {
      bad("datum-plane volume datum level must be finite (D-213)");
    }
  }
  if (!isCrsId(volume.crs) || volume.crs === "EPSG:4326") {
    bad("crs must be a declared projected CRS id");
  }
  if (!(HEIGHT_KINDS as readonly string[]).includes(volume.heightKind)) {
    bad("heightKind is not a declared height kind");
  }
  if (
    volume.unknownHeightBasis !== (volume.heightKind === "unknown")
  ) {
    bad("unknownHeightBasis must agree with heightKind (D-215)");
  }
  const baseMark = validateApprovalMark(
    volume.baseApproval,
    volume.baseDatasetVersion,
    nowMs,
  );
  if (!baseMark.ok) bad(`baseApproval: ${baseMark.problem}`);
  if (
    volume.method === "two-surface" &&
    volume.comparisonApproval !== null &&
    isVersion(volume.comparisonDatasetVersion)
  ) {
    const comparisonMark = validateApprovalMark(
      volume.comparisonApproval,
      volume.comparisonDatasetVersion,
      nowMs,
    );
    if (!comparisonMark.ok) {
      bad(`comparisonApproval: ${comparisonMark.problem}`);
    }
  }
  const results = volume.results;
  if (
    results === null ||
    typeof results !== "object" ||
    Array.isArray(results)
  ) {
    bad("results must be an object");
  } else {
    for (const key of Object.keys(results)) {
      if (!VOLUME_RESULT_KEYS.has(key)) {
        bad(`results carries unknown key "${key}"`);
      }
    }
    for (const field of [
      "cutM3",
      "fillM3",
      "intersectionAreaM2",
      "baseHullAreaM2",
      "outsideBaseAreaM2",
    ] as const) {
      if (!isNonNegativeFinite(results[field])) {
        bad(`results.${field} must be a finite number >= 0`);
      }
    }
    if (
      typeof results.netM3 !== "number" ||
      !Number.isFinite(results.netM3)
    ) {
      bad("results.netM3 must be finite");
    } else if (
      isNonNegativeFinite(results.cutM3) &&
      isNonNegativeFinite(results.fillM3) &&
      !close(results.netM3, results.fillM3 - results.cutM3)
    ) {
      bad("results.netM3 must equal fillM3 - cutM3 (D-216)");
    }
    if (
      volume.method === "two-surface" &&
      (!isNonNegativeFinite(results.comparisonHullAreaM2) ||
        !isNonNegativeFinite(results.outsideComparisonAreaM2))
    ) {
      bad("two-surface results carry comparison hull/outside areas");
    }
    if (
      volume.method === "datum-plane" &&
      (results.comparisonHullAreaM2 !== null ||
        results.outsideComparisonAreaM2 !== null)
    ) {
      bad("datum-plane results carry no comparison areas");
    }
    if (
      isNonNegativeFinite(results.intersectionAreaM2) &&
      isNonNegativeFinite(results.baseHullAreaM2) &&
      results.intersectionAreaM2 >
        results.baseHullAreaM2 +
          1e-6 * Math.max(1, results.baseHullAreaM2)
    ) {
      bad("intersection area exceeds the base hull area (D-214)");
    }
    if (
      isNonNegativeFinite(results.intersectionAreaM2) &&
      isNonNegativeFinite(results.comparisonHullAreaM2) &&
      results.intersectionAreaM2 >
        results.comparisonHullAreaM2 +
          1e-6 * Math.max(1, results.comparisonHullAreaM2)
    ) {
      bad("intersection area exceeds the comparison hull area (D-214)");
    }
    // Review M6: a real overlay covers positive area on
    // positive hulls (no-overlap is a named engine refusal,
    // D-214) — zero areas carrying a quantity, or any
    // quantity over zero covered area, is fabricated.
    if (
      isNonNegativeFinite(results.intersectionAreaM2) &&
      results.intersectionAreaM2 === 0
    ) {
      bad("intersection area must be positive (D-214)");
    }
    if (
      isNonNegativeFinite(results.baseHullAreaM2) &&
      results.baseHullAreaM2 === 0
    ) {
      bad("base hull area must be positive (D-214)");
    }
    if (
      volume.method === "two-surface" &&
      isNonNegativeFinite(results.comparisonHullAreaM2) &&
      results.comparisonHullAreaM2 === 0
    ) {
      bad("comparison hull area must be positive (D-214)");
    }
    if (
      isNonNegativeFinite(results.outsideBaseAreaM2) &&
      isNonNegativeFinite(results.baseHullAreaM2) &&
      isNonNegativeFinite(results.intersectionAreaM2) &&
      !close(
        results.outsideBaseAreaM2,
        Math.max(
          0,
          results.baseHullAreaM2 - results.intersectionAreaM2,
        ),
      )
    ) {
      bad("outsideBaseAreaM2 must be base hull minus intersection");
    }
    if (
      isNonNegativeFinite(results.outsideComparisonAreaM2) &&
      isNonNegativeFinite(results.comparisonHullAreaM2) &&
      isNonNegativeFinite(results.intersectionAreaM2) &&
      !close(
        results.outsideComparisonAreaM2,
        Math.max(
          0,
          results.comparisonHullAreaM2 -
            results.intersectionAreaM2,
        ),
      )
    ) {
      bad(
        "outsideComparisonAreaM2 must be comparison hull minus intersection",
      );
    }
    if (
      !Number.isInteger(results.fragmentCount) ||
      results.fragmentCount < 1 ||
      results.fragmentCount > VOLUME_MAX_FRAGMENTS
    ) {
      bad("results.fragmentCount is outside the declared fragment cap");
    }
  }
  if (!isId(volume.createdBy)) {
    bad("createdBy must be a bounded non-empty string");
  }
  if (
    !Number.isInteger(volume.createdAt) ||
    !isSaneVolumeTimestamp(volume.createdAt, nowMs)
  ) {
    bad(
      "createdAt is outside the declared timestamp sanity bounds",
    );
  }
  return errors;
}
