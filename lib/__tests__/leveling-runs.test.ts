/**
 * Leveling application-layer tests — SURVEM-PS-12 P-03 (§6.3,
 * AC-03–AC-07): compute/save/apply, permissions, archive freeze,
 * height-kind rules, observation links, atomic apply with
 * declared not-applied stations, audit + outbox in-transaction.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { archiveDataset, getDatasetById } from "../datasets";
import type { SurvemDb } from "../db";
import {
  applyLeveling,
  getLevelingRun,
  listLevelingRuns,
} from "../leveling-apply";
import { computeLeveling, saveLevelingRun } from "../leveling-runs";
import { listPoints } from "../points";
import { createTestDb, destroyTestDb, makeObservation } from "./db-helpers";
import {
  linkDefinition,
  savedLinkRun,
  seedLeveling,
} from "./leveling-runs-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  OUTSIDER_ID,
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

describe("computeLeveling", () => {
  it("resolves point benchmarks and computes without writing", async () => {
    const { project, dataset } = await seedLeveling(db);
    const before = await getDatasetById(project.id, dataset.id, db, ADMIN_ID);
    const result = await computeLeveling(
      project.id,
      dataset.id,
      linkDefinition(),
      db,
      FIELD_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.misclosureM).toBeCloseTo(0.008, 12);
    expect(result.value.heightKind).toBe("orthometric");
    expect(result.value.warnings).toEqual([]);
    expect(result.value.crs).toBe(dataset.crs?.id);
    expect(await db.levelingRuns.count()).toBe(0);
    const after = await getDatasetById(project.id, dataset.id, db, ADMIN_ID);
    expect(after.ok && before.ok && after.value.version).toBe(
      before.ok ? before.value.version : -1,
    );
  });

  it("typed benchmarks need no points and no CRS; unknown warns", async () => {
    const { project, dataset } = await seedProject(db);
    const result = await computeLeveling(
      project.id,
      dataset.id,
      linkDefinition({
        start: { code: "BM1", elevationM: 100 },
        closing: { code: "BM2", elevationM: 101 },
      }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.crs).toBeNull();
    expect(result.value.heightKind).toBe("unknown");
    expect(result.value.warnings).toHaveLength(1);
    expect(result.value.warnings[0]).toContain("unknown");
  });

  it("rejects height-kind mixing by name (FR-06)", async () => {
    const { project, dataset } = await seedLeveling(db);
    // BM1/BM2 are orthometric; a declared ellipsoidal run mixes.
    const declared = await computeLeveling(
      project.id,
      dataset.id,
      linkDefinition({ heightKind: "ellipsoidal" }),
      db,
      ADMIN_ID,
    );
    expect(declared.ok).toBe(false);
    if (!declared.ok) {
      expect(declared.errors).toEqual([
        "height kinds must not be mixed in a leveling run",
      ]);
    }
    // P-07 m1: a typed closing benchmark whose code already
    // has a point adopts that point's kind when none is
    // declared (agreement), instead of defaulting to unknown
    // beside a known-kind point.
    const typed = await computeLeveling(
      project.id,
      dataset.id,
      linkDefinition({ closing: { code: "BM2", elevationM: 101 } }),
      db,
      ADMIN_ID,
    );
    expect(typed.ok).toBe(true);
    if (typed.ok) {
      expect(typed.value.heightKind).toBe("orthometric");
      expect(typed.value.warnings).toEqual([]);
    }
    // But a kind declared against the same-code point's kind
    // is the mixing refusal.
    const againstPoint = await computeLeveling(
      project.id,
      dataset.id,
      linkDefinition({
        closing: { code: "BM2", elevationM: 101, heightKind: "unknown" },
      }),
      db,
      ADMIN_ID,
    );
    expect(againstPoint.ok).toBe(false);
  });

  it("missing benchmark point / elevation are named errors", async () => {
    const { project, dataset } = await seedLeveling(db);
    const missing = await computeLeveling(
      project.id,
      dataset.id,
      linkDefinition({ start: { code: "NOPE" } }),
      db,
      ADMIN_ID,
    );
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.errors[0]).toContain('benchmark point "NOPE" not found');
    }
  });

  it("linked level observation must match its setup (D-141)", async () => {
    const { project, dataset } = await seedLeveling(db);
    const observation = await makeObservation(
      db,
      project.id,
      dataset.id,
      "TP1",
      {
        method: "level",
        instrument: "level",
        values: { backsight: 1.5, foresight: 0.5 },
      },
      ADMIN_ID,
    );
    const definition = linkDefinition();
    definition.setups[0].observationId = observation.id;
    const ok = await computeLeveling(
      project.id,
      dataset.id,
      definition,
      db,
      ADMIN_ID,
    );
    expect(ok.ok).toBe(true);

    const bad = linkDefinition();
    bad.setups[0].observationId = observation.id;
    bad.setups[0].foresightM = 0.9;
    const mismatch = await computeLeveling(
      project.id,
      dataset.id,
      bad,
      db,
      ADMIN_ID,
    );
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) {
      expect(mismatch.errors).toEqual([
        "setup does not match its observation",
      ]);
    }

    const twice = linkDefinition();
    twice.setups[0].observationId = observation.id;
    twice.setups[1].observationId = observation.id;
    const multi = await computeLeveling(
      project.id,
      dataset.id,
      twice,
      db,
      ADMIN_ID,
    );
    expect(multi.ok).toBe(false);
    if (!multi.ok) {
      expect(multi.errors).toEqual([
        "observation is linked to more than one setup",
      ]);
    }
  });

  it("non-member gets dataset not-found, indistinguishable (AC-07)", async () => {
    const { project, dataset } = await seedLeveling(db);
    const outsider = await computeLeveling(
      project.id,
      dataset.id,
      linkDefinition(),
      db,
      OUTSIDER_ID,
    );
    const missing = await computeLeveling(
      project.id,
      "no-such-dataset",
      linkDefinition(),
      db,
      ADMIN_ID,
    );
    expect(outsider.ok).toBe(false);
    expect(missing.ok).toBe(false);
    if (!outsider.ok && !missing.ok) {
      expect(outsider.errors).toEqual([
        `dataset ${dataset.id} not found in project ${project.id}`,
      ]);
    }
  });
});

describe("saveLevelingRun", () => {
  it("saves without version bump; audit + outbox in same transaction", async () => {
    const { project, dataset } = await seedLeveling(db);
    const before = await getDatasetById(project.id, dataset.id, db, ADMIN_ID);
    const run = await savedLinkRun(db, project.id, dataset.id);
    expect(run.status).toBe("computed");
    const after = await getDatasetById(project.id, dataset.id, db, ADMIN_ID);
    expect(after.ok && after.value.version).toBe(
      before.ok ? before.value.version : -1,
    );
    const audit = await db.auditLog
      .where("action")
      .equals("leveling.save")
      .toArray();
    expect(audit).toHaveLength(1);
    expect(audit[0].recordId).toBe(run.id);
    const outbox = await db.syncOutbox
      .where("entity")
      .equals("levelingRuns")
      .toArray();
    expect(outbox.map((row) => row.recordId)).toContain(run.id);
    // Recompute from the stored record is bit-identical (AC-02).
    const recomputed = await computeLeveling(
      project.id,
      dataset.id,
      linkDefinition(),
      db,
      ADMIN_ID,
    );
    expect(recomputed.ok).toBe(true);
    if (recomputed.ok) {
      expect(recomputed.value.adjustedElevations).toEqual(
        run.adjustedElevations,
      );
      expect(recomputed.value.corrections).toEqual(run.corrections);
    }
  });

  it("Field cannot save; duplicate name rejected; list/get gated", async () => {
    const { project, dataset } = await seedLeveling(db);
    const computed = await computeLeveling(
      project.id,
      dataset.id,
      linkDefinition(),
      db,
      FIELD_ID,
    );
    expect(computed.ok).toBe(true);
    if (!computed.ok) return;
    const fieldSave = await saveLevelingRun(
      project.id,
      dataset.id,
      { run: computed.value, name: "LV-F" },
      db,
      FIELD_ID,
    );
    expect(fieldSave.ok).toBe(false);
    if (!fieldSave.ok) {
      expect(fieldSave.errors[0]).toContain("permission denied");
    }
    await savedLinkRun(db, project.id, dataset.id, "LV-01", ENGINEER_ID);
    const duplicate = await saveLevelingRun(
      project.id,
      dataset.id,
      { run: computed.value, name: "lv-01" },
      db,
      ADMIN_ID,
    );
    expect(duplicate.ok).toBe(false);
    const listed = await listLevelingRuns(
      project.id,
      dataset.id,
      {},
      db,
      FIELD_ID,
    );
    expect(listed.ok && listed.value.map((run) => run.name)).toEqual([
      "LV-01",
    ]);
    const outsiderList = await listLevelingRuns(
      project.id,
      dataset.id,
      {},
      db,
      OUTSIDER_ID,
    );
    expect(outsiderList.ok).toBe(false);
  });

  it("archived dataset freezes save but not compute (AC-05)", async () => {
    const { project, dataset } = await seedLeveling(db);
    const computed = await computeLeveling(
      project.id,
      dataset.id,
      linkDefinition(),
      db,
      ADMIN_ID,
    );
    expect(computed.ok).toBe(true);
    if (!computed.ok) return;
    const archived = await archiveDataset(
      project.id,
      dataset.id,
      db,
      ADMIN_ID,
    );
    expect(archived.ok).toBe(true);
    const stillComputes = await computeLeveling(
      project.id,
      dataset.id,
      linkDefinition(),
      db,
      ADMIN_ID,
    );
    expect(stillComputes.ok).toBe(true);
    const save = await saveLevelingRun(
      project.id,
      dataset.id,
      { run: computed.value, name: "LV-01" },
      db,
      ADMIN_ID,
    );
    expect(save.ok).toBe(false);
    if (!save.ok) expect(save.errors[0]).toContain("archived");
    expect(await db.levelingRuns.count()).toBe(0);
  });
});

