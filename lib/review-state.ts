/**
 * Review state derivation + transition guards — SURVEM-PS-14
 * P-02 (§3.3, D-165–D-172).
 *
 * PURE: no Dexie, no store, no clock. `deriveReviewState` folds
 * a dataset's decision records into its current state against
 * the dataset's current version (D-170 currency); the `check*`
 * guards judge one proposed transition and answer either a
 * named refusal (FR-01) or the evidence fields the stored
 * record must carry. The application layer (P-03) reads the
 * records, QA runs, and memberships inside its write
 * transaction and calls these guards there, so the judgement
 * and the write can never race apart.
 *
 * Role gating is NOT here: the permission matrix rows
 * (submitReview / reviewDataset / approveDataset / viewReview,
 * D-166) are enforced by the data layer like every other
 * operation. These guards judge workflow, separation of duties
 * (D-167), version binding (D-168), the QA gate (D-169), and
 * the archived freeze (D-176).
 */
import { QA_VERDICTS, type QaVerdict } from "./qa-types";
import {
  REVIEW_COMMENT_MAX_LENGTH,
  isSaneReviewTimestamp,
  reviewCommentLength,
  type ApprovalMark,
  type ReviewRecord,
  type ReviewRefusal,
  type ReviewState,
} from "./review-types";
import type { DatasetStatus } from "./types";

/**
 * Derive the current state by folding the VALID chain
 * (P-07 B1/M1). Records arrive in any order and are sorted by
 * (createdAt, id) — deterministic across devices. The fold is
 * a state machine, not "latest wins": a record that cannot
 * legally follow the chain so far is ignored WITH WARNING
 * (named in `invalidRecords`), never derived from and never
 * bricking the workflow. The rules, all deterministic:
 *
 * - Insane timestamps (before the 2020 floor, or future beyond
 *   the 48h skew allowance) are poison: ignored. A forged
 *   year-2999 approval therefore derives nothing, and a later
 *   real submission/approval proceeds normally.
 * - One pending submission: a submission while another is
 *   pending supersedes it ONLY on a strictly newer dataset
 *   version (the stale-submission resubmit, D-168); a parallel
 *   submission on the same/older version is ignored, so an
 *   offline duplicate can never erase an approval (M1).
 * - A submission on a version already approved (and not since
 *   superseded by a newer-version cycle) is a parallel
 *   duplicate: ignored; the approval stands.
 * - A decision decides ONLY the currently pending submission
 *   it names, on the same dataset version. Orphan decisions
 *   (submission absent), decisions on superseded/parallel
 *   submissions, and second decisions are ignored — a parallel
 *   rejection cannot erase an approval.
 * - Approval evidence is re-judged: QA verdict present and not
 *   `fail`; separation of duties consistent with the declared
 *   self-approval flag (D-167). A forged approval that skipped
 *   the cloud trigger still derives nothing.
 * - Clock skew: a decision stamped before its submission
 *   (approver's clock behind submitter's) is deferred and
 *   retried after the main pass, in order, instead of reading
 *   as an orphan.
 *
 * `nowMs` is injectable for tests; production passes the wall
 * clock. O(n log n); the D-178 bench measures this function.
 */
