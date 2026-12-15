/**
 * QA/QC types — SURVEM-PS-06 P-02 (§4, decisions D-51–D-64 approved
 * 2026-12-13).
 *
 * Pure types only: no Dexie, no data layer, no store. The pure checks
 * in `lib/qa-checks.ts` take read records + parameters and return
 * issues + verdict — they never see a `projectId` or `datasetId`
 * (§6.3). The stored records `QaRun` / `QaIssue` (§4.2/§4.3) are
 * defined here for the application layer (`runQaQc` / `saveQaRun` /
 * `resolveQaIssue`, P-03) to fill in; the Dexie tables themselves
 * land in P-03 (schema v7).
 *
 * Conventions (D-29 pattern, §5.4): all measured values are full
 * IEEE-754 double precision — rounding is display-only. The engine
 * is deterministic: same data + same dataset version + same
 * parameters = same issues and same verdict, bit-for-bit, in the
 * same order (§4.1). Invalid parameters throw a named `QaError`
 * before any check runs (§5.3) — never a silent correction.
 */
import {
  LEVELING_TOLERANCE_MM_PER_SQRT_KM,
  LEVELING_TOLERANCE_MM_PER_SQRT_SETUP,
  type LevelingRun,
} from "./leveling-types";
import type { Observation, SurveyPoint } from "./types";
import type { StakeoutRun } from "./stakeout-types";
import type { SurfaceRecord } from "./surface-types";
import type { VolumeRecord } from "./volume-types";
import type { FieldCheckRecord, FieldNoteRecord } from "./field-types";
import type { TaskStatus } from "./task-types";
import type { DatasetType } from "./types";
import type { TraverseRun } from "./traverse-types";

// ---------------------------------------------------------------------------
// Check catalogue — §5.2 (D-51), closed enum
// ---------------------------------------------------------------------------

/**
 * The check catalogue, in order (§5.2): the nine MVP checks
 * (D-51) plus `leveling-closure` appended at the end by PS-12
 * (D-147) and `asbuilt-deviation` appended by PS-15 (D-190) —
 * appended, never inserted, so stored 9/10-check runs keep
 * their historical order and stay readable (AC-10). Issue
 * ordering follows this order first (§4.1). Extension is by
 * spec revision only (D-02 pattern).
 */
export const QA_CHECK_IDS = [
  "coordinate-range",
  "attribute-completeness",
  "duplicate-proximity",
  "z-outlier",
  "height-kind-mix",
  "traverse-closure",
  "accuracy-verdict",
  "unit-crs",
  "observation-consistency",
  "leveling-closure",
  "asbuilt-deviation",
  // PS-16 D-206: latest-surface coverage, appended.
  "surface-coverage",
  // PS-17 D-223: latest-volume consistency, appended.
  "volume-consistency",
  // PS-18 D-242: field handoff, appended.
  "field-handoff",
] as const;
export type QaCheckId = (typeof QA_CHECK_IDS)[number];

/** Issue severity (D-53): exceedance / suspicion / documentation. */
export const QA_SEVERITIES = ["error", "warning", "info"] as const;
export type QaSeverity = (typeof QA_SEVERITIES)[number];

/** Run verdict (D-53): aggregation of check statuses (§5.2). */
export const QA_VERDICTS = ["pass", "pass-with-warnings", "fail"] as const;
export type QaVerdict = (typeof QA_VERDICTS)[number];

/**
 * Per-check status (D-53). `skipped` always carries a declared
 * reason — a check that did not run is never counted as passed
 * (invariant 6, FR-09).
 */
export const QA_CHECK_STATUSES = ["pass", "warning", "fail", "skipped"] as const;
export type QaCheckStatus = (typeof QA_CHECK_STATUSES)[number];

/** Issue resolution lifecycle (D-59). Content never edits; status moves. */
export const QA_ISSUE_STATUSES = ["open", "acknowledged", "resolved"] as const;
export type QaIssueStatus = (typeof QA_ISSUE_STATUSES)[number];

