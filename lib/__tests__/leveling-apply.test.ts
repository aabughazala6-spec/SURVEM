/**
 * Leveling apply tests — SURVEM-PS-12 P-03 (D-143, AC-05/AC-06):
 * atomic adjusted-point creation copying E/N, declared
 * not-applied stations, CRS requirement, dataset isolation.
 * Split from leveling-runs.test.ts by the 500-line rule.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDatasetById } from "../datasets";
import type { SurvemDb } from "../db";
import { applyLeveling, getLevelingRun } from "../leveling-apply";
import { computeLeveling, saveLevelingRun } from "../leveling-runs";
import { listPoints } from "../points";
import { createTestDb, destroyTestDb } from "./db-helpers";
import {
  linkDefinition,
  savedLinkRun,
  seedLeveling,
} from "./leveling-runs-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  makeDatasetAs,
  seedProject,
} from "./permissions-helpers";

let db: SurvemDb;
beforeEach(() => {
  db = createTestDb();
});
afterEach(async () => {
  await destroyTestDb(db);
});

describe("applyLeveling", () => {
  it("creates adjusted points copying E/N, declares not-applied, +1 version", async () => {
    const { project, dataset } = await seedLeveling(db);
    const run = await savedLinkRun(db, project.id, dataset.id);
    const before = await getDatasetById(project.id, dataset.id, db, ADMIN_ID);
    const result = await applyLeveling(
      project.id,
      dataset.id,
      {
        runId: run.id,
        codes: { TP1: "TP1-ADJ", A2: "A2-ADJ", A1: "A1-ADJ" },
      },
      db,
      ENGINEER_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // A1 has no point: declared, not applied (D-143).
    expect(result.value.notApplied).toEqual(["A1"]);
    expect(result.value.points.map((point) => point.code).sort()).toEqual([
      "A2-ADJ",
      "TP1-ADJ",
    ]);
    const tp1 = result.value.points.find((point) => point.code === "TP1-ADJ");
    expect(tp1?.easting).toBe(500_100);
    expect(tp1?.elevation).toBeCloseTo(100.996, 12);
    expect(tp1?.heightKind).toBe("orthometric");
    expect(tp1?.origin).toBe("adjusted");
    expect(tp1?.derivedFrom).toBe(
      `lvl:${run.id}:TP1:v=${run.datasetVersion}`,
    );
    expect(result.value.datasetVersion).toBe(
      (before.ok ? before.value.version : 0) + 1,
    );
    const stored = await getLevelingRun(
      project.id,
      dataset.id,
      run.id,
      db,
      FIELD_ID,
    );
    expect(stored.ok && stored.value.status).toBe("applied");
    const audit = await db.auditLog
      .where("action")
      .equals("leveling.apply")
      .toArray();
    expect(audit).toHaveLength(1);
    // Second apply refused by name (AC-06).
    const again = await applyLeveling(
      project.id,
      dataset.id,
      { runId: run.id, codes: { TP1: "X1", A2: "X2" } },
      db,
      ADMIN_ID,
    );
    expect(again.ok).toBe(false);
    if (!again.ok) {
      expect(again.errors).toEqual(["leveling run already applied"]);
    }
  });

  it("atomic: a clashing code writes zero points and zero version bump", async () => {
    const { project, dataset } = await seedLeveling(db);
    const run = await savedLinkRun(db, project.id, dataset.id);
    const before = await getDatasetById(project.id, dataset.id, db, ADMIN_ID);
    const pointsBefore = await listPoints(
      project.id,
      dataset.id,
      {},
      db,
      ADMIN_ID,
    );
    const result = await applyLeveling(
      project.id,
      dataset.id,
      { runId: run.id, codes: { TP1: "TP1-ADJ", A2: "BM1" } },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    const after = await getDatasetById(project.id, dataset.id, db, ADMIN_ID);
    expect(after.ok && after.value.version).toBe(
      before.ok ? before.value.version : -1,
    );
    const pointsAfter = await listPoints(
      project.id,
      dataset.id,
      {},
      db,
      ADMIN_ID,
    );
    expect(pointsAfter.ok && pointsAfter.value.length).toBe(
      pointsBefore.ok ? pointsBefore.value.length : -1,
    );
    const stored = await getLevelingRun(
      project.id,
      dataset.id,
      run.id,
      db,
      ADMIN_ID,
    );
    expect(stored.ok && stored.value.status).toBe("computed");
  });

  it("Field cannot apply; benchmark code and missing code refused", async () => {
    const { project, dataset } = await seedLeveling(db);
    const run = await savedLinkRun(db, project.id, dataset.id);
    const field = await applyLeveling(
      project.id,
      dataset.id,
      { runId: run.id, codes: { TP1: "T", A2: "A" } },
      db,
      FIELD_ID,
    );
    expect(field.ok).toBe(false);
    const benchmark = await applyLeveling(
      project.id,
      dataset.id,
      { runId: run.id, codes: { BM1: "B", TP1: "T", A2: "A" } },
      db,
      ADMIN_ID,
    );
    expect(benchmark.ok).toBe(false);
    if (!benchmark.ok) {
      expect(benchmark.errors[0]).toContain("benchmark station BM1");
    }
    const missing = await applyLeveling(
      project.id,
      dataset.id,
      { runId: run.id, codes: { TP1: "T" } },
      db,
      ADMIN_ID,
    );
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.errors).toEqual(["missing code for station A2"]);
    }
  });

  it("apply requires a declared CRS (FR-07); compute/save do not", async () => {
    const { project, dataset } = await seedProject(db);
    const computed = await computeLeveling(
      project.id,
      dataset.id,
      linkDefinition({
        start: { code: "BM1", elevationM: 100, heightKind: "orthometric" },
        closing: { code: "BM2", elevationM: 101, heightKind: "orthometric" },
      }),
      db,
      ADMIN_ID,
    );
    expect(computed.ok).toBe(true);
    if (!computed.ok) return;
    const saved = await saveLevelingRun(
      project.id,
      dataset.id,
      { run: computed.value, name: "LV-01" },
      db,
      ADMIN_ID,
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const applied = await applyLeveling(
      project.id,
      dataset.id,
      { runId: saved.value.id, codes: { TP1: "T", A2: "A" } },
      db,
      ADMIN_ID,
    );
    expect(applied.ok).toBe(false);
    if (!applied.ok) {
      expect(applied.errors).toEqual([
        "leveling apply requires a declared CRS",
      ]);
    }
  });

  it("isolation: run of another dataset is not found here (AC-03)", async () => {
    const { project, dataset } = await seedLeveling(db);
    const run = await savedLinkRun(db, project.id, dataset.id);
    const other = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Dataset B",
      "field",
      dataset.crs,
    );
    const cross = await getLevelingRun(
      project.id,
      other.id,
      run.id,
      db,
      ADMIN_ID,
    );
    expect(cross.ok).toBe(false);
    const crossApply = await applyLeveling(
      project.id,
      other.id,
      { runId: run.id, codes: { TP1: "T", A2: "A" } },
      db,
      ADMIN_ID,
    );
    expect(crossApply.ok).toBe(false);
  });
});
