/**
 * Terrain / surface types — SURVEM-PS-16 P-02 (§4, decisions
 * D-195–D-211 approved 2026-12-15).
 *
 * Pure types only: no Dexie, no data layer, no store. The pure
 * engine (selection, triangulation, contours, query) lives in
 * `lib/surface-engine.ts` / `lib/surface-triangulation.ts` /
 * `lib/surface-contour.ts` / `lib/surface-query.ts`; the stored
 * record `SurfaceRecord` (§4) is defined here for the
 * application layer (P-03) to fill in; the Dexie table itself
 * lands in P-03 (schema v14).
 *
 * Conventions: one surface is built from ONE dataset of any
 * type (D-195), one user-chosen height kind (D-197, default
 * `unknown`), one declared projected CRS (D-198). The record
 * is an immutable snapshot (points as used + triangles +
 * excluded with reasons, D-203): contours and queries compute
 * from the snapshot, never from live points (D-153 pattern).
 * Contour interval is a per-generation parameter and is NOT
 * stored (D-201).
 */
import type { HeightKind } from "./types";

// ---------------------------------------------------------------------------
// Declared bounds (D-199/D-201/D-210)
// ---------------------------------------------------------------------------

/** Used-point cap per stored surface (D-210): excess is a
 *  named refusal, never a silent truncation. */
export const SURFACE_MAX_POINTS = 50_000;

/** Declared bound on the excluded list (stakeout P-07 M3
 *  pattern): finite so a forged row cannot carry an unbounded
 *  payload; the engine refuses by name above it. */
export const SURFACE_MAX_EXCLUDED = 200_000;

/** Duplicate-location tolerance (D-199): two usable points
 *  whose E and N both agree within this many metres are the
 *  same location; the first by normalized code order is kept,
 *  the rest are excluded and declared — never averaged. */
export const SURFACE_DUPLICATE_TOLERANCE_M = 1e-9;

/**
 * Scale-aware duplicate tolerance (review minor): the larger
 * of the absolute 1e-9 m and 1e-9 of the candidate extent.
 * Sub-micrometre separations inside a kilometre site are
 * below the predicates' declared resolution (relative
 * epsilon 1e-12); keeping them produced named refusals or an
 * epsilon blind spot. They are now excluded and declared as
 * duplicate-location (D-199), never silently merged into a
 * possibly-wrong Delaunay. Declared resolution limit: two
 * used points must be separated by more than this tolerance
 * in E or N; above it, the integrity check still refuses by
 * name rather than saving an invalid surface.
 */
export function surfaceDuplicateToleranceM(extentM: number): number {
  return Math.max(
    SURFACE_DUPLICATE_TOLERANCE_M,
    Math.abs(extentM) * 1e-9,
  );
}

/** Default contour interval, metres (D-201). */
export const SURFACE_DEFAULT_CONTOUR_INTERVAL_M = 1.0;

/** Declared contour interval choices (D-201); a custom
 *  positive value is also accepted per generation. */
export const SURFACE_CONTOUR_INTERVAL_CHOICES = [
  0.25, 0.5, 1, 2, 5,
] as const;

/** Major (index) contour every Nth line (D-201). */
export const SURFACE_MAJOR_CONTOUR_EVERY = 5;

/** Declared contour-level cap per generation: an interval so
 *  fine it would draw more levels than this is a named
 *  refusal, never a frozen tab (D-210 spirit). */
export const SURFACE_MAX_CONTOUR_LEVELS = 10_000;

/** Declared map draw cap (D-211): contour/triangle segments
 *  drawn over the PS-08 map; the hidden remainder is counted
 *  and declared, never silently dropped. */
export const SURFACE_MAP_DRAW_SEGMENT_CAP = 20_000;

/** Declared dataset-version sanity bound (stakeout pattern). */
export const SURFACE_MAX_DATASET_VERSION = 1_000_000;

/**
 * Timestamp sanity bounds (PS-14 B1 pattern, same values): a
 * surface stamped before the floor or further into the future
 * than the declared clock-skew allowance is poison, never
 * evidence. The converter refuses it by name in both
 * directions and migration 0009 enforces the same bounds.
 */
export const SURFACE_TIMESTAMP_FLOOR_MS = Date.UTC(2020, 0, 1);
export const SURFACE_TIMESTAMP_SKEW_MS = 48 * 60 * 60 * 1000;

export function isSaneSurfaceTimestamp(
  epochMs: number,
  nowMs: number,
): boolean {
  return (
    Number.isFinite(epochMs) &&
    epochMs >= SURFACE_TIMESTAMP_FLOOR_MS &&
    epochMs <= nowMs + SURFACE_TIMESTAMP_SKEW_MS
  );
}

// ---------------------------------------------------------------------------
// Snapshot pieces — §4
// ---------------------------------------------------------------------------

