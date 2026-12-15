/**
 * Review application layer — SURVEM-PS-14 P-03 (§3.3, D-165–D-176).
 *
 * Every transition is one immutable `ReviewRecord` (Dexie v12)
 * written with its outbox intent + audit row in ONE transaction
 * that re-reads membership, role, dataset version/status, the
 * existing decision records, the latest QA run, and the member
 * list — then judges the pure guards (lib/review-state.ts)
 * against that in-transaction picture. A concurrent edit,
 * archive, or decision therefore cannot slip a stale judgement
 * past the write (the PS-13 M6 pattern). Creating a decision
 * never bumps the dataset version (D-73 pattern) and there is
 * deliberately no update/delete function for these records
 * (D-174 immutability).
 *
 * Gates (D-166): submit/approve/reject admin/engineer via the
 * matrix rows; state + history reads any member (viewReview).
 * A non-member gets exactly the dataset not-found error.
 */
import Dexie from "dexie";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import {
  requireMembershipInTransaction,
  validateListOptions,
  type ListOptions,
} from "./dataset-write";
import { resolveActingUserId, type PermissionOperation } from "./permissions";
import {
  approvalMark,
  checkApproveReview,
  checkRejectReview,
  checkSubmitReview,
  deriveReviewState,
  type ReviewQaEvidence,
} from "./review-state";
import {
  isSaneReviewTimestamp,
  type ApprovalMark,
  type ReviewRecord,
  type ReviewState,
} from "./review-types";
import { withStorageErrors } from "./storage-errors";
import { writeSyncHook } from "./sync-hooks";
import type { AuditAction } from "./sync-types";
import { now } from "./time";
import type { ValidationResult } from "./validation";

/** What the panel needs: derived state + gate evidence. */
export interface ReviewContext {
  state: ReviewState;
  /** Latest QA run on the current version (D-169); null none. */
  latestQa: ReviewQaEvidence | null;
  /** True when no other member could approve (D-167 exception). */
  soleApprover: boolean;
  /** Dataset archived: history readable, no new transitions. */
  archived: boolean;
}

async function readRecords(
  dbInstance: SurvemDb,
  datasetId: string,
): Promise<ReviewRecord[]> {
  return dbInstance.reviewRecords
    .where("[datasetId+createdAt]")
    .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
    .toArray();
}

async function latestQaOnVersion(
  dbInstance: SurvemDb,
  datasetId: string,
  datasetVersion: number,
): Promise<ReviewQaEvidence | null> {
  const runs = await dbInstance.qaRuns
    .where("[datasetId+createdAt]")
    .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
    .toArray();
  let latest: ReviewQaEvidence | null = null;
  let latestAt = -1;
  const nowMs = Date.now();
  for (const run of runs) {
    if (run.datasetVersion !== datasetVersion) continue;
    // A future-dated (beyond skew) or pre-floor QA run is
    // poison, never the gate evidence (P-07 minor/B1): it
    // cannot become "latest" and block or bless approval.
    if (!isSaneReviewTimestamp(run.createdAt, nowMs)) continue;
    // Deterministic tie-break (createdAt, then id) so every
    // device judges the same run "latest" (P-07 minor).
    if (
      run.createdAt > latestAt ||
      (run.createdAt === latestAt &&
        latest !== null &&
        run.id > latest.qaRunId)
    ) {
      latestAt = run.createdAt;
      latest = {
        qaRunId: run.id,
        verdict: run.verdict,
        datasetVersion: run.datasetVersion,
      };
    }
  }
  return latest;
}

/**
 * D-167 sole-approver judgement: the actor is the only member
 * holding an approving role (admin/engineer). Declared reading
 * of "sole admin" (§10.4): if an engineer exists who could
 * approve, the exception does not apply.
 */
async function isSoleApprover(
  dbInstance: SurvemDb,
  projectId: string,
  actor: string,
): Promise<boolean> {
  const members = await dbInstance.memberships
    .where("projectId")
    .equals(projectId)
    .toArray();
  return members.every(
    (member) =>
      member.userId === actor || member.role === "field",
  );
}

