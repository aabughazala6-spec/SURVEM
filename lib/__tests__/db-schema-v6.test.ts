/**
 * Dexie schema v6 tests — SURVEM-PS-05 P-03.
 *
 * v6 adds the `traverses` table (a stored run record, D-44) to the
 * v5 shape, exactly following the v5 test pattern: a v5-shaped
 * Dexie class creates the old database, then the real app class
 * opens it and upgrades. Existing tables and rows must survive the
 * upgrade unchanged.
 */
import "fake-indexeddb/auto";

import Dexie, { type Table } from "dexie";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb, type SurvemDb as SurvemDbType } from "../db";
import { createTestDb, destroyTestDb } from "./db-helpers";
import type { TraverseRun } from "../traverse-types";

let testDb: SurvemDbType;
let counter = 0;

beforeEach(() => {
  testDb = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(testDb);
});

/**
 * The v5 shape, without the `traverses` table. This is the class a
 * v5 installation has: it declares version 5 with the full v5
 * stores, so opening it with the app class triggers the v5→v6
 * upgrade. (Same pattern as the v5 test's V4Db.)
 */
class V5Db extends Dexie {
  projects!: Table<Record<string, unknown>, string>;
  datasets!: Table<Record<string, unknown>, string>;
  memberships!: Table<Record<string, unknown>, string>;
  points!: Table<Record<string, unknown>, string>;
  observations!: Table<Record<string, unknown>, string>;
  auditLog!: Table<Record<string, unknown>, string>;
  imports!: Table<Record<string, unknown>, string>;

  constructor(name: string) {
    super(name);
    this.version(5).stores({
      projects: "id, status, createdAt",
      datasets: "id, projectId, status, [projectId+name], createdAt",
      memberships:
        "id, projectId, userId, [projectId+userId], [userId+projectId], createdAt",
      points:
        "id, datasetId, code, status, createdAt, [datasetId+code], [datasetId+status], [datasetId+createdAt], [datasetId+status+createdAt]",
      observations:
        "id, datasetId, pointId, targetCode, status, createdAt, [datasetId+pointId], [datasetId+targetCode], [datasetId+createdAt], [datasetId+status+createdAt]",
      imports: "id, datasetId, status, createdAt, [datasetId+createdAt]",
    });
  }
}

function exampleRun(overrides: Partial<TraverseRun> = {}): TraverseRun {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    datasetId: "00000000-0000-4000-8000-000000000010",
    name: "TR-01",
    type: "closed",
    startPointCode: "S1",
    startAzimuth: 0,
    closingPointCode: "S1",
    legs: [
      { fromCode: "S1", toCode: "S2", angleDeg: 90, horizontalDistance: 100 },
      { fromCode: "S2", toCode: "S3", angleDeg: 90, horizontalDistance: 100 },
      { fromCode: "S3", toCode: "S4", angleDeg: 90, horizontalDistance: 100 },
      { fromCode: "S4", toCode: "S1", angleDeg: 90, horizontalDistance: 100 },
    ],
    adjustedCoordinates: [
      { stationCode: "S1", easting: 500_000, northing: 1_000_000 },
      { stationCode: "S2", easting: 500_000, northing: 1_000_100 },
      { stationCode: "S3", easting: 500_100, northing: 1_000_100 },
      { stationCode: "S4", easting: 500_100, northing: 1_000_000 },
      { stationCode: "S1", easting: 500_000, northing: 1_000_000 },
    ],
    corrections: [
      { stationCode: "S1", dE: 0, dN: 0 },
      { stationCode: "S2", dE: 0, dN: 0 },
      { stationCode: "S3", dE: 0, dN: 0 },
      { stationCode: "S4", dE: 0, dN: 0 },
      { stationCode: "S1", dE: 0, dN: 0 },
    ],
    angularMisclosure: 0,
    linearMisclosureE: 0,
    linearMisclosureN: 0,
    linearMisclosure: 0,
    relativePrecision: null,
    exceedsTolerance: false,
    adjustmentMethod: "compass",
    crs: "EPSG:22992",
    datasetVersion: 4,
    unadjustedCoordinates: [
      { stationCode: "S1", easting: 500_000, northing: 1_000_000 },
      { stationCode: "S2", easting: 500_000, northing: 1_000_100 },
      { stationCode: "S3", easting: 500_100, northing: 1_000_100 },
      { stationCode: "S4", easting: 500_100, northing: 1_000_000 },
      { stationCode: "S1", easting: 500_000, northing: 1_000_000 },
    ],
    status: "computed",
    units: { distance: "metres", angle: "degrees" },
    computedAt: 1_700_000_000_000,
    createdBy: "admin",
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides,
  };
}

describe("Dexie schema v6 (traverses table)", () => {
  it("declares a traverses table (schema v6, now opened at v7)", async () => {
    await testDb.open();
    expect(testDb.verno).toBe(10); // PS-12 v10 (was 9 at PS-10)
    expect(testDb.traverses).toBeDefined();
    await testDb.traverses.add(exampleRun());
    const stored = await testDb.traverses.get(
      "00000000-0000-4000-8000-000000000001",
    );
    expect(stored?.name).toBe("TR-01");
    expect(stored?.status).toBe("computed");
    expect(stored?.legs).toHaveLength(4);
  });

  it("upgrades a v5 database through v6 and preserves the existing rows", async () => {
    counter += 1;
    const dbName = `test-v5-v6-${counter}`;
    const stamp = Date.now();
    const legacy = new V5Db(dbName);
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
    await legacy.points.add({
      id: "00000000-0000-4000-8000-000000000022",
      datasetId: "00000000-0000-4000-8000-000000000021",
      code: "S1",
      easting: 500_000,
      northing: 1_000_000,
      elevation: null,
      heightKind: "unknown",
      crs: "EPSG:22992",
      origin: "manual",
      status: "active",
      createdBy: "admin",
      createdAt: stamp,
      updatedAt: stamp,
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
      const point = await upgraded.points.get(
        "00000000-0000-4000-8000-000000000022",
      );
      expect(point?.code).toBe("S1");
      // The new table exists, is empty, and is usable.
      expect(await upgraded.traverses.count()).toBe(0);
      await upgraded.traverses.add(
        exampleRun({ datasetId: "00000000-0000-4000-8000-000000000021" }),
      );
      const stored = await upgraded.traverses.get(
        "00000000-0000-4000-8000-000000000001",
      );
      expect(stored?.datasetId).toBe("00000000-0000-4000-8000-000000000021");
    } finally {
      await upgraded.delete();
    }
  });

  it("supports the [datasetId+createdAt] compound index on traverses", async () => {
    await testDb.open();
    const datasetId = "00000000-0000-4000-8000-000000000030";
    await testDb.traverses.add(
      exampleRun({ id: "run-a", datasetId, createdAt: 1000, updatedAt: 1000 }),
    );
    await testDb.traverses.add(
      exampleRun({ id: "run-b", datasetId, name: "TR-02", createdAt: 2000, updatedAt: 2000 }),
    );
    await testDb.traverses.add(
      exampleRun({
        id: "run-c",
        datasetId: "00000000-0000-4000-8000-000000000031",
        name: "TR-03",
        createdAt: 3000,
        updatedAt: 3000,
      }),
    );
    const rows = await testDb.traverses
      .where("[datasetId+createdAt]")
      .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
      .toArray();
    expect(rows.map((row) => row.id)).toEqual(["run-a", "run-b"]);
  });
});
