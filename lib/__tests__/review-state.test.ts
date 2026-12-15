/**
 * Review state + guards — SURVEM-PS-14 P-02 (D-165–D-172).
 * Pure-layer tests: derivation, currency (D-170), separation
 * of duties (D-167), version binding (D-168), QA gate (D-169),
 * rejection reason (D-172), archived freeze (D-176).
 */
import { describe, expect, it } from "vitest";
import {
  checkApproveReview,
  checkRejectReview,
  checkSubmitReview,
  deriveReviewState,
  type ReviewGuardContext,
} from "../review-state";
import type { ReviewRecord } from "../review-types";

let seq = 0;
function record(
  partial: Partial<ReviewRecord> & Pick<ReviewRecord, "transition">,
): ReviewRecord {
  seq += 1;
  return {
    id: `rec-${seq}`,
    datasetId: "ds-1",
    datasetVersion: 3,
    submissionId: null,
    comment: null,
    qaRunId: null,
    qaVerdict: null,
    selfApproval: false,
    createdBy: "engineer-1",
    createdAt: 1_700_000_000_000 + seq * 1000,
    ...partial,
  };
}

function context(
  records: ReviewRecord[],
  partial: Partial<ReviewGuardContext> = {},
): ReviewGuardContext {
  return {
    state: deriveReviewState(records, 3),
    datasetStatus: "active",
    actorId: "admin-1",
    ...partial,
  };
}

/** A valid submission+approval chain (P-07 M1: an orphan
 *  approval no longer derives anything). */
function approvedChain(datasetVersion = 3): ReviewRecord[] {
  const submitted = record({ transition: "submitted", datasetVersion });
  const approved = record({
    transition: "approved",
    datasetVersion,
    submissionId: submitted.id,
    qaRunId: "qa-1",
    qaVerdict: "pass",
    createdBy: "admin-1",
  });
  return [submitted, approved];
}

describe("deriveReviewState (D-165/D-170)", () => {
  it("no records is draft, current, no approval", () => {
    const state = deriveReviewState([], 3);
    expect(state.status).toBe("draft");
    expect(state.current).toBe(true);
    expect(state.approvalCurrent).toBe(false);
    expect(state.latest).toBeNull();
  });

  it("latest transition wins regardless of input order", () => {
    const submitted = record({ transition: "submitted" });
    const approved = record({
      transition: "approved",
      submissionId: submitted.id,
      qaRunId: "qa-1",
      qaVerdict: "pass",
      createdBy: "admin-1",
    });
    const state = deriveReviewState([approved, submitted], 3);
    expect(state.status).toBe("approved");
    expect(state.approval?.id).toBe(approved.id);
    expect(state.approvalCurrent).toBe(true);
    expect(state.pendingSubmission).toBeNull();
  });

  it("version bump makes approval previous-version (D-170)", () => {
    const state = deriveReviewState(approvedChain(3), 4);
    expect(state.status).toBe("approved");
    expect(state.current).toBe(false);
    expect(state.recordVersion).toBe(3);
    expect(state.approvalCurrent).toBe(false);
  });

  it("pending submission is exposed; rejection clears it", () => {
    const submitted = record({ transition: "submitted" });
    expect(
      deriveReviewState([submitted], 3).pendingSubmission?.id,
    ).toBe(submitted.id);
    const rejected = record({
      transition: "rejected",
      submissionId: submitted.id,
      comment: "fix codes",
      createdBy: "admin-1",
    });
    const state = deriveReviewState([submitted, rejected], 3);
    expect(state.status).toBe("rejected");
    expect(state.pendingSubmission).toBeNull();
  });
});