export function deriveReviewState(
  records: readonly ReviewRecord[],
  currentDatasetVersion: number,
  nowMs: number = Date.now(),
): ReviewState {
  const sorted = [...records].sort((a, b) =>
    a.createdAt !== b.createdAt
      ? a.createdAt - b.createdAt
      : a.id < b.id
        ? -1
        : a.id > b.id
          ? 1
          : 0,
  );
  const invalidRecords: { id: string; reason: string }[] = [];
  const ignore = (record: ReviewRecord, reason: string) => {
    invalidRecords.push({ id: record.id, reason });
  };
  const submissionsById = new Map<string, ReviewRecord>();
  for (const record of sorted) {
    if (record.transition === "submitted") {
      submissionsById.set(record.id, record);
    }
  }
  let pending: ReviewRecord | null = null;
  let latestValid: ReviewRecord | null = null;
  let latestApproval: ReviewRecord | null = null;
  let lastDecision: ReviewRecord | null = null;
  const decidedSubmissionIds = new Set<string>();
  const seenSubmissionIds = new Set<string>();

  const foldSubmission = (record: ReviewRecord): void => {
    if (pending !== null) {
      if (record.datasetVersion > pending.datasetVersion) {
        // Resubmission on a newer version supersedes the stale
        // pending submission (D-168); the stale one can no
        // longer be decided.
        pending = record;
        latestValid = record;
      } else {
        ignore(
          record,
          "parallel submission while another submission is pending on the same or a newer version",
        );
      }
      return;
    }
    if (
      latestApproval !== null &&
      record.datasetVersion <= latestApproval.datasetVersion &&
      (lastDecision === null ||
        lastDecision.transition !== "rejected" ||
        lastDecision.datasetVersion < record.datasetVersion)
    ) {
      ignore(
        record,
        "submission on a version already approved — parallel duplicate, the approval stands",
      );
      return;
    }
    pending = record;
    latestValid = record;
  };

  const foldDecision = (record: ReviewRecord): boolean => {
    // Returns false only for the clock-skew deferral case: the
    // named submission exists in the set but has not folded yet.
    const submission =
      record.submissionId === null
        ? undefined
        : submissionsById.get(record.submissionId);
    if (submission === undefined) {
      ignore(record, "orphan decision — its submission is not in the record set");
      return true;
    }
    if (pending === null || pending.id !== submission.id) {
      if (!seenSubmissionIds.has(submission.id)) {
        // Stamped before its submission (clock skew): retry
        // after the main pass instead of reading as an orphan.
        return false;
      }
      ignore(
        record,
        decidedSubmissionIds.has(submission.id)
          ? "second decision on an already-decided submission"
          : "decision on a submission that is not the pending one (superseded or parallel)",
      );
      return true;
    }
    if (record.datasetVersion !== submission.datasetVersion) {
      ignore(record, "decision dataset version does not match its submission");
      return true;
    }
    if (record.transition === "approved") {
      if (
        record.qaRunId === null ||
        record.qaVerdict === null ||
        record.qaVerdict === "fail"
      ) {
        ignore(record, "approval without passing QA evidence (D-169)");
        return true;
      }
      const isSelf = record.createdBy === submission.createdBy;
      if (isSelf !== record.selfApproval) {
        ignore(
          record,
          "separation of duties inconsistent with the declared self-approval flag (D-167)",
        );
        return true;
      }
    }
    if (record.transition === "rejected" && (record.comment ?? "").trim() === "") {
      ignore(record, "rejection without its mandatory reason (D-172)");
      return true;
    }
    decidedSubmissionIds.add(submission.id);
    pending = null;
    lastDecision = record;
    latestValid = record;
    if (record.transition === "approved") latestApproval = record;
    return true;
  };

  const deferred: ReviewRecord[] = [];
  for (const record of sorted) {
    if (!isSaneReviewTimestamp(record.createdAt, nowMs)) {
      if (record.transition === "submitted") seenSubmissionIds.add(record.id);
      ignore(
        record,
        "timestamp outside the declared sanity bounds (before 2020 or future beyond the 48h clock-skew allowance)",
      );
      continue;
    }
    if (record.transition === "submitted") {
      seenSubmissionIds.add(record.id);
      foldSubmission(record);
    } else if (!foldDecision(record)) {
      deferred.push(record);
    }
  }
  for (const record of deferred) {
    if (!foldDecision(record)) {
      ignore(record, "decision whose submission never became pending");
    }
  }

  // Closure assignments are invisible to control-flow narrowing.
  const decision = lastDecision as ReviewRecord | null;
  const approval = latestApproval as ReviewRecord | null;
  const valid = latestValid as ReviewRecord | null;
  const status =
    pending !== null
      ? "submitted"
      : decision !== null
        ? decision.transition
        : "draft";
  const approvalCurrent =
    approval !== null &&
    pending === null &&
    status === "approved" &&
    approval.datasetVersion === currentDatasetVersion;
  return {
    status,
    datasetVersion: currentDatasetVersion,
    recordVersion: valid?.datasetVersion ?? null,
    current:
      valid === null || valid.datasetVersion === currentDatasetVersion,
    latest: valid,
    pendingSubmission: pending,
    approval,
    approvalCurrent,
    invalidRecords,
  };
}

