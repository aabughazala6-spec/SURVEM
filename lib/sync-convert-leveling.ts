/**
 * Leveling run converter — SURVEM-PS-12 P-03 (D-145), P-07
 * fix round (M2).
 *
 * PURE, round-trip tested. Same transport rules as the other
 * converters (ids unchanged, epoch-ms <-> timestamptz,
 * absent-optional <-> NULL, closed enums enforced), with the
 * strengthenings declared here:
 *
 * - The jsonb payloads (setups, corrections, elevations,
 *   warnings, units) are validated field by field and
 *   reconstructed, never passed through as opaque JSON;
 *   unknown keys inside them AND at the top level (local
 *   record or cloud row) are refused by name (§5.8).
 * - Name is 1–64 trimmed chars, every code non-blank,
 *   `datasetVersion` a positive integer.
 * - The whole run must recompute bit-identically from its
 *   setups/benchmarks (`validateComputedLevelingRun`, shared
 *   with the save path): lengths, chaining, duplicates,
 *   closed-loop tie, distribution-vs-totalDistance and the
 *   misclosure/tolerance/exceeds agreement are all judged in
 *   BOTH directions, so an inconsistent run neither leaves
 *   nor enters through sync.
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
import { validateComputedLevelingRun } from "./leveling-validate";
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

const LOCAL_KEYS = [
  "id", "datasetId", "name", "type", "startCode",
  "startElevationM", "closingCode", "closingElevationM",
  "heightKind", "setups", "misclosureM", "totalDistanceM",
  "distributionMethod", "toleranceM", "exceedsTolerance",
  "corrections", "adjustedElevations", "unadjustedElevations",
  "warnings", "status", "createdBy", "createdAt", "updatedAt",
  "datasetVersion", "crs", "units", "computedAt",
] as const;

const CLOUD_KEYS = [
  "id", "dataset_id", "name", "type", "start_code",
  "start_elevation_m", "closing_code", "closing_elevation_m",
  "height_kind", "setups", "misclosure_m", "total_distance_m",
  "distribution_method", "tolerance_m", "exceeds_tolerance",
  "corrections", "adjusted_elevations", "unadjusted_elevations",
  "warnings", "status", "created_by", "created_at",
  "updated_at", "dataset_version", "crs", "units", "computed_at",
] as const;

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

/** Top-level unknown keys are refused, never dropped (M2). */
function rejectUnknownKeys(
  direction: Direction,
  id: string | undefined,
  value: Record<string, unknown>,
  allowed: readonly string[],
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      fail(direction, id, "record has unknown keys");
    }
  }
}

/** A required string that is also non-blank after trimming. */
function reqNonBlank(
  direction: Direction,
  id: string | undefined,
  field: string,
  value: unknown,
): string {
  const text = reqString(direction, ENTITY, id, field, value);
  if (text.trim().length === 0) {
    fail(direction, id, `${field} must be a non-empty string`);
  }
  return text;
}

function reqName(
  direction: Direction,
  id: string,
  value: unknown,
): string {
  const name = reqString(direction, ENTITY, id, "name", value);
  if (name.trim().length < 1 || name.trim().length > 64) {
    fail(direction, id, "run name must be 1–64 characters");
  }
  return name;
}