describe("checkSubmitReview", () => {
  it("allows submit from draft, rejected, and stale states", () => {
    expect(checkSubmitReview(context([])).ok).toBe(true);
    const sub = record({ transition: "submitted" });
    const rejected = record({
      transition: "rejected",
      submissionId: sub.id,
      comment: "no",
      createdBy: "admin-1",
    });
    expect(checkSubmitReview(context([sub, rejected])).ok).toBe(true);
    expect(checkSubmitReview(context(approvedChain(2))).ok).toBe(true);
    const staleSubmitted = record({
      transition: "submitted",
      datasetVersion: 2,
    });
    expect(checkSubmitReview(context([staleSubmitted])).ok).toBe(true);
  });

  it("refuses double submit and submit-when-approved by name", () => {
    const submitted = record({ transition: "submitted" });
    const double = checkSubmitReview(context([submitted]));
    expect(double.ok).toBe(false);
    if (!double.ok) {
      expect(double.refusal.code).toBe("review-already-submitted");
    }
    const again = checkSubmitReview(context(approvedChain(3)));
    expect(again.ok).toBe(false);
    if (!again.ok) {
      expect(again.refusal.code).toBe("review-already-approved");
    }
  });

  it("refuses on archived dataset (D-176) and over-long comment", () => {
    const archived = checkSubmitReview(
      context([], { datasetStatus: "archived" }),
    );
    expect(archived.ok).toBe(false);
    if (!archived.ok) expect(archived.refusal.code).toBe("review-archived");
    const long = checkSubmitReview(
      context([], { comment: "x".repeat(2001) }),
    );
    expect(long.ok).toBe(false);
    if (!long.ok) {
      expect(long.refusal.code).toBe("review-comment-too-long");
    }
  });

  it("normalizes comment: trimmed, blank becomes null", () => {
    const result = checkSubmitReview(context([], { comment: "  ready  " }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.comment).toBe("ready");
    const blank = checkSubmitReview(context([], { comment: "   " }));
    if (blank.ok) expect(blank.comment).toBeNull();
  });
});

describe("checkApproveReview (D-167/D-168/D-169)", () => {
  const submitted = () => record({ transition: "submitted" });
  const qaPass = {
    qaRunId: "qa-1",
    verdict: "pass" as const,
    datasetVersion: 3,
  };

  it("approves with QA pass, carrying evidence fields", () => {
    const sub = submitted();
    const result = checkApproveReview({
      ...context([sub]),
      soleApprover: false,
      latestQa: qaPass,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.submission.id).toBe(sub.id);
      expect(result.selfApproval).toBe(false);
      expect(result.qaRunId).toBe("qa-1");
      expect(result.qaVerdict).toBe("pass");
    }
  });

  it("pass-with-warnings proceeds, verdict recorded (D-169)", () => {
    const result = checkApproveReview({
      ...context([submitted()]),
      soleApprover: false,
      latestQa: { ...qaPass, verdict: "pass-with-warnings" },
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.qaVerdict).toBe("pass-with-warnings");
  });

  it("no QA run on this version blocks; stale QA blocks", () => {
    for (const latestQa of [
      null,
      { ...qaPass, datasetVersion: 2 },
    ]) {
      const result = checkApproveReview({
        ...context([submitted()]),
        soleApprover: false,
        latestQa,
      });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.refusal.code).toBe("review-qa-missing");
    }
  });

  it("QA fail blocks (D-169)", () => {
    const result = checkApproveReview({
      ...context([submitted()]),
      soleApprover: false,
      latestQa: { ...qaPass, verdict: "fail" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.refusal.code).toBe("review-qa-failed");
  });

  it("submitter cannot approve self; sole approver may, declared", () => {
    const sub = record({ transition: "submitted", createdBy: "admin-1" });
    const blocked = checkApproveReview({
      ...context([sub]),
      soleApprover: false,
      latestQa: qaPass,
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.refusal.code).toBe("review-self-approval");
    }
    const allowed = checkApproveReview({
      ...context([sub]),
      soleApprover: true,
      latestQa: qaPass,
    });
    expect(allowed.ok).toBe(true);
    if (allowed.ok) expect(allowed.selfApproval).toBe(true);
  });

  it("approving a stale submission is a named refusal (D-168)", () => {
    const sub = record({ transition: "submitted", datasetVersion: 2 });
    const result = checkApproveReview({
      ...context([sub]),
      soleApprover: false,
      latestQa: qaPass,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.refusal.code).toBe("review-stale-version");
  });

  it("no pending submission and archived dataset refuse by name", () => {
    const none = checkApproveReview({
      ...context([]),
      soleApprover: false,
      latestQa: qaPass,
    });
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.refusal.code).toBe("review-no-submission");
    const archived = checkApproveReview({
      ...context([submitted()], { datasetStatus: "archived" }),
      soleApprover: false,
      latestQa: qaPass,
    });
    expect(archived.ok).toBe(false);
    if (!archived.ok) expect(archived.refusal.code).toBe("review-archived");
  });
});

describe("checkRejectReview (D-172)", () => {
  it("reason is mandatory and stored trimmed", () => {
    const sub = record({ transition: "submitted" });
    for (const comment of [undefined, null, "", "   "]) {
      const result = checkRejectReview(context([sub], { comment }));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.refusal.code).toBe("review-reason-required");
      }
    }
    const ok = checkRejectReview(
      context([sub], { comment: "  codes clash  " }),
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.comment).toBe("codes clash");
  });

  it("submitter may reject own submission (declared)", () => {
    const sub = record({ transition: "submitted", createdBy: "admin-1" });
    const result = checkRejectReview(
      context([sub], { comment: "withdrawing" }),
    );
    expect(result.ok).toBe(true);
  });
});
