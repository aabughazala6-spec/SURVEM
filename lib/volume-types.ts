/**
 * Volume types — SURVEM-PS-17 P-02 (§4, decisions
 * D-212–D-228 approved 2026-12-15).
 *
 * Pure types only: no Dexie, no data layer, no store. The
 * pure engine (exact TIN prism overlay) lives in
 * `lib/volume-engine.ts`; the stored record `VolumeRecord`
 * (§4) is defined here for the application layer (P-03);
 * the Dexie table itself lands in P-03 (schema v15).
 *
 * Conventions: one volume is computed from TWO saved
 * surfaces of the same project with declared roles
 * (base/comparison, D-212) or from one saved surface and a
 * horizontal datum level (D-213). The boundary is the
 * intersection of the two convex hulls, with the areas
 * outside it declared (D-214); the datum method's boundary
 * is the surface hull itself. Sign convention (D-216):
 * comparison above base = fill, below = cut,
 * net = fill − cut; datum: above the level = fill
 * (stockpile), below = cut. No swell/shrink factor: the
 * quantity is in-situ geometric (D-218), declared in the
 * report. Purpose is documentary only (D-217).
 */
import type { ApprovalMark } from "./review-types";
import type { HeightKind } from "./types";

// ---------------------------------------------------------------------------
// Declared bounds (D-227)
// ---------------------------------------------------------------------------

/**
 * Overlay fragment cap (D-227): the exact overlay of two
 * 50k-point surfaces legitimately produces on the order of
 * a few hundred thousand fragments; past this declared cap
 * the computation is a named refusal, never a silent
 * truncation or a frozen tab.
 */
export const VOLUME_MAX_FRAGMENTS = 2_000_000;

/**
 * Overlay candidate-work caps (PS-17 review M2): the
 * fragment cap alone does not bound the work to FIND the
 * fragments — two fan triangulations (10k long triangles
 * per side, every bounding box spanning the extent) make
 * ~100M candidate pairs while producing few fragments, a
 * multi-second freeze instead of a named refusal. The
 * grid build and the candidate scan are therefore bounded
 * by declared caps of their own: exceeding either is the
 * named `volume-candidate-cap-exceeded` refusal, never a
 * silent truncation. The uniform 50k x 50k bench surface
 * pair uses roughly an order of magnitude less than both
 * caps (uniform 50k x 50k measured: 664k grid entries,
 * 16.3M work units; PS-17 review-fix run, spec §10.4).
 */
export const VOLUME_MAX_GRID_ENTRIES = 4_000_000;
/**
 * Candidate-scan work budget in declared units: examining
 * one candidate pair costs 1 unit, a bounding-box overlap
 * (which runs the Sutherland-Hodgman clip) costs 15 more.
 * A plain pair count would let millions of clips through
 * under the cap; the weighted budget bounds the actual
 * overlay work the fragment cap cannot see.
 */
export const VOLUME_MAX_OVERLAY_WORK = 40_000_000;

/** Declared dataset-version sanity bound (surface pattern). */
export const VOLUME_MAX_DATASET_VERSION = 1_000_000;

/**
 * Timestamp sanity bounds (PS-14 B1 pattern, same values):
 * a volume stamped before the floor or further into the
 * future than the declared clock-skew allowance is poison,
 * never evidence. The converter refuses it by name in both
 * directions and migration 0010 enforces the same bounds.
 */
export const VOLUME_TIMESTAMP_FLOOR_MS = Date.UTC(2020, 0, 1);
export const VOLUME_TIMESTAMP_SKEW_MS = 48 * 60 * 60 * 1000;

export function isSaneVolumeTimestamp(
  epochMs: number,
  nowMs: number,
): boolean {
  return (
    Number.isFinite(epochMs) &&
    epochMs >= VOLUME_TIMESTAMP_FLOOR_MS &&
    epochMs <= nowMs + VOLUME_TIMESTAMP_SKEW_MS
  );
}

// ---------------------------------------------------------------------------
// Method / purpose — closed enums (D-212/D-213/D-217)
// ---------------------------------------------------------------------------

export const VOLUME_METHODS = ["two-surface", "datum-plane"] as const;
export type VolumeMethod = (typeof VOLUME_METHODS)[number];

/** Declared purpose (D-217): documentary, never changes the
 *  computation. Extension is by spec revision only. */
