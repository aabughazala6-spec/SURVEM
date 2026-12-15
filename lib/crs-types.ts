/**
 * CRS conversion types — SURVEM-PS-09 P-02 (§4.1, §5.3, decisions
 * D-93–D-106 approved 2026-12-14).
 *
 * Pure types only: no Dexie, no proj4, no DOM. Axis discipline
 * (D-100): coordinates are named-axis objects, never bare number
 * pairs, so a longitude/latitude or easting/northing swap is a
 * type error, not a silent engineering error. Every conversion
 * result carries its full context (§4.1) — a converted number
 * without source, target, parameter-set version, validation
 * status, and units never leaves the engine (invariant 4).
 */

/** Catalog CRS ids (batch5: UTM zone 35N added beside 36N). */
export const CRS_IDS = ["EPSG:4326", "EPSG:32635", "EPSG:32636", "EPSG:22992"] as const;
export type CrsId = (typeof CRS_IDS)[number];

/** True when `value` is one of the catalog CRS ids. */
export function isCrsId(value: string): value is CrsId {
  return (CRS_IDS as readonly string[]).includes(value);
}

/** Declared units of a CRS (§4.4): degrees geographic, metres projected. */
export type CrsUnits = "metres" | "degrees";

/**
 * Validation status of the parameter set for one conversion
 * (§4.1, D-99/D-105), computed from the parameter-set version —
 * never a user choice and never editable from any UI (§6.2):
 * - `reference-validated`: WGS84↔UTM, proven against published
 *   reference vectors (§5.3, AC-01);
 * - `ground-truth-validated`: Egypt 1907 parameters proven
 *   against owner control points (§5.4) — NOT reached yet;
 * - `unvalidated`: any conversion touching Egypt 1907 before
 *   §5.4 passes. Readout is allowed with a permanent warning;
 *   converted export is blocked for every role (FR-05).
 */
export const CRS_VALIDATION_STATUSES = [
  "reference-validated",
  "ground-truth-validated",
  "unvalidated",
] as const;
export type CrsValidationStatus = (typeof CRS_VALIDATION_STATUSES)[number];

/** Projected coordinate, named axes, metres (D-100). */
export interface ProjectedCoordinate {
  kind: "projected";
  easting: number;
  northing: number;
}

/** Geographic coordinate, named axes, decimal degrees (D-100). */
export interface GeographicCoordinate {
  kind: "geographic";
  longitude: number;
  latitude: number;
}

/** A coordinate in one catalog CRS, axes named by kind. */
export type CrsCoordinate = ProjectedCoordinate | GeographicCoordinate;

/**
 * Conversion context (§4.1): everything needed to reproduce and
 * audit one result. `datasetId`/`datasetVersion` are attached by
 * the application layer when converting dataset points; the pure
 * engine leaves them absent for free/manual conversions.
 */
export interface CrsConversionContext {
  sourceCrs: CrsId;
  targetCrs: CrsId;
  parameterSetVersion: string;
  validationStatus: CrsValidationStatus;
  sourceUnits: CrsUnits;
  targetUnits: CrsUnits;
  /** True when source === target: values returned as-is (§5.3). */
  identity: boolean;
  datasetId?: string;
  datasetVersion?: number;
  /** Epoch ms of computation; the result itself is never stored. */
  computedAt: number;
}

/** One conversion result: value + the context that produced it. */
export interface CrsConversionResult {
  coordinate: CrsCoordinate;
  context: CrsConversionContext;
}

/** One failed item of a batch conversion (§5.6, FR-09). */
export interface CrsBatchFailure {
  /** Caller-supplied item code (point code), for the preview. */
  code: string;
  /**
   * Position in the caller's input array — the join key.
   * Codes are display labels, never identity: corrupt stored
   * data can carry duplicate exact codes, and joining a
   * result back by code would misassign coordinates between
   * those records (P-08 review M2).
   */
  index: number;
  /** Caller-supplied record id, when the caller has one. */
  id?: string;
  errorCode: CrsErrorCode;
  message: string;
}

/** One converted item of a batch conversion. */
export interface CrsBatchSuccess {
  code: string;
  /** Input position — the join key, never the code (M2). */
  index: number;
  /** Caller-supplied record id, when the caller has one. */
  id?: string;
  coordinate: CrsCoordinate;
}

/**
 * Batch conversion outcome (§5.6): successes and failures are
 * both declared — a failed point is never silently dropped and
 * never replaced by an invented value (FR-09). Input order is
 * preserved in both lists (determinism, D-105).
 */
export interface CrsBatchResult {
  successes: CrsBatchSuccess[];
  failures: CrsBatchFailure[];
  context: CrsConversionContext;
}

/**
 * Named engine errors (§5.2/§5.6, D-103): explicit refusal
 * instead of a misleading result — no longitude wrapping, no
 * polar clamping, no silent extension beyond validity.
 */
export const CRS_ERROR_CODES = [
  "unknown-crs",
  "non-finite-coordinate",
  "coordinate-kind-mismatch",
  "out-of-validity-range",
  "non-convergence",
] as const;
export type CrsErrorCode = (typeof CRS_ERROR_CODES)[number];

/** Named pure-engine error; the application layer maps it to a Result. */
export class CrsError extends Error {
  readonly code: CrsErrorCode;

  constructor(code: CrsErrorCode, message: string) {
    super(message);
    this.name = "CrsError";
    this.code = code;
  }
}