/**
 * The D-171 approval mark for one dataset version, read from
 * the decision records. No gate of its own: callers (export /
 * report snapshot reads) already gated scope + role, and call
 * this inside their snapshot transaction so the mark is
 * consistent with the data being delivered.
 */
export async function readApprovalMark(
  dbInstance: SurvemDb,
  datasetId: string,
  datasetVersion: number,
): Promise<ApprovalMark> {
  const records = await readRecords(dbInstance, datasetId);
  return approvalMark(deriveReviewState(records, datasetVersion));
}

async function getReviewContextImpl(
  projectId: string,
  datasetId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ReviewContext>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "viewReview",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const dataset = scope.value;
  const project = await dbInstance.projects.get(projectId);
  const [records, latestQa, soleApprover] = await Promise.all([
    readRecords(dbInstance, datasetId),
    latestQaOnVersion(dbInstance, datasetId, dataset.version),
    isSoleApprover(dbInstance, projectId, actor),
  ]);
  return {
    ok: true,
    value: {
      state: deriveReviewState(records, dataset.version),
      latestQa,
      soleApprover,
      // D-176 freeze covers an archived PROJECT too (P-07 M3).
      archived:
        dataset.status === "archived" || project?.status === "archived",
    },
  };
}

export const getReviewContext = withStorageErrors(
  "getReviewContext",
  getReviewContextImpl,
);

async function listReviewRecordsImpl(
  projectId: string,
  datasetId: string,
  options: ListOptions = {},
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ReviewRecord[]>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "viewReview",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const validated = validateListOptions(options);
  if (!validated.ok) return validated;
  const rows = await dbInstance.reviewRecords
    .where("[datasetId+createdAt]")
    .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
    .reverse()
    .offset(validated.offset)
    .limit(validated.limit)
    .toArray();
  return { ok: true, value: rows };
}

export const listReviewRecords = withStorageErrors(
  "listReviewRecords",
  listReviewRecordsImpl,
);

type TransitionKind = "submit" | "approve" | "reject";

const TRANSITION_GATES: Record<
  TransitionKind,
  { operation: PermissionOperation; action: AuditAction }
> = {
  submit: { operation: "submitReview", action: "review.submit" },
  approve: { operation: "approveDataset", action: "review.approve" },
  reject: { operation: "reviewDataset", action: "review.reject" },
};