/** One point as used by the surface (code/E/N/Z snapshot). */
export interface SurfacePoint {
  code: string;
  easting: number;
  northing: number;
  elevation: number;
}

/** One TIN triangle: indices into `points`, counter-clockwise
 *  in plan (E right, N up), rotated so the smallest index is
 *  first; the stored list is sorted lexicographically, so the
 *  same inputs produce byte-identical triangles (D-196). */
export type SurfaceTriangle = readonly [number, number, number];

/** Why a dataset point did not enter the surface (D-197/D-199),
 *  declared per point, never silent. Precedence when several
 *  apply: archived, then no-elevation, then height-kind
 *  mismatch, then duplicate location (declared §10.4). */
export const SURFACE_EXCLUSION_REASONS = [
  "archived",
  "no-elevation",
  "height-kind-mismatch",
  "duplicate-location",
] as const;
export type SurfaceExclusionReason =
  (typeof SURFACE_EXCLUSION_REASONS)[number];

export interface SurfaceExcludedPoint {
  code: string;
  reason: SurfaceExclusionReason;
}

/** Build parameters recorded with the surface (§4). The
 *  height kind rides top-level on the record; the contour
 *  interval is per generation and never stored (D-201). */
export interface SurfaceParameters {
  /** Optional max edge length (D-200): triangles with a longer
   *  edge are removed and counted; null = no limit (default).
   *  A mitigation for convex-hull bridging, never a boundary. */
  maxEdgeLengthM: number | null;
}

/** Surface summary (§4): exact counts and areas, never capped
 *  silently. Areas are over the stored (post-filter) triangles:
 *  `planAreaM2` is the horizontal projection, `surfaceAreaM2`
 *  the true 3D area. With no max-edge filter the plan area is
 *  the convex hull area — the declared v1 boundary (D-200). */
export interface SurfaceSummary {
  inputCount: number;
  usedCount: number;
  excludedCount: number;
  excludedByReason: Record<SurfaceExclusionReason, number>;
  triangleCount: number;
  /** Triangles removed by the max-edge filter (D-200). */
  removedByMaxEdgeCount: number;
  /** Boundary vertices of the stored triangle set. */
  hullPointCount: number;
  minElevation: number;
  maxElevation: number;
  planAreaM2: number;
  surfaceAreaM2: number;
}

// ---------------------------------------------------------------------------
// Stored record — §4 (Dexie table `surfaces`, P-03)
// ---------------------------------------------------------------------------

/**
 * A stored surface (D-203): immutable snapshot bound to the
 * dataset version at save time; a later version move marks it
 * stale (derived at read, never stored — D-170 pattern),
 * history never edits and never deletes. Creating it bumps no
 * dataset version (D-73 pattern). `points` are in normalized
 * code order (the deterministic build order, D-196/D-199);
 * `excluded` is in the same order.
 */
export interface SurfaceRecord {
  id: string;
  projectId: string;
  datasetId: string;
  /** Dataset version at build time. */
  datasetVersion: number;
  /** Declared projected CRS id (D-198). */
  crs: string;
  /** The one height kind every used point carries (D-197). */
  heightKind: HeightKind;
  parameters: SurfaceParameters;
  points: SurfacePoint[];
  triangles: SurfaceTriangle[];
  excluded: SurfaceExcludedPoint[];
  summary: SurfaceSummary;
  createdBy: string;
  /** Epoch ms of the build. No `updatedAt` — never edited. */
  createdAt: number;
}

/** What the pure engine returns before identity is attached. */
export interface SurfaceComputation {
  crs: string;
  heightKind: HeightKind;
  parameters: SurfaceParameters;
  datasetVersion: number;
  points: SurfacePoint[];
  triangles: SurfaceTriangle[];
  excluded: SurfaceExcludedPoint[];
  summary: SurfaceSummary;
}

// ---------------------------------------------------------------------------
// Named refusals (§3.3: every refusal is named, never silent)
// ---------------------------------------------------------------------------

export const SURFACE_ERROR_CODES = [
  "surface-archived",
  "surface-crs-missing",
  "surface-crs-geographic",
  "surface-height-kind-invalid",
  "surface-max-edge-invalid",
  "surface-too-few-points",
  "surface-collinear",
  "surface-cap-exceeded",
  "surface-triangulation-failed",
  "surface-contour-interval-invalid",
  "surface-input-invalid",
] as const;
export type SurfaceErrorCode = (typeof SURFACE_ERROR_CODES)[number];

export interface SurfaceRefusal {
  code: SurfaceErrorCode;
  message: string;
}

export type SurfaceEngineResult =
  | { ok: true; value: SurfaceComputation }
  | { ok: false; refusal: SurfaceRefusal };

export function surfaceRefusal(
  code: SurfaceErrorCode,
  message: string,
): SurfaceEngineResult {
  return { ok: false, refusal: { code, message } };
}
