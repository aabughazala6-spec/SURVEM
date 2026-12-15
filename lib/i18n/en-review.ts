/**
 * English review/approval messages — SURVEM-PS-14 (D-177).
 * Panel labels, state names, report approval block, and the
 * named-refusal templates the error localizer maps to.
 */
export const enReview = {
  "review.title": "Review and approval",
  "sync.reviewRecordsTableMissing": "Cloud review_records table does not exist yet (migration 0007 not applied): sync proceeds for all other records; review decision entries stay pending until 0007 is applied.",
  "review.loading": "Loading review state…",
  "review.fieldNote":
    "Field members can read the review state and history; submitting and deciding are Admin/Engineer only.",
  "review.working": "Working…",
  "review.status.draft": "Draft — not submitted",
  "review.status.submitted": "Submitted — awaiting decision",
  "review.status.approved": "Approved",
  "review.status.rejected": "Rejected",
  "review.stateSummary":
    "State: {status} • dataset version {version}",
  "review.previousVersion":
    "The latest decision is on previous dataset version {recordVersion}; the current version is {version} — the approval does not cover the current data.",
  "review.approvedSummary":
    "Approved by {by} at {when} on dataset version {version} • QA verdict {verdict}",
  "review.selfApprovalMark": "Self-approval (sole approver, declared)",
  "review.passWithWarningsMark":
    "Approved with QA pass-with-warnings (declared)",
  "review.submittedSummary":
    "Submitted by {by} at {when} on dataset version {version}",
  "review.rejectedSummary":
    "Rejected by {by} at {when} on dataset version {version}",
  "review.reason": "Reason: {reason}",
  "review.comment": "Comment: {comment}",
  "review.qaGate": "QA gate (latest run on this version): {verdict}",
  "review.qaGateNone":
    "QA gate: no stored QA run on this version — approval is blocked until QA runs on this version.",
  "review.qaGateFail":
    "QA gate: latest verdict is fail — approval is blocked until QA passes.",
  "review.archivedNote":
    "This dataset or its project is archived: no new submission or decision is allowed; the history below stays readable.",
  "review.invalidRecordsNote":
    "{count} stored record(s) do not form a valid decision chain (orphan, parallel, or insane timestamp) and are ignored in the state above — they stay in the history below, declared, and do not block new decisions.",
  "review.previousApprovalNote":
    "Approval exists on previous dataset version {version}; it does not cover the current version.",
  "review.selfApprovalBlockedNote":
    "You submitted this version: separation of duties means another admin or engineer must approve it (rejecting your own submission stays allowed).",
  "review.commentLabel": "Comment (optional)",
  "review.reasonLabel": "Rejection reason (mandatory)",
  "review.submit": "Submit current version for review",
  "review.approve": "Approve",
  "review.reject": "Reject",
  "review.selfApprovalNote":
    "You submitted this version and are the only member who can approve: approving records a declared self-approval.",
  "review.historyTitle": "Decision history",
  "review.historyEmpty": "No review decisions recorded for this dataset yet.",
  "review.historyLoading": "Loading decision history…",
  "review.historyError": "Could not load the decision history: {error}",
  "review.loadMore": "Load more",
  "review.recordSummary":
    "{transition} • dataset version {version} • by {by} • {when}",
  "review.transition.submitted": "Submitted",
  "review.transition.approved": "Approved",
  "review.transition.rejected": "Rejected",
  "review.recordQa": "QA verdict {verdict}",
  // Report approval block / mark (D-171/D-173)
  "report.unapprovedMark": "UNAPPROVED",
  "report.print.approval": "Approval",
  "report.approval.approved":
    "Approved by {by} at {when} • dataset version {version} • QA verdict {verdict}",
  "report.approval.unapproved":
    "Not approved — no current approval covers this dataset version.",
  "report.approval.previousVersion":
    "Not approved for the current version — approval exists on previous dataset version {version}.",
  "report.approval.selfApproval": "Self-approval (sole approver, declared)",
  "report.approvalBlock.title": "System approval (recorded decision)",
  "report.warning.unapproved":
    "This report was generated without a current approval and is marked UNAPPROVED.",
  "report.warning.approval-previous-version":
    "Approval exists on a previous dataset version only; this report is marked UNAPPROVED for the current version.",
  "report.warning.approval-source-version-differs":
    "The approval covers the current dataset version; this report's content is a source run from a different dataset version — the approval does not certify the source run's version.",
  // Named refusals (error localizer templates; English = original)
  "error.syncReviewTableMissingNote": "cloud review_records table does not exist yet (migration 0007 has not been applied — owner step): sync proceeds for all other records and review decision entries are held pending (PS-14 deployment order: apply 0007 before this code goes live)",
  "error.syncReviewHeldPending": "cloud review_records table does not exist yet (migration 0007 has not been applied — owner step); review decision entries stay pending locally",
  "error.syncReviewAuditHeldPending":
    "cloud review_records table does not exist yet (migration 0007 has not been applied — owner step); review audit rows stay pending with the review decision entries",
  "error.syncReviewAuditHeldRecord":
    "review audit row held: decision record {id} has not landed in the cloud yet; the audit row stays pending with it",
  "error.syncReportApprovalNotSent":
    "reports record {id}: approval mark not sent — cloud reports.approval column does not exist yet (migration 0007 pending); the register row syncs without it, the local mark is preserved, and other devices read the absence as pre-PS-14, never as approved",
  "error.syncReviewDecisionHeld":
    "review decision {id} held: its submission {submissionId} has not landed in the cloud yet — the submitter must sync first; the decision stays pending, nothing else is blocked",
  "error.syncReviewApprovalHeldQa":
    "review approval {id} held: its QA evidence run {qaRunId} has not landed in the cloud yet — the QA creator must sync first; the approval stays pending, nothing else is blocked",
  "error.syncReportsApprovalColumnMissing":
    "cloud reports.approval column does not exist yet (migration 0007 partially applied); report rows pushed without approval marks — local marks are preserved, other devices read the absence as pre-PS-14, never as approved",
  "error.syncApprovalMarkDowngraded":
    "{carrier}: approval mark names review record {id} which does not verify against the decision records — downgraded to UNAPPROVED, never displayed as approved (P-07 M5)",
  "error.syncReportMarkPreserved":
    "reports record {id}: cloud row carries no approval mark (pre-0007); the local mark is preserved",
  "error.reviewArchived":
    "review-archived: the dataset is archived — no new submission or decision is allowed, the history stays readable",
  "error.reviewArchivedProject":
    "review-archived: the project is archived — no new submission or decision is allowed, the history stays readable",
  "error.reviewAlreadySubmitted":
    "review-already-submitted: dataset version {version} is already submitted and awaiting a decision",
  "error.reviewAlreadyApproved":
    "review-already-approved: dataset version {version} is already approved",
  "error.reviewNoSubmission":
    "review-no-submission: there is no pending submission to decide",
  "error.reviewStaleVersion":
    "review-stale-version: the pending submission is on dataset version {submittedVersion}, but the current version is {version} — submit the current version first",
  "error.reviewSelfApproval":
    "review-self-approval: the submitter cannot approve their own submission — another admin or engineer must decide",
  "error.reviewQaMissing":
    "review-qa-missing: no stored QA run exists on dataset version {version} — run QA on this version before approval",
  "error.reviewQaFailed":
    "review-qa-failed: the latest QA run on dataset version {version} has verdict fail — approval is blocked until QA passes",
  "error.reviewReasonRequired":
    "review-reason-required: a rejection reason is mandatory",
  "error.reviewCommentTooLong":
    "review-comment-too-long: the comment exceeds {max} characters",
} as const;

export type EnReview = typeof enReview;
