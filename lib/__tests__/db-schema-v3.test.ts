/**
 * Schema v3 tests — SURVEM-PS-02 P-03 (§7, §6.2).
 *
 * v3 adds the `points` and `observations` tables with the §6.2 index
 * lists, and removes the dead `[projectId+status]` compound index from
 * `datasets` (PS-01 review finding F-11 — unused since the P-07 query
 * fix). The upgrade is non-destructive: a database created at v2
 * keeps its data, gains two empty tables, and `listDatasets` returns
 * exactly the same rows as before.
 *
 * The v1→v3 chain is covered in db-upgrade.test.ts (same file as the
 * v1→v2 F-02 test), reusing its V1Db class.
 */
import "fake-indexeddb/auto";

import Dexie, { type Table } from "dexie";
import { describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import { listDatasets } from "../datasets";
import type {
  Dataset,
  Observation,
  Project,
  ProjectMembership,
  SurveyPoint,
} from "../types";

let counter = 0;

/** A database that only knows the v2 schema (PS-01, pre-PS-02). */
class V2Db extends Dexie {
  projects!: Table<Project, string>;
  datasets!: Table<Dataset, string>;
  memberships!: Table<ProjectMembership, string>;

  constructor(name: string) {
    super(name);
    this.version(2).stores({
      projects: "id, status, createdAt",
      datasets:
        "id, projectId, status, [projectId+status], [projectId+name], createdAt",
      memberships:
        "id, projectId, userId, [projectId+userId], [userId+projectId], createdAt",
    });
  }
}

function indexNames(table: {
  schema: { indexes: Array<{ name: string }> };
}): string[] {
  return table.schema.indexes.map((index) => index.name);
}

describe("schema v3 declaration (PS-02 §6.2)", () => {
  it("declares the §6.2 index lists and drops [projectId+status]", async () => {
    counter += 1;
    const db = new SurvemDb(`test-schema-v3-${counter}`);
    await db.open();
    try {
      const datasetIndexes = indexNames(db.datasets);
      expect(datasetIndexes).toContain("[projectId+name]");
      expect(datasetIndexes).not.toContain("[projectId+status]");
      const pointIndexes = indexNames(db.points);
      for (const index of [
        "datasetId",
        "code",
        "status",
        "createdAt",
        "[datasetId+code]",
        "[datasetId+status]",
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
      ]) {
        expect(observationIndexes).toContain(index);
      }
    } finally {
      await db.delete();
    }
  });
});

describe("v2 to v3 upgrade", () => {
  it("a v2 database keeps its data, gains empty points/observations tables, and listDatasets is unchanged", async () => {
    counter += 1;
    const name = `test-v2-v3-${counter}`;
    const stamp = Date.now();
    const project: Project = {
      id: crypto.randomUUID(),
      name: "V2 Project",
      description: "created before PS-02",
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
    const activeDataset: Dataset = {
      id: crypto.randomUUID(),
      projectId: project.id,
      name: "Active Dataset",
      type: "field",
      status: "draft",
      version: 1,
      ownerId: "user-legacy",
      source: { kind: "manual" },
      createdAt: stamp,
      updatedAt: stamp,
    };
    const archivedDataset: Dataset = {
      id: crypto.randomUUID(),
      projectId: project.id,
      name: "Archived Dataset",
      type: "field",
      status: "archived",
      version: 1,
      ownerId: "user-legacy",
      source: { kind: "manual" },
      createdAt: stamp + 1,
      updatedAt: stamp + 1,
    };
    const v2 = new V2Db(name);
    await v2.projects.add(project);
    await v2.memberships.add(member);
    await v2.datasets.add(activeDataset);
    await v2.datasets.add(archivedDataset);
    await v2.close();

    const db = new SurvemDb(name);
    await db.open();
    try {
      // The new tables exist and start empty.
      expect(await db.points.toArray()).toEqual([]);
      expect(await db.observations.toArray()).toEqual([]);
      // listDatasets returns exactly the same rows as on v2:
      // the active list hides the archived dataset, the full list
      // shows both in creation order.
      const listed = await listDatasets(project.id, {}, db, "user-legacy");
      expect(listed.ok).toBe(true);
      if (listed.ok) {
        expect(listed.value.map((d) => d.id)).toEqual([activeDataset.id]);
      }
      const all = await listDatasets(
        project.id,
        { includeArchived: true },
        db,
        "user-legacy",
      );
      expect(all.ok).toBe(true);
      if (all.ok) {
        expect(all.value.map((d) => d.id)).toEqual([
          activeDataset.id,
          archivedDataset.id,
        ]);
      }
      // The new tables accept records and the compound indexes work
      // (schema-level check; the data-layer functions land in P-04).
      const point: SurveyPoint = {
        id: crypto.randomUUID(),
        datasetId: activeDataset.id,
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
      await db.points.add(point);
      expect((await db.points.get(point.id))?.code).toBe("P1");
      const byCode = await db.points
        .where("[datasetId+code]")
        .equals([activeDataset.id, "P1"])
        .toArray();
      expect(byCode.map((p) => p.id)).toEqual([point.id]);
      const observation: Observation = {
        id: crypto.randomUUID(),
        datasetId: activeDataset.id,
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
      await db.observations.add(observation);
      expect((await db.observations.get(observation.id))?.targetCode).toBe(
        "P1",
      );
      const byTarget = await db.observations
        .where("[datasetId+targetCode]")
        .equals([activeDataset.id, "P1"])
        .toArray();
      expect(byTarget.map((o) => o.id)).toEqual([observation.id]);
    } finally {
      await db.delete();
    }
  });
});
