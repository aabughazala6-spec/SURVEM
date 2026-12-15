/**
 * Point-cloud types — SURVEM-PS-20 (decisions D-269–D-288,
 * approved 2026-12-15: original file LOCAL ONLY like D-239
 * photos, LAZ unsupported v1 with named refusal).
 *
 * Honesty limit (D-269): SURVEM receives a ready cloud from
 * specialist software, displays it decimated and derives
 * products with the deterministic PS-16/PS-17 engines. It is
 * NOT a photogrammetry / registration / pro-filtering /
 * classification-editing replacement, and the UI says so.
 *
 * Storage shape: the cloud record (metadata + original hash
 * + decimation params + stats) and derived-product records
 * sync (D-279, migration 0012); the decimated points live
 * LOCAL ONLY in typed arrays (no row per point, never
 * synced v1, declared); the original file never leaves the
 * device (D-273a).
 */
import type { HeightKind } from "./types";

// ---------------------------------------------------------------------------
// Declared caps (D-272) — exceeding any is a named refusal,
// never a silent truncation.
// ---------------------------------------------------------------------------

export const CLOUD_MAX_FILE_BYTES = 500 * 1024 * 1024;
export const CLOUD_MAX_RAW_POINTS = 20_000_000;
export const CLOUD_MAX_STORED_POINTS = 2_000_000;
export const CLOUD_MAX_DISPLAY_POINTS = 100_000;
/** PS-16/PS-17 keep their own 50k caps (D-272). */
export const CLOUD_MAX_DERIVE_POINTS = 50_000;
export const CLOUD_MAX_DTM_CELLS = 1_000_000;
export const CLOUD_MAX_SECTION_POINTS = 50_000;

export const CLOUD_TIMESTAMP_FLOOR_MS = Date.UTC(2020, 0, 1);
export const CLOUD_TIMESTAMP_SKEW_MS = 48 * 60 * 60 * 1000;

export function isSaneCloudTimestamp(epochMs: number, nowMs: number): boolean {
  return (
    Number.isFinite(epochMs) &&
    epochMs >= CLOUD_TIMESTAMP_FLOOR_MS &&
    epochMs <= nowMs + CLOUD_TIMESTAMP_SKEW_MS
  );
}

// ---------------------------------------------------------------------------
// Closed enums
// ---------------------------------------------------------------------------

export const CLOUD_FORMATS = ["las", "xyz", "csv"] as const;
export type CloudFormat = (typeof CLOUD_FORMATS)[number];

export const CLOUD_SOURCES = ["drone", "terrestrial-lidar", "handheld", "other"] as const;
export type CloudSource = (typeof CLOUD_SOURCES)[number];

export const CLOUD_DECIMATION_METHODS = ["grid-closest", "grid-lowest", "seeded-sample", "none"] as const;
export type CloudDecimationMethod = (typeof CLOUD_DECIMATION_METHODS)[number];

export interface CloudDecimationParams {
  method: CloudDecimationMethod;
  /** Grid cell size, metres; null for seeded-sample/none. */
  cellSizeM: number | null;
  /** Fixed seed; null unless seeded-sample. */
  seed: number | null;
  /** Target stored count the decimation aimed at. */
  targetCount: number;
}

export const CLOUD_COLOR_MODES = ["height", "classification", "intensity"] as const;
export type CloudColorMode = (typeof CLOUD_COLOR_MODES)[number];

/** ASPRS ground class (D-277/D-278). */
export const CLOUD_GROUND_CLASS = 2;

/**
 * The one geographic catalog CRS: coordinates are degrees,
 * so every metre-assuming path (grid decimation, DTM,
 * section, lowest-in-cell ground) refuses it by name
 * (`cloud-geographic-crs`) instead of silently treating
 * degrees as metres. Import/display of a geographic cloud
 * stays allowed with metre-free decimation (none/seeded).
 */
export const CLOUD_GEOGRAPHIC_CRS = "EPSG:4326";