/** What an issue points at (§4.3). */
export const QA_AFFECTED_KINDS = [
  "point",
  "observation",
  "traverseRun",
  "levelingRun",
  "stakeoutRun",
  "surface",
  "volume",
  "task",
  "fieldCheck",
  "fieldNote",
  "dataset",
] as const;
export type QaAffectedKind = (typeof QA_AFFECTED_KINDS)[number];

/**
 * One affected record (§4.3). `code` is copied at compute time so
 * the issue stays readable if the record is archived later; for a
 * traverse run it carries the run name. Dataset-level issues carry
 * neither id nor code — the run context names the dataset.
 */
export interface QaAffectedRecord {
  kind: QaAffectedKind;
  id?: string;
  code?: string;
}

/**
 * Measured values on an issue (§4.3): the value measured AND the
 * limit it was measured against — a verdict without both numbers
 * is not auditable. JSON-safe by construction: an unbounded
 * modified z-score (MAD = 0, §5.2) is recorded as
 * `modifiedZScore: null` + `madZero: true`, never `Infinity`,
 * because the issue is stored (D-52).
 */
export type QaMeasuredValue =
  | number
  | string
  | boolean
  | null
  | readonly string[];
export type QaMeasured = Record<string, QaMeasuredValue>;

// ---------------------------------------------------------------------------
// Parameters — §4.4 (D-58): per-run, recorded in the run context
// ---------------------------------------------------------------------------

/**
 * Check parameters for one run (§4.4). Every limit, radius, and
 * threshold the verdict was judged against — a verdict without its
 * parameters is not auditable (§4.1). Defaults are PS-06
 * interpretations (the pack gives no numbers); the closure defaults
 * are inherited from D-43.
 */
export interface QaParameters {
  /** Checks to run; a disabled check reports `skipped` with reason. */
  enabledChecks: QaCheckId[];
  /** Duplicate-proximity radius, metres (D-54). Default 0.05. */
  proximityRadiusM: number;
  /** Modified z-score threshold for z-outlier (D-55). Default 3.5. */
  zOutlierThreshold: number;
  /** Minimum elevations per heightKind group before judging (D-55). Default 8. */
  zOutlierMinSample: number;
  /** Combined horizontal sigma limit, metres (D-56). Default 0.05. */
  accuracyHorizontalLimitM: number;
  /** sigmaH limit, metres (D-56). Default 0.10. */
  accuracyVerticalLimitM: number;
  /** Angular closure tolerance, arc-seconds per √n (D-57, from D-43). Default 30. */
  closureAngularArcsecPerSqrtN: number;
  /** Linear closure tolerance as a ratio denominator: 1:N (D-57). Default 5000. */
  closureLinearRatio: number;
  /**
   * Leveling closure tolerance with distances, mm × √K, K in km
   * (PS-12 D-140/D-147). Default 12.
   */
  levelingToleranceMmPerSqrtKm: number;
  /**
   * Leveling closure tolerance without distances, mm × √n
   * setups (PS-12 D-140/D-147). Default 6.
   */
  levelingToleranceMmPerSqrtSetup: number;
}

/** Default parameters (§4.4) — every check enabled. */
export const DEFAULT_QA_PARAMETERS: QaParameters = {
  enabledChecks: [...QA_CHECK_IDS],
  proximityRadiusM: 0.05,
  zOutlierThreshold: 3.5,
  zOutlierMinSample: 8,
  accuracyHorizontalLimitM: 0.05,
  accuracyVerticalLimitM: 0.1,
  closureAngularArcsecPerSqrtN: 30,
  closureLinearRatio: 5000,
  levelingToleranceMmPerSqrtKm: LEVELING_TOLERANCE_MM_PER_SQRT_KM,
  levelingToleranceMmPerSqrtSetup: LEVELING_TOLERANCE_MM_PER_SQRT_SETUP,
};

/**
 * Declared parameter bounds (§4.4, §5.3): a parameter outside its
 * bounds is rejected with a named error before any check runs.
 * The spec declares bounds exist ("حدود معلَنة عند الإدخال") and
 * names three violations (radius ≤ 0 or above cap, negative limit,
 * min sample < 3); the cap values themselves are PS-06
 * interpretations, generous but finite — a duplicate radius above
 * 100 m or a sigma limit above the 100 m recording guard (§4.1 of
 * PS-02) judges nothing.
 */
