/**
 * Point & Observation validators — SURVEM-PS-02 P-02 (§4, §5.3,
 * decisions D-05–D-12).
 *
 * Split out of ./validation.ts so neither file exceeds the 500-line
 * Baseline rule. Shares the primitive guards and the Result helpers
 * from ./validation.ts; ./validation.ts does not import this file.
 */

import {
  HEIGHT_KINDS,
  OBSERVATION_METHODS,
  OBSERVATION_STATUSES,
  POINT_ORIGINS,
  POINT_STATUSES,
  type CrsFamily,
  type Observation,
  type SurveyPoint,
} from "./types";
import {
  failure,
  isNonEmptyString,
  isRecord,
  isTimestamp,
  isUuid,
  success,
  type ValidationResult,
} from "./validation";

// Points & Observations — SURVEM-PS-02 P-02 (§4, §5.3, decisions D-05–D-12)
// ---------------------------------------------------------------------------

/**
 * CRS range guards — PS-02 §5.3. These are BROAD guards, not geodetic
 * facts: any coordinate outside them is rejected, but a coordinate
 * inside them is NOT asserted to be geodetically correct. The exact
 * Egypt 1907 belt parameters and per-belt ranges are a Ground Truth
 * task for the CRS spec; PS-02 validates broad guards only. Never quote
 * these numbers as datum correctness.
 *
 * For `wgs84-geographic`, "easting" is longitude (-180..180) and
 * "northing" is latitude (-90..90).
 */
const CRS_RANGES: Record<
  CrsFamily,
  { easting: readonly [number, number]; northing: readonly [number, number] }
> = {
  "wgs84-geographic": { easting: [-180, 180], northing: [-90, 90] },
  utm: { easting: [100_000, 900_000], northing: [0, 10_000_000] },
  "egypt-1907": { easting: [0, 1_000_000], northing: [0, 2_000_000] },
};

/** Elevation guard (§5.3): when present, metres within -500..9000. */
const ELEVATION_RANGE: readonly [number, number] = [-500, 9000];

/** Accuracy sigma guard (§4.1): metres, ≥ 0, with a 100 m upper guard. */
const SIGMA_MAX_METRES = 100;

/** Point code rule (D-07): 1–64 chars after trimming. */
const POINT_CODE_MAX_LENGTH = 64;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isCode(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length >= 1 &&
    value.trim().length <= POINT_CODE_MAX_LENGTH
  );
}

function inRange(value: number, range: readonly [number, number]): boolean {
  return value >= range[0] && value <= range[1];
}

// ---------------------------------------------------------------------------
// SurveyPoint (§4.1)
// ---------------------------------------------------------------------------

export interface ValidatePointOptions {
  /**
   * CRS family of the Dataset the point belongs to — drives the §5.3
   * range guards. Omit it to check finiteness only (the family is
   * known to the data layer in P-04, which passes it in).
   */
  crsFamily?: CrsFamily;
  /**
   * Codes of the OTHER points in the same Dataset (siblings). The
   * candidate's own code must not collide with any of them (D-07:
   * unique within its Dataset, case-insensitive on trimmed codes).
   * This is a best-effort check against the provided list, mirroring
   * validateDataset's siblingNames — the atomic enforcement lives in
   * the data layer (P-04, F-01 pattern), not here. Pass [] when
   * creating the first point of a Dataset.
   */
  siblingCodes?: readonly string[];
}