/** Latest stored QA run on one dataset version (D-169 input). */
export interface ReviewQaEvidence {
  qaRunId: string;
  verdict: QaVerdict;
  datasetVersion: number;
}

export interface ReviewGuardContext {
  state: ReviewState;
  datasetStatus: DatasetStatus;
  actorId: string;
  /** Comment (submit/approve) or reason (reject); raw input. */
  comment?: string | null;
}

function refusal(
  code: ReviewRefusal["code"],
  message: string,
): { ok: false; refusal: ReviewRefusal } {
  return { ok: false, refusal: { code, message } };
}

/** Normalize a comment: trimmed, empty = null, bound enforced. */
export function normalizeReviewComment(
  comment: string | null | undefined,
): { ok: true; comment: string | null } | { ok: false; refusal: ReviewRefusal } {
  const trimmed = (comment ?? "").trim();
  if (reviewCommentLength(trimmed) > REVIEW_COMMENT_MAX_LENGTH) {
    return refusal(
      "review-comment-too-long",
      `review-comment-too-long: the comment exceeds ${REVIEW_COMMENT_MAX_LENGTH} characters`,
    );
  }
  return { ok: true, comment: trimmed.length === 0 ? null : trimmed };
}

function archivedRefusal(
  context: ReviewGuardContext,
): { ok: false; refusal: ReviewRefusal } | null {
  if (context.datasetStatus !== "archived") return null;
  return refusal(
    "review-archived",
    "review-archived: the dataset is archived — no new submission or decision is allowed, the history stays readable",
  );
}

/**
 * Judge a submission (D-165/D-176): allowed from draft,
 * rejected, approved-on-a-previous-version, and
 * submitted-on-a-previous-version (the stale submission is
 * superseded by the new record). Refused when a submission is
 * already pending on the current version, when the current
 * version is already approved, or on an archived dataset.
 */
export function checkSubmitReview(
  context: ReviewGuardContext,
): { ok: true; comment: string | null } | { ok: false; refusal: ReviewRefusal } {
  const archived = archivedRefusal(context);
  if (archived !== null) return archived;
  const comment = normalizeReviewComment(context.comment);
  if (!comment.ok) return comment;
  const { state } = context;
  if (state.status === "submitted" && state.current) {
    return refusal(
      "review-already-submitted",
      `review-already-submitted: dataset version ${state.datasetVersion} is already submitted and awaiting a decision`,
    );
  }
  if (state.approvalCurrent) {
    return refusal(
      "review-already-approved",
      `review-already-approved: dataset version ${state.datasetVersion} is already approved`,
    );
  }
  return { ok: true, comment: comment.comment };
}

function pendingForDecision(
  context: ReviewGuardContext,
): { ok: true; submission: ReviewRecord } | { ok: false; refusal: ReviewRefusal } {
  const archived = archivedRefusal(context);
  if (archived !== null) return archived;
  const submission = context.state.pendingSubmission;
  if (submission === null) {
    return refusal(
      "review-no-submission",
      "review-no-submission: there is no pending submission to decide",
    );
  }
  if (submission.datasetVersion !== context.state.datasetVersion) {
    return refusal(
      "review-stale-version",
      `review-stale-version: the pending submission is on dataset version ${submission.datasetVersion}, but the current version is ${context.state.datasetVersion} — submit the current version first`,
    );
  }
  return { ok: true, submission };
}

/**
 * Judge an approval (D-167/D-168/D-169): a pending submission
 * on the CURRENT version, separation of duties (the submitter
 * cannot approve their own submission unless they are the sole
 * member who could approve — the declared, recorded
 * self-approval exception), and the QA gate (a stored QA run
 * on the same version; `fail` blocks, `pass-with-warnings`
 * proceeds and is recorded as the verdict, no run blocks).
 */