export function isGeographicCloudCrs(crs: string | undefined): boolean {
  return crs === CLOUD_GEOGRAPHIC_CRS;
}

// ---------------------------------------------------------------------------
// Points in memory / local storage (typed arrays, no row per point)
// ---------------------------------------------------------------------------

export interface CloudPointArrays {
  count: number;
  easting: Float64Array;
  northing: Float64Array;
  elevation: Float64Array;
  /** ASPRS class per point; 0 = never classified / absent. */
  classification: Uint8Array;
  /** Intensity as recorded; NaN where the format has none. */
  intensity: Float32Array;
}

export interface CloudStats {
  rawCount: number;
  storedCount: number;
  minEasting: number;
  maxEasting: number;
  minNorthing: number;
  maxNorthing: number;
  minElevation: number;
  maxElevation: number;
  /** ASPRS class -> count, as received (D-277). */
  classCounts: Record<string, number>;
  /**
   * True when no point carries a real class: ASPRS 0
   * (never classified) and 1 (unclassified) do not count
   * as classified (declared, FR-05/D-277).
   */
  unclassified: boolean;
  hasIntensity: boolean;
}

// ---------------------------------------------------------------------------
// Stored records
// ---------------------------------------------------------------------------

/**
 * Cloud metadata record (Dexie `pointClouds`, syncs D-279).
 * Bound to its point-cloud dataset (D-270) and dataset
 * version; immutable. `originalHash` is SHA-256 of the
 * original file, which stays on the importing device only
 * (D-273a, declared in UI). `pointsLocalOnly` is always
 * true in v1 and stored so no surface can claim otherwise.
 */
export interface PointCloudRecord {
  id: string;
  projectId: string;
  datasetId: string;
  datasetVersion: number;
  format: CloudFormat;
  /** LAS version "1.2".."1.4"; null for xyz/csv. */
  formatVersion: string | null;
  source: CloudSource;
  /** Capture date epoch ms when declared; null = not declared. */
  capturedAt: number | null;
  originalFileName: string;
  originalSizeBytes: number;
  originalHash: string;
  crs: string;
  heightKind: HeightKind;
  /** True when heightKind is unknown/ellipsoidal (D-281 mark). */
  heightBasisUncertain: boolean;
  decimation: CloudDecimationParams;
  stats: CloudStats;
  pointsLocalOnly: true;
  createdBy: string;
  createdAt: number;
}

/** Local-only decimated points (Dexie `cloudPoints`). */
export interface CloudPointsRecord {
  /** = PointCloudRecord.id */
  id: string;
  datasetId: string;
  count: number;
  easting: Float64Array;
  northing: Float64Array;
  elevation: Float64Array;
  classification: Uint8Array;
  intensity: Float32Array;
}

export const CLOUD_PRODUCT_KINDS = ["dtm-grid", "cross-section"] as const;
export type CloudProductKind = (typeof CLOUD_PRODUCT_KINDS)[number];

export const CLOUD_GROUND_SELECTIONS = ["ground-class", "lowest-in-cell", "all-points"] as const;
export type CloudGroundSelection = (typeof CLOUD_GROUND_SELECTIONS)[number];

export const CLOUD_DTM_CELL_RULES = ["min", "mean", "median"] as const;
export type CloudDtmCellRule = (typeof CLOUD_DTM_CELL_RULES)[number];

export interface CloudDtmParams {
  cellSizeM: number;
  cellRule: CloudDtmCellRule;
  groundSelection: CloudGroundSelection;
  /** Cell size for lowest-in-cell ground filter; null otherwise. */
  groundCellSizeM: number | null;
}

export interface CloudDtmResult {
  originEasting: number;
  originNorthing: number;
  cellSizeM: number;
  columns: number;
  rows: number;
  /** Row-major cell elevations; null = empty cell, declared (D-284). */
  cells: (number | null)[];
  emptyCellCount: number;
  inputPointCount: number;
  groundPointCount: number;
}

