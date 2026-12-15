/**
 * PS-14 independent-review (P-07) regression proofs: B1, M1–M7
 * and the minors. Each test names the finding it pins; the
 * repro shapes come from the reviewer's /tmp/ps14-review
 * scripts (orphan/future approval, parallel submissions,
 * previous-version mark loss, header injection, fabricated
 * register marks, pre-1970 stamps, archived-project submit).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import { DEFAULT_EXPORT_PARAMETERS } from "../export-types";
import { generateExport } from "../export-runs";
import { archiveProject } from "../projects";
import { DEFAULT_QA_PARAMETERS } from "../qa-types";
import {
  approveReview,
  getReviewContext,
  submitReview,
} from "../review-records";
import {
  approvalHeaderLine,
  approvalMark,
  checkApproveReview,
  deriveReviewState,
  normalizeReviewComment,
} from "../review-state";
import type { ReviewRecord } from "../review-types";
import { generateReport } from "../report-runs";
import { adoptProject } from "../sync-adoption";
import { saveConflictCopy } from "../sync-conflict-copy";
import type { CloudRow } from "../sync-convert";
import { exportRecordFromCloud } from "../sync-convert-records";
import { reportRecordFromCloud } from "../sync-convert-reports";
import { reviewRecordFromCloud } from "../sync-convert-review";
import { executeSyncProject } from "../sync-engine";
import { pullCloudProject } from "../sync-queries";
import { createTestDb, destroyTestDb } from "./db-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  seedCrsProject,
} from "./permissions-helpers";
import { savedRun } from "./qa-runs-helpers";
import { ADMIN, ENGINEER, MockCloud, seedProject } from "./sync-engine-helpers";
import { addMember } from "../memberships";

const BASE = 1_700_000_000_000; // 2023-11, sane
const NOW = BASE + 100_000;

function rec(partial: Partial<ReviewRecord> & Pick<ReviewRecord, "id" | "transition">): ReviewRecord {
  return {
    datasetId: "ds",
    datasetVersion: 1,
    submissionId: null,
    comment: null,
    qaRunId: null,
    qaVerdict: null,
    selfApproval: false,
    createdBy: "u1",
    createdAt: BASE,
    ...partial,
  };
}
const sub = (id: string, at: number, v = 1, by = "u1") =>
  rec({ id, transition: "submitted", createdAt: BASE + at, datasetVersion: v, createdBy: by });
const appr = (id: string, subId: string, at: number, v = 1, by = "u2") =>
  rec({
    id, transition: "approved", submissionId: subId, qaRunId: "q1",
    qaVerdict: "pass", createdAt: BASE + at, datasetVersion: v, createdBy: by,
  });

describe("B1/M1 chain derivation", () => {
  it("orphan approval derives nothing and does not brick the workflow", () => {
    const orphan = appr("a-orphan", "missing", 1);
    const state = deriveReviewState([orphan], 1, NOW);
    expect(state.status).toBe("draft");
    expect(state.approvalCurrent).toBe(false);
    expect(state.invalidRecords.map((r) => r.id)).toEqual(["a-orphan"]);
    // Real chain afterwards approves normally.
    const real = deriveReviewState(
      [orphan, sub("s1", 2), appr("a1", "s1", 3)], 1, NOW,
    );
    expect(real.status).toBe("approved");
    expect(real.approvalCurrent).toBe(true);
  });

  it("future-dated (2999) approval is ignored; resubmission stays approvable", () => {
    const future = appr("a-future", "s1", 0);
    future.createdAt = Date.UTC(2999, 0, 1);
    const state = deriveReviewState(
      [sub("s1", 1), future, sub("s2", 2, 2)], 2, NOW,
    );
    expect(state.status).toBe("submitted");
    expect(state.pendingSubmission?.id).toBe("s2");
    expect(state.invalidRecords.map((r) => r.id)).toContain("a-future");
    const judged = checkApproveReview({
      state, datasetStatus: "active", actorId: "u2",
      soleApprover: false,
      latestQa: { qaRunId: "q", verdict: "pass", datasetVersion: 2 },
    });
    expect(judged.ok).toBe(true);
  });

  it("converter refuses future and pre-1970/pre-floor stamps by name", () => {
    const row = {
      id: "aaaaaaaa-0000-4000-8000-000000000001", dataset_id: "ds",
      dataset_version: 1, transition: "approved",
      submission_id: "bbbbbbbb-0000-4000-8000-000000000002",
      comment: null, qa_run_id: "cccccccc-0000-4000-8000-000000000003",
      qa_verdict: "pass", self_approval: true, created_by: "mallory",
      created_at: "2999-01-01T00:00:00.000Z",
    };
    expect(() => reviewRecordFromCloud(row)).toThrow(/sanity bounds/);
    expect(() =>
      reviewRecordFromCloud({ ...row, created_at: "1960-01-01T00:00:00.000Z" }),
    ).toThrow(/sanity bounds/);
  });

  it("C: parallel rejection cannot erase an approval", () => {
    const state = deriveReviewState([
      sub("s1", 1), sub("s2", 2, 1, "u2"), appr("a1", "s1", 3),
      rec({ id: "r2", transition: "rejected", submissionId: "s2", comment: "no", createdAt: BASE + 4 }),
    ], 1, NOW);
    expect(state.status).toBe("approved");
    expect(state.approvalCurrent).toBe(true);
    expect(state.invalidRecords.map((r) => r.id)).toEqual(["s2", "r2"]);
  });

  it("C2: late parallel submission after approval is ignored", () => {
    const state = deriveReviewState(
      [sub("s1", 1), appr("a1", "s1", 3), sub("s2", 4, 1, "u2")], 1, NOW,
    );
    expect(state.status).toBe("approved");
    expect(state.approvalCurrent).toBe(true);
  });

  it("separation-of-duties forgery derives nothing", () => {
    const forged = appr("a1", "s1", 2, 1, "u1"); // submitter, undeclared
    const state = deriveReviewState([sub("s1", 1), forged], 1, NOW);
    expect(state.status).toBe("submitted");
    expect(state.approvalCurrent).toBe(false);
  });

  it("decision stamped before its submission (clock skew) still decides", () => {
    const state = deriveReviewState(
      [sub("s1", 10), appr("a1", "s1", 5)], 1, NOW,
    );
    expect(state.status).toBe("approved");
  });
});

describe("M2 previous-version declaration survives resubmission/rejection", () => {
  it("A: resubmit on new version keeps previousVersionApproval", () => {
    const state = deriveReviewState(
      [sub("s1", 1), appr("a1", "s1", 2), sub("s2", 3, 2)], 2, NOW,
    );
    const mark = approvalMark(state);
    expect(mark.status).toBe("unapproved");
    expect(mark.previousVersionApproval).toBe(true);
    expect(mark.previousVersion).toBe(1);
    expect(approvalHeaderLine(mark, 2)).toContain("previous version 1");
  });

  it("rejection on new version keeps the declaration", () => {
    const state = deriveReviewState([
      sub("s1", 1), appr("a1", "s1", 2), sub("s2", 3, 2),
      rec({ id: "r2", transition: "rejected", submissionId: "s2", comment: "no", createdAt: BASE + 4, datasetVersion: 2 }),
    ], 2, NOW);
    expect(approvalMark(state).previousVersion).toBe(1);
  });
});

describe("minors: header injection + comment parity", () => {
  it("CRLF in approvedBy cannot inject a header line", () => {
    const evil = appr("a9", "s1", 5, 1, "x\r\nPWNED,1,2,3");
    const state = deriveReviewState([sub("s1", 1), evil], 1, NOW);
    const line = approvalHeaderLine(approvalMark(state), 1);
    expect(line).not.toContain("\r");
    expect(line).not.toContain("\n");
  });

  it("comment bound counts code points (Postgres char_length parity)", () => {
    const emoji = "😀".repeat(2000); // 4000 UTF-16 units, 2000 code points
    expect(normalizeReviewComment(emoji).ok).toBe(true);
    expect(normalizeReviewComment("😀".repeat(2001)).ok).toBe(false);
  });

  it("converter refuses non-canonical comment edges, accepts astral text", () => {
    const base = {
      id: "n1", dataset_id: "ds", dataset_version: 1,
      transition: "submitted", submission_id: null, qa_run_id: null,
      qa_verdict: null, self_approval: false, created_by: "u",
      created_at: "2023-11-14T22:13:20.000Z",
    };
    expect(
      reviewRecordFromCloud({ ...base, comment: "😀".repeat(1500) }).comment,
    ).toHaveLength(3000);
    expect(() =>
      reviewRecordFromCloud({ ...base, comment: "\u00a0ready" }),
    ).toThrow(/canonical/);
    expect(() =>
      reviewRecordFromCloud({ ...base, comment: "\t" }),
    ).toThrow(/canonical/);
  });
});

describe("M5 register mark validation (converter half)", () => {
  const reportRow = (approval: unknown) => ({
    id: "r1", dataset_id: "ds", report_type: "coordinate-table",
    source_record_id: null,
    parameters: {
      reportType: "coordinate-table", sourceRecordId: null,
      language: "en", includeArchived: false, orientation: "portrait",
    },
    language: "en", dataset_version: 1, crs: null,
    archived_dataset: false, approval,
    content_hash: "a".repeat(64), record_count: 0,
    created_by: "mallory", created_at: "2026-01-01T00:00:00.000Z",
  });

  it("E: fabricated approved mark (version 999 vs record v1) refused", () => {
    expect(() =>
      reportRecordFromCloud(reportRow({
        status: "approved", recordId: "nope", approvedBy: "mallory",
        approvedAt: BASE, datasetVersion: 999, qaVerdict: "pass",
        selfApproval: true, previousVersionApproval: false,
        previousVersion: null,
      })),
    ).toThrow(/covers dataset version 999/);
  });

  it("E2: unapproved mark with proof remnants refused", () => {
    expect(() =>
      reportRecordFromCloud(reportRow({
        status: "unapproved", recordId: null, approvedBy: null,
        approvedAt: BASE, datasetVersion: 7, qaVerdict: null,
        selfApproval: false, previousVersionApproval: false,
        previousVersion: 3,
      })),
    ).toThrow(/no approval proof/);
  });

  it("export parameters are validated, not passed through", () => {
    const row = {
      id: "e1", dataset_id: "ds", format: "csv", kind: "points",
      dataset_version: 1, crs: null, file_name: "f.csv",
      file_hash: "a".repeat(64), file_size_bytes: 10, record_count: 0,
      created_by: "mallory", created_at: "2026-01-01T00:00:00.000Z",
    };
    const good = { ...DEFAULT_EXPORT_PARAMETERS };
    expect(exportRecordFromCloud({ ...row, parameters: good }).id).toBe("e1");
    expect(() =>
      exportRecordFromCloud({ ...row, parameters: { ...good, evil: 1 } }),
    ).toThrow(/unknown key/);
    expect(() =>
      exportRecordFromCloud({
        ...row,
        parameters: {
          ...good,
          approval: {
            status: "approved", recordId: "nope", approvedBy: "mallory",
            approvedAt: BASE, datasetVersion: 999, qaVerdict: "pass",
            selfApproval: false, previousVersionApproval: false,
            previousVersion: null,
          },
        },
      }),
    ).toThrow(/covers dataset version 999/);
    expect(() =>
      exportRecordFromCloud({
        ...row, parameters: { ...good, format: "dxf" },
      }),
    ).toThrow(/disagree/);
  });
});

// ---------------------------------------------------------------------------
// DB / sync level
// ---------------------------------------------------------------------------

let db: SurvemDb;
beforeEach(() => {
  db = createTestDb();
});
afterEach(async () => {
  await destroyTestDb(db);
});

describe("M3 archived project freezes review transitions", () => {
  it("submit and approve refuse in an archived project", async () => {
    const { project, dataset } = await seedCrsProject(db);
    await savedRun(db, project.id, dataset.id, "QA-M3");
    const submitted = await submitReview(
      project.id, dataset.id, "ready", db, ENGINEER_ID,
    );
    expect(submitted.ok).toBe(true);
    await archiveProject(project.id, db, ADMIN_ID);
    const approved = await approveReview(
      project.id, dataset.id, null, db, ADMIN_ID,
    );
    expect(approved.ok).toBe(false);
    if (!approved.ok) expect(approved.errors[0]).toContain("project is archived");
    const again = await submitReview(
      project.id, dataset.id, null, db, ENGINEER_ID,
    );
    expect(again.ok).toBe(false);
    const context = await getReviewContext(project.id, dataset.id, db, ADMIN_ID);
    expect(context.ok && context.value.archived).toBe(true);
  });
});

describe("minor: QA latest tie-break + future bound", () => {
  it("future QA run never becomes latest; ties break by id", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const mkRun = (id: string, createdAt: number, verdict: string) => ({
      id, datasetId: dataset.id, name: id, datasetVersion: dataset.version,
      crs: null, units: { distance: "metres" as const },
      parameters: DEFAULT_QA_PARAMETERS,
      examined: {
        points: 0, observations: 0, traverseRuns: 0, levelingRuns: 0,
        archivedPoints: 0, archivedObservations: 0,
      },
      checkResults: [],
      verdict: verdict as never,
      issueCounts: { error: 0, warning: 0, info: 0 },
      createdBy: ADMIN_ID, createdAt, computedAt: createdAt,
    });
    await db.qaRuns.bulkAdd([
      mkRun("qa-a", BASE, "pass"),
      mkRun("qa-b", BASE, "fail"), // same stamp, higher id wins
      mkRun("qa-future", Date.UTC(2999, 0, 1), "pass"),
    ] as never[]);
    const context = await getReviewContext(project.id, dataset.id, db, ADMIN_ID);
    expect(context.ok).toBe(true);
    if (context.ok) {
      expect(context.value.latestQa?.qaRunId).toBe("qa-b");
      expect(context.value.latestQa?.verdict).toBe("fail");
    }
  });
});

/** MockCloud simulating pre-0007: no review_records table, no
 *  reports.approval column. */