export const VOLUME_PURPOSES = [
  "cut-fill",
  "stockpile",
  "progress",
] as const;
export type VolumePurpose = (typeof VOLUME_PURPOSES)[number];

// ---------------------------------------------------------------------------
// Results — §4 (full precision; display rounds, D-216)
// ---------------------------------------------------------------------------

export interface VolumeResults {
  /** Comparison below base (or surface below datum), m³ ≥ 0. */
  cutM3: number;
  /** Comparison above base (or surface above datum), m³ ≥ 0. */
  fillM3: number;
  /** fill − cut, signed always (D-216). */
  netM3: number;
  /** Hull-intersection area the quantity covers, m². */
  intersectionAreaM2: number;
  /** Base surface plan (hull) area, m² (D-214). */
  baseHullAreaM2: number;
  /** Comparison plan (hull) area, m²; null for datum-plane. */
  comparisonHullAreaM2: number | null;
  /** Base hull area outside the intersection, m² (D-214). */
  outsideBaseAreaM2: number;
  /** Comparison hull area outside the intersection, m²;
   *  null for datum-plane. */
  outsideComparisonAreaM2: number | null;
  /** Overlay fragments integrated (D-227 declared count). */
  fragmentCount: number;
}

// ---------------------------------------------------------------------------
// Stored record — §4 (Dexie table `volumes`, P-03)
// ---------------------------------------------------------------------------

/**
 * A stored volume (D-220): immutable, bound to its two
 * surfaces and their dataset versions; a later version move
 * on either dataset marks it stale (derived at read, never
 * stored — D-170 pattern), history never edits and never
 * deletes. Creating it bumps no dataset version (D-73
 * pattern). `datasetId` is the BASE surface's dataset (the
 * primary scope, stakeout pattern); the comparison surface
 * may live in another dataset of the same project, and two
 * surfaces of the same dataset at different versions are
 * allowed (progress, D-212). Approval marks (D-219) are
 * the PS-14 marks of each surface's dataset version at
 * compute time; `comparisonApproval` is null exactly for
 * the datum-plane method. `unknownHeightBasis` declares
 * the D-215 unknown×unknown basis on the record itself.
 */
export interface VolumeRecord {
  id: string;
  projectId: string;
  /** Base surface's dataset (primary scope). */
  datasetId: string;
  method: VolumeMethod;
  purpose: VolumePurpose;
  baseSurfaceId: string;
  baseDatasetId: string;
  baseDatasetVersion: number;
  comparisonSurfaceId: string | null;
  comparisonDatasetId: string | null;
  comparisonDatasetVersion: number | null;
  /** Horizontal datum level, metres; datum-plane only. */
  datumLevelM: number | null;
  crs: string;
  heightKind: HeightKind;
  /** True when heightKind is unknown (D-215 declared mark). */
  unknownHeightBasis: boolean;
  baseApproval: ApprovalMark;
  comparisonApproval: ApprovalMark | null;
  results: VolumeResults;
  createdBy: string;
  /** Epoch ms of the computation. No `updatedAt` — never edited. */
  createdAt: number;
}

/** What the pure engine returns before identity is attached. */
export interface VolumeComputation {
  method: VolumeMethod;
  purpose: VolumePurpose;
  crs: string;
  heightKind: HeightKind;
  unknownHeightBasis: boolean;
  datumLevelM: number | null;
  results: VolumeResults;
}

// ---------------------------------------------------------------------------
// Named refusals (§3.3: every refusal is named, never silent)
// ---------------------------------------------------------------------------

export const VOLUME_ERROR_CODES = [
  "volume-archived",
  "volume-same-surface",
  "volume-project-mismatch",
  "volume-crs-mismatch",
  "volume-height-kind-mismatch",
  "volume-datum-invalid",
  "volume-purpose-invalid",
  "volume-no-overlap",
  "volume-fragment-cap-exceeded",
  "volume-candidate-cap-exceeded",
  "volume-input-invalid",
  "volume-computation-failed",
] as const;
export type VolumeErrorCode = (typeof VOLUME_ERROR_CODES)[number];

export interface VolumeRefusal {
  code: VolumeErrorCode;
  message: string;
}

export type VolumeEngineResult =
  | { ok: true; value: VolumeComputation }
  | { ok: false; refusal: VolumeRefusal };

export function volumeRefusal(
  code: VolumeErrorCode,
  message: string,
): VolumeEngineResult {
  return { ok: false, refusal: { code, message } };
}
