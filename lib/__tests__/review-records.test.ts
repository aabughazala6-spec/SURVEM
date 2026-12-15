/**
 * PS-14 P-03 review application layer (§3.3, D-165–D-176):
 * gates, submit/approve/reject records + audit/outbox hooks,
 * separation of duties, QA gate, sole-approver self-approval,
 * archived freeze, converter round-trip + poisoned shapes.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import { archiveDataset, getDatasetById } from "../datasets";
import {
  approveReview,
  getReviewContext,
  listReviewRecords,
  rejectReview,
  submitReview,
} from "../review-records";
import type { ReviewRecord } from "../review-types";
import {
  reviewRecordFromCloud,
  reviewRecordToCloud,
} from "../sync-convert";
import { createTestDb, destroyTestDb } from "./db-helpers";
import {
  TEST_CRS,
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  OUTSIDER_ID,
  makeDatasetAs,
  makeProjectAs,
  seedCrsProject,
} from "./permissions-helpers";
import { savedRun } from "./qa-runs-helpers";

let db: SurvemDb;
beforeEach(() => {
  db = createTestDb();
});
afterEach(async () => {
  await destroyTestDb(db);
});

describe("review gates (D-166)", () => {
  it("Field reads state/history but cannot submit or decide; outsider sees not-found", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const submitted = await submitReview(
      project.id, dataset.id, "ready", db, ENGINEER_ID,
    );
    expect(submitted.ok).toBe(true);

    const fieldSubmit = await submitReview(
      project.id, dataset.id, null, db, FIELD_ID,
    );
    expect(fieldSubmit).toEqual({
      ok: false,
      errors: ["permission denied: submitReview requires admin or engineer"],
    });
    const fieldApprove = await approveReview(
      project.id, dataset.id, null, db, FIELD_ID,
    );
    expect(fieldApprove.ok).toBe(false);
    const fieldReject = await rejectReview(
      project.id, dataset.id, "no", db, FIELD_ID,
    );
    expect(fieldReject.ok).toBe(false);

    const context = await getReviewContext(
      project.id, dataset.id, db, FIELD_ID,
    );
    expect(context.ok && context.value.state.status).toBe("submitted");
    const history = await listReviewRecords(
      project.id, dataset.id, {}, db, FIELD_ID,
    );
    expect(history.ok && history.value.length).toBe(1);

    const outsider = await getReviewContext(
      project.id, dataset.id, db, OUTSIDER_ID,
    );
    expect(outsider).toEqual({
      ok: false,
      errors: [`dataset ${dataset.id} not found in project ${project.id}`],
    });
    const outsiderSubmit = await submitReview(
      project.id, dataset.id, null, db, OUTSIDER_ID,
    );
    expect(outsiderSubmit).toEqual(outsider);
  });
});

describe("submit → approve (D-165/D-167/D-169/D-174)", () => {
  it("approval requires QA on the version, records evidence + audit/outbox, no version bump", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const before = await getDatasetById(project.id, dataset.id, db, ADMIN_ID);
    expect(before.ok).toBe(true);
    const version = before.ok ? before.value.version : -1;

    const submitted = await submitReview(
      project.id, dataset.id, "please review", db, ENGINEER_ID,
    );
    expect(submitted.ok).toBe(true);
    if (!submitted.ok) return;
    expect(submitted.value.datasetVersion).toBe(version);
    expect(submitted.value.comment).toBe("please review");

    // No QA run yet: approval blocked by name (D-169).
    const blocked = await approveReview(
      project.id, dataset.id, null, db, ADMIN_ID,
    );
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.errors[0]).toContain("review-qa-missing");
    }

    const qa = await savedRun(db, project.id, dataset.id);
    const approved = await approveReview(
      project.id, dataset.id, "looks good", db, ADMIN_ID,
    );
    expect(approved.ok).toBe(true);
    if (!approved.ok) return;
    expect(approved.value.submissionId).toBe(submitted.value.id);
    expect(approved.value.qaRunId).toBe(qa.run.id);
    expect(approved.value.qaVerdict).toBe(qa.run.verdict);
    expect(approved.value.selfApproval).toBe(false);

    const context = await getReviewContext(
      project.id, dataset.id, db, ADMIN_ID,
    );
    expect(context.ok && context.value.state.approvalCurrent).toBe(true);

    const after = await getDatasetById(project.id, dataset.id, db, ADMIN_ID);
    expect(after.ok && after.value.version).toBe(version);

    const audit = await db.auditLog
      .where("projectId")
      .equals(project.id)
      .toArray();
    const actions = audit.map((entry) => entry.action);
    expect(actions).toContain("review.submit");
    expect(actions).toContain("review.approve");
    const outbox = await db.syncOutbox
      .where("projectId")
      .equals(project.id)
      .toArray();
    expect(
      outbox.filter((entry) => entry.entity === "reviewRecords").length,
    ).toBe(2);
  });

  it("submitter cannot approve own submission while another approver exists", async () => {
    const { project, dataset } = await seedCrsProject(db);
    await savedRun(db, project.id, dataset.id);
    const submitted = await submitReview(
      project.id, dataset.id, null, db, ADMIN_ID,
    );
    expect(submitted.ok).toBe(true);
    const self = await approveReview(
      project.id, dataset.id, null, db, ADMIN_ID,
    );
    expect(self.ok).toBe(false);
    if (!self.ok) expect(self.errors[0]).toContain("review-self-approval");
    // The engineer can decide the admin's submission.
    const byEngineer = await approveReview(
      project.id, dataset.id, null, db, ENGINEER_ID,
    );
    expect(byEngineer.ok).toBe(true);
  });

  it("sole approver self-approval is allowed and recorded (D-167)", async () => {
    const project = await makeProjectAs(db, ADMIN_ID);
    const dataset = await makeDatasetAs(
      db, project.id, ADMIN_ID, "Solo", "field", TEST_CRS,
    );
    await savedRun(db, project.id, dataset.id);
    await submitReview(project.id, dataset.id, null, db, ADMIN_ID);
    const context = await getReviewContext(
      project.id, dataset.id, db, ADMIN_ID,
    );
    expect(context.ok && context.value.soleApprover).toBe(true);
    const approved = await approveReview(
      project.id, dataset.id, null, db, ADMIN_ID,
    );
    expect(approved.ok).toBe(true);
    if (approved.ok) expect(approved.value.selfApproval).toBe(true);
  });

  it("QA fail on the version blocks approval (D-169)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const qa = await savedRun(db, project.id, dataset.id);
    await db.qaRuns.add({
      ...qa.run,
      id: crypto.randomUUID(),
      name: "QA-FAIL",
      verdict: "fail",
      createdAt: qa.run.createdAt + 1000,
    });
    await submitReview(project.id, dataset.id, null, db, ENGINEER_ID);
    const blocked = await approveReview(
      project.id, dataset.id, null, db, ADMIN_ID,
    );
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.errors[0]).toContain("review-qa-failed");
  });
});

describe("reject → resubmit (D-165/D-172) and archived freeze (D-176)", () => {
  it("reason mandatory; resubmission is a new record, history kept", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const first = await submitReview(
      project.id, dataset.id, null, db, ENGINEER_ID,
    );
    expect(first.ok).toBe(true);
    const noReason = await rejectReview(
      project.id, dataset.id, "  ", db, ADMIN_ID,
    );
    expect(noReason.ok).toBe(false);
    if (!noReason.ok) {
      expect(noReason.errors[0]).toContain("review-reason-required");
    }
    const rejected = await rejectReview(
      project.id, dataset.id, "codes clash", db, ADMIN_ID,
    );
    expect(rejected.ok).toBe(true);
    if (rejected.ok) expect(rejected.value.comment).toBe("codes clash");

    const second = await submitReview(
      project.id, dataset.id, "fixed", db, ENGINEER_ID,
    );
    expect(second.ok).toBe(true);
    if (first.ok && second.ok) {
      expect(second.value.id).not.toBe(first.value.id);
    }
    const history = await listReviewRecords(
      project.id, dataset.id, {}, db, ADMIN_ID,
    );
    expect(history.ok && history.value.length).toBe(3);
    // Newest first.
    if (history.ok) {
      expect(history.value[0]?.transition).toBe("submitted");
    }
  });

  it("archived dataset: no new transitions, history readable marked", async () => {
    const { project, dataset } = await seedCrsProject(db);
    await submitReview(project.id, dataset.id, null, db, ENGINEER_ID);
    const archived = await archiveDataset(
      project.id, dataset.id, db, ADMIN_ID,
    );
    expect(archived.ok).toBe(true);
    const approve = await approveReview(
      project.id, dataset.id, null, db, ADMIN_ID,
    );
    expect(approve.ok).toBe(false);
    if (!approve.ok) expect(approve.errors[0]).toContain("review-archived");
    const context = await getReviewContext(
      project.id, dataset.id, db, FIELD_ID,
    );
    expect(context.ok && context.value.archived).toBe(true);
    expect(context.ok && context.value.state.status).toBe("submitted");
  });
});

describe("review converter (D-174)", () => {
  const base: ReviewRecord = {
    id: "00000000-0000-4000-8000-000000000041",
    datasetId: "00000000-0000-4000-8000-000000000042",
    datasetVersion: 3,
    transition: "approved",
    submissionId: "00000000-0000-4000-8000-000000000043",
    comment: "ok",
    qaRunId: "00000000-0000-4000-8000-000000000044",
    qaVerdict: "pass-with-warnings",
    selfApproval: true,
    createdBy: "00000000-0000-4000-8000-000000000045",
    createdAt: 1_700_000_000_000,
  };

  it("round-trips an approval record", () => {
    const cloud = reviewRecordToCloud(base);
    expect(cloud.transition).toBe("approved");
    expect(cloud.qa_verdict).toBe("pass-with-warnings");
    expect(reviewRecordFromCloud(cloud)).toEqual(base);
  });

  it("refuses poisoned shapes by name in both directions", () => {
    expect(() =>
      reviewRecordToCloud({ ...base, qaVerdict: "fail" }),
    ).toThrow(/fail QA verdict/);
    expect(() =>
      reviewRecordToCloud({ ...base, submissionId: null }),
    ).toThrow(/names the submission/);
    expect(() =>
      reviewRecordFromCloud({
        ...reviewRecordToCloud(base),
        transition: "rejected",
        qa_run_id: null,
        qa_verdict: null,
        self_approval: false,
        comment: null,
      }),
    ).toThrow(/rejection always carries/);
  });
});
