/**
 * PS-15 surfaces (D-186, D-188–D-190): sync converter
 * round-trip + poison refusal, QA asbuilt-deviation check,
 * stakeout report type, stakeout-runs export kind.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import { DEFAULT_EXPORT_PARAMETERS } from "../export-types";
import { generateExport } from "../export-runs";
import { DEFAULT_QA_PARAMETERS } from "../qa-types";
import { runQaQc } from "../qa-runs";
import { generateReport } from "../report-runs";
import { saveStakeoutRun } from "../stakeout-runs";
import { STAKEOUT_DEFAULT_TOLERANCES } from "../stakeout-types";
import type { StakeoutRun } from "../stakeout-types";
import {
  stakeoutRunFromCloud,
  stakeoutRunToCloud,
} from "../sync-convert-stakeout";
import { createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  TEST_CRS,
  addMemberAs,
  makeDatasetAs,
  makeProjectAs,
} from "./permissions-helpers";

let db: SurvemDb;
beforeEach(() => {
  db = createTestDb();
});
afterEach(async () => {
  await destroyTestDb(db);
});

interface Seeded {
  projectId: string;
  designId: string;
  asBuiltId: string;
  run: StakeoutRun;
}

async function seedWithRun(outside = true): Promise<Seeded> {
  const project = await makeProjectAs(db, ADMIN_ID);
  await addMemberAs(db, project.id, ADMIN_ID, ENGINEER_ID, "engineer");
  const design = await makeDatasetAs(
    db, project.id, ADMIN_ID, "Design", "design", TEST_CRS,
  );
  const asBuilt = await makeDatasetAs(
    db, project.id, ADMIN_ID, "AsBuilt", "as-built", TEST_CRS,
  );
  await makePoint(db, project.id, design.id, "A1", {}, ADMIN_ID);
  await makePoint(
    db, project.id, asBuilt.id, "A1",
    { easting: outside ? 500_000.09 : 500_000.01 },
    ENGINEER_ID,
  );
  const saved = await saveStakeoutRun(
    project.id, design.id, asBuilt.id,
    STAKEOUT_DEFAULT_TOLERANCES, db, ENGINEER_ID,
  );
  if (!saved.ok) throw new Error(saved.errors.join("; "));
  return {
    projectId: project.id,
    designId: design.id,
    asBuiltId: asBuilt.id,
    run: saved.value,
  };
}

describe("stakeout sync converter (D-186)", () => {
  it("round-trips a saved run exactly", async () => {
    const { run } = await seedWithRun();
    const cloud = stakeoutRunToCloud(run);
    expect(cloud["dataset_id"]).toBe(run.datasetId);
    expect(cloud["design_dataset_id"]).toBe(run.designDatasetId);
    expect(stakeoutRunFromCloud(cloud)).toEqual(run);
  });

  it("refuses poisoned cloud rows by name", async () => {
    const { run } = await seedWithRun();
    const cloud = stakeoutRunToCloud(run);
    const poison = (patch: Record<string, unknown>) => () =>
      stakeoutRunFromCloud({ ...cloud, ...patch });

    expect(poison({ created_at: "2010-01-01T00:00:00.000Z" })).toThrow();
    expect(
      poison({
        summary: {
          ...(cloud["summary"] as Record<string, unknown>),
          verdict: "within",
        },
      }),
    ).toThrow();
    expect(
      poison({
        results: [
          {
            ...(run.results[0] as unknown as Record<string, unknown>),
            verdict: "within",
          },
        ],
      }),
    ).toThrow();
    expect(
      poison({
        design_approval: {
          status: "approved",
          recordId: "00000000-4000-8000-0000-000000000001",
          approvedBy: ADMIN_ID,
          approvedAt: run.createdAt,
          datasetVersion: run.designDatasetVersion + 1,
          qaVerdict: "pass",
          selfApproval: false,
        },
      }),
    ).toThrow();
    expect(poison({ tolerances: { horizontalM: 0, verticalM: 1 } }))
      .toThrow();
  });
});

describe("QA asbuilt-deviation check (D-190)", () => {
  it("out-of-tolerance latest run produces issues", async () => {
    const { projectId, asBuiltId } = await seedWithRun(true);
    const evaluated = await runQaQc(
      projectId, asBuiltId, DEFAULT_QA_PARAMETERS, db, ADMIN_ID,
    );
    expect(evaluated.ok).toBe(true);
    if (!evaluated.ok) return;
    const check = evaluated.value.checkResults.find(
      (entry) => entry.checkId === "asbuilt-deviation",
    );
    expect(check?.status).toBe("fail");
    expect(check?.issueCount).toBeGreaterThan(0);
    expect(evaluated.value.examined.stakeoutRuns).toBe(1);
    expect(
      evaluated.value.issues.some(
        (issue) => issue.checkId === "asbuilt-deviation",
      ),
    ).toBe(true);
  });

  it("within-tolerance run passes; no run is declared skipped", async () => {
    const within = await seedWithRun(false);
    const evaluated = await runQaQc(
      within.projectId, within.asBuiltId,
      DEFAULT_QA_PARAMETERS, db, ADMIN_ID,
    );
    expect(evaluated.ok).toBe(true);
    if (!evaluated.ok) return;
    expect(
      evaluated.value.checkResults.find(
        (entry) => entry.checkId === "asbuilt-deviation",
      )?.status,
    ).toBe("pass");

    const project = await makeProjectAs(db, ADMIN_ID, "Empty");
    const asBuilt = await makeDatasetAs(
      db, project.id, ADMIN_ID, "AB", "as-built", TEST_CRS,
    );
    const skipped = await runQaQc(
      project.id, asBuilt.id, DEFAULT_QA_PARAMETERS, db, ADMIN_ID,
    );
    expect(skipped.ok).toBe(true);
    if (!skipped.ok) return;
    expect(
      skipped.value.checkResults.find(
        (entry) => entry.checkId === "asbuilt-deviation",
      )?.status,
    ).toBe("skipped");
    expect(skipped.value.examined.stakeoutRuns).toBe(0);
  });
});

describe("stakeout report + export (D-188/D-189)", () => {
  it("generates a deviation report from the saved run", async () => {
    const { projectId, asBuiltId, run } = await seedWithRun();
    const generated = await generateReport(
      projectId,
      asBuiltId,
      {
        reportType: "stakeout",
        sourceRecordId: run.id,
        language: "en",
        includeArchived: false,
        orientation: "portrait",
      },
      db,
      ADMIN_ID,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    expect(generated.value.record.reportType).toBe("stakeout");
    expect(generated.value.record.recordCount).toBe(1);
    expect(generated.value.model.warnings).toContain(
      "exceeds-tolerance",
    );
    expect(
      generated.value.model.sections.some(
        (section) => section.title === "stakeoutDeviations",
      ),
    ).toBe(true);
    // Unapproved design mark travels with the register record.
    expect(generated.value.record.approval?.status).toBe("unapproved");
  });

  it("exports stakeout-runs tabular rows for the run", async () => {
    const { projectId, asBuiltId, run } = await seedWithRun();
    const generated = await generateExport(
      projectId,
      asBuiltId,
      {
        ...DEFAULT_EXPORT_PARAMETERS,
        kind: "stakeout-runs",
        runId: run.id,
      },
      db,
      ADMIN_ID,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    const text = new TextDecoder().decode(generated.value.bytes);
    expect(text).toContain("A1");
    expect(text).toContain("outside");
    expect(generated.value.record.kind).toBe("stakeout-runs");
    expect(generated.value.record.recordCount).toBe(1);
  });
});