export const QA_PARAMETER_BOUNDS = {
  proximityRadiusM: { minExclusive: 0, max: 100 },
  zOutlierThreshold: { minExclusive: 0, max: 100 },
  zOutlierMinSample: { min: 3, max: 100_000 },
  accuracyHorizontalLimitM: { minExclusive: 0, max: 100 },
  accuracyVerticalLimitM: { minExclusive: 0, max: 100 },
  closureAngularArcsecPerSqrtN: { minExclusive: 0, max: 3600 },
  closureLinearRatio: { min: 1, max: 10_000_000 },
  // PS-12 D-147: mm coefficients; a limit above 1,000 mm√K
  // (a metre per root-kilometre) judges nothing.
  levelingToleranceMmPerSqrtKm: { minExclusive: 0, max: 1000 },
  levelingToleranceMmPerSqrtSetup: { minExclusive: 0, max: 1000 },
} as const;

/**
 * Stored-issue cap per check per run (FR-07, D-52 — PS-03
 * `rowErrors` precedent). Counts are always exact; only storage
 * is capped, and the cap is declared in the run summary.
 */
export const QA_ISSUE_STORAGE_CAP_PER_CHECK = 500;

/**
 * Affected-record display cap on one proximity-cluster issue
 * (§4.3: cluster list capped, total count in `measured`). The cap
 * value is a PS-06 interpretation; `measured.memberCount` is exact.
 */
export const QA_CLUSTER_AFFECTED_CAP = 50;

// ---------------------------------------------------------------------------
// Pure evaluation input / output — §5.2, §6.3
// ---------------------------------------------------------------------------

/**
 * What the pure checks examine: one dataset's records, read by the
 * application layer (P-03). Scope per D-64: active points and
 * observations only (archived records are out of the check scope —
 * archiving is what removes them from the deliverable), ALL
 * traverse runs (each is an independent historical verdict, D-57)
 * and ALL leveling runs (same historical rule, PS-12 D-147).
 * Archived counts ride along for the `examined` context (D-64),
 * and archived point ids so observation-consistency can tell
 * "points at an archived point" from "points at nothing" (§5.2)
 * without the pure layer reading a database.
 *
 * Contract: `points` / `observations` are the ACTIVE records. The
 * checks trust it — filtering is the reader's job (§6.3).
 */
export interface QaDatasetSnapshot {
  /** Dataset CRS id at compute time; null when undeclared (D-63). */
  datasetCrs: string | null;
  /** Active points (D-64). */
  points: readonly SurveyPoint[];
  /** Active observations (D-64). */
  observations: readonly Observation[];
  /** All traverse runs in the dataset (D-57). */
  traverseRuns: readonly TraverseRun[];
  /** All leveling runs in the dataset (PS-12 D-147). */
  levelingRuns: readonly LevelingRun[];
  /** Dataset type (PS-15 D-190). Absent on pre-PS-15 snapshot
   *  constructors — the asbuilt-deviation check then skips
   *  declared, never guesses. */
  datasetType?: DatasetType;
  /** Current dataset version, for stakeout staleness (D-190). */
  datasetVersion?: number;
  /** Latest stakeout run for this as-built dataset (PS-15
   *  D-190); null/absent = none stored. */
  latestStakeoutRun?: StakeoutRun | null;
  /** Current version of the latest run's design dataset
   *  (PS-15 P-07 m5), for the design-side stale note; null/
   *  absent when there is no run or the design dataset is
   *  not readable in the snapshot. */
  stakeoutDesignDatasetVersion?: number | null;
  /** Latest surface for this dataset (PS-16 D-206);
   *  null/absent = none stored. */
  latestSurface?: SurfaceRecord | null;
  /** Latest volume touching this dataset, either side
   *  (PS-17 D-223); null/absent = none stored. */
  latestVolume?: VolumeRecord | null;
  /** Current version of the latest volume's base dataset
   *  (D-223 stale judgement); null/absent when unreadable. */
  volumeBaseDatasetVersion?: number | null;
  /** Current version of the comparison dataset (D-223). */
  volumeComparisonDatasetVersion?: number | null;
  /** Field handoff state for this dataset (PS-18 D-242);
   *  null/absent = not judged (pre-PS-18 constructors). */
  fieldHandoff?: QaFieldHandoffSnapshot | null;
  /** Ids of archived points — for observation-consistency (§5.2). */
  archivedPointIds: readonly string[];
  /** Archived counts for the examined context (D-64). */
  archivedCounts: { points: number; observations: number };
}

