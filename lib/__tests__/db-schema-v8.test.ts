/**
 * Dexie schema v8 tests — SURVEM-PS-07 P-03.
 *
 * v8 adds the `exports` table (stored export records, D-71) to
 * the v7 shape, exactly following the v7 test pattern: a
 * v7-shaped Dexie class creates the old database, then the real
 * app class opens it and upgrades. Existing tables and rows must
 * survive the upgrade unchanged.
 */
import "fake-indexeddb/auto";

import Dexie, { type Table } from "dexie";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb, type SurvemDb as SurvemDbType } from "../db";
import { createTestDb, destroyTestDb } from "./db-helpers";
import {
  DEFAULT_EXPORT_PARAMETERS,
  type ExportRecord,
} from "../export-types";

let testDb: SurvemDbType;
let counter = 0;

beforeEach(() => {
  testDb = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(testDb);
});

/**
 * The v7 shape, without the exports table. This is the class a
 * v7 installation has: it declares version 7 with the full v7
 * stores, so opening it with the app class triggers the v7→v8
 * upgrade. (Same pattern as the v7 test's V6Db.)
 */
class V7Db extends Dexie {
  projects!: Table<Record<string, unknown>, string>;
  datasets!: Table<Record<string, unknown>, string>;
  qaRuns!: Table<Record<string, unknown>, string>;

  constructor(name: string) {
    super(name);
    this.version(7).stores({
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
    });
  }
}

function exampleRecord(overrides: Partial<ExportRecord> = {}): ExportRecord {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    datasetId: "00000000-0000-4000-8000-000000000010",
    format: "csv",
    kind: "points",
    parameters: DEFAULT_EXPORT_PARAMETERS,
    datasetVersion: 4,
    crs: "EPSG:22992",
    fileName: "Dataset-A-points-v4.csv",
    fileHash: "a".repeat(64),
    fileSizeBytes: 1234,
    recordCount: 2,
    createdBy: "admin",
    createdAt: 1_700_000_000_000,
    ...overrides,
  };
}

describe("Dexie schema v8 (exports table)", () => {
  it("declares schema version 8 with an exports table", async () => {
    await testDb.open();
    expect(testDb.verno).toBe(10); // PS-12 v10 (was 9 at PS-10)
    expect(testDb.exports).toBeDefined();
    await testDb.exports.add(exampleRecord());
    const stored = await testDb.exports.get(
      "00000000-0000-4000-8000-000000000001",
    );
    expect(stored?.fileName).toBe("Dataset-A-points-v4.csv");
    expect(stored?.fileHash).toBe("a".repeat(64));
  });

  it("upgrades a v7 database to v8 and preserves the existing rows", async () => {
    counter += 1;
    const dbName = `test-v7-v8-${counter}`;
    const stamp = Date.now();
    const legacy = new V7Db(dbName);
    await legacy.open();
    await legacy.projects.add({
      id: "00000000-0000-4000-8000-000000000020",
      name: "Legacy project",
      description: "",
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
      createdBy: "admin",
      createdAt: stamp,
      updatedAt: stamp,
    });
    await legacy.qaRuns.add({
      id: "00000000-0000-4000-8000-000000000022",
      datasetId: "00000000-0000-4000-8000-000000000021",
      name: "QA-01",
      createdAt: stamp,
    });
    await legacy.close();
    // The app class opens the same database and must upgrade it.
    const upgraded = new SurvemDb(dbName);
    await upgraded.open();
    try {
      expect(upgraded.verno).toBe(10); // PS-12 v10 (was 9 at PS-10)
      const dataset = await upgraded.datasets.get(
        "00000000-0000-4000-8000-000000000021",
      );
      expect(dataset?.name).toBe("Legacy dataset");
      const qaRun = await upgraded.qaRuns.get(
        "00000000-0000-4000-8000-000000000022",
      );
      expect(qaRun?.name).toBe("QA-01");
      // The new table exists, is empty, and is usable.
      expect(await upgraded.exports.count()).toBe(0);
      await upgraded.exports.add(
        exampleRecord({ datasetId: "00000000-0000-4000-8000-000000000021" }),
      );
      const stored = await upgraded.exports.get(
        "00000000-0000-4000-8000-000000000001",
      );
      expect(stored?.datasetId).toBe("00000000-0000-4000-8000-000000000021");
    } finally {
      await upgraded.delete();
    }
  });

  it("supports the [datasetId+createdAt] compound index", async () => {
    await testDb.open();
    const datasetId = "00000000-0000-4000-8000-000000000030";
    await testDb.exports.add(
      exampleRecord({ id: "export-a", datasetId, createdAt: 1000 }),
    );
    await testDb.exports.add(
      exampleRecord({
        id: "export-b",
        datasetId,
        format: "dxf",
        createdAt: 2000,
      }),
    );
    await testDb.exports.add(
      exampleRecord({
        id: "export-c",
        datasetId: "00000000-0000-4000-8000-000000000031",
        createdAt: 3000,
      }),
    );
    const rows = await testDb.exports
      .where("[datasetId+createdAt]")
      .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
      .toArray();
    expect(rows.map((row) => row.id)).toEqual(["export-a", "export-b"]);
  });
});