export interface CloudSectionParams {
  /** Polyline vertices [easting, northing], >= 2. */
  line: [number, number][];
  stripWidthM: number;
  groundSelection: CloudGroundSelection;
  groundCellSizeM: number | null;
}

export interface CloudSectionPoint {
  /** Distance along the line, metres. */
  chainageM: number;
  /** Signed offset from the line, metres. */
  offsetM: number;
  elevation: number;
  classification: number;
}

export interface CloudSectionResult {
  points: CloudSectionPoint[];
  inputPointCount: number;
  lengthM: number;
}

/**
 * Derived-product record (Dexie `cloudProducts`, syncs).
 * No product without documented source (FR-06): cloud id +
 * original hash + params + dataset version ride on it.
 * Ground honesty (D-278): `groundSelection` names exactly
 * what "ground" meant; lowest-in-cell is never labelled a
 * professional DTM.
 */
export interface CloudProductRecord {
  id: string;
  projectId: string;
  datasetId: string;
  datasetVersion: number;
  cloudId: string;
  originalHash: string;
  kind: CloudProductKind;
  crs: string;
  heightKind: HeightKind;
  heightBasisUncertain: boolean;
  /**
   * Derived, never caller-asserted (D-277): true exactly
   * when the source cloud is effectively unclassified
   * (classCounts only 0/1) or the ground selection is
   * all-points. Enforced on save and by migration 0012.
   */
  unclassifiedWarning: boolean;
  dtmParams: CloudDtmParams | null;
  dtmResult: CloudDtmResult | null;
  sectionParams: CloudSectionParams | null;
  sectionResult: CloudSectionResult | null;
  createdBy: string;
  createdAt: number;
}

/**
 * Effectively unclassified (D-277): no point carries a
 * class beyond ASPRS 0 (never classified) / 1
 * (unclassified). Derived from classCounts, never from a
 * caller-supplied flag.
 */
export function isEffectivelyUnclassified(
  classCounts: Record<string, number>,
): boolean {
  return !Object.entries(classCounts).some(
    ([key, value]) => key !== "0" && key !== "1" && value > 0,
  );
}

/** The one derivation of a product's warning (D-277). */
export function deriveUnclassifiedWarning(
  classCounts: Record<string, number>,
  groundSelection: CloudGroundSelection,
): boolean {
  return (
    isEffectivelyUnclassified(classCounts) ||
    groundSelection === "all-points"
  );
}

// ---------------------------------------------------------------------------
// Named refusals
// ---------------------------------------------------------------------------

export const CLOUD_ERROR_CODES = [
  "cloud-file-too-large",
  "cloud-too-many-points",
  "cloud-format-unsupported",
  "cloud-laz-unsupported",
  "cloud-parse-failed",
  "cloud-empty",
  "cloud-crs-undeclared",
  "cloud-geographic-crs",
  "cloud-archived",
  "cloud-points-not-local",
  "cloud-cap-exceeded",
  "cloud-input-invalid",
  "cloud-no-ground-points",
] as const;
export type CloudErrorCode = (typeof CLOUD_ERROR_CODES)[number];

export interface CloudRefusal {
  code: CloudErrorCode;
  message: string;
}

export type CloudResult<T> =
  | { ok: true; value: T }
  | { ok: false; refusal: CloudRefusal };

export function cloudRefusal<T>(code: CloudErrorCode, message: string): CloudResult<T> {
  return { ok: false, refusal: { code, message } };
}

/** Named refusal for a metre-assuming path on degrees. */
export function geographicCrsRefusal<T>(path: string): CloudResult<T> {
  return cloudRefusal(
    "cloud-geographic-crs",
    `cloud-geographic-crs: ${path} assumes metres, but EPSG:4326 coordinates are degrees — reproject the cloud to a projected CRS in the specialist software first; no silent conversion (D-281)`,
  );
}
