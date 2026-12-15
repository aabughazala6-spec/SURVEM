/**
 * Batch6 project backup round-trip + demo seed/delete.
 */
import "fake-indexeddb/auto";

import { afterEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import {
  createDemoProject,
  deleteDemoProject,
  isDemoProject,
} from "../demo-project";
import {
  exportProjectBackup,
  importProjectBackup,
  parseProjectBackup,
} from "../project-backup";
import {
  TEST_CRS,
  createTestDb,
  destroyTestDb,
  makeDataset,
  makePoint,
  makeProject,
} from "./db-helpers";

const LABELS = {
  projectName: "Demo project (sample data)",
  projectDescription: "Sample data. Safe to delete. [survem-demo]",
  datasetName: "Demo field survey",
  pointDescription: "Demo sample point",
  sourceReference: "SURVEM onboarding sample",
};

describe("batch6 demo project", () => {
  let db: SurvemDb;
  afterEach(async () => {
    await destroyTestDb(db);
  });

  it("seeds a labelled project+dataset+points locally, deletable", async () => {
    db = createTestDb();
    const created = await createDemoProject(LABELS, db, "user-1");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(isDemoProject(created.value)).toBe(true);
    const datasets = await db.datasets
      .where("projectId")
      .equals(created.value.id)
      .toArray();
    expect(datasets).toHaveLength(1);
    expect(datasets[0]?.crs?.id).toBe("EPSG:32636");
    const points = await db.points
      .where("datasetId")
      .equals(datasets[0]?.id ?? "")
      .toArray();
    expect(points.length).toBeGreaterThanOrEqual(5);
    // Local only: no sync intents for sample data.
    expect(await db.syncOutbox.count()).toBe(0);

    const deleted = await deleteDemoProject(created.value.id, db, "user-1");
    expect(deleted.ok).toBe(true);
    expect(await db.projects.count()).toBe(0);
    expect(await db.datasets.count()).toBe(0);
    expect(await db.points.count()).toBe(0);
    expect(await db.memberships.count()).toBe(0);
  });

  it("refuses to hard-delete a real (non-demo) project", async () => {
    db = createTestDb();
    const project = await makeProject(db);
    const result = await deleteDemoProject(project.id, db);
    expect(result.ok).toBe(false);
    expect(await db.projects.get(project.id)).toBeDefined();
  });
});

describe("batch6 project backup", () => {
  let db: SurvemDb;
  afterEach(async () => {
    await destroyTestDb(db);
  });

  async function seed() {
    const project = await makeProject(db, "Backup Source");
    const dataset = await makeDataset(
      db,
      project.id,
      "Field A",
      "field",
      TEST_CRS,
    );
    const p1 = await makePoint(db, project.id, dataset.id, "P-001");
    const p2 = await makePoint(db, project.id, dataset.id, "P-002", {
      easting: 500100,
      description: "second",
    });
    return { project, dataset, p1, p2 };
  }

  it("round-trips: export -> import creates new IDs, same data", async () => {
    db = createTestDb();
    const { project, dataset, p1 } = await seed();
    const exported = await exportProjectBackup(project.id, db);
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    expect(exported.value.fileName).toMatch(/^survem-backup-.*\.json$/);
    expect(exported.value.counts.points).toBe(2);
    expect(exported.value.contentHash).toMatch(/^[0-9a-f]{64}$/);

    const imported = await importProjectBackup(exported.value.text, db);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.value.projectId).not.toBe(project.id);
    expect(imported.value.projectName).toBe("Backup Source");

    const newDatasets = await db.datasets
      .where("projectId")
      .equals(imported.value.projectId)
      .toArray();
    expect(newDatasets).toHaveLength(1);
    expect(newDatasets[0]?.id).not.toBe(dataset.id);
    expect(newDatasets[0]?.name).toBe("Field A");
    const newPoints = await db.points
      .where("datasetId")
      .equals(newDatasets[0]?.id ?? "")
      .toArray();
    expect(newPoints.map((p) => p.code).sort()).toEqual(["P-001", "P-002"]);
    expect(newPoints.every((p) => p.id !== p1.id)).toBe(true);
    // Original untouched; importer is admin of the copy.
    expect(await db.projects.count()).toBe(2);
    const members = await db.memberships
      .where("projectId")
      .equals(imported.value.projectId)
      .toArray();
    expect(members).toHaveLength(1);
    expect(members[0]?.role).toBe("admin");

    // Restoring the same file again: another independent copy.
    const again = await importProjectBackup(exported.value.text, db);
    expect(again.ok).toBe(true);
    if (again.ok) {
      expect(again.value.projectId).not.toBe(imported.value.projectId);
    }
    expect(await db.projects.count()).toBe(3);
  });

  it("rejects tampered, malformed and foreign files before writing", async () => {
    db = createTestDb();
    const { project } = await seed();
    const exported = await exportProjectBackup(project.id, db);
    if (!exported.ok) throw new Error("export failed");
    const tampered = exported.value.text.replace("P-001", "P-999");
    expect((await parseProjectBackup(tampered)).ok).toBe(false);
    expect((await importProjectBackup(tampered, db)).ok).toBe(false);
    expect((await parseProjectBackup("not json")).ok).toBe(false);
    expect(
      (await parseProjectBackup('{"format":"other","version":1}')).ok,
    ).toBe(false);
    expect(await db.projects.count()).toBe(1);
  });

  it("export is admin-only and hides non-member projects", async () => {
    db = createTestDb();
    const { project } = await seed();
    const stranger = await exportProjectBackup(project.id, db, "stranger");
    expect(stranger.ok).toBe(false);
  });
});