class Pre0007Cloud extends MockCloud {
  override async selectRows(
    table: string,
    filters: Parameters<MockCloud["selectRows"]>[1],
    range: Parameters<MockCloud["selectRows"]>[2],
  ) {
    if (table === "review_records") {
      return {
        ok: false as const,
        error: { message: "missing", code: "PGRST205" },
      };
    }
    return super.selectRows(table, filters, range);
  }
  override async upsertRows(
    table: string,
    rows: readonly CloudRow[],
    options?: { ignoreDuplicates?: boolean },
  ) {
    if (table === "reports" && rows.some((row) => "approval" in row)) {
      return {
        ok: false as const,
        error: { message: "column approval does not exist", code: "42703" },
      };
    }
    return super.upsertRows(table, rows, options);
  }
}

describe("M4 pre-0007 degradation", () => {
  it("reports sync without approval column; review + review-audit held", async () => {
    const { project, dataset } = await seedProject(db, ADMIN);
    await addMember(project.id, ENGINEER, "engineer", db, ADMIN);
    const cloud = new Pre0007Cloud();
    cloud.actorId = ADMIN;
    await savedRun(db, project.id, dataset.id, "QA-M4", ADMIN);
    const submitted = await submitReview(
      project.id, dataset.id, null, db, ENGINEER,
    );
    expect(submitted.ok).toBe(true);
    const approved = await approveReview(
      project.id, dataset.id, null, db, ADMIN,
    );
    expect(approved.ok).toBe(true);
    const report = await generateReport(
      project.id, dataset.id,
      {
        reportType: "coordinate-table", sourceRecordId: null,
        language: "en", includeArchived: false, orientation: "portrait",
      },
      db, ADMIN,
    );
    expect(report.ok).toBe(true);

    const result = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.errors).toEqual([]);
    // Register row landed, without the approval column.
    const cloudReports = cloud.rows("reports");
    expect(cloudReports).toHaveLength(1);
    expect("approval" in (cloudReports[0] as CloudRow)).toBe(false);
    expect(result.value.notes.join(" ")).toContain("approval mark not sent");
    // Review intents + review audit held by name, still pending.
    const held = result.value.held;
    expect(held.some((h) => h.entity === "reviewRecords")).toBe(true);
    expect(
      held.some(
        (h) => h.entity === "auditLog" && h.reason.includes("review audit"),
      ),
    ).toBe(true);
    const outbox = await db.syncOutbox.toArray();
    expect(outbox.some((e) => e.entity === "reviewRecords")).toBe(true);
    expect(
      cloud.rows("audit_log").some((row) =>
        String(row.action).startsWith("review."),
      ),
    ).toBe(false);
  });
});