function reqDatasetVersion(
  direction: Direction,
  id: string,
  field: string,
  value: unknown,
): number {
  const version = reqFiniteNumber(direction, ENTITY, id, field, value);
  if (!Number.isInteger(version) || version < 1) {
    fail(direction, id, "datasetVersion must be a positive integer");
  }
  return version;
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
    fail(direction, id, `leveling has more than ${MAX_LEVELING_SETUPS} setups`);
  }
  return rows.map((row) => {
    const setup = asEntry(direction, id, "setup", row, [
      "fromCode", "toCode", "backsightM", "foresightM",
      "distanceM", "intermediates", "observationId",
    ]);
    const intermediates = asArray(
      direction, id, "intermediates", setup.intermediates,
    ).map((item) => {
      const intermediate = asEntry(direction, id, "intermediate", item, [
        "code", "readingM",
      ]);
      return {
        code: reqNonBlank(direction, id, "code", intermediate.code),
        readingM: reqFiniteNumber(
          direction, ENTITY, id, "readingM", intermediate.readingM,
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
      direction, ENTITY, id, "observationId", setup.observationId,
    );
    if (observationId !== undefined && observationId.trim().length === 0) {
      fail(direction, id, "observationId must be a non-empty string");
    }
    return {
      fromCode: reqNonBlank(direction, id, "fromCode", setup.fromCode),
      toCode: reqNonBlank(direction, id, "toCode", setup.toCode),
      backsightM: reqFiniteNumber(
        direction, ENTITY, id, "backsightM", setup.backsightM,
      ),
      foresightM: reqFiniteNumber(
        direction, ENTITY, id, "foresightM", setup.foresightM,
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
      "code", "correctionM", "isTurningPoint",
    ]);
    return {
      code: reqNonBlank(direction, id, "code", entry.code),
      correctionM: reqFiniteNumber(
        direction, ENTITY, id, "correctionM", entry.correctionM,
      ),
      isTurningPoint: reqBoolean(
        direction, ENTITY, id, "isTurningPoint", entry.isTurningPoint,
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
      "code", "elevationM", "isTurningPoint",
    ]);
    return {
      code: reqNonBlank(direction, id, "code", entry.code),
      elevationM: reqFiniteNumber(
        direction, ENTITY, id, "elevationM", entry.elevationM,
      ),
      isTurningPoint: reqBoolean(
        direction, ENTITY, id, "isTurningPoint", entry.isTurningPoint,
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

/** Recompute-and-compare (M2): the run must be its own proof. */
function requireConsistent(
  direction: Direction,
  run: LevelingRun,
): LevelingRun {
  const errors = validateComputedLevelingRun(run);
  if (errors.length > 0) {
    fail(direction, run.id, errors[0]);
  }
  return run;
}

export function levelingRunToCloud(run: LevelingRun): CloudRow {
  const id = reqNonBlank("local", undefined, "id", run.id);
  rejectUnknownKeys(
    "local", id, run as unknown as Record<string, unknown>, LOCAL_KEYS,
  );
  const totalDistanceM =
    run.totalDistanceM === null
      ? null
      : reqFiniteNumber("local", ENTITY, id, "totalDistanceM", run.totalDistanceM);
  if (totalDistanceM !== null && totalDistanceM <= 0) {
    fail("local", id, "totalDistanceM must be positive");
  }
  const validated = requireConsistent("local", {
    id,
    datasetId: reqNonBlank("local", id, "datasetId", run.datasetId),
    name: reqName("local", id, run.name),
    type: reqEnum("local", ENTITY, id, "type", run.type, LEVELING_TYPES),
    startCode: reqNonBlank("local", id, "startCode", run.startCode),
    startElevationM: reqFiniteNumber(
      "local", ENTITY, id, "startElevationM", run.startElevationM,
    ),
    closingCode: reqNonBlank("local", id, "closingCode", run.closingCode),
    closingElevationM: reqFiniteNumber(
      "local", ENTITY, id, "closingElevationM", run.closingElevationM,
    ),
    heightKind: reqEnum(
      "local", ENTITY, id, "heightKind", run.heightKind, HEIGHT_KINDS,
    ),
    setups: validateSetups("local", id, run.setups),
    misclosureM: reqFiniteNumber(
      "local", ENTITY, id, "misclosureM", run.misclosureM,
    ),
    totalDistanceM,
    distributionMethod: reqEnum(
      "local", ENTITY, id, "distributionMethod",
      run.distributionMethod, LEVELING_DISTRIBUTION_METHODS,
    ),
    toleranceM: reqFiniteNumber(
      "local", ENTITY, id, "toleranceM", run.toleranceM,
    ),
    exceedsTolerance: reqBoolean(
      "local", ENTITY, id, "exceedsTolerance", run.exceedsTolerance,
    ),
    corrections: validateCorrections("local", id, run.corrections),
    adjustedElevations: validateElevations(
      "local", id, "adjustedElevations", run.adjustedElevations,
    ),
    unadjustedElevations: validateElevations(
      "local", id, "unadjustedElevations", run.unadjustedElevations,
    ),
    warnings: validateWarnings("local", id, run.warnings),
    status: reqEnum(
      "local", ENTITY, id, "status", run.status, LEVELING_RUN_STATUSES,
    ),
    createdBy: reqNonBlank("local", id, "createdBy", run.createdBy),
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    datasetVersion: reqDatasetVersion(
      "local", id, "datasetVersion", run.datasetVersion,
    ),
    crs:
      run.crs === null
        ? null
        : reqNonBlank("local", id, "crs", run.crs),
    units: validateUnits("local", id, run.units),
    computedAt: run.computedAt,
  });
  return {
    id: validated.id,
    dataset_id: validated.datasetId,
    name: validated.name,
    type: validated.type,
    start_code: validated.startCode,
    start_elevation_m: validated.startElevationM,
    closing_code: validated.closingCode,
    closing_elevation_m: validated.closingElevationM,
    height_kind: validated.heightKind,
    setups: validated.setups,
    misclosure_m: validated.misclosureM,
    total_distance_m: validated.totalDistanceM,
    distribution_method: validated.distributionMethod,
    tolerance_m: validated.toleranceM,
    exceeds_tolerance: validated.exceedsTolerance,
    corrections: validated.corrections,
    adjusted_elevations: validated.adjustedElevations,
    unadjusted_elevations: validated.unadjustedElevations,
    warnings: validated.warnings,
    status: validated.status,
    created_by: validated.createdBy,
    created_at: epochToIso(ENTITY, id, "createdAt", validated.createdAt),
    updated_at: epochToIso(ENTITY, id, "updatedAt", validated.updatedAt),
    dataset_version: validated.datasetVersion,
    crs: validated.crs,
    units: validated.units,
    computed_at: epochToIso(ENTITY, id, "computedAt", validated.computedAt),
  };
}

export function levelingRunFromCloud(value: unknown): LevelingRun {
  const row = asCloudRow(ENTITY, value);
  const id = reqNonBlank("cloud", undefined, "id", row.id);
  rejectUnknownKeys("cloud", id, row, CLOUD_KEYS);
  const totalDistanceM =
    row.total_distance_m === null || row.total_distance_m === undefined
      ? null
      : reqFiniteNumber(
          "cloud", ENTITY, id, "total_distance_m", row.total_distance_m,
        );
  if (totalDistanceM !== null && totalDistanceM <= 0) {
    fail("cloud", id, "totalDistanceM must be positive");
  }
  const createdAt = isoToEpoch(ENTITY, id, "created_at", row.created_at);
  const updatedAt = isoToEpoch(ENTITY, id, "updated_at", row.updated_at);
  const computedAt = isoToEpoch(ENTITY, id, "computed_at", row.computed_at);
  for (const [field, epoch] of [
    ["created_at", createdAt],
    ["updated_at", updatedAt],
    ["computed_at", computedAt],
  ] as const) {
    if (epoch < 0) {
      fail("cloud", id, `${field} must not be negative`);
    }
  }
  return requireConsistent("cloud", {
    id,
    datasetId: reqNonBlank("cloud", id, "dataset_id", row.dataset_id),
    name: reqName("cloud", id, row.name),
    type: reqEnum("cloud", ENTITY, id, "type", row.type, LEVELING_TYPES),
    startCode: reqNonBlank("cloud", id, "start_code", row.start_code),
    startElevationM: reqFiniteNumber(
      "cloud", ENTITY, id, "start_elevation_m", row.start_elevation_m,
    ),
    closingCode: reqNonBlank("cloud", id, "closing_code", row.closing_code),
    closingElevationM: reqFiniteNumber(
      "cloud", ENTITY, id, "closing_elevation_m", row.closing_elevation_m,
    ),
    heightKind: reqEnum(
      "cloud", ENTITY, id, "height_kind", row.height_kind, HEIGHT_KINDS,
    ),
    setups: validateSetups("cloud", id, row.setups),
    misclosureM: reqFiniteNumber(
      "cloud", ENTITY, id, "misclosure_m", row.misclosure_m,
    ),
    totalDistanceM,
    distributionMethod: reqEnum(
      "cloud", ENTITY, id, "distribution_method",
      row.distribution_method, LEVELING_DISTRIBUTION_METHODS,
    ),
    toleranceM: reqFiniteNumber(
      "cloud", ENTITY, id, "tolerance_m", row.tolerance_m,
    ),
    exceedsTolerance: reqBoolean(
      "cloud", ENTITY, id, "exceeds_tolerance", row.exceeds_tolerance,
    ),
    corrections: validateCorrections("cloud", id, row.corrections),
    adjustedElevations: validateElevations(
      "cloud", id, "adjustedElevations", row.adjusted_elevations,
    ),
    unadjustedElevations: validateElevations(
      "cloud", id, "unadjustedElevations", row.unadjusted_elevations,
    ),
    warnings: validateWarnings("cloud", id, row.warnings),
    status: reqEnum(
      "cloud", ENTITY, id, "status", row.status, LEVELING_RUN_STATUSES,
    ),
    createdBy: reqNonBlank("cloud", id, "created_by", row.created_by),
    createdAt,
    updatedAt,
    datasetVersion: reqDatasetVersion(
      "cloud", id, "dataset_version", row.dataset_version,
    ),
    crs:
      row.crs === null || row.crs === undefined
        ? null
        : reqNonBlank("cloud", id, "crs", row.crs),
    units: validateUnits("cloud", id, row.units),
    computedAt,
  });
}