export function validatePoint(
  input: unknown,
  options: ValidatePointOptions = {},
): ValidationResult<SurveyPoint> {
  const errors: string[] = [];

  if (!isRecord(input)) {
    return failure(["point must be an object"]);
  }

  if (!isUuid(input.id)) {
    errors.push("id must be a valid UUID");
  }
  if (!isUuid(input.datasetId)) {
    errors.push("datasetId is required and must be a valid UUID");
  }

  if (!isCode(input.code)) {
    errors.push(
      `code is required and must be 1–${POINT_CODE_MAX_LENGTH} chars after trimming (D-07)`,
    );
  } else if (options.siblingCodes !== undefined) {
    const normalized = input.code.trim().toLowerCase();
    const clash = options.siblingCodes.some(
      (sibling) =>
        typeof sibling === "string" &&
        sibling.trim().toLowerCase() === normalized,
    );
    if (clash) {
      errors.push(
        `code "${input.code.trim()}" already exists in this Dataset (codes must be unique within a Dataset, D-07)`,
      );
    }
  }

  if (!isFiniteNumber(input.easting)) {
    errors.push("easting is required and must be a finite number (no NaN/Infinity)");
  } else if (
    options.crsFamily !== undefined &&
    !inRange(input.easting, CRS_RANGES[options.crsFamily].easting)
  ) {
    errors.push(
      `easting ${input.easting} is outside the ${options.crsFamily} range ${CRS_RANGES[options.crsFamily].easting[0]}..${CRS_RANGES[options.crsFamily].easting[1]} (§5.3)`,
    );
  }
  if (!isFiniteNumber(input.northing)) {
    errors.push("northing is required and must be a finite number (no NaN/Infinity)");
  } else if (
    options.crsFamily !== undefined &&
    !inRange(input.northing, CRS_RANGES[options.crsFamily].northing)
  ) {
    errors.push(
      `northing ${input.northing} is outside the ${options.crsFamily} range ${CRS_RANGES[options.crsFamily].northing[0]}..${CRS_RANGES[options.crsFamily].northing[1]} (§5.3)`,
    );
  }

  if (input.elevation === undefined) {
    errors.push("elevation is required (use null for a 2D point)");
  } else if (input.elevation !== null) {
    if (!isFiniteNumber(input.elevation)) {
      errors.push("elevation must be a finite number or null (no NaN/Infinity)");
    } else if (!inRange(input.elevation, ELEVATION_RANGE)) {
      errors.push(
        `elevation ${input.elevation} is outside the -500..9000 m range (§5.3)`,
      );
    }
  }

  if (
    typeof input.heightKind !== "string" ||
    !(HEIGHT_KINDS as readonly string[]).includes(input.heightKind)
  ) {
    errors.push(
      `heightKind must be one of: ${HEIGHT_KINDS.join(", ")} (D-09)`,
    );
  }
  // The point records the CRS id string; equality with the Dataset's
  // `crs` is checked by the data layer at write time (FR-09, P-04) —
  // the validator cannot see the Dataset record.
  if (!isNonEmptyString(input.crs)) {
    errors.push("crs is required and must be a non-empty string (the CRS id, e.g. EPSG:22992)");
  }
  if (
    input.description !== undefined &&
    typeof input.description !== "string"
  ) {
    errors.push("description must be a string when present");
  }

  if (input.accuracy !== undefined) {
    if (!isRecord(input.accuracy)) {
      errors.push("accuracy must be an object when present");
    } else {
      for (const key of ["sigmaE", "sigmaN", "sigmaH"] as const) {
        const sigma = input.accuracy[key];
        if (sigma !== undefined) {
          if (!isFiniteNumber(sigma)) {
            errors.push(`accuracy.${key} must be a finite number when present`);
          } else if (sigma < 0 || sigma > SIGMA_MAX_METRES) {
            errors.push(
              `accuracy.${key} must be between 0 and ${SIGMA_MAX_METRES} m (§4.1)`,
            );
          }
        }
      }
      if (
        input.accuracy.fix !== undefined &&
        !isNonEmptyString(input.accuracy.fix)
      ) {
        errors.push("accuracy.fix must be a non-empty string when present");
      }
    }
  }

  if (
    typeof input.origin !== "string" ||
    !(POINT_ORIGINS as readonly string[]).includes(input.origin)
  ) {
    errors.push(
      `origin must be one of: ${POINT_ORIGINS.join(", ")}`,
    );
  }
  if (
    typeof input.status !== "string" ||
    !(POINT_STATUSES as readonly string[]).includes(input.status)
  ) {
    errors.push(
      `status must be one of: ${POINT_STATUSES.join(", ")}`,
    );
  }
  if (
    input.sourceRecordId !== undefined &&
    !isNonEmptyString(input.sourceRecordId)
  ) {
    errors.push("sourceRecordId must be a non-empty string when present");
  }
  if (
    input.derivedFrom !== undefined &&
    !isNonEmptyString(input.derivedFrom)
  ) {
    errors.push("derivedFrom must be a non-empty string when present");
  }
  if (!isNonEmptyString(input.createdBy)) {
    errors.push("createdBy is required and must be a non-empty string");
  }
  if (!isTimestamp(input.createdAt)) {
    errors.push("createdAt must be a non-negative finite number (epoch ms)");
  }
  if (!isTimestamp(input.updatedAt)) {
    errors.push("updatedAt must be a non-negative finite number (epoch ms)");
  }

  if (errors.length > 0) {
    return failure(errors);
  }
  return success(input as unknown as SurveyPoint);
}

