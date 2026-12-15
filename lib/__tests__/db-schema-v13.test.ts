/**
 * Dexie schema v13 tests — SURVEM-PS-15 P-03 (§4, D-185).
 * v13 adds the `stakeoutRuns` immutable-run table to the
 * v12 shape, additive only: a v12 database upgrades in place,
 * rows survive, `stakeoutRuns` starts empty.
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

/** The v12 shape, without `stakeoutRuns`. */
class V12Db extends Dexie {
  projects!: Table<Record<string, unknown>, string>;

  constructor(name: string) {
    super(name);
    this.version(12).stores({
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
      syncOutbox:
        "id, projectId, datasetId, entity, createdAt, [projectId+createdAt], [projectId+entity]",
      auditLog:
        "id, projectId, datasetId, actorId, action, at, [projectId+at], [entity+recordId]",
      syncState: "id, projectId, updatedAt",
    });
  }
}

describe("Dexie schema v13 (stakeoutRuns)", () => {
  it("declares schema version 13 with the stakeoutRuns table", async () => {
    await testDb.open();
    expect(testDb.verno).toBe(16); // PS-18 v16
    expect(testDb.stakeoutRuns).toBeDefined();
    expect(await testDb.stakeoutRuns.count()).toBe(0);
  });

  it("upgrades a v12 database in place, rows preserved, stakeoutRuns empty", async () => {
    const dbName = `test-v12-v13-${Date.now()}`;
    const stamp = Date.now();
    const legacy = new V12Db(dbName);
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
      expect(upgraded.verno).toBe(16); // PS-18 v16
      const project = await upgraded.projects.get(
        "00000000-0000-4000-8000-000000000031",
      );
      expect(project?.name).toBe("Legacy project");
      expect(await upgraded.stakeoutRuns.count()).toBe(0);
    } finally {
      await upgraded.delete();
    }
  });
});
