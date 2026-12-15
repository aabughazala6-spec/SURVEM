/**
 * Leveling sync tests — SURVEM-PS-12 P-03 (D-145, AC-08):
 * converter round-trip with explicit payload validation,
 * conflict copy with observationId remap, fingerprint counts,
 * Dexie v10 schema.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import {
  levelingRunFromCloud,
  levelingRunToCloud,
} from "../sync-convert-leveling";
import { saveConflictCopy } from "../sync-conflict-copy";
import { groupLocalContent, loadLocalProject } from "../sync-local";
import { SyncError } from "../sync-types";
import { createTestDb, destroyTestDb, makeObservation } from "./db-helpers";
import { savedLinkRun, seedLeveling } from "./leveling-runs-helpers";
import { ADMIN_ID } from "./permissions-helpers";

let db: SurvemDb;
beforeEach(() => {
  db = createTestDb();
});
afterEach(async () => {
  await destroyTestDb(db);
});

describe("leveling converter", () => {
  it("round-trips a saved run bit-identically", async () => {
    const { project, dataset } = await seedLeveling(db);
    const run = await savedLinkRun(db, project.id, dataset.id);
    const cloud = levelingRunToCloud(run);
    expect(cloud.height_kind).toBe("orthometric");
    expect(cloud.total_distance_m).toBeNull();
    expect(levelingRunFromCloud(cloud)).toEqual(run);
  });

  it("accepts Postgres 15-significant-digit scalar truncation (live P-08)", async () => {
    const { project, dataset } = await seedLeveling(db);
    const run = await savedLinkRun(db, project.id, dataset.id);
    const cloud = levelingRunToCloud(run);
    // Postgres prints double columns at 15 significant digits;
    // the live round-trip returns e.g. misclosure
    // 0.00800000000000978 for 0.008000000000009777.
    const truncated = {
      ...cloud,
      misclosure_m: Number((cloud.misclosure_m as number).toPrecision(15)),
      tolerance_m: Number((cloud.tolerance_m as number).toPrecision(15)),
      start_elevation_m: Number(
        (cloud.start_elevation_m as number).toPrecision(15),
      ),
      closing_elevation_m: Number(
        (cloud.closing_elevation_m as number).toPrecision(15),
      ),
    };
    expect(() => levelingRunFromCloud(truncated)).not.toThrow();
    // …while a fabricated 0.5 mm shift still refuses.
    const fabricated = {
      ...cloud,
      misclosure_m: (cloud.misclosure_m as number) + 0.0005,
    };
    expect(() => levelingRunFromCloud(fabricated)).toThrow(SyncError);
  });

  it("refuses corrupt payloads by name, never passes them through", async () => {
    const { project, dataset } = await seedLeveling(db);
    const run = await savedLinkRun(db, project.id, dataset.id);
    const cloud = levelingRunToCloud(run);
    const badReading = structuredClone(cloud);
    (badReading.setups as { backsightM: unknown }[])[0].backsightM = "1.5";
    expect(() => levelingRunFromCloud(badReading)).toThrow(SyncError);
    const unknownKey = structuredClone(cloud);
    (unknownKey.setups as Record<string, unknown>[])[0].surprise = 1;
    expect(() => levelingRunFromCloud(unknownKey)).toThrow(
      /setup has unknown keys/,
    );
    const badWarnings = { ...cloud, warnings: "none" };
    expect(() => levelingRunFromCloud(badWarnings)).toThrow(
      /warnings must be an array/,
    );
    const badKind = { ...cloud, height_kind: "geoid" };
    expect(() => levelingRunFromCloud(badKind)).toThrow(SyncError);
  });
});

describe("conflict copy + fingerprint", () => {
  it("copies leveling runs and remaps setup observationId", async () => {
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
    const run = await savedLinkRun(db, project.id, dataset.id);
    const linked = {
      ...run,
      setups: run.setups.map((setup, index) =>
        index === 0 ? { ...setup, observationId: observation.id } : setup,
      ),
    };
    await db.levelingRuns.put(linked);
    const copyId = await saveConflictCopy(
      db,
      dataset,
      { observations: [observation], levelingRuns: [linked] },
      Date.now(),
    );
    const copiedRuns = await db.levelingRuns
      .where("datasetId")
      .equals(copyId)
      .toArray();
    expect(copiedRuns).toHaveLength(1);
    const copiedObs = await db.observations
      .where("datasetId")
      .equals(copyId)
      .toArray();
    expect(copiedObs).toHaveLength(1);
    expect(copiedRuns[0].id).not.toBe(run.id);
    expect(copiedRuns[0].setups[0].observationId).toBe(copiedObs[0].id);
    // Original untouched.
    const original = await db.levelingRuns.get(run.id);
    expect(original?.setups[0].observationId).toBe(observation.id);
  });

  it("fingerprint counts leveling runs in dataset content", async () => {
    const { project, dataset } = await seedLeveling(db);
    await savedLinkRun(db, project.id, dataset.id);
    const local = await loadLocalProject(db, project.id);
    expect(local.scoped.levelingRuns).toHaveLength(1);
    const grouped = groupLocalContent(local);
    expect(grouped.get(dataset.id)?.counts.levelingRuns).toBe(1);
  });
});

describe("Dexie v10", () => {
  it("declares schema version 10 with levelingRuns", async () => {
    await db.open();
    expect(db.verno).toBe(11); // PS-13 v11
    expect(db.levelingRuns).toBeDefined();
  });
});