describe("M6 decision dependency holds, batch survives", () => {
  it("decision held by name when submission has not landed", async () => {
    const { project, dataset } = await seedProject(db, ADMIN);
    await addMember(project.id, ENGINEER, "engineer", db, ADMIN);
    const cloud = new MockCloud();
    cloud.actorId = ADMIN;
    await savedRun(db, project.id, dataset.id, "QA-M6", ADMIN);
    await submitReview(project.id, dataset.id, null, db, ENGINEER);
    const approved = await approveReview(
      project.id, dataset.id, null, db, ADMIN,
    );
    expect(approved.ok).toBe(true);
    // Push as ADMIN: engineer's submission is creator-gated, so
    // the approval's dependency has not landed.
    const result = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.errors).toEqual([]);
    expect(
      result.value.held.some(
        (h) =>
          h.entity === "reviewRecords" &&
          h.reason.includes("has not landed in the cloud yet"),
      ),
    ).toBe(true);
    // Other records still pushed (batch not failed).
    expect(cloud.rows("points").length).toBeGreaterThan(0);
    expect(cloud.rows("review_records")).toHaveLength(0);
    // Engineer syncs (submission lands), then admin: approval lands.
    cloud.actorId = ENGINEER;
    await executeSyncProject(db, cloud, project.id, ENGINEER, "sync");
    cloud.actorId = ADMIN;
    const second = await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    expect(second.ok && second.value.errors).toEqual([]);
    expect(cloud.rows("review_records")).toHaveLength(2);
  });
});

