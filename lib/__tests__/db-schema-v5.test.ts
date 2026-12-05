/**
 * Schema v5 tests — SURVEM-PS-03 P-03 (§6.2).
 *
 * v5 adds the `imports` table (PS-03 §4.1): primary key `id` (UUID),
 * indexes on `datasetId`, `status`, `createdAt`, plus the compound
 * `[datasetId+createdAt]` (a dataset's session history in creation
 * order, for the import report in the workspace). Additive only —
 * every v4 table and index stays exactly as declared. The upgrade
 * is non-destructive: a database created at v4 keeps its data and
 * gains the new (empty) table. No upgrade function: a new empty
 * table moves no data.
 *
 * The v1→v5 chain is covered in db-upgrade.test.ts (same file as
 * the v1→v2 F-02 and v1→v3 tests), reusing its V1Db class.
 */
import "fake-indexeddb/auto";

import Dexie, { type Table } from "dexie";
import { describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import type { ImportSession } from "../import-types";
import type {
  Dataset,
  Observation,
  Project,
  ProjectMembership,
  SurveyPoint,
} from "../types";

let counter = 0;

/** A database that only knows the v4 schema (PS-02 v4 follow-up). */
class V4Db extends Dexie {
  projects!: Table<Project, string>;
  datasets!: Table<Dataset, string>;
  memberships!: Table<ProjectMembership, string>;
  points!: Table<SurveyPoint, string>;
  observations!: Table<Observation, string>;

  constructor(name: string) {
    super(name);
    this.version(4).stores({
      projects: "id, status, createdAt",
      datasets: "id, projectId, status, [projectId+name], createdAt",
      memberships:
        "id, projectId, userId, [projectId+userId], [userId+projectId], createdAt",
      points:
        "id, datasetId, code, status, createdAt, [datasetId+code], [datasetId+status], [datasetId+createdAt], [datasetId+status+createdAt]",
      observations:
        "id, datasetId, pointId, targetCode, status, createdAt, [datasetId+pointId], [datasetId+targetCode], [datasetId+createdAt], [datasetId+status+createdAt]",
    });
  }
}

function indexNames(table: {
  schema: { indexes: Array<{ name: string }> };
}): string[] {
  return table.schema.indexes.map((index) => index.name);
}

/** A minimal valid ImportSession (§4.1) for the round-trip test. */
function makeSession(
  datasetId: string,
  stamp: number,
  overrides: Partial<ImportSession> = {},
): ImportSession {
  return {
    id: crypto.randomUUID(),
    datasetId,
    fileName: "points.csv",
    fileHash: "a".repeat(64),
    fileSizeBytes: 1234,
    format: "csv",
    fileCrs: "EPSG:22992",
    mapping: {
      code: { kind: "column", column: { by: "header", name: "code" } },
      easting: { by: "header", name: "easting" },
      northing: { by: "header", name: "northing" },
      ignoredColumns: [],
    },
    status: "preview",
    totalRows: 2,
    acceptedRows: 2,
    rejectedRows: 0,
    warningRows: 0,
    rowErrors: [],
    createdBy: "user-legacy",
    createdAt: stamp,
    updatedAt: stamp,
    ...overrides,
  };
}

describe("schema v5 declaration (PS-03 §6.2)", () => {
  it("declares the imports table with its four indexes and keeps every v4 index", async () => {
    counter += 1;
    const db = new SurvemDb(`test-schema-v5-${counter}`);
    await db.open();
    try {
      // The new table, exactly as §6.2 prescribes.
      expect(db.tables.map((table) => table.name)).toContain("imports");
      for (const index of [
        "datasetId",
        "status",
        "createdAt",
        "[datasetId+createdAt]",
      ]) {
        expect(indexNames(db.imports)).toContain(index);
      }
      expect(db.imports.schema.primKey.name).toBe("id");
      // Every v4 index on points and observations is untouched.
      for (const index of [
        "datasetId",
        "code",
        "status",
        "createdAt",
        "[datasetId+code]",
        "[datasetId+status]",
        "[datasetId+createdAt]",
        "[datasetId+status+createdAt]",
      ]) {
        expect(indexNames(db.points)).toContain(index);
      }
      for (const index of [
        "datasetId",
        "pointId",
        "targetCode",
        "status",
        "createdAt",
        "[datasetId+pointId]",
        "[datasetId+targetCode]",
        "[datasetId+createdAt]",
        "[datasetId+status+createdAt]",
      ]) {
        expect(indexNames(db.observations)).toContain(index);
      }
    } finally {
      await db.delete();
    }
  });
});

describe("v4 to v5 upgrade", () => {
  it("a v4 database keeps its data and gains an empty, usable imports table", async () => {
    counter += 1;
    const name = `test-v4-v5-${counter}`;
    const stamp = Date.now();
    const project: Project = {
      id: crypto.randomUUID(),
      name: "V4 Project",
      description: "created before the v5 follow-up",
      status: "active",
      createdBy: "user-legacy",
      createdAt: stamp,
      updatedAt: stamp,
    };
    const member: ProjectMembership = {
      id: crypto.randomUUID(),
      projectId: project.id,
      userId: "user-legacy",
      role: "admin",
      createdAt: stamp,
      updatedAt: stamp,
    };
    const dataset: Dataset = {
      id: crypto.randomUUID(),
      projectId: project.id,
      name: "V4 Dataset",
      type: "field",
      status: "draft",
      version: 1,
      ownerId: "user-legacy",
      source: { kind: "manual" },
      createdAt: stamp,
      updatedAt: stamp,
    };
    const point: SurveyPoint = {
      id: crypto.randomUUID(),
      datasetId: dataset.id,
      code: "P1",
      easting: 500000,
      northing: 3300000,
      elevation: 42.5,
      heightKind: "orthometric",
      crs: "EPSG:22992",
      origin: "manual",
      status: "active",
      createdBy: "user-legacy",
      createdAt: stamp,
      updatedAt: stamp,
    };
    const observation: Observation = {
      id: crypto.randomUUID(),
      datasetId: dataset.id,
      pointId: point.id,
      targetCode: "P1",
      instrument: "total-station",
      method: "total-station",
      values: { hzAngle: 12.5, vAngle: 88.1, slopeDist: 123.456 },
      measuredAt: stamp,
      status: "active",
      createdBy: "user-legacy",
      createdAt: stamp,
      updatedAt: stamp,
    };
    const v4 = new V4Db(name);
    await v4.projects.add(project);
    await v4.memberships.add(member);
    await v4.datasets.add(dataset);
    await v4.points.add(point);
    await v4.observations.add(observation);
    await v4.close();

    const db = new SurvemDb(name);
    await db.open();
    try {
      // The data survived the upgrade untouched.
      expect((await db.projects.get(project.id))?.name).toBe("V4 Project");
      expect((await db.datasets.get(dataset.id))?.name).toBe("V4 Dataset");
      expect((await db.points.get(point.id))?.code).toBe("P1");
      expect((await db.observations.get(observation.id))?.targetCode).toBe(
        "P1",
      );
      // The new table exists, is empty, and is usable.
      expect(await db.imports.count()).toBe(0);
      const session = makeSession(dataset.id, stamp);
      await db.imports.add(session);
      expect((await db.imports.get(session.id))?.fileName).toBe(
        "points.csv",
      );
    } finally {
      await db.delete();
    }
  });
});

describe("imports table round-trip (PS-03 §4.1)", () => {
  it("writes and reads a session back unchanged, in dataset creation order", async () => {
    counter += 1;
    const db = new SurvemDb(`test-imports-roundtrip-${counter}`);
    await db.open();
    try {
      const datasetId = crypto.randomUUID();
      const otherDatasetId = crypto.randomUUID();
      const first = makeSession(datasetId, 1000, {
        fileName: "first.csv",
        status: "committed",
        acceptedRows: 5,
      });
      const second = makeSession(datasetId, 2000, {
        fileName: "second.csv",
        status: "preview",
        acceptedRows: 0,
        rejectedRows: 1,
        rowErrors: [{ rowNumber: 1, reason: "easting is empty" }],
      });
      const other = makeSession(otherDatasetId, 1500, {
        fileName: "other.csv",
      });
      await db.imports.bulkAdd([second, other, first]);

      // Full round-trip: every field comes back unchanged.
      const readBack = await db.imports.get(second.id);
      expect(readBack).toEqual(second);
      // The compound-index range returns the dataset's sessions in
      // creation order, and only that dataset's sessions.
      const ranged = await db.imports
        .where("[datasetId+createdAt]")
        .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
        .toArray();
      expect(ranged.map((s) => s.id)).toEqual([first.id, second.id]);
      // The status index finds the committed session only.
      const committed = await db.imports
        .where("status")
        .equals("committed")
        .toArray();
      expect(committed.map((s) => s.id)).toEqual([first.id]);
    } finally {
      await db.delete();
    }
  });
});
