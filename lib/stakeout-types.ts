/**
 * Stakeout / as-built types — SURVEM-PS-15 P-02 (§4, decisions
 * D-179–D-194 approved 2026-12-15).
 *
 * Pure types only: no Dexie, no data layer, no store. The pure
 * matching/deviation engine lives in `lib/stakeout-engine.ts`;
 * the stored record `StakeoutRun` (§4) is defined here for the
 * application layer (P-03) to fill in; the Dexie table itself
 * lands in P-03 (schema v13).
 *
 * Conventions: one run compares ONE `design` dataset with ONE
 * `as-built` dataset of the same project (D-179), matched by
 * normalized code only (D-180). The run's primary scope field
 * is `datasetId` = the AS-BUILT dataset (declared §10.4: sync
 * scoping, fingerprint, QA D-190, export D-189 and the report
 * register D-188 all key on it, exactly like every other
 * dataset-scoped record); the design side rides in
 * `designDatasetId` / `designDatasetVersion`. Results are a
 * stored snapshot as computed (D-185, D-153 pattern): display
 * and report never recompute them.
 */
import type { ApprovalMark } from "./review-types";
import type { HeightKind } from "./types";

// ---------------------------------------------------------------------------
// Tolerances — D-183 (per-run parameters, D-58 pattern)
// ---------------------------------------------------------------------------

/** Declared default tolerances (D-183): a starting point the
 *  operator may edit per run, never a claimed standard. */
export const STAKEOUT_DEFAULT_TOLERANCES = {
  horizontalM: 0.025,
  verticalM: 0.02,
} as const;

/** Declared tolerance bounds: outside = named refusal. A
 *  tolerance above 100 m judges nothing (QA bounds pattern). */
export const STAKEOUT_TOLERANCE_MAX_M = 100;

export interface StakeoutTolerances {
  horizontalM: number;
  verticalM: number;
}

/** Matched-point cap per stored run (D-194): excess is a named
 *  refusal, never a silent truncation. */
export const STAKEOUT_MAX_MATCHED_POINTS = 50_000;

/** Declared bound per unmatched list (P-07 M3): the engine
 *  refuses by name above it at preview/save (never a silent
 *  truncation), the shape validator refuses a stored/cloud
 *  run above it, and migration 0008 CHECKs the same bound.
 *  Generous above the 50k working size, finite so a forged
 *  row cannot carry an unbounded payload. */
export const STAKEOUT_MAX_UNMATCHED_CODES = 200_000;

/** Declared dataset-version sanity bound (P-07 m1): a bound
 *  version above this is absurd poison, refused locally by
 *  the validator/converter; cloud-side the 0008 trigger
 *  refuses a version ahead of the dataset itself. */
export const STAKEOUT_MAX_DATASET_VERSION = 1_000_000;

/**
 * Timestamp sanity bounds (PS-14 P-07 B1 pattern, same values):
 * a run stamped before the floor or further into the future
 * than the declared clock-skew allowance is poison, never
 * evidence. The converter refuses it by name in both
 * directions and migration 0008 enforces the same bounds.
 */
export const STAKEOUT_TIMESTAMP_FLOOR_MS = Date.UTC(2020, 0, 1);
export const STAKEOUT_TIMESTAMP_SKEW_MS = 48 * 60 * 60 * 1000;

export function isSaneStakeoutTimestamp(
  epochMs: number,
  nowMs: number,
): boolean {
  return (
    Number.isFinite(epochMs) &&
    epochMs >= STAKEOUT_TIMESTAMP_FLOOR_MS &&
    epochMs <= nowMs + STAKEOUT_TIMESTAMP_SKEW_MS
  );
}

// ---------------------------------------------------------------------------
// Per-point result — D-182/D-183
// ---------------------------------------------------------------------------

/** Why ΔH is unavailable (D-182): declared, never a silent 0. */
export const STAKEOUT_DELTA_H_UNAVAILABLE_REASONS = [
  "design-height-missing",
  "asbuilt-height-missing",
  "both-heights-missing",
  "height-kind-mismatch",
] as const;
export type StakeoutDeltaHUnavailableReason =
  (typeof STAKEOUT_DELTA_H_UNAVAILABLE_REASONS)[number];

/** Per-point and overall verdicts (D-183). `no-matches` is the
 *  declared overall state when nothing matched: an empty
 *  comparison can never claim "within tolerance" (§10.4). */
export const STAKEOUT_POINT_VERDICTS = ["within", "outside"] as const;
export type StakeoutPointVerdict =
  (typeof STAKEOUT_POINT_VERDICTS)[number];
