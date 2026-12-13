/**
 * QA/QC application layer — SURVEM-PS-06 P-03 (§6.3).
 *
 * `runQaQc` builds the pure layer's snapshot from one dataset
 * (active points/observations, ALL traverse runs, archived ids and
 * counts — D-64) and runs the P-02 checks — read-only: no writes,
 * no version bump (D-61). `saveQaRun` (re-exported below) persists
 * a computed run + its issues in the `qaRuns`/`qaIssues` tables
 * (Dexie v7) in ONE atomic transaction; it lives in
 * `lib/qa-save.ts` with the run-record reads. `resolveQaIssue`
 * moves one issue's resolution status (D-59); it lives in
 * `lib/qa-issues.ts` with the issue reads. The split follows the
 * traverse-runs/traverse-save/traverse-apply pattern (500-line
 * rule).
 *
 * Gates (§6.5, D-60): evaluation and reads are any assigned member;
 * saving a run and resolving an issue are admin/engineer. The
 * named QA rows (`runQaQc` / `saveQaRun` / `resolveQaIssue` /
 * `viewQaRun`) land in P-05 — until then this layer reuses the
 * existing rows with the same role sets (`viewPoint` for
 * evaluate/list/get, `createPoint` for save/resolve), exactly the
 * PS-05 P-03 pattern. A non-member gets exactly the dataset
 * not-found error (AC-07). An archived dataset/project freezes
 * saves and resolutions (F-03/F-08) but NOT evaluation — the
 * freeze gates writes, not reads (§5.1 invariant 4).
 *
 * QA/QC never edits data (FR-12): the only writes are run records,
 * issue records, and issue resolution fields — and none of them
 * bumps the dataset version (D-61). The run records the dataset
 * version it was computed on; staleness is displayed, not hidden.
 */

import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import { resolveActingUserId } from "./permissions";
import { runQaChecks } from "./qa-checks";
import {
  QaError,
  type QaDatasetSnapshot,
  type QaIssue,
  type QaIssueDraft,
  type QaIssueStatus,
  type QaParameters,
  type QaRun,
  type QaSeverity,
} from "./qa-types";
import { withStorageErrors } from "./storage-errors";
import { now } from "./time";
import type { ValidationResult } from "./validation";

// Input / output types
// ---------------------------------------------------------------------------

/**
 * A computed QA run that has not been saved yet (P-03): everything
 * a `QaRun` carries except identity and persistence fields — those
 * are assigned by `saveQaRun` (the id, the name the user picks,
 * the actor and the save stamp) — plus ALL issue drafts, uncapped:
 * the FR-07 storage cap (500/check, exact counts) is applied when
 * saving, in this deterministic order.
 */
export type ComputedQaRun = Omit<
  QaRun,
  "id" | "name" | "createdBy" | "createdAt"
> & { issues: QaIssueDraft[] };

/** Input to `saveQaRun` (§4.2, §6.3). */
export interface SaveQaRunInput {
  /** The `runQaQc` output to save — must belong to this dataset. */
  run: ComputedQaRun;
  /** Run name, 1–64 chars, unique within the dataset (§4.2). */
  name: string;
}

/** What `saveQaRun` persisted: the run and its stored (capped) issues. */
export interface SaveQaRunResult {
  run: QaRun;
  issues: QaIssue[];
}

/** Input to `resolveQaIssue` (§4.3, §6.3, D-59). */
export interface ResolveQaIssueInput {
  /** Id of the stored issue to move. */
  issueId: string;
  /** New resolution status — must differ from the current one. */
  status: QaIssueStatus;
  /**
   * Resolution/acknowledgement note. Trimmed; an omitted or blank
   * note clears the previous move's note, so the recorded note
   * always belongs to the last move (with `resolvedBy`/`resolvedAt`).
   */
  note?: string;
}

/**
 * Issue-list options: pagination plus optional severity/status
 * filters (§6.2 — a run's issues browsable by severity/status).
 * Filtering happens over the run's stored issues (≤ 9 × 500 by the
 * FR-07 cap), ordered deterministically (§4.1), then paginated.
 */
export interface QaIssueListOptions {
  limit?: number;
  offset?: number;
  severity?: QaSeverity;
  status?: QaIssueStatus;
}

// ---------------------------------------------------------------------------

// runQaQc — evaluation only, no writes (D-60/D-61)
// ---------------------------------------------------------------------------

async function runQaQcImpl(
  projectId: string,
  datasetId: string,
  parameters: QaParameters,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ComputedQaRun>> {
  const actor = resolveActingUserId(actingUserId);
  // Evaluation is a read: any assigned member (D-60 — the
  // `viewPoint` row until the named `runQaQc` row lands in P-05).
  // Archived datasets stay evaluable — the freeze gates writes,
  // not reads (§5.1 invariant 4). QA/QC also judges datasets with
  // no declared CRS or a geographic CRS: those are findings and
  // declared skips (D-63), not refusals — unlike traverse, which
  // computes new coordinates and rejects them (PS-05 §4.5).
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "viewPoint",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const dataset = scope.value;
  // One read of the dataset per run (§6.3): each table once,
  // split by status in memory. Scope per D-64 — active points and
  // observations are judged; archived records are counted in the
  // examined context and their point ids ride along so
  // observation-consistency can tell "points at an archived point"
  // from "points at nothing" (§5.2). ALL traverse runs are judged
  // (D-57): each is an independent historical verdict.
  const [points, observations, traverseRuns] = await Promise.all([
    dbInstance.points.where("datasetId").equals(datasetId).toArray(),
    dbInstance.observations.where("datasetId").equals(datasetId).toArray(),
    dbInstance.traverses.where("datasetId").equals(datasetId).toArray(),
  ]);
  const snapshot: QaDatasetSnapshot = {
    datasetCrs: dataset.crs?.id ?? null,
    points: points.filter((point) => point.status === "active"),
    observations: observations.filter(
      (observation) => observation.status === "active",
    ),
    traverseRuns,
    archivedPointIds: points
      .filter((point) => point.status === "archived")
      .map((point) => point.id),
    archivedCounts: {
      points: points.filter((point) => point.status === "archived").length,
      observations: observations.filter(
        (observation) => observation.status === "archived",
      ).length,
    },
  };
  let evaluation;
  try {
    evaluation = runQaChecks(snapshot, parameters);
  } catch (caught) {
    // An invalid parameter is a named error (§5.3), not a storage
    // failure: convert to a Result error before any check ran.
    // Anything else is re-thrown for `withStorageErrors`.
    if (caught instanceof QaError) {
      return { ok: false, errors: [caught.message] };
    }
    throw caught;
  }
  return {
    ok: true,
    value: {
      datasetId,
      // The version the verdict was computed on (§4.1, D-61): the
      // dataset as read by the scope gate. Same data + same
      // version + same parameters = same verdict (AC-02).
      datasetVersion: dataset.version,
      crs: snapshot.datasetCrs,
      units: { distance: "metres" },
      parameters: evaluation.parameters,
      examined: evaluation.examined,
      checkResults: evaluation.checkResults,
      verdict: evaluation.verdict,
      issueCounts: evaluation.issueCounts,
      computedAt: now(),
      issues: evaluation.issues,
    },
  };
}

export const runQaQc = withStorageErrors("runQaQc", runQaQcImpl);

export { saveQaRun, listQaRuns, getQaRun } from "./qa-save";
export { resolveQaIssue, listQaIssues, getQaIssue } from "./qa-issues";