export function checkApproveReview(
  context: ReviewGuardContext & {
    /** True when no other member holds an approving role. */
    soleApprover: boolean;
    /** Latest QA run on the current version; null = none. */
    latestQa: ReviewQaEvidence | null;
  },
):
  | {
      ok: true;
      comment: string | null;
      submission: ReviewRecord;
      selfApproval: boolean;
      qaRunId: string;
      qaVerdict: QaVerdict;
    }
  | { ok: false; refusal: ReviewRefusal } {
  const pending = pendingForDecision(context);
  if (!pending.ok) return pending;
  const comment = normalizeReviewComment(context.comment);
  if (!comment.ok) return comment;
  const selfApproval = pending.submission.createdBy === context.actorId;
  if (selfApproval && !context.soleApprover) {
    return refusal(
      "review-self-approval",
      "review-self-approval: the submitter cannot approve their own submission — another admin or engineer must decide",
    );
  }
  const qa = context.latestQa;
  if (qa === null || qa.datasetVersion !== context.state.datasetVersion) {
    return refusal(
      "review-qa-missing",
      `review-qa-missing: no stored QA run exists on dataset version ${context.state.datasetVersion} — run QA on this version before approval`,
    );
  }
  if (qa.verdict === "fail") {
    return refusal(
      "review-qa-failed",
      `review-qa-failed: the latest QA run on dataset version ${context.state.datasetVersion} has verdict fail — approval is blocked until QA passes`,
    );
  }
  return {
    ok: true,
    comment: comment.comment,
    submission: pending.submission,
    selfApproval,
    qaRunId: qa.qaRunId,
    qaVerdict: qa.verdict,
  };
}

/**
 * Judge a rejection (D-172): pending submission on the current
 * version and a mandatory non-empty reason. Rejecting one's
 * own submission is allowed (declared, §10.4): separation of
 * duties guards approval, and a submitter withdrawing via a
 * recorded rejection harms no one — the reason is still stored.
 */
export function checkRejectReview(
  context: ReviewGuardContext,
):
  | { ok: true; comment: string; submission: ReviewRecord }
  | { ok: false; refusal: ReviewRefusal } {
  const pending = pendingForDecision(context);
  if (!pending.ok) return pending;
  const comment = normalizeReviewComment(context.comment);
  if (!comment.ok) return comment;
  if (comment.comment === null) {
    return refusal(
      "review-reason-required",
      "review-reason-required: a rejection reason is mandatory",
    );
  }
  return { ok: true, comment: comment.comment, submission: pending.submission };
}

/**
 * The D-171 mark for a derived state: approved only when the
 * approval is current (D-170); every other state is unapproved,
 * with a previous-version approval declared whenever the chain
 * holds a valid approval on an older version — including after
 * a resubmission or rejection on the newer version (P-07 M2:
 * the declaration used to vanish unless the stale approval was
 * literally the latest record).
 */
export function approvalMark(state: ReviewState): ApprovalMark {
  if (state.approvalCurrent && state.approval !== null) {
    const approval = state.approval;
    return {
      status: "approved",
      recordId: approval.id,
      approvedBy: approval.createdBy,
      approvedAt: approval.createdAt,
      datasetVersion: approval.datasetVersion,
      qaVerdict: approval.qaVerdict,
      selfApproval: approval.selfApproval,
      previousVersionApproval: false,
      previousVersion: null,
    };
  }
  const previous =
    state.approval !== null &&
    state.approval.datasetVersion < state.datasetVersion
      ? state.approval
      : null;
  return {
    status: "unapproved",
    recordId: null,
    approvedBy: null,
    approvedAt: null,
    datasetVersion: null,
    qaVerdict: null,
    selfApproval: false,
    previousVersionApproval: previous !== null,
    previousVersion: previous?.datasetVersion ?? null,
  };
}

/**
 * Validate an approval mark's shape AND its consistency with
 * the register record carrying it (P-07 M5): an approved mark
 * covers exactly the record's dataset version (approval was
 * current at generation, D-171), carries sane proof, and an
 * unapproved mark carries no proof remnants at all — a
 * previous-version declaration names a strictly older version.
 * Returns the mark, or a named problem. Cross-validation
 * against the actual review records happens on pull
 * (lib/sync-pull.ts); this is the shape/consistency half every
 * converter applies in both directions.
 */
