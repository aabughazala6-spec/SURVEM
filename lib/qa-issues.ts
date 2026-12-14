/**
 * QA issue resolution + issue reads — SURVEM-PS-06 P-03
 * (§6.3, D-59/D-61).
 *
 * Split out of `lib/qa-runs.ts` by the 500-line rule (the
 * traverse-apply pattern). `resolveQaIssue` moves one stored
 * issue's resolution status (`open` / `acknowledged` / `resolved`)
 * with a note, who, and when — the issue content itself never
 * edits (D-59), and the dataset version never moves (D-61). The
 * membership/role and freeze re-checks run INSIDE the write
 * transaction (PS-03 P-08 M1 / PS-04 P-07 M2 lesson), not only at
 * the pre-transaction gates.
 *
 * Gates (§6.5, D-60, P-05): resolving (`resolveQaIssue`) is
 * admin/engineer, reading issues (`viewQaRun`) is any assigned
 * member.
 *
 * Judgment calls (spec-silent — see the P-03 report):
 * - Transitions: any move to a DIFFERENT status is allowed
 *   (including reopening a resolved issue — D-59 names the
 *   lifecycle, not a one-way ratchet; §3.2 shows open→resolved
 *   directly). Moving to the SAME status is a named error, never
 *   a silent no-op.
 * - The note belongs to the last move: an omitted or blank note
 *   clears the previous move's note, so `resolutionNote` /
 *   `resolvedBy` / `resolvedAt` always describe one move.
 * - Issue list order is the evaluation's deterministic order
 *   (check catalogue, then severity, then affected identity —
 *   §4.1), reproduced by sorting the stored rows: they share one
 *   `createdAt` stamp and random ids, so index order would be
 *   arbitrary within a severity.
 */

import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import {
  openDatasetForWrite,
  requireDatasetWritable,
  requireMembershipInTransaction,
  validateListOptions,
} from "./dataset-write";
import { resolveActingUserId } from "./permissions";
import {
  QA_CHECK_IDS,
  QA_ISSUE_STATUSES,
  type QaIssue,
  type QaSeverity,
} from "./qa-types";
import type { QaIssueListOptions, ResolveQaIssueInput } from "./qa-runs";
import { withStorageErrors } from "./storage-errors";
import { writeSyncHook } from "./sync-hooks";
import { now } from "./time";
import { normalizeStationCode } from "./traverse";
import type { ValidationResult } from "./validation";

// resolveQaIssue — move one issue's status (D-59, no version bump)
// ---------------------------------------------------------------------------

