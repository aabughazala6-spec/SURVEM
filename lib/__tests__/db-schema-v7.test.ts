/**
 * Dexie schema v7 tests — SURVEM-PS-06 P-03.
 *
 * v7 adds the `qaRuns` and `qaIssues` tables (stored QA run +
 * issues, D-52) to the v6 shape, exactly following the v6 test
 * pattern: a v6-shaped Dexie class creates the old database, then
 * the real app class opens it and upgrades. Existing tables and
 * rows must survive the upgrade unchanged.
 */
import "fake-indexeddb/auto";

import Dexie, { type Table } from "dexie";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb, type SurvemDb as SurvemDbType } from "../db";
import { createTestDb, destroyTestDb } from "./db-helpers";
import { DEFAULT_QA_PARAMETERS, type QaIssue, type QaRun } from "../qa-types";

let testDb: SurvemDbType;
let counter = 0;

beforeEach(() => {
  testDb = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(testDb);
});

/**
 * The v6 shape, without the QA tables. This is the class a v6
 * installation has: it declares version 6 with the full v6
 * stores, so opening it with the app class triggers the v6→v7
 * upgrade. (Same pattern as the v6 test's V5Db.)
 */
class V6Db extends Dexie {
  projects!: Table<Record<string, unknown>, string>;
  datasets!: Table<Record<string, unknown>, string>;
  points!: Table<Record<string, unknown>, string>;
  traverses!: Table<Record<string, unknown>, string>;

  constructor(name: string) {
    super(name);
    this.version(6).stores({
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
    });
  }
}

function exampleRun(overrides: Partial<QaRun> = {}): QaRun {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    datasetId: "00000000-0000-4000-8000-000000000010",
    name: "QA-01",
    datasetVersion: 4,
    crs: "EPSG:22992",
    units: { distance: "metres" },
    parameters: DEFAULT_QA_PARAMETERS,
    examined: {
      points: 2,
      observations: 0,
      traverseRuns: 0, levelingRuns: 0,
      stakeoutRuns: 0, surfaces: 0, volumes: 0,
            archivedPoints: 0,
      archivedObservations: 0,
    },
    checkResults: [
      {
        checkId: "accuracy-verdict",
        status: "fail",
        issueCount: 1,
        storedIssueCount: 1,
      },
    ],
    verdict: "fail",
    issueCounts: { error: 1, warning: 0, info: 0 },
    createdBy: "admin",
    createdAt: 1_700_000_000_000,
    computedAt: 1_700_000_000_000,
    ...overrides,
  };
}

function exampleIssue(overrides: Partial<QaIssue> = {}): QaIssue {
  return {
    id: "00000000-0000-4000-8000-000000000002",
    runId: "00000000-0000-4000-8000-000000000001",
    datasetId: "00000000-0000-4000-8000-000000000010",
    checkId: "accuracy-verdict",
    severity: "error",
    status: "open",
    affected: [{ kind: "point", id: "point-1", code: "BAD-SIGMA" }],
    measured: { horizontalSigmaM: 0.2, horizontalLimitM: 0.05 },
    createdAt: 1_700_000_000_000,
    ...overrides,
  };
}

describe("Dexie schema v7 (qaRuns + qaIssues tables)", () => {
  it("declares the current schema version with qaRuns and qaIssues tables", async () => {
    await testDb.open();
    expect(testDb.verno).toBe(15); // PS-17 v15
    expect(testDb.qaRuns).toBeDefined();
    expect(testDb.qaIssues).toBeDefined();
    await testDb.qaRuns.add(exampleRun());
    await testDb.qaIssues.add(exampleIssue());
    const storedRun = await testDb.qaRuns.get(
      "00000000-0000-4000-8000-000000000001",
    );
    expect(storedRun?.name).toBe("QA-01");
    expect(storedRun?.verdict).toBe("fail");
    const storedIssue = await testDb.qaIssues.get(
      "00000000-0000-4000-8000-000000000002",
    );
    expect(storedIssue?.status).toBe("open");
    expect(storedIssue?.severity).toBe("error");
  });

  it("upgrades a v6 database and preserves the existing rows", async () => {
    counter += 1;
    const dbName = `test-v6-v7-${counter}`;
    const stamp = Date.now();
    const legacy = new V6Db(dbName);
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
    await legacy.traverses.add({
      id: "00000000-0000-4000-8000-000000000022",
      datasetId: "00000000-0000-4000-8000-000000000021",
      name: "TR-01",
      status: "computed",
      createdAt: stamp,
      updatedAt: stamp,
    });
    await legacy.close();
    // The app class opens the same database and must upgrade it.
    const upgraded = new SurvemDb(dbName);
    await upgraded.open();
    try {
      expect(upgraded.verno).toBe(15); // PS-17 v15
      const dataset = await upgraded.datasets.get(
        "00000000-0000-4000-8000-000000000021",
      );
      expect(dataset?.name).toBe("Legacy dataset");
      const traverse = await upgraded.traverses.get(
        "00000000-0000-4000-8000-000000000022",
      );
      expect(traverse?.name).toBe("TR-01");
      // The new tables exist, are empty, and are usable.
      expect(await upgraded.qaRuns.count()).toBe(0);
      expect(await upgraded.qaIssues.count()).toBe(0);
      await upgraded.qaRuns.add(
        exampleRun({ datasetId: "00000000-0000-4000-8000-000000000021" }),
      );
      await upgraded.qaIssues.add(
        exampleIssue({ datasetId: "00000000-0000-4000-8000-000000000021" }),
      );
      const stored = await upgraded.qaRuns.get(
        "00000000-0000-4000-8000-000000000001",
      );
      expect(stored?.datasetId).toBe("00000000-0000-4000-8000-000000000021");
    } finally {
      await upgraded.delete();
    }
  });

  it("supports the [datasetId+createdAt], [runId+severity] and [datasetId+status] compound indexes", async () => {
    await testDb.open();
    const datasetId = "00000000-0000-4000-8000-000000000030";
    await testDb.qaRuns.add(
      exampleRun({ id: "run-a", datasetId, createdAt: 1000 }),
    );
    await testDb.qaRuns.add(
      exampleRun({ id: "run-b", datasetId, name: "QA-02", createdAt: 2000 }),
    );
    await testDb.qaRuns.add(
      exampleRun({
        id: "run-c",
        datasetId: "00000000-0000-4000-8000-000000000031",
        name: "QA-03",
        createdAt: 3000,
      }),
    );
    const runs = await testDb.qaRuns
      .where("[datasetId+createdAt]")
      .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
      .toArray();
    expect(runs.map((row) => row.id)).toEqual(["run-a", "run-b"]);

    await testDb.qaIssues.add(
      exampleIssue({ id: "issue-a", runId: "run-a", datasetId }),
    );
    await testDb.qaIssues.add(
      exampleIssue({
        id: "issue-b",
        runId: "run-a",
        datasetId,
        severity: "warning",
        status: "resolved",
      }),
    );
    await testDb.qaIssues.add(
      exampleIssue({ id: "issue-c", runId: "run-b", datasetId }),
    );
    const errors = await testDb.qaIssues
      .where("[runId+severity]")
      .equals(["run-a", "error"])
      .toArray();
    expect(errors.map((row) => row.id)).toEqual(["issue-a"]);
    const resolved = await testDb.qaIssues
      .where("[datasetId+status]")
      .equals([datasetId, "resolved"])
      .toArray();
    expect(resolved.map((row) => row.id)).toEqual(["issue-b"]);
  });
});
