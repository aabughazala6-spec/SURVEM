/**
 * Dataset CRS tests — SURVEM-PS-02 P-04 (§4.3, FR-09, D-06).
 *
 * Covers declaring a CRS at creation, declaring it later on an empty
 * dataset (a metadata edit — no version bump), the rejection of any
 * CRS set/change on a dataset that already has points (it would
 * silently reinterpret every coordinate in it), and the point-write
 * consequence: a dataset without a CRS takes no points at all.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import {
  createDataset,
  getDatasetById,
  updateDataset,
} from "../datasets";
import { createPoint } from "../points";
import {
  TEST_CRS,
  TEST_CRS_ID,
  createTestDb,
  destroyTestDb,
  makeDataset,
  makePoint,
  makeProject,
} from "./db-helpers";
import { ADMIN_ID, seedProject } from "./permissions-helpers";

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
  actor?: string,
): Promise<number> {
  const result = await getDatasetById(projectId, datasetId, db, actor);
  if (!result.ok) {
    throw new Error(`setup failed: ${result.errors.join("; ")}`);
  }
  return result.value.version;
}

describe("dataset CRS declaration (§4.3)", () => {
  it("a dataset created with a CRS stores it and takes points right away", async () => {
    const { project, dataset } = await seedProject(db);
    expect(dataset.crs).toBeUndefined();
    const withCrs = await makeDataset(
      db,
      project.id,
      "Dataset B",
      "field",
      TEST_CRS,
      ADMIN_ID,
    );
    expect(withCrs.crs).toEqual(TEST_CRS);
    expect(withCrs.version).toBe(1);
    const point = await createPoint(
      project.id,
      withCrs.id,
      {
        code: "P-001",
        easting: 500_000,
        northing: 1_000_000,
        elevation: 100,
        heightKind: "orthometric",
        crs: TEST_CRS_ID,
      },
      db,
      ADMIN_ID,
    );
    expect(point.ok).toBe(true);
  });

  it("a dataset without a CRS takes no points (FR-09)", async () => {
    const project = await makeProject(db);
    const dataset = await makeDataset(db, project.id, "Dataset A");
    const point = await createPoint(
      project.id,
      dataset.id,
      {
        code: "P-001",
        easting: 500_000,
        northing: 1_000_000,
        elevation: 100,
        heightKind: "orthometric",
        crs: TEST_CRS_ID,
      },
      db,
    );
    expect(point.ok).toBe(false);
    if (!point.ok) {
      expect(point.errors.join(" ")).toMatch(/no declared CRS/);
    }
  });

  it("declaring a CRS on an empty dataset succeeds and does not bump the version", async () => {
    const project = await makeProject(db);
    const dataset = await makeDataset(db, project.id, "Dataset A");
    expect(await datasetVersion(project.id, dataset.id)).toBe(1);
    const updated = await updateDataset(
      project.id,
      dataset.id,
      { crs: TEST_CRS },
      db,
    );
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.value.crs).toEqual(TEST_CRS);
    expect(updated.value.version).toBe(1);
    const point = await createPoint(
      project.id,
      dataset.id,
      {
        code: "P-001",
        easting: 500_000,
        northing: 1_000_000,
        elevation: 100,
        heightKind: "orthometric",
        crs: TEST_CRS_ID,
      },
      db,
    );
    expect(point.ok).toBe(true);
  });

  it("setting or changing the CRS on a dataset with points is rejected", async () => {
    const { project, dataset } = await seedProject(db);
    const withCrs = await makeDataset(
      db,
      project.id,
      "Dataset B",
      "field",
      TEST_CRS,
      ADMIN_ID,
    );
    await makePoint(db, project.id, withCrs.id, "P-001", {}, ADMIN_ID);
    const versionBefore = await datasetVersion(project.id, withCrs.id, ADMIN_ID);
    const changed = await updateDataset(
      project.id,
      withCrs.id,
      {
        crs: {
          id: "EPSG:32636",
          name: "WGS84 / UTM zone 36N",
          family: "utm",
        },
      },
      db,
      ADMIN_ID,
    );
    expect(changed.ok).toBe(false);
    if (!changed.ok) {
      expect(changed.errors.join(" ")).toMatch(/already has points/);
    }
    expect(await datasetVersion(project.id, withCrs.id, ADMIN_ID)).toBe(versionBefore);
    void dataset;
  });

  it("an invalid CRS descriptor is rejected at creation", async () => {
    const project = await makeProject(db);
    const result = await createDataset(
      {
        projectId: project.id,
        name: "Bad CRS",
        type: "field",
        ownerId: "user-1",
        source: { kind: "total-station", reference: "TS-014" },
        crs: {
          id: "",
          name: "No id",
          family: "utm",
        },
      },
      db,
    );
    expect(result.ok).toBe(false);
  });

  it("changing the CRS on an empty dataset lets points use the new CRS", async () => {
    const project = await makeProject(db);
    const dataset = await makeDataset(db, project.id, "Dataset A");
    const first = await updateDataset(
      project.id,
      dataset.id,
      { crs: TEST_CRS },
      db,
    );
    expect(first.ok).toBe(true);
    const second = await updateDataset(
      project.id,
      dataset.id,
      {
        crs: {
          id: "EPSG:32636",
          name: "WGS84 / UTM zone 36N",
          family: "utm",
        },
      },
      db,
    );
    expect(second.ok).toBe(true);
    const point = await createPoint(
      project.id,
      dataset.id,
      {
        code: "P-001",
        easting: 500_000,
        northing: 3_300_000,
        elevation: 100,
        heightKind: "orthometric",
        crs: "EPSG:32636",
      },
      db,
    );
    expect(point.ok).toBe(true);
    const oldCrs = await createPoint(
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
    );
    expect(oldCrs.ok).toBe(false);
  });
});