/**
 * An issue as the pure layer produces it: everything except the
 * storage identity (`id`, `runId`, `datasetId`, `createdAt`) and
 * the resolution lifecycle, which the application layer fills in
 * when saving (P-03). Content is immutable from here on (D-59).
 */
/** One task linked to the judged dataset (PS-18 D-242). */
export interface QaFieldTask {
  taskId: string;
  title: string;
  status: TaskStatus;
  assigneeId: string | null;
  checkCount: number;
  capturedPointCount: number;
}

export interface QaFieldHandoffSnapshot {
  tasks: readonly QaFieldTask[];
  checks: readonly FieldCheckRecord[];
  notes: readonly { note: FieldNoteRecord; resolves: boolean }[];
}

export interface QaIssueDraft {
  checkId: QaCheckId;
  severity: QaSeverity;
  affected: QaAffectedRecord[];
  measured: QaMeasured;
}

/**
 * Per-check summary (§4.2 `checkResults`). `issueCount` is the
 * exact total; `storedIssueCount` is what storage will keep under
 * the FR-07 cap — computed here, deterministically, so recompute
 * from a saved run reproduces the summary exactly (AC-02).
 * `skipReason` is present iff status is `skipped`; `notes` carries
 * declared partial-skip reasons (e.g. one heightKind group below
 * the minimum sample while another was judged, D-55) so a partial
 * skip is never silent either.
 */
export interface QaCheckResult {
  checkId: QaCheckId;
  status: QaCheckStatus;
  skipReason?: string;
  notes?: string[];
  issueCount: number;
  storedIssueCount: number;
}

/**
 * What was examined (§4.1): so "zero issues" is interpretable —
 * examined what, exactly. Archived counts included per D-64.
 */
export interface QaExamined {
  points: number;
  observations: number;
  traverseRuns: number;
  /**
   * Leveling runs examined (PS-12 D-147). Absent on stored
   * pre-PS-12 runs — they never examined any (AC-10); readers
   * treat absence as not-examined, never as a fabricated count
   * in the stored record itself.
   */
  levelingRuns: number;
  /**
   * Stakeout runs examined (PS-15 D-190): 1 when a latest run
   * was judged, 0 otherwise. Absent on stored pre-PS-15 runs —
   * readers treat absence as not-examined (AC-10 pattern).
   */
  stakeoutRuns: number;
  /**
   * Surfaces examined (PS-16 D-206): 1 when a latest surface
   * was judged, 0 otherwise. Absent on stored pre-PS-16 runs
   * — readers treat absence as not-examined (AC-10 pattern).
   */
  surfaces: number;
  /**
   * Volumes examined (PS-17 D-223): 1 when a latest volume
   * was judged, 0 otherwise. Absent on stored pre-PS-17
   * runs — readers treat absence as not-examined (AC-10
   * pattern).
   */
  volumes: number;
  /** Field tasks examined (PS-18 D-242). Absent on stored
   *  pre-PS-18 runs — readers treat absence as not-examined. */
  fieldTasks?: number;
  archivedPoints: number;
  archivedObservations: number;
}

/**
 * One check's outcome inside the pure layer: status + declared skip
 * reason/notes + ALL its issues (uncapped — the FR-07 storage cap
 * is applied by the application layer when saving, P-03). The
 * orchestrator folds outcomes into `QaCheckResult` summaries.
 */
export interface QaCheckOutcome {
  status: QaCheckStatus;
  skipReason?: string;
  notes?: string[];
  issues: QaIssueDraft[];
}