async function resolveQaIssueImpl(
  projectId: string,
  datasetId: string,
  input: ResolveQaIssueInput,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<QaIssue>> {
  const actor = resolveActingUserId(actingUserId);
  // Resolving an issue is a write: admin/engineer only (D-60,
  // the named `resolveQaIssue` row, P-05).
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "resolveQaIssue",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const writable = await requireDatasetWritable(
    projectId,
    scope.value,
    dbInstance,
    actor,
    "points",
  );
  if (!writable.ok) return writable;
  if (!QA_ISSUE_STATUSES.includes(input.status)) {
    return {
      ok: false,
      errors: [`unknown QA issue status "${String(input.status)}"`],
    };
  }
  const issue = await dbInstance.qaIssues.get(input.issueId);
  if (issue === undefined || issue.datasetId !== datasetId) {
    return {
      ok: false,
      errors: [`QA issue ${input.issueId} not found in dataset ${datasetId}`],
    };
  }
  const note = input.note?.trim();
  const stamp = now();
  return dbInstance.transaction(
    "rw",
    [
      dbInstance.qaIssues,
      dbInstance.datasets,
    // `memberships` + `projects` are in scope for the
    // in-transaction membership re-check (M2) and the freeze
    // re-check inside `openDatasetForWrite`: a table read inside a
    // Dexie transaction must be in scope.
      dbInstance.memberships,
      dbInstance.projects,
      dbInstance.syncOutbox,
      dbInstance.auditLog,
    ],
    async () => {
      // Freeze re-check inside the transaction (PS-03 §5.1.6): the
      // dataset or project may have been archived since the
      // pre-transaction gate. No CRS check: resolving writes no
      // coordinates.
      const dataset = await openDatasetForWrite(
        dbInstance,
        projectId,
        datasetId,
        undefined,
        "points",
      );
      if (!dataset.ok) return dataset;
      // Membership + role re-check inside the transaction (M2):
      // the actor may have been removed or demoted after the
      // pre-transaction gate. Same wording as the gate.
      const membership = await requireMembershipInTransaction(
        dbInstance,
        projectId,
        datasetId,
        actor,
        "resolveQaIssue",
      );
      if (!membership.ok) return membership;
      // Re-read the issue inside the transaction: the transition
      // is judged against the authoritative status, so a
      // concurrent move cannot be silently overwritten.
      const fresh = await dbInstance.qaIssues.get(input.issueId);
      if (fresh === undefined || fresh.datasetId !== datasetId) {
        return {
          ok: false,
          errors: [
            `QA issue ${input.issueId} not found in dataset ${datasetId}`,
          ],
        };
      }
      if (fresh.status === input.status) {
        return {
          ok: false,
          errors: [`QA issue is already ${input.status}`],
        };
      }
      // Content (check/severity/affected/measured) is carried over
      // untouched (D-59); only the status and the resolution
      // fields move. No dataset version bump (D-61).
      const updated: QaIssue = {
        ...fresh,
        status: input.status,
        ...(note !== undefined && note.length > 0
          ? { resolutionNote: note }
          : { resolutionNote: undefined }),
        resolvedBy: actor,
        resolvedAt: stamp,
      };
      await dbInstance.qaIssues.put(updated);
      // qa.resolve covers the whole resolution lifecycle
      // (acknowledge included); details name the transition.
      await writeSyncHook(dbInstance, {
        projectId,
        datasetId,
        actorId: actor,
        action: "qa.resolve",
        entity: "qaIssues",
        recordId: updated.id,
        intents: [{ entity: "qaIssues", recordId: updated.id, datasetId }],
        details: {
          runId: updated.runId,
          fromStatus: fresh.status,
          toStatus: input.status,
        },
        at: stamp,
      });
      return { ok: true, value: updated };
    },
  );
}

export const resolveQaIssue = withStorageErrors(
  "resolveQaIssue",
  resolveQaIssueImpl,
);

// ---------------------------------------------------------------------------

// Read paths — a run's issues for the workspace panel (P-04, AC-04)
// ---------------------------------------------------------------------------

const SEVERITY_RANK: Record<QaSeverity, number> = {
  error: 0,
  warning: 1,
  info: 2,
};

/** Identity key of an issue's first affected record, for ordering. */
function affectedKey(issue: QaIssue): string {
  const first = issue.affected[0];
  if (first === undefined) return "";
  const identity =
    first.code !== undefined
      ? normalizeStationCode(first.code)
      : (first.id ?? "");
  return `${first.kind}:${identity}:${first.id ?? ""}`;
}

/**
 * The evaluation's deterministic issue order (§4.1): check
 * catalogue order, then severity, then affected identity, then
 * measured content as a total-order tiebreak — the same ordering
 * `runQaChecks` produced, reproduced over the stored rows so a
 * saved run reads back exactly as it was computed (AC-02).
 * Exported for the PS-07 export snapshot (P-07 m5): one shared
 * comparator, never a mirrored copy that can drift.
 */
export function orderQaIssues(issues: QaIssue[]): QaIssue[] {
  return [...issues].sort((a, b) => {
    const byCheck =
      QA_CHECK_IDS.indexOf(a.checkId) - QA_CHECK_IDS.indexOf(b.checkId);
    if (byCheck !== 0) return byCheck;
    const bySeverity = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (bySeverity !== 0) return bySeverity;
    const keyA = affectedKey(a);
    const keyB = affectedKey(b);
    if (keyA !== keyB) return keyA < keyB ? -1 : 1;
    const measuredA = JSON.stringify(a.measured);
    const measuredB = JSON.stringify(b.measured);
    return measuredA < measuredB ? -1 : measuredA > measuredB ? 1 : 0;
  });
}

async function listQaIssuesImpl(
  projectId: string,
  datasetId: string,
  runId: string,
  options: QaIssueListOptions = {},
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<QaIssue[]>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "viewQaRun",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const validated = validateListOptions(options);
  if (!validated.ok) return validated;
  // The run must belong to this dataset — a foreign run id reads
  // as not-found, never as another dataset's issues (AC-03).
  const run = await dbInstance.qaRuns.get(runId);
  if (run === undefined || run.datasetId !== datasetId) {
    return {
      ok: false,
      errors: [`QA run ${runId} not found in dataset ${datasetId}`],
    };
  }
  // A run's stored issues are capped at 10 × 500 (FR-07), so the
  // run range is read once and filtered/ordered/paginated in
  // memory — the deterministic order (§4.1) is not an index order.
  const rows = await dbInstance.qaIssues
    .where("runId")
    .equals(runId)
    .toArray();
  const filtered = rows.filter(
    (issue) =>
      (options.severity === undefined ||
        issue.severity === options.severity) &&
      (options.status === undefined || issue.status === options.status),
  );
  const ordered = orderQaIssues(filtered);
  return {
    ok: true,
    value: ordered.slice(
      validated.offset,
      validated.offset + validated.limit,
    ),
  };
}

export const listQaIssues = withStorageErrors(
  "listQaIssues",
  listQaIssuesImpl,
);

async function getQaIssueImpl(
  projectId: string,
  datasetId: string,
  issueId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<QaIssue>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "viewQaRun",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const issue = await dbInstance.qaIssues.get(issueId);
  if (issue === undefined || issue.datasetId !== datasetId) {
    return {
      ok: false,
      errors: [`QA issue ${issueId} not found in dataset ${datasetId}`],
    };
  }
  return { ok: true, value: issue };
}

export const getQaIssue = withStorageErrors("getQaIssue", getQaIssueImpl);
