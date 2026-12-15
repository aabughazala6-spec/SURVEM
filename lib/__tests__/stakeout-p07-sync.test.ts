/**
 * PS-15 P-07 sync regression proofs: m1 forged designApproval
 * pull downgrade, m4 absent-0008 dependent holds, m6 conflict
 * copy affected remap. (M2–M4/m2/m5 in stakeout-p07-fixes.)
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import { DEFAULT_EXPORT_PARAMETERS } from "../export-types";
import { generateExport } from "../export-runs";
import { runQaQc, saveQaRun } from "../qa-runs";
import { DEFAULT_QA_PARAMETERS } from "../qa-types";
import { generateReport } from "../report-runs";
import { saveStakeoutRun } from "../stakeout-runs";
import {
  STAKEOUT_DEFAULT_TOLERANCES,
  type StakeoutRun,
} from "../stakeout-types";
import { saveConflictCopy } from "../sync-conflict-copy";
import type { CloudRow } from "../sync-convert";
import { executeSyncProject } from "../sync-engine";
import { pullCloudProject } from "../sync-queries";
import { createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import {
  TEST_CRS,
  makeDatasetAs,
  makeProjectAs,
} from "./permissions-helpers";
import { ADMIN, MockCloud } from "./sync-engine-helpers";

let db: SurvemDb;
beforeEach(() => {
  db = createTestDb();
});
afterEach(async () => {
  await destroyTestDb(db);
});

const NOW = Date.now();

interface Seeded {
  projectId: string;
  designId: string;
  asBuiltId: string;
  run: StakeoutRun;
}

async function seedWithRun(): Promise<Seeded> {
  const project = await makeProjectAs(db, ADMIN);
  const design = await makeDatasetAs(
    db, project.id, ADMIN, "Design", "design", TEST_CRS,
  );
  const asBuilt = await makeDatasetAs(
    db, project.id, ADMIN, "AsBuilt", "as-built", TEST_CRS,
  );
  await makePoint(db, project.id, design.id, "A1", {}, ADMIN);
  await makePoint(
    db, project.id, asBuilt.id, "A1",
    { easting: 500_000.09 }, ADMIN,
  );
  const saved = await saveStakeoutRun(
    project.id, design.id, asBuilt.id,
    STAKEOUT_DEFAULT_TOLERANCES, db, ADMIN,
  );
  if (!saved.ok) throw new Error(saved.errors.join("; "));
  return {
    projectId: project.id,
    designId: design.id,
    asBuiltId: asBuilt.id,
    run: saved.value,
  };
}

describe("m1 forged designApproval downgrades on pull", () => {
  it("cloud stakeout run with fabricated approval pulls as unapproved", async () => {
    const { projectId, run } = await seedWithRun();
    const cloud = new MockCloud();
    cloud.actorId = ADMIN;
    const synced = await executeSyncProject(
      db, cloud, projectId, ADMIN, "sync",
    );
    expect(synced.ok).toBe(true);
    // Forge the approval proof cloud-side.
    const row = cloud.rows("stakeout_runs")[0] as CloudRow;
    cloud.seed("stakeout_runs", {
      ...row,
      design_approval: {
        status: "approved",
        recordId: "no-such-record",
        approvedBy: "mallory",
        approvedAt: run.createdAt,
        datasetVersion: run.designDatasetVersion,
        qaVerdict: "pass",
        selfApproval: false,
        previousVersionApproval: false,
        previousVersion: null,
      },
    });
    const db2 = createTestDb();
    try {
      const pulled = await pullCloudProject(
        db2, cloud, projectId, ADMIN,
      );
      expect(pulled.ok).toBe(true);
      const runs = await db2.stakeoutRuns.toArray();
      expect(runs).toHaveLength(1);
      expect(runs[0]?.designApproval.status).toBe("unapproved");
      if (pulled.ok) {
        expect(pulled.value.notes.join(" ")).toContain(
          "downgraded to UNAPPROVED",
        );
      }
    } finally {
      await destroyTestDb(db2);
    }
  });
});

/** MockCloud simulating absent 0008 (no stakeout_runs table). */
class Pre0008Cloud extends MockCloud {
  override async selectRows(
    table: string,
    filters: Parameters<MockCloud["selectRows"]>[1],
    range: Parameters<MockCloud["selectRows"]>[2],
  ) {
    if (table === "stakeout_runs") {
      return {
        ok: false as const,
        error: { message: "missing", code: "PGRST205" },
      };
    }
    return super.selectRows(table, filters, range);
  }
}