/**
 * Output of the pure evaluation (`runQaChecks`, P-02). The
 * application layer (P-03) wraps this with run identity/context
 * (datasetId, datasetVersion, name, createdBy) into a `QaRun` and
 * persists the first `storedIssueCount` issues of each check, in
 * this deterministic order.
 */
export interface QaEvaluation {
  /** Parameters as used, normalized (enabledChecks in catalogue order). */
  parameters: QaParameters;
  examined: QaExamined;
  /** One entry per catalogue check, in catalogue order. */
  checkResults: QaCheckResult[];
  verdict: QaVerdict;
  /** Exact totals by severity, even when storage is capped (FR-07). */
  issueCounts: { error: number; warning: number; info: number };
  /** All issues, ordered: check, then severity, then affected identity (§4.1). */
  issues: QaIssueDraft[];
}

// ---------------------------------------------------------------------------
// Stored records — §4.2 + §4.3 (Dexie tables `qaRuns`/`qaIssues`, P-03)
// ---------------------------------------------------------------------------

/**
 * A stored QA run (§4.1 context + §4.2 fields). Creating the record
 * does not bump the dataset version (D-61) and never edits data
 * (FR-12). The record itself never edits after saving — what moves
 * is its issues' resolution status (§4.3). No delete: a wrong
 * verdict is corrected by a new run, the old one stays as history
 * on its dataset version.
 */
export interface QaRun {
  /** Record id — issues reference it via `runId` (§4.3). */
  id: string;
  datasetId: string;
  /** Run name, 1–64 chars, unique within the dataset (PS-05 §4.2 pattern). */
  name: string;
  /** Dataset version at compute time (§4.1, D-61). */
  datasetVersion: number;
  /** Dataset CRS id at compute time; null when undeclared (D-63). */
  crs: string | null;
  /** Units are part of the result, not an implicit assumption. */
  units: { distance: "metres" };
  /** Parameters exactly as used (§4.4). */
  parameters: QaParameters;
  examined: QaExamined;
  checkResults: QaCheckResult[];
  verdict: QaVerdict;
  issueCounts: { error: number; warning: number; info: number };
  createdBy: string;
  createdAt: number;
  /** Epoch ms of the computation (§4.1). */
  computedAt: number;
}

/**
 * A stored QA issue (§4.3) — "QA/QC Result / Issue" in Engineering
 * Truth §2: check outcome with severity, status, affected records,
 * and resolution lifecycle. Content (check/severity/affected/
 * measured) never edits; only `status` and the resolution fields
 * move (D-59). Fixing the data does not edit the issue — it makes
 * the next run not produce it.
 */
export interface QaIssue {
  id: string;
  /** The run that produced it. */
  runId: string;
  /** Denormalized from the run so scope filtering needs no join (§4.3). */
  datasetId: string;
  checkId: QaCheckId;
  severity: QaSeverity;
  status: QaIssueStatus;
  affected: QaAffectedRecord[];
  measured: QaMeasured;
  /** Resolution/acknowledgement note (D-59). */
  resolutionNote?: string;
  /** Who last moved the status, and when (D-59). */
  resolvedBy?: string;
  resolvedAt?: number;
  /** = run save time. */
  createdAt: number;
}

// ---------------------------------------------------------------------------
// Named errors (§5.3, §6.3) — pure-layer subset
// ---------------------------------------------------------------------------

/**
 * Named pure-layer errors. The only pure failure is an invalid
 * parameter (§5.3: `invalid QA parameter`), thrown before any
 * check runs — there is no partial evaluation. Degenerate DATA is
 * never an error: it is issues and declared skips (D-63). The
 * application layer converts `QaError` to a `Result` error (P-03).
 */
export const QA_ERROR_CODES = ["invalid-qa-parameter"] as const;
export type QaErrorCode = (typeof QA_ERROR_CODES)[number];

export class QaError extends Error {
  readonly code: QaErrorCode;

  constructor(code: QaErrorCode, message: string) {
    super(message);
    this.name = "QaError";
    this.code = code;
  }
}
