/**
 * Point freeze / archive tests — SURVEM-PS-02 P-04 (§7).
 *
 * Split out of points.test.ts so neither file exceeds the 500-line
 * Baseline rule. Covers the archived-project and archived-dataset
 * freeze (F-03 / F-08) and the §4.5 archive/unarchive machine.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import { archiveDataset, getDatasetById, unarchiveDataset } from "../datasets";
import {
  archivePoint,
  unarchivePoint,
} from "../points-status";
import {
  createPoint,
  getPoint,
  listPoints,
  updatePoint,
} from "../points";
import { archiveProject, unarchiveProject } from "../projects";
import {
  TEST_CRS_ID,
  createTestDb,
  destroyTestDb,
  makePoint,
} from "./db-helpers";
import { ADMIN_ID, seedCrsProject } from "./permissions-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

async function datasetVersion(
  projectId: string,
  datasetId: string,
): Promise<number> {
  const result = await getDatasetById(projectId, datasetId, db, ADMIN_ID);
  if (!result.ok) {
    throw new Error(`setup failed: ${result.errors.join("; ")}`);
  }
  return result.value.version;
}

describe("freeze (F-03 / F-08)", () => {
  it("an archived project freezes point writes but not reads", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    expect((await archiveProject(project.id, db, ADMIN_ID)).ok).toBe(true);
    const write = await createPoint(
      project.id,
      dataset.id,
      {
        code: "P-002",
        easting: 500_000,
        northing: 1_000_000,
        elevation: 100,
        heightKind: "orthometric",
        crs: TEST_CRS_ID,
      },
      db,
      ADMIN_ID,
    );
    expect(write.ok).toBe(false);
    if (!write.ok) {
      expect(write.errors.join(" ")).toMatch(/project is archived/);
    }
    expect(
      (await updatePoint(project.id, dataset.id, point.id, { easting: 500_001 }, db, ADMIN_ID)).ok,
    ).toBe(false);
    expect(
      (await archivePoint(project.id, dataset.id, point.id, db, ADMIN_ID)).ok,
    ).toBe(false);
    expect((await listPoints(project.id, dataset.id, {}, db, ADMIN_ID)).ok).toBe(true);
    expect((await getPoint(project.id, dataset.id, point.id, db, ADMIN_ID)).ok).toBe(true);
    expect((await unarchiveProject(project.id, db, ADMIN_ID)).ok).toBe(true);
    expect(
      (
        await createPoint(
          project.id,
          dataset.id,
          {
            code: "P-002",
            easting: 500_000,
            northing: 1_000_000,
            elevation: 100,
            heightKind: "orthometric",
            crs: TEST_CRS_ID,
          },
          db,
          ADMIN_ID,
        )
      ).ok,
    ).toBe(true);
  });

  it("an archived dataset freezes point writes but not reads", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    expect((await archiveDataset(project.id, dataset.id, db, ADMIN_ID)).ok).toBe(true);
    const write = await createPoint(
      project.id,
      dataset.id,
      {
        code: "P-002",
        easting: 500_000,
        northing: 1_000_000,
        elevation: 100,
        heightKind: "orthometric",
        crs: TEST_CRS_ID,
      },
      db,
      ADMIN_ID,
    );
    expect(write.ok).toBe(false);
    if (!write.ok) {
      expect(write.errors.join(" ")).toMatch(/dataset is archived/);
    }
    expect(
      (await updatePoint(project.id, dataset.id, point.id, { easting: 500_001 }, db, ADMIN_ID)).ok,
    ).toBe(false);
    expect((await listPoints(project.id, dataset.id, {}, db, ADMIN_ID)).ok).toBe(true);
    expect((await unarchiveDataset(project.id, dataset.id, db, ADMIN_ID)).ok).toBe(true);
    expect(
      (
        await createPoint(
          project.id,
          dataset.id,
          {
            code: "P-002",
            easting: 500_000,
            northing: 1_000_000,
            elevation: 100,
            heightKind: "orthometric",
            crs: TEST_CRS_ID,
          },
          db,
          ADMIN_ID,
        )
      ).ok,
    ).toBe(true);
  });
});

describe("archive / unarchive (FR-03, §4.5)", () => {
  it("archiving hides the point from the active list; unarchiving restores it", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    const archived = await archivePoint(project.id, dataset.id, point.id, db, ADMIN_ID);
    expect(archived.ok).toBe(true);
    if (!archived.ok) return;
    expect(archived.value.status).toBe("archived");
    const active = await listPoints(project.id, dataset.id, {}, db, ADMIN_ID);
    expect(active.ok).toBe(true);
    if (!active.ok) return;
    expect(active.value).toHaveLength(0);
    const restored = await unarchivePoint(project.id, dataset.id, point.id, db, ADMIN_ID);
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.value.status).toBe("active");
  });

  it("archiving an already-archived point is idempotent and does not bump the version", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    expect((await archivePoint(project.id, dataset.id, point.id, db, ADMIN_ID)).ok).toBe(true);
    expect(await datasetVersion(project.id, dataset.id)).toBe(3);
    expect((await archivePoint(project.id, dataset.id, point.id, db, ADMIN_ID)).ok).toBe(true);
    expect(await datasetVersion(project.id, dataset.id)).toBe(3);
  });

  it("an archived point cannot be edited — unarchive it first", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    expect((await archivePoint(project.id, dataset.id, point.id, db, ADMIN_ID)).ok).toBe(true);
    const edited = await updatePoint(
      project.id,
      dataset.id,
      point.id,
      { easting: 500_001 },
      db,
      ADMIN_ID,
    );
    expect(edited.ok).toBe(false);
    if (!edited.ok) {
      expect(edited.errors.join(" ")).toMatch(/is archived/);
    }
  });
});