async function transitionImpl(
  kind: TransitionKind,
  projectId: string,
  datasetId: string,
  comment: string | null | undefined,
  dbInstance: SurvemDb,
  actingUserId?: string,
): Promise<ValidationResult<ReviewRecord>> {
  const actor = resolveActingUserId(actingUserId);
  const gate = TRANSITION_GATES[kind];
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    gate.operation,
    dbInstance,
  );
  if (!scope.ok) return scope;
  return dbInstance.transaction(
    "rw",
    [
      dbInstance.projects,
      dbInstance.datasets,
      dbInstance.memberships,
      dbInstance.qaRuns,
      dbInstance.reviewRecords,
      dbInstance.syncOutbox,
      dbInstance.auditLog,
    ],
    async (): Promise<ValidationResult<ReviewRecord>> => {
      const membership = await requireMembershipInTransaction(
        dbInstance,
        projectId,
        datasetId,
        actor,
        gate.operation,
      );
      if (!membership.ok) return membership;
      const dataset = await dbInstance.datasets.get(datasetId);
      if (dataset === undefined || dataset.projectId !== projectId) {
        return {
          ok: false,
          errors: [`dataset ${datasetId} not found in project ${projectId}`],
        };
      }
      // P-07 M3: an archived PROJECT freezes review transitions
      // exactly like an archived dataset (D-176; the cloud RLS
      // already judged both — local now matches, inside the
      // same transaction so archive cannot race the decision).
      const project = await dbInstance.projects.get(projectId);
      if (project?.status === "archived") {
        return {
          ok: false,
          errors: [
            "review-archived: the project is archived — no new submission or decision is allowed, the history stays readable",
          ],
        };
      }
      const records = await readRecords(dbInstance, datasetId);
      const state = deriveReviewState(records, dataset.version);
      const context = {
        state,
        datasetStatus: dataset.status,
        actorId: actor,
        comment,
      };
      let record: ReviewRecord;
      if (kind === "submit") {
        const judged = checkSubmitReview(context);
        if (!judged.ok) return { ok: false, errors: [judged.refusal.message] };
        record = {
          id: crypto.randomUUID(),
          datasetId,
          datasetVersion: dataset.version,
          transition: "submitted",
          submissionId: null,
          comment: judged.comment,
          qaRunId: null,
          qaVerdict: null,
          selfApproval: false,
          createdBy: actor,
          createdAt: now(),
        };
      } else if (kind === "approve") {
        const [latestQa, soleApprover] = await Promise.all([
          latestQaOnVersion(dbInstance, datasetId, dataset.version),
          isSoleApprover(dbInstance, projectId, actor),
        ]);
        const judged = checkApproveReview({
          ...context,
          soleApprover,
          latestQa,
        });
        if (!judged.ok) return { ok: false, errors: [judged.refusal.message] };
        record = {
          id: crypto.randomUUID(),
          datasetId,
          datasetVersion: dataset.version,
          transition: "approved",
          submissionId: judged.submission.id,
          comment: judged.comment,
          qaRunId: judged.qaRunId,
          qaVerdict: judged.qaVerdict,
          selfApproval: judged.selfApproval,
          createdBy: actor,
          createdAt: now(),
        };
      } else {
        const judged = checkRejectReview(context);
        if (!judged.ok) return { ok: false, errors: [judged.refusal.message] };
        record = {
          id: crypto.randomUUID(),
          datasetId,
          datasetVersion: dataset.version,
          transition: "rejected",
          submissionId: judged.submission.id,
          comment: judged.comment,
          qaRunId: null,
          qaVerdict: null,
          selfApproval: false,
          createdBy: actor,
          createdAt: now(),
        };
      }
      await dbInstance.reviewRecords.add(record);
      await writeSyncHook(dbInstance, {
        projectId,
        datasetId,
        actorId: actor,
        action: gate.action,
        entity: "reviewRecords",
        recordId: record.id,
        intents: [
          {
            entity: "reviewRecords",
            recordId: record.id,
            datasetId,
            datasetVersion: record.datasetVersion,
          },
        ],
        details: {
          transition: record.transition,
          datasetVersion: record.datasetVersion,
          ...(record.submissionId !== null
            ? { submissionId: record.submissionId }
            : {}),
          ...(record.qaVerdict !== null
            ? { qaRunId: record.qaRunId, qaVerdict: record.qaVerdict }
            : {}),
          ...(record.selfApproval ? { selfApproval: true } : {}),
        },
        at: record.createdAt,
      });
      return { ok: true, value: record };
    },
  );
}

async function submitReviewImpl(
  projectId: string,
  datasetId: string,
  comment?: string | null,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ReviewRecord>> {
  return transitionImpl("submit", projectId, datasetId, comment, dbInstance, actingUserId);
}

export const submitReview = withStorageErrors("submitReview", submitReviewImpl);

async function approveReviewImpl(
  projectId: string,
  datasetId: string,
  comment?: string | null,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ReviewRecord>> {
  return transitionImpl("approve", projectId, datasetId, comment, dbInstance, actingUserId);
}

export const approveReview = withStorageErrors("approveReview", approveReviewImpl);

async function rejectReviewImpl(
  projectId: string,
  datasetId: string,
  reason: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ReviewRecord>> {
  return transitionImpl("reject", projectId, datasetId, reason, dbInstance, actingUserId);
}

export const rejectReview = withStorageErrors("rejectReview", rejectReviewImpl);