describe("M5 pull cross-validation downgrades fabricated proof", () => {
  it("fabricated report/export marks downgrade to unapproved on pull", async () => {
    const { project, dataset } = await seedProject(db, ADMIN);
    const cloud = new MockCloud();
    cloud.actorId = ADMIN;
    await executeSyncProject(db, cloud, project.id, ADMIN, "sync");
    const mark = {
      status: "approved", recordId: "no-such-record",
      approvedBy: "mallory", approvedAt: BASE, datasetVersion: 1,
      qaVerdict: "pass", selfApproval: false,
      previousVersionApproval: false, previousVersion: null,
    };
    cloud.seed("reports", {
      id: crypto.randomUUID(), dataset_id: dataset.id,
      report_type: "coordinate-table", source_record_id: null,
      parameters: {
        reportType: "coordinate-table", sourceRecordId: null,
        language: "en", includeArchived: false, orientation: "portrait",
      },
      language: "en", dataset_version: 1, crs: null,
      archived_dataset: false, approval: mark,
      content_hash: "b".repeat(64), record_count: 0,
      created_by: ADMIN, created_at: new Date(BASE).toISOString(),
    });
    cloud.seed("exports", {
      id: crypto.randomUUID(), dataset_id: dataset.id,
      format: "csv", kind: "points",
      parameters: { ...DEFAULT_EXPORT_PARAMETERS, approval: mark },
      dataset_version: 1, crs: null, file_name: "f.csv",
      file_hash: "c".repeat(64), file_size_bytes: 10, record_count: 0,
      created_by: ADMIN, created_at: new Date(BASE).toISOString(),
    });
    const db2 = createTestDb();
    try {
      const pulled = await pullCloudProject(db2, cloud, project.id, ADMIN);
      expect(pulled.ok).toBe(true);
      const reports = await db2.reports.toArray();
      expect(reports[0]?.approval?.status).toBe("unapproved");
      const exports = await db2.exports.toArray();
      expect(exports[0]?.parameters.approval?.status).toBe("unapproved");
      if (pulled.ok) {
        expect(pulled.value.notes.join(" ")).toContain("downgraded to UNAPPROVED");
      }
    } finally {
      await destroyTestDb(db2);
    }
  });
});