export function validateApprovalMark(
  value: unknown,
  recordDatasetVersion: number,
  nowMs: number = Date.now(),
): { ok: true; mark: ApprovalMark } | { ok: false; problem: string } {
  const bad = (problem: string) => ({ ok: false as const, problem });
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return bad("approval must be an object");
  }
  const raw = value as Record<string, unknown>;
  const KNOWN = new Set([
    "status", "recordId", "approvedBy", "approvedAt",
    "datasetVersion", "qaVerdict", "selfApproval",
    "previousVersionApproval", "previousVersion",
  ]);
  for (const key of Object.keys(raw)) {
    if (!KNOWN.has(key)) return bad(`approval carries unknown key "${key}"`);
  }
  if (raw.status !== "approved" && raw.status !== "unapproved") {
    return bad("approval.status must be approved or unapproved");
  }
  const nullableText = (field: string): string | null | undefined => {
    const v = raw[field];
    if (v === null || v === undefined) return null;
    if (typeof v !== "string" || v.length === 0) return undefined;
    // An actor/record id never carries whitespace or control
    // characters (header-injection defence, P-07 minor).
    if (/[\s\u0000-\u001f\u007f]/.test(v)) return undefined;
    return v;
  };
  const nullableInt = (field: string): number | null | undefined => {
    const v = raw[field];
    if (v === null || v === undefined) return null;
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0) {
      return undefined;
    }
    return v;
  };
  const recordId = nullableText("recordId");
  const approvedBy = nullableText("approvedBy");
  const approvedAt = nullableInt("approvedAt");
  const datasetVersion = nullableInt("datasetVersion");
  const previousVersion = nullableInt("previousVersion");
  if (
    recordId === undefined || approvedBy === undefined ||
    approvedAt === undefined || datasetVersion === undefined ||
    previousVersion === undefined
  ) {
    return bad("approval proof fields are malformed");
  }
  if (
    raw.qaVerdict !== null && raw.qaVerdict !== undefined &&
    !(QA_VERDICTS as readonly string[]).includes(raw.qaVerdict as string)
  ) {
    return bad("approval.qaVerdict is not a QA verdict");
  }
  if (typeof raw.selfApproval !== "boolean" ||
      typeof raw.previousVersionApproval !== "boolean") {
    return bad("approval.selfApproval/previousVersionApproval must be booleans");
  }
  const mark: ApprovalMark = {
    status: raw.status,
    recordId,
    approvedBy,
    approvedAt,
    datasetVersion,
    qaVerdict: (raw.qaVerdict ?? null) as QaVerdict | null,
    selfApproval: raw.selfApproval,
    previousVersionApproval: raw.previousVersionApproval,
    previousVersion,
  };
  if (mark.status === "approved") {
    if (
      mark.recordId === null || mark.approvedBy === null ||
      mark.approvedAt === null || mark.datasetVersion === null ||
      mark.qaVerdict === null || mark.qaVerdict === "fail"
    ) {
      return bad("an approved mark carries its proof (record, actor, time, version, QA verdict)");
    }
    if (mark.datasetVersion !== recordDatasetVersion) {
      return bad(
        `approved mark covers dataset version ${mark.datasetVersion} but the register record is version ${recordDatasetVersion} — approval is current at generation or the mark is unapproved (D-171)`,
      );
    }
    if (!isSaneReviewTimestamp(mark.approvedAt, nowMs)) {
      return bad("approval.approvedAt is outside the declared timestamp sanity bounds");
    }
    if (mark.previousVersionApproval || mark.previousVersion !== null) {
      return bad("an approved mark carries no previous-version declaration");
    }
  } else {
    if (
      mark.recordId !== null || mark.approvedBy !== null ||
      mark.approvedAt !== null || mark.datasetVersion !== null ||
      mark.qaVerdict !== null || mark.selfApproval
    ) {
      return bad("an unapproved mark carries no approval proof");
    }
    if (mark.previousVersionApproval !== (mark.previousVersion !== null)) {
      return bad("previousVersionApproval and previousVersion must agree");
    }
    if (
      mark.previousVersion !== null &&
      (mark.previousVersion < 1 ||
        mark.previousVersion >= recordDatasetVersion)
    ) {
      return bad("previousVersion must be a strictly older dataset version");
    }
  }
  return { ok: true, mark };
}

