/**
 * Schema v4 tests — SURVEM-PS-02 P-08 follow-up (§6.2 amendment).
 *
 * v4 adds the `[datasetId+createdAt]` and
 * `[datasetId+status+createdAt]` compound indexes to `points` and
 * `observations` (additive only — every v3 index stays). The
 * upgrade is non-destructive: a database created at v3 keeps its
 * data and gains the new indexes. The P-08 F-01 shape
 * (`where("datasetId")` + `sortBy("createdAt")`) sorted the
 * dataset's rows in memory per page, so the single-dataset 50k
 * page measured ~512 ms — the compound indexes make paging O(page)
 * in both the single-dataset and multi-dataset cases. The triple
 * index exists so the active-only list is a pure index range with
 * no JS `.filter()`: a Dexie filtered collection falls back to slow
 * row-by-row cursor iteration (probe 2026-12-04: the same 5k-row
 * range took ~14 s with `.filter()`, ~0.06 s without it).
 *
 * The v1→v4 chain is covered in db-upgrade.test.ts (same file as
 * the v1→v2 F-02 and v1→v3 tests), reusing its V1Db class.
 */
import "fake-indexeddb/auto";

import Dexie, { type Table } from "dexie";
import { describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import { listPoints } from "../points";
import type {
  Dataset,
  Observation,
  Project,
  ProjectMembership,
  SurveyPoint,
} from "../types";

let counter = 0;

/** A database that only knows the v3 schema (PS-02 P-03). */
class V3Db extends Dexie {
  projects!: Table<Project, string>;
  datasets!: Table<Dataset, string>;
  memberships!: Table<ProjectMembership, string>;
  points!: Table<SurveyPoint, string>;
  observations!: Table<Observation, string>;

  constructor(name: string) {
    super(name);
    this.version(3).stores({
      projects: "id, status, createdAt",
      datasets: "id, projectId, status, [projectId+name], createdAt",
      memberships:
        "id, projectId, userId, [projectId+userId], [userId+projectId], createdAt",
      points:
        "id, datasetId, code, status, createdAt, [datasetId+code], [datasetId+status]",
      observations:
        "id, datasetId, pointId, targetCode, status, createdAt, [datasetId+pointId], [datasetId+targetCode]",
    });
  }
}

function indexNames(table: {
  schema: { indexes: Array<{ name: string }> };
}): string[] {
  return table.schema.indexes.map((index) => index.name);
}

describe("schema v4 declaration (PS-02 §6.2 amendment)", () => {
  it("declares both compound indexes and keeps every v3 index", async () => {
    counter += 1;
    const db = new SurvemDb(`test-schema-v4-${counter}`);
    await db.open();
    try {
      const pointIndexes = indexNames(db.points);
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
        expect(pointIndexes).toContain(index);
      }
      const observationIndexes = indexNames(db.observations);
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
        expect(observationIndexes).toContain(index);
      }
    } finally {
      await db.delete();
    }
  });
});

describe("v3 to v4 upgrade", () => {
  it("a v3 database keeps its data, gains the compound index, and listPoints is unchanged", async () => {
    counter += 1;
    const name = `test-v3-v4-${counter}`;
    const stamp = Date.now();
    const project: Project = {
      id: crypto.randomUUID(),
      name: "V3 Project",
      description: "created before the v4 follow-up",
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
      name: "V3 Dataset",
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
    const v3 = new V3Db(name);
    await v3.projects.add(project);
    await v3.memberships.add(member);
    await v3.datasets.add(dataset);
    await v3.points.add(point);
    await v3.observations.add(observation);
    await v3.close();

    const db = new SurvemDb(name);
    await db.open();
    try {
      // The data survived the upgrade untouched.
      expect((await db.points.get(point.id))?.code).toBe("P1");
      expect((await db.observations.get(observation.id))?.targetCode).toBe(
        "P1",
      );
      // The new compound indexes exist on both tables.
      expect(indexNames(db.points)).toContain("[datasetId+createdAt]");
      expect(indexNames(db.points)).toContain(
        "[datasetId+status+createdAt]",
      );
      expect(indexNames(db.observations)).toContain(
        "[datasetId+createdAt]",
      );
      expect(indexNames(db.observations)).toContain(
        "[datasetId+status+createdAt]",
      );
      // The compound-index range returns the dataset's rows in
      // creation order.
      const ranged = await db.points
        .where("[datasetId+createdAt]")
        .between([dataset.id, Dexie.minKey], [dataset.id, Dexie.maxKey])
        .toArray();
      expect(ranged.map((p) => p.id)).toEqual([point.id]);
      // The triple-index range returns the active rows only.
      const active = await db.points
        .where("[datasetId+status+createdAt]")
        .between(
          [dataset.id, "active", Dexie.minKey],
          [dataset.id, "active", Dexie.maxKey],
        )
        .toArray();
      expect(active.map((p) => p.id)).toEqual([point.id]);
      // listPoints returns exactly the same row as before.
      const listed = await listPoints(
        project.id,
        dataset.id,
        {},
        db,
        "user-legacy",
      );
      expect(listed.ok).toBe(true);
      if (listed.ok) {
        expect(listed.value.map((p) => p.id)).toEqual([point.id]);
      }
    } finally {
      await db.delete();
    }
  });
});
