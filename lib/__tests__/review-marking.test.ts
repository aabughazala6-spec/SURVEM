/**
 * PS-14 D-171/D-173 marking: export header + record and report
 * model/header carry the approval proof or the declared
 * unapproved mark; a version bump after approval declares the
 * previous-version approval (D-170).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import { DEFAULT_EXPORT_PARAMETERS } from "../export-types";
import { generateExport } from "../export-runs";
import { generateReport } from "../report-runs";
import { approveReview, submitReview } from "../review-records";
import { createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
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

async function approveDataset(
  projectId: string,
  datasetId: string,
): Promise<void> {
  await savedRun(db, projectId, datasetId, `QA-${Date.now()}`);
  const submitted = await submitReview(
    projectId, datasetId, null, db, ENGINEER_ID,
  );
  expect(submitted.ok).toBe(true);
  const approved = await approveReview(
    projectId, datasetId, null, db, ADMIN_ID,
  );
  expect(approved.ok).toBe(true);
}

describe("export marking (D-171)", () => {
  it("unapproved export is marked in header and record; approved carries proof", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const before = await generateExport(
      project.id, dataset.id, DEFAULT_EXPORT_PARAMETERS, db, ADMIN_ID,
    );
    expect(before.ok).toBe(true);
    if (!before.ok) return;
    const beforeText = new TextDecoder().decode(before.value.bytes);
    expect(beforeText).toContain("# SURVEM UNAPPROVED (PS-14 D-171)");
    expect(before.value.record.parameters.approval?.status).toBe(
      "unapproved",
    );

    await approveDataset(project.id, dataset.id);
    const after = await generateExport(
      project.id, dataset.id, DEFAULT_EXPORT_PARAMETERS, db, ADMIN_ID,
    );
    expect(after.ok).toBe(true);
    if (!after.ok) return;
    const afterText = new TextDecoder().decode(after.value.bytes);
    expect(afterText).toContain("# SURVEM approval: approved by");
    expect(afterText).not.toContain("UNAPPROVED");
    expect(after.value.record.parameters.approval?.status).toBe("approved");
    expect(after.value.record.parameters.approval?.approvedBy).toBe(
      ADMIN_ID,
    );
  });

  it("version bump after approval declares previous-version approval (D-170)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    await approveDataset(project.id, dataset.id);
    await makePoint(db, project.id, dataset.id, "P-NEW", {}, ENGINEER_ID);
    const exported = await generateExport(
      project.id, dataset.id, DEFAULT_EXPORT_PARAMETERS, db, ADMIN_ID,
    );
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    const text = new TextDecoder().decode(exported.value.bytes);
    expect(text).toContain("UNAPPROVED");
    expect(text).toContain("approval exists on previous version");
    expect(
      exported.value.record.parameters.approval?.previousVersionApproval,
    ).toBe(true);
  });
});

describe("report marking (D-171/D-173)", () => {
  const params = {
    reportType: "coordinate-table" as const,
    sourceRecordId: null,
    language: "en" as const,
    includeArchived: false,
    orientation: "portrait" as const,
  };

  it("unapproved report model + record carry the mark and warning", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const generated = await generateReport(
      project.id, dataset.id, params, db, ADMIN_ID,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    expect(generated.value.model.header.approval.status).toBe("unapproved");
    expect(generated.value.model.warnings).toContain("unapproved");
    expect(generated.value.record.approval?.status).toBe("unapproved");
  });

  it("approved report carries the system approval proof in model + record", async () => {
    const { project, dataset } = await seedCrsProject(db);
    await approveDataset(project.id, dataset.id);
    const generated = await generateReport(
      project.id, dataset.id, params, db, ADMIN_ID,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    const approval = generated.value.model.header.approval;
    expect(approval.status).toBe("approved");
    expect(approval.approvedBy).toBe(ADMIN_ID);
    expect(approval.qaVerdict).not.toBeNull();
    expect(generated.value.model.warnings).not.toContain("unapproved");
    expect(generated.value.record.approval?.status).toBe("approved");
  });
});