describe("M7 adoption + conflict copy consistency", () => {
  it("adoption rewrites approvedBy in report/export marks", async () => {
    const { project, dataset } = await seedCrsProject(db);
    // Rewind identity to local-user (sole approver) with a
    // full approval chain.
    await db.memberships
      .where("projectId").equals(project.id)
      .modify((m) => {
        if (m.userId === ADMIN_ID) m.userId = "local-user";
        else m.role = "field";
      });
    await savedRun(db, project.id, dataset.id, "QA-M7", "local-user");
    await db.projects.update(project.id, { createdBy: "local-user" });
    await db.datasets.update(dataset.id, { ownerId: "local-user" });
    const submitted = await submitReview(
      project.id, dataset.id, null, db, "local-user",
    );
    expect(submitted.ok).toBe(true);
    const approved = await approveReview(
      project.id, dataset.id, null, db, "local-user",
    );
    expect(approved.ok).toBe(true);
    const exported = await generateExport(
      project.id, dataset.id, DEFAULT_EXPORT_PARAMETERS, db, "local-user",
    );
    expect(exported.ok).toBe(true);
    const report = await generateReport(
      project.id, dataset.id,
      {
        reportType: "coordinate-table", sourceRecordId: null,
        language: "en", includeArchived: false, orientation: "portrait",
      },
      db, "local-user",
    );
    expect(report.ok).toBe(true);

    const cloud = new MockCloud();
    cloud.actorId = ADMIN;
    const adopted = await adoptProject(db, cloud, project.id, ADMIN, true);
    expect(adopted.ok).toBe(true);
    const exports = await db.exports.toArray();
    expect(exports[0]?.parameters.approval?.approvedBy).toBe(ADMIN);
    const reports = await db.reports.toArray();
    expect(reports[0]?.approval?.approvedBy).toBe(ADMIN);
    const reviews = await db.reviewRecords.toArray();
    expect(reviews.every((r) => r.createdBy === ADMIN)).toBe(true);
  });

  it("conflict copy drops dangling decisions and downgrades unmapped marks", async () => {
    const { project, dataset } = await seedCrsProject(db);
    await savedRun(db, project.id, dataset.id, "QA-CC");
    await submitReview(project.id, dataset.id, null, db, ENGINEER_ID);
    await approveReview(project.id, dataset.id, null, db, ADMIN_ID);
    const exported = await generateExport(
      project.id, dataset.id, DEFAULT_EXPORT_PARAMETERS, db, ADMIN_ID,
    );
    expect(exported.ok).toBe(true);
    const reviews = await db.reviewRecords.toArray();
    const exports = await db.exports.toArray();
    const qaRuns = await db.qaRuns.toArray();
    // Copy set WITHOUT the submission (dangling decision) but
    // with the approval + export: decision dropped, mark
    // downgraded (its record is not in the copy).
    const approvalOnly = reviews.filter((r) => r.transition === "approved");
    const copyId = await saveConflictCopy(
      db, dataset,
      { reviewRecords: approvalOnly, exports, qaRuns } as never,
      Date.now(),
    );
    const copiedReviews = await db.reviewRecords
      .where("datasetId").equals(copyId).toArray();
    expect(copiedReviews).toHaveLength(0);
    const copiedExports = await db.exports
      .where("datasetId").equals(copyId).toArray();
    expect(copiedExports[0]?.parameters.approval?.status).toBe("unapproved");
    void project;
  });
});