// ---------------------------------------------------------------------------
// Observation (§4.2)
// ---------------------------------------------------------------------------
//
// D-05: observations are immutable — there is NO edit validator and NO
// edit operation for observations. A correction is a NEW observation;
// rewriting raw measurements would destroy reproducibility
// (deterministic-engine truth law). Do not build an edit validator here.

export function validateObservation(
  input: unknown,
): ValidationResult<Observation> {
  const errors: string[] = [];

  if (!isRecord(input)) {
    return failure(["observation must be an object"]);
  }

  if (!isUuid(input.id)) {
    errors.push("id must be a valid UUID");
  }
  if (!isUuid(input.datasetId)) {
    errors.push("datasetId is required and must be a valid UUID");
  }
  if (input.pointId !== undefined && !isUuid(input.pointId)) {
    errors.push("pointId must be a valid UUID when present");
  }

  if (!isCode(input.targetCode)) {
    errors.push(
      `targetCode is required and must be 1–${POINT_CODE_MAX_LENGTH} chars after trimming`,
    );
  }
  if (!isNonEmptyString(input.instrument)) {
    errors.push("instrument is required and must be a non-empty string");
  }
  if (
    typeof input.method !== "string" ||
    !(OBSERVATION_METHODS as readonly string[]).includes(input.method)
  ) {
    errors.push(
      `method must be one of the closed enum values: ${OBSERVATION_METHODS.join(", ")} (D-10)`,
    );
  }

  if (!isRecord(input.values)) {
    errors.push("values is required and must be an object of name→finite-number pairs (D-10)");
  } else {
    for (const [name, value] of Object.entries(input.values)) {
      if (!isFiniteNumber(value)) {
        errors.push(
          `values.${name} must be a finite number (no NaN/Infinity)`,
        );
      }
    }
  }

  if (!isTimestamp(input.measuredAt)) {
    errors.push("measuredAt must be a non-negative finite number (epoch ms)");
  }
  if (input.notes !== undefined && typeof input.notes !== "string") {
    errors.push("notes must be a string when present");
  }
  if (
    typeof input.status !== "string" ||
    !(OBSERVATION_STATUSES as readonly string[]).includes(input.status)
  ) {
    errors.push(
      `status must be one of: ${OBSERVATION_STATUSES.join(", ")}`,
    );
  }
  if (
    input.sourceRecordId !== undefined &&
    !isNonEmptyString(input.sourceRecordId)
  ) {
    errors.push("sourceRecordId must be a non-empty string when present");
  }
  if (!isNonEmptyString(input.createdBy)) {
    errors.push("createdBy is required and must be a non-empty string");
  }
  if (!isTimestamp(input.createdAt)) {
    errors.push("createdAt must be a non-negative finite number (epoch ms)");
  }
  if (!isTimestamp(input.updatedAt)) {
    errors.push("updatedAt must be a non-negative finite number (epoch ms)");
  }

  if (errors.length > 0) {
    return failure(errors);
  }
  return success(input as unknown as Observation);
}
