/**
 * Dexie schema v9 tests — SURVEM-PS-10 P-03 (§6.2).
 *
 * v9 adds syncOutbox / auditLog / syncState to the v8 shape,
 * exactly following the v8 test pattern: a v8-shaped Dexie class
 * creates the old database, then the real app class opens it and
 * upgrades. Existing rows survive unchanged and the new tables
 * start EMPTY — pre-v9 records are not assumed synced (§6.2:
 * intents come from the adoption/first-sync scan, P-05/P-06).
 */
import "fake-indexeddb/auto";

import Dexie, { type Table } from "dexie";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb, type SurvemDb as SurvemDbType } from "../db";
import { createTestDb, destroyTestDb } from "./db-helpers";

let testDb: SurvemDbType;
let counter = 0;

beforeEach(() => {
  testDb = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(testDb);
});

/** The v8 shape, without the sync tables. */
class V8Db extends Dexie {
  projects!: Table<Record<string, unknown>, string>;
  datasets!: Table<Record<string, unknown>, string>;

  constructor(name: string) {
    super(name);
    this.version(8).stores({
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
      qaRuns: "id, datasetId, createdAt, [datasetId+createdAt]",
      qaIssues:
        "id, runId, datasetId, [runId+severity], [datasetId+status]",
      exports: "id, datasetId, createdAt, [datasetId+createdAt]",
    });
  }
}

describe("Dexie schema v9 (sync tables)", () => {
  it("declares schema version 9 with the three sync tables", async () => {
    await testDb.open();
    expect(testDb.verno).toBe(15); // PS-17 v15
    expect(testDb.syncOutbox).toBeDefined();
    expect(testDb.auditLog).toBeDefined();
    expect(testDb.syncState).toBeDefined();
  });

  it("upgrades a v8 database to v9, preserves rows, sync tables empty", async () => {
    counter += 1;
    const dbName = `test-v8-v9-${counter}`;
    const stamp = Date.now();
    const legacy = new V8Db(dbName);
    await legacy.open();
    await legacy.projects.add({
      id: "00000000-0000-4000-8000-000000000020",
      name: "Legacy project",
      status: "active",
      createdBy: "admin",
      createdAt: stamp,
      updatedAt: stamp,
    });
    await legacy.datasets.add({
      id: "00000000-0000-4000-8000-000000000021",
      projectId: "00000000-0000-4000-8000-000000000020",
      name: "Legacy dataset",
      type: "field",
      status: "active",
      version: 2,
      ownerId: "admin",
      source: { kind: "manual" },
      createdAt: stamp,
      updatedAt: stamp,
    });
    legacy.close();

    const upgraded = new SurvemDb(dbName);
    try {
      await upgraded.open();
      expect(upgraded.verno).toBe(15); // PS-17 v15
      const project = await upgraded.projects.get(
        "00000000-0000-4000-8000-000000000020",
      );
      expect(project?.name).toBe("Legacy project");
      const dataset = await upgraded.datasets.get(
        "00000000-0000-4000-8000-000000000021",
      );
      expect(dataset?.version).toBe(2);
      // Nothing is assumed synced: no intents, no audit, no state.
      expect(await upgraded.syncOutbox.count()).toBe(0);
      expect(await upgraded.auditLog.count()).toBe(0);
      expect(await upgraded.syncState.count()).toBe(0);
    } finally {
      await upgraded.delete();
    }
  });
});