export const STAKEOUT_RUN_VERDICTS = [
  "within",
  "outside",
  "no-matches",
] as const;
export type StakeoutRunVerdict = (typeof STAKEOUT_RUN_VERDICTS)[number];

/**
 * One matched point's deviation: as-built minus design
 * (D-182). `code` is the design code as recorded, `asBuiltCode`
 * the as-built code as recorded (they match after D-07
 * normalization, spelling may differ). `deltaH` is null exactly
 * when `deltaHUnavailableReason` is set, and then the verdict
 * is horizontal-only and `horizontalOnly` marks it (D-182).
 */
export interface StakeoutPointResult {
  code: string;
  asBuiltCode: string;
  deltaE: number;
  deltaN: number;
  horizontalM: number;
  deltaH: number | null;
  deltaHUnavailableReason: StakeoutDeltaHUnavailableReason | null;
  /** Shared height kind when ΔH exists; null otherwise. */
  heightKind: HeightKind | null;
  verdict: StakeoutPointVerdict;
  horizontalOnly: boolean;
}

/** Run summary (§4): exact counts, never capped silently. */
export interface StakeoutSummary {
  designActiveCount: number;
  asBuiltActiveCount: number;
  matchedCount: number;
  unmatchedDesignCount: number;
  unmatchedAsBuiltCount: number;
  /** Archived points excluded from matching, declared (D-180). */
  archivedDesignCount: number;
  archivedAsBuiltCount: number;
  withinCount: number;
  outsideCount: number;
  /** Matched points judged horizontal-only (ΔH unavailable). */
  horizontalOnlyCount: number;
  maxHorizontalM: number | null;
  maxAbsDeltaH: number | null;
  verdict: StakeoutRunVerdict;
}

// ---------------------------------------------------------------------------
// Stored record — §4 (Dexie table `stakeoutRuns`, P-03)
// ---------------------------------------------------------------------------

/**
 * A stored comparison run (§4, D-185): immutable snapshot of
 * results bound to BOTH dataset versions at save time; a later
 * version move on either side marks it stale (derived at read,
 * never stored — D-170 pattern), history never edits and never
 * deletes. Creating it bumps neither dataset version (D-73
 * pattern). `designApproval` is the PS-14 approval mark of the
 * design dataset's version at run time (D-184): an unapproved
 * design proceeds, marked, in the run and its report.
 * `datasetVersion` is the AS-BUILT version (primary scope);
 * `designDatasetVersion` the design version.
 */
export interface StakeoutRun {
  id: string;
  projectId: string;
  /** As-built dataset id — primary scope (declared §10.4). */
  datasetId: string;
  /** As-built dataset version at run time. */
  datasetVersion: number;
  designDatasetId: string;
  designDatasetVersion: number;
  /** Shared declared CRS id both datasets carried (D-181). */
  crs: string;
  tolerances: StakeoutTolerances;
  designApproval: ApprovalMark;
  /** Matched results, largest horizontal deviation first. */
  results: StakeoutPointResult[];
  /** Active design codes with no as-built match (D-180). */
  unmatchedDesignCodes: string[];
  /** Active as-built codes with no design match (D-180). */
  unmatchedAsBuiltCodes: string[];
  summary: StakeoutSummary;
  createdBy: string;
  /** Epoch ms of the run. No `updatedAt` — never edited. */
  createdAt: number;
}

/** What the pure engine returns before identity is attached. */
export interface StakeoutComputation {
  crs: string;
  tolerances: StakeoutTolerances;
  designDatasetVersion: number;
  datasetVersion: number;
  results: StakeoutPointResult[];
  unmatchedDesignCodes: string[];
  unmatchedAsBuiltCodes: string[];
  summary: StakeoutSummary;
}

// ---------------------------------------------------------------------------
// Named refusals (§3.3: every refusal is named, never silent)
// ---------------------------------------------------------------------------

export const STAKEOUT_ERROR_CODES = [
  "stakeout-dataset-type",
  "stakeout-different-project",
  "stakeout-archived",
  "stakeout-crs-missing",
  "stakeout-crs-mismatch",
  "stakeout-tolerance-invalid",
  "stakeout-duplicate-code",
  "stakeout-cap-exceeded",
  "stakeout-input-invalid",
] as const;
export type StakeoutErrorCode = (typeof STAKEOUT_ERROR_CODES)[number];

export interface StakeoutRefusal {
  code: StakeoutErrorCode;
  message: string;
}

export type StakeoutEngineResult =
  | { ok: true; value: StakeoutComputation }
  | { ok: false; refusal: StakeoutRefusal };
