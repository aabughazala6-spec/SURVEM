/**
 * Dexie schema v14 tests — SURVEM-PS-16 P-03 (§4, D-203).
 * v14 adds the `surfaces` immutable-surface table to the
 * v13 shape, additive only: a v13 database upgrades in place,
 * rows survive, `surfaces` starts empty.
 */
import "fake-indexeddb/auto";

import Dexie, { type Table } from "dexie";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb, type SurvemDb as SurvemDbType } from "../db";
import { createTestDb, destroyTestDb } from "./db-helpers";

let testDb: SurvemDbType;
beforeEach(() => {
  testDb = createTestDb();
});
afterEach(async () => {
  await destroyTestDb(testDb);
});

/** The v13 shape, without `surfaces`. */
class V13Db extends Dexie {
  projects!: Table<Record<string, unknown>, string>;

  constructor(name: string) {
    super(name);
    this.version(13).stores({
      projects: "id, status, createdAt",
      datasets: "id, projectId, status, [projectId+name], createdAt",
      memberships:
        "id, projectId, userId, [projectId+userId], [userId+projectId], createdAt",
      points:
        "id, datasetId, code, status, createdAt, [datasetId+code], [datasetId+status], [datasetId+createdAt], [datasetId+status+createdAt]",
      observations:
        "id, datasetId, pointId, targetCode, status, createdAt, [datasetId+pointId], [datasetId+targetCode], [datasetId+createdAt], [datasetId+status+createdAt]",
      imports: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      traverses: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      levelingRuns: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      qaRuns: "id, datasetId, createdAt, [datasetId+createdAt]",
      qaIssues:
        "id, runId, datasetId, [runId+severity], [datasetId+status]",
      exports: "id, datasetId, createdAt, [datasetId+createdAt]",
      reports: "id, datasetId, createdAt, [datasetId+createdAt]",
      reviewRecords: "id, datasetId, createdAt, [datasetId+createdAt]",
      stakeoutRuns: "id, projectId, datasetId, designDatasetId, createdAt, [datasetId+createdAt], [designDatasetId+createdAt]",
      syncOutbox:
        "id, projectId, datasetId, entity, createdAt, [projectId+createdAt], [projectId+entity]",
      auditLog:
        "id, projectId, datasetId, actorId, action, at, [projectId+at], [entity+recordId]",
      syncState: "id, projectId, updatedAt",
    });
  }
}

describe("Dexie schema v14 (surfaces)", () => {
  it("declares schema version 14 with the surfaces table", async () => {
    await testDb.open();
    expect(testDb.verno).toBe(14); // PS-16 v14
    expect(testDb.surfaces).toBeDefined();
    expect(await testDb.surfaces.count()).toBe(0);
  });

  it("upgrades a v13 database in place, rows preserved, surfaces empty", async () => {
    const dbName = `test-v13-v14-${Date.now()}`;
    const stamp = Date.now();
    const legacy = new V13Db(dbName);
    await legacy.open();
    await legacy.projects.add({
      id: "00000000-0000-4000-8000-000000000031",
      name: "Legacy project",
      status: "active",
      createdBy: "admin",
      createdAt: stamp,
      updatedAt: stamp,
    });
    legacy.close();

    const upgraded = new SurvemDb(dbName);
    try {
      await upgraded.open();
      expect(upgraded.verno).toBe(14); // PS-16 v14
      const project = await upgraded.projects.get(
        "00000000-0000-4000-8000-000000000031",
      );
      expect(project?.name).toBe("Legacy project");
      expect(await upgraded.surfaces.count()).toBe(0);
    } finally {
      await upgraded.delete();
    }
  });
});
