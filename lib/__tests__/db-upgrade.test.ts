/**
 * Schema-upgrade tests — SURVEM-PS-01 P-08 fix for F-02.
 *
 * A database created at schema v1 (before P-06) has projects but no
 * memberships table. Opening it with SurvemDb must upgrade it to v2
 * AND seed one admin membership per pre-existing project from its
 * createdBy — otherwise the legacy project is invisible to everyone,
 * including its creator. The v1 database below is built with a raw
 * Dexie subclass that only knows the v1 schema, exactly as a real
 * pre-P-06 database would look.
 */
import "fake-indexeddb/auto";

import Dexie, { type Table } from "dexie";
import { describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import { listDatasets } from "../datasets";
import { getMembershipRole } from "../memberships";
import { getProjectById, listProjects } from "../projects";
import type { Dataset, Project } from "../types";

let counter = 0;

/** A database that only knows the v1 schema (P-03, pre-P-06). */
class V1Db extends Dexie {
  projects!: Table<Project, string>;
  datasets!: Table<Dataset, string>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      projects: "id, status, createdAt",
      datasets:
        "id, projectId, status, [projectId+status], [projectId+name], createdAt",
    });
  }
}

describe("v1 to v2 upgrade (F-02)", () => {
  it("a legacy project keeps its data and its creator becomes its admin", async () => {
    counter += 1;
    const name = `test-upgrade-${counter}`;
    const stamp = Date.now();
    const project: Project = {
      id: crypto.randomUUID(),
      name: "Legacy Project",
      description: "created before P-06",
      status: "active",
      createdBy: "user-legacy",
      createdAt: stamp,
      updatedAt: stamp,
    };
    const dataset: Dataset = {
      id: crypto.randomUUID(),
      projectId: project.id,
      name: "Legacy Dataset",
      type: "field",
      status: "draft",
      version: 1,
      ownerId: "user-legacy",
      source: { kind: "manual" },
      createdAt: stamp,
      updatedAt: stamp,
    };
    const v1 = new V1Db(name);
    await v1.projects.add(project);
    await v1.datasets.add(dataset);
    await v1.close();

    const db = new SurvemDb(name);
    await db.open();
    try {
      // The creator can see the project again, as its admin.
      const seen = await getProjectById(project.id, db, "user-legacy");
      expect(seen.ok).toBe(true);
      expect(await getMembershipRole(project.id, "user-legacy", db)).toBe(
        "admin",
      );
      const listed = await listProjects(db, "user-legacy");
      expect(listed.map((p) => p.id)).toContain(project.id);
      // The dataset survived the upgrade untouched.
      const datasets = await listDatasets(
        project.id,
        { includeArchived: true },
        db,
        "user-legacy",
      );
      expect(datasets.ok).toBe(true);
      if (datasets.ok) {
        expect(datasets.value.map((d) => d.id)).toContain(dataset.id);
        expect(datasets.value[0].name).toBe("Legacy Dataset");
      }
      // Nobody else gains access from the upgrade.
      const outsider = await getProjectById(project.id, db, "user-outsider");
      expect(outsider.ok).toBe(false);
    } finally {
      await db.delete();
    }
  });
});

describe("v1 to v3 upgrade (PS-02 P-03)", () => {
  it("a legacy v1 database reaches v3 with memberships seeded and points/observations tables present", async () => {
    counter += 1;
    const name = `test-upgrade-v3-${counter}`;
    const stamp = Date.now();
    const project: Project = {
      id: crypto.randomUUID(),
      name: "Legacy Project",
      description: "created before P-06",
      status: "active",
      createdBy: "user-legacy",
      createdAt: stamp,
      updatedAt: stamp,
    };
    const dataset: Dataset = {
      id: crypto.randomUUID(),
      projectId: project.id,
      name: "Legacy Dataset",
      type: "field",
      status: "draft",
      version: 1,
      ownerId: "user-legacy",
      source: { kind: "manual" },
      createdAt: stamp,
      updatedAt: stamp,
    };
    const v1 = new V1Db(name);
    await v1.projects.add(project);
    await v1.datasets.add(dataset);
    await v1.close();

    const db = new SurvemDb(name);
    await db.open();
    try {
      // The v2 upgrade step still runs in the chain: the creator
      // becomes the project's admin.
      expect(await getMembershipRole(project.id, "user-legacy", db)).toBe(
        "admin",
      );
      // The v3 tables exist and start empty.
      expect(await db.points.toArray()).toEqual([]);
      expect(await db.observations.toArray()).toEqual([]);
      // The legacy dataset survived both upgrades untouched.
      const datasets = await listDatasets(
        project.id,
        { includeArchived: true },
        db,
        "user-legacy",
      );
      expect(datasets.ok).toBe(true);
      if (datasets.ok) {
        expect(datasets.value.map((d) => d.id)).toContain(dataset.id);
      }
    } finally {
      await db.delete();
    }
  });
});

describe("v1 to v4 upgrade (P-08 v4 follow-up)", () => {
  it("a legacy v1 database reaches v4 with memberships seeded, data intact, and the compound index present", async () => {
    counter += 1;
    const name = `test-upgrade-v4-${counter}`;
    const stamp = Date.now();
    const project: Project = {
      id: crypto.randomUUID(),
      name: "Legacy Project",
      description: "created before P-06",
      status: "active",
      createdBy: "user-legacy",
      createdAt: stamp,
      updatedAt: stamp,
    };
    const dataset: Dataset = {
      id: crypto.randomUUID(),
      projectId: project.id,
      name: "Legacy Dataset",
      type: "field",
      status: "draft",
      version: 1,
      ownerId: "user-legacy",
      source: { kind: "manual" },
      createdAt: stamp,
      updatedAt: stamp,
    };
    const v1 = new V1Db(name);
    await v1.projects.add(project);
    await v1.datasets.add(dataset);
    await v1.close();

    const db = new SurvemDb(name);
    await db.open();
    try {
      // The v2 upgrade step still runs in the chain: the creator
      // becomes the project's admin.
      expect(await getMembershipRole(project.id, "user-legacy", db)).toBe(
        "admin",
      );
      // The v3 tables exist and start empty; the v4 compound index
      // exists on both of them.
      expect(await db.points.toArray()).toEqual([]);
      expect(await db.observations.toArray()).toEqual([]);
      const pointIndexes = db.points.schema.indexes.map(
        (index) => index.name,
      );
      const observationIndexes = db.observations.schema.indexes.map(
        (index) => index.name,
      );
      expect(pointIndexes).toContain("[datasetId+createdAt]");
      expect(observationIndexes).toContain("[datasetId+createdAt]");
      // The legacy dataset survived all three upgrades untouched.
      const datasets = await listDatasets(
        project.id,
        { includeArchived: true },
        db,
        "user-legacy",
      );
      expect(datasets.ok).toBe(true);
      if (datasets.ok) {
        expect(datasets.value.map((d) => d.id)).toContain(dataset.id);
      }
    } finally {
      await db.delete();
    }
  });
});