/**
 * The register-record mark for a report whose hashed
 * header carries a BOUND-version approval (PS-17 review
 * M7; volume base approval D-219, stakeout design
 * approval D-184): the register record's datasetVersion
 * is the CURRENT version at generation, and both
 * validateApprovalMark and the 0007 CHECK require an
 * approved register mark to cover exactly that version —
 * copying a stale bound mark verbatim made the register
 * record unsyncable forever. Declared handling: an
 * approved bound mark covering the register version
 * stands; an approved bound mark on an older version
 * downgrades to unapproved WITH the previous-version
 * declaration naming the bound version (the bound proof
 * itself stays in the hashed header/summary, untouched);
 * a bound mark on a NEWER version than the register
 * (stakeout design version ahead of the as-built) cannot
 * be declared as previous and downgrades plain. The
 * register mark therefore always describes approval of
 * the register version itself (D-171 semantics).
 */
export function registerApprovalMark(
  headerMark: ApprovalMark,
  registerDatasetVersion: number,
): ApprovalMark {
  if (headerMark.status !== "approved") {
    // A previous-version declaration naming a version at
    // or ahead of the register version (stakeout design
    // side) is not declarable on the register either.
    return headerMark.previousVersion !== null &&
      headerMark.previousVersion >= registerDatasetVersion
      ? { ...UNAPPROVED_APPROVAL_MARK }
      : headerMark;
  }
  if (headerMark.datasetVersion === registerDatasetVersion) {
    return headerMark;
  }
  const bound = headerMark.datasetVersion;
  return {
    ...UNAPPROVED_APPROVAL_MARK,
    previousVersionApproval:
      bound !== null && bound >= 1 && bound < registerDatasetVersion,
    previousVersion:
      bound !== null && bound >= 1 && bound < registerDatasetVersion
        ? bound
        : null,
  };
}

/** The declared unapproved mark (downgrade target, P-07 M5). */
export const UNAPPROVED_APPROVAL_MARK: ApprovalMark = {
  status: "unapproved",
  recordId: null,
  approvedBy: null,
  approvedAt: null,
  datasetVersion: null,
  qaVerdict: null,
  selfApproval: false,
  previousVersionApproval: false,
  previousVersion: null,
};

/**
 * One-line approval header text for export files (D-171),
 * ASCII and deterministic (the approval time renders as ISO
 * 8601 UTC from the stored epoch ms). `currentVersion` is the
 * version being exported.
 */
export function approvalHeaderLine(
  mark: ApprovalMark,
  currentVersion: number,
): string {
  if (mark.status === "approved") {
    const at =
      mark.approvedAt === null
        ? ""
        : new Date(mark.approvedAt).toISOString();
    // Header-injection defence (P-07 minor): the actor id is
    // interpolated into CSV/TXT/XYZ/DXF/KML header lines, so
    // control characters (CR/LF above all) can never reach the
    // file even from a poisoned local record.
    const by = (mark.approvedBy ?? "").replace(
      /[\u0000-\u001f\u007f]+/g,
      " ",
    );
    return (
      `approval: approved by ${by} at ${at}, ` +
      `dataset version ${mark.datasetVersion ?? currentVersion}, ` +
      `QA verdict ${mark.qaVerdict ?? ""}` +
      (mark.selfApproval ? ", self-approval (sole approver)" : "")
    );
  }
  return (
    `UNAPPROVED (PS-14 D-171): dataset version ${currentVersion} ` +
    `has no current approval` +
    (mark.previousVersionApproval
      ? ` (approval exists on previous version ${mark.previousVersion ?? ""})`
      : "")
  );
}