describe("m4 absent-0008 dependent holds", () => {
  it("qa issue / stakeout export / stakeout report hold by name, rest pushes", async () => {
    const { projectId, asBuiltId, run } = await seedWithRun();
    const evaluated = await runQaQc(
      projectId, asBuiltId, DEFAULT_QA_PARAMETERS, db, ADMIN,
    );
    expect(evaluated.ok).toBe(true);
    if (!evaluated.ok) return;
    const savedQa = await saveQaRun(
      projectId, asBuiltId,
      { run: evaluated.value, name: "QA-P07" }, db, ADMIN,
    );
    expect(savedQa.ok).toBe(true);
    const exported = await generateExport(
      projectId, asBuiltId,
      {
        ...DEFAULT_EXPORT_PARAMETERS,
        kind: "stakeout-runs",
        runId: run.id,
      },
      db, ADMIN,
    );
    expect(exported.ok).toBe(true);
    const reported = await generateReport(
      projectId, asBuiltId,
      {
        reportType: "stakeout",
        sourceRecordId: run.id,
        language: "en",
        includeArchived: false,
        orientation: "portrait",
      },
      db, ADMIN,
    );
    expect(reported.ok).toBe(true);

    const cloud = new Pre0008Cloud();
    cloud.actorId = ADMIN;
    const result = await executeSyncProject(
      db, cloud, projectId, ADMIN, "sync",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.errors).toEqual([]);
    const held = result.value.held;
    expect(
      held.some(
        (h) =>
          h.entity === "qaIssues" &&
          h.reason.includes("asbuilt-deviation issue"),
      ),
    ).toBe(true);
    expect(
      held.some(
        (h) =>
          h.entity === "exports" &&
          h.reason.includes("stakeout-runs export"),
      ),
    ).toBe(true);
    expect(
      held.some(
        (h) =>
          h.entity === "reports" &&
          h.reason.includes("stakeout report"),
      ),
    ).toBe(true);
    expect(
      held.some((h) => h.entity === "stakeoutRuns"),
    ).toBe(true);
    // Nothing dependent landed cloud-side; other records did.
    expect(
      cloud.rows("qa_issues").some(
        (row) => row.check_id === "asbuilt-deviation",
      ),
    ).toBe(false);
    expect(cloud.rows("exports")).toHaveLength(0);
    expect(cloud.rows("reports")).toHaveLength(0);
    expect(cloud.rows("points").length).toBeGreaterThan(0);
    // Held intents stay pending locally.
    const outbox = await db.syncOutbox.toArray();
    expect(outbox.some((e) => e.entity === "exports")).toBe(true);
    expect(outbox.some((e) => e.entity === "reports")).toBe(true);
  });
});

describe("m6 conflict copy remaps affected stakeoutRun", () => {
  it("copied QA issue points at the copied run", async () => {
    const { projectId, asBuiltId, run } = await seedWithRun();
    const evaluated = await runQaQc(
      projectId, asBuiltId, DEFAULT_QA_PARAMETERS, db, ADMIN,
    );
    expect(evaluated.ok).toBe(true);
    if (!evaluated.ok) return;
    const savedQa = await saveQaRun(
      projectId, asBuiltId,
      { run: evaluated.value, name: "QA-P07" }, db, ADMIN,
    );
    expect(savedQa.ok).toBe(true);
    const dataset = await db.datasets.get(asBuiltId);
    if (dataset === undefined) throw new Error("dataset missing");
    const [qaRuns, qaIssues, stakeoutRuns] = await Promise.all([
      db.qaRuns.where("datasetId").equals(asBuiltId).toArray(),
      db.qaIssues.where("datasetId").equals(asBuiltId).toArray(),
      db.stakeoutRuns.where("datasetId").equals(asBuiltId).toArray(),
    ]);
    const copyId = await saveConflictCopy(
      db,
      dataset,
      { qaRuns, qaIssues, stakeoutRuns },
      NOW,
    );
    const copiedRuns = await db.stakeoutRuns
      .where("datasetId").equals(copyId).toArray();
    expect(copiedRuns).toHaveLength(1);
    expect(copiedRuns[0]?.id).not.toBe(run.id);
    const copiedIssues = await db.qaIssues
      .where("datasetId").equals(copyId).toArray();
    const deviation = copiedIssues.filter(
      (issue) => issue.checkId === "asbuilt-deviation",
    );
    expect(deviation.length).toBeGreaterThan(0);
    for (const issue of deviation) {
      for (const entry of issue.affected) {
        if (entry.kind === "stakeoutRun") {
          expect(entry.id).toBe(copiedRuns[0]?.id);
        }
      }
    }
  });
});
