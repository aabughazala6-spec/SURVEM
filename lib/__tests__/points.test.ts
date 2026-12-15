/**
 * Point data-layer tests — SURVEM-PS-02 P-04 (§7, §8).
 *
 * Covers create / list / get / update, code validation and
 * per-dataset uniqueness (D-07), cross-dataset isolation (AC-03),
 * CRS mismatch rejection (FR-09 / D-06), and the dataset version bump
 * in the same transaction as the write (AC-08 / D-12). Concurrent
 * writes live in points-concurrency.test.ts; update-only rules in
 * points-update.test.ts; CRS declaration in dataset-crs.test.ts;
 * freeze and archive rules in points-freeze.test.ts.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import { getDatasetById } from "../datasets";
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
import {
  TEST_CRS,
  TEST_CRS_ID,
  createTestDb,
  destroyTestDb,
  makeDataset,
  makePoint,
} from "./db-helpers";
import {
  ADMIN_ID,
  OUTSIDER_ID,
  seedCrsProject,
} from "./permissions-helpers";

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

describe("createPoint (FR-01)", () => {
  it("creates a valid point with the recorded fields", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const result = await createPoint(
      project.id,
      dataset.id,
      {
        code: "P-001",
        easting: 500_000,
        northing: 1_000_000,
        elevation: 100,
        heightKind: "orthometric",
        crs: TEST_CRS_ID,
        accuracy: { sigmaE: 0.02, sigmaN: 0.02, fix: "fixed" },
        description: "Control point at the site gate",
      },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.code).toBe("P-001");
    expect(result.value.datasetId).toBe(dataset.id);
    expect(result.value.status).toBe("active");
    expect(result.value.origin).toBe("manual");
    expect(result.value.crs).toBe(TEST_CRS_ID);
    expect(result.value.elevation).toBe(100);
    expect(result.value.createdBy).toBe(ADMIN_ID);
    expect(result.value.createdAt).toBe(result.value.updatedAt);
  });

  it("creates a 2D point with null elevation", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const result = await createPoint(
      project.id,
      dataset.id,
      {
        code: "P-001",
        easting: 500_000,
        northing: 1_000_000,
        elevation: null,
        heightKind: "unknown",
        crs: TEST_CRS_ID,
      },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.elevation).toBeNull();
  });

  it("rejects an empty code and a code over 64 chars", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const empty = await createPoint(
      project.id,
      dataset.id,
      {
        code: "   ",
        easting: 500_000,
        northing: 1_000_000,
        elevation: 100,
        heightKind: "orthometric",
        crs: TEST_CRS_ID,
      },
      db,
      ADMIN_ID,
    );
    expect(empty.ok).toBe(false);
    const long = await createPoint(
      project.id,
      dataset.id,
      {
        code: "P".repeat(65),
        easting: 500_000,
        northing: 1_000_000,
        elevation: 100,
        heightKind: "orthometric",
        crs: TEST_CRS_ID,
      },
      db,
      ADMIN_ID,
    );
    expect(long.ok).toBe(false);
  });

  it("rejects coordinates outside the dataset CRS family range (§5.3)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const result = await createPoint(
      project.id,
      dataset.id,
      {
        code: "P-001",
        easting: 2_000_000,
        northing: 1_000_000,
        elevation: 100,
        heightKind: "orthometric",
        crs: TEST_CRS_ID,
      },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/outside the egypt-1907 range/);
    }
  });

  it("rejects a point whose CRS id differs from the dataset CRS (D-06)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const result = await createPoint(
      project.id,
      dataset.id,
      {
        code: "P-001",
        easting: 500_000,
        northing: 1_000_000,
        elevation: 100,
        heightKind: "orthometric",
        crs: "EPSG:32636",
      },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/does not match the Dataset CRS/);
    }
  });

  it("rejects a duplicate code, case-insensitively and after trimming (D-07)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    const sameCase = await createPoint(
      project.id,
      dataset.id,
      {
        code: "P-001",
        easting: 500_001,
        northing: 1_000_001,
        elevation: 100,
        heightKind: "orthometric",
        crs: TEST_CRS_ID,
      },
      db,
      ADMIN_ID,
    );
    expect(sameCase.ok).toBe(false);
    const otherCase = await createPoint(
      project.id,
      dataset.id,
      {
        code: "p-001",
        easting: 500_001,
        northing: 1_000_001,
        elevation: 100,
        heightKind: "orthometric",
        crs: TEST_CRS_ID,
      },
      db,
      ADMIN_ID,
    );
    expect(otherCase.ok).toBe(false);
    const padded = await createPoint(
      project.id,
      dataset.id,
      {
        code: "  P-001  ",
        easting: 500_001,
        northing: 1_000_001,
        elevation: 100,
        heightKind: "orthometric",
        crs: TEST_CRS_ID,
      },
      db,
      ADMIN_ID,
    );
    expect(padded.ok).toBe(false);
  });

  it("allows the same code in a different dataset of the same project", async () => {
    const { project, dataset } = await seedCrsProject(db);
    await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    const datasetB = await makeDataset(
      db,
      project.id,
      "Dataset B",
      "field",
      TEST_CRS,
      ADMIN_ID,
    );
    const other = await createPoint(
      project.id,
      datasetB.id,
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
    expect(other.ok).toBe(true);
  });
});

describe("listPoints / getPoint (FR-02, AC-03)", () => {
  it("lists points in creation order, active only by default", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const first = await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    await makePoint(db, project.id, dataset.id, "P-002", {}, ADMIN_ID);
    await makePoint(db, project.id, dataset.id, "P-003", {}, ADMIN_ID);
    expect((await archivePoint(project.id, dataset.id, first.id, db, ADMIN_ID)).ok).toBe(true);
    const active = await listPoints(project.id, dataset.id, {}, db, ADMIN_ID);
    expect(active.ok).toBe(true);
    if (!active.ok) return;
    expect(active.value.map((point) => point.code)).toEqual(["P-002", "P-003"]);
    const all = await listPoints(
      project.id,
      dataset.id,
      { includeArchived: true },
      db,
      ADMIN_ID,
    );
    expect(all.ok).toBe(true);
    if (!all.ok) return;
    expect(all.value.map((point) => point.code)).toEqual(["P-001", "P-002", "P-003"]);
  });

  it("paginates with limit and offset (100/page by default)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    for (let i = 1; i <= 5; i += 1) {
      await makePoint(db, project.id, dataset.id, `P-00${i}`, {}, ADMIN_ID);
    }
    const page = await listPoints(
      project.id,
      dataset.id,
      { limit: 2, offset: 1 },
      db,
      ADMIN_ID,
    );
    expect(page.ok).toBe(true);
    if (!page.ok) return;
    expect(page.value.map((point) => point.code)).toEqual(["P-002", "P-003"]);
    const bad = await listPoints(
      project.id,
      dataset.id,
      { limit: -1 },
      db,
      ADMIN_ID,
    );
    expect(bad.ok).toBe(false);
  });

  it("getPoint returns the point; a point of another dataset fails like a missing one", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    const found = await getPoint(project.id, dataset.id, point.id, db, ADMIN_ID);
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.value.code).toBe("P-001");
    const datasetB = await makeDataset(
      db,
      project.id,
      "Dataset B",
      "field",
      TEST_CRS,
      ADMIN_ID,
    );
    const wrongDataset = await getPoint(project.id, datasetB.id, point.id, db, ADMIN_ID);
    expect(wrongDataset.ok).toBe(false);
    if (!wrongDataset.ok) {
      expect(wrongDataset.errors.join(" ")).toMatch(/not found in dataset/);
    }
  });

  it("a point from dataset A is invisible and unusable in dataset B (AC-03)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const pointA = await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    const datasetB = await makeDataset(
      db,
      project.id,
      "Dataset B",
      "field",
      TEST_CRS,
      ADMIN_ID,
    );
    const listedB = await listPoints(project.id, datasetB.id, {}, db, ADMIN_ID);
    expect(listedB.ok).toBe(true);
    if (!listedB.ok) return;
    expect(listedB.value).toHaveLength(0);
    expect((await getPoint(project.id, datasetB.id, pointA.id, db, ADMIN_ID)).ok).toBe(false);
    expect(
      (
        await updatePoint(
          project.id,
          datasetB.id,
          pointA.id,
          { easting: 500_001 },
          db,
          ADMIN_ID,
        )
      ).ok,
    ).toBe(false);
    expect(
      (await archivePoint(project.id, datasetB.id, pointA.id, db, ADMIN_ID)).ok,
    ).toBe(false);
  });

  it("a non-member gets the dataset not-found error for point reads and writes (AC-07)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    const read = await getPoint(project.id, dataset.id, point.id, db, OUTSIDER_ID);
    expect(read.ok).toBe(false);
    if (!read.ok) {
      expect(read.errors.join(" ")).toMatch(/dataset .* not found/);
    }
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
      OUTSIDER_ID,
    );
    expect(write.ok).toBe(false);
    if (!write.ok) {
      expect(write.errors.join(" ")).toMatch(/dataset .* not found/);
    }
  });
});

describe("dataset version on point writes (AC-08 / D-12)", () => {
  it("bumps the version by exactly 1 per accepted write, and not on reads", async () => {
    const { project, dataset } = await seedCrsProject(db);
    expect(await datasetVersion(project.id, dataset.id)).toBe(1);
    const point = await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    expect(await datasetVersion(project.id, dataset.id)).toBe(2);
    expect((await listPoints(project.id, dataset.id, {}, db, ADMIN_ID)).ok).toBe(true);
    expect((await getPoint(project.id, dataset.id, point.id, db, ADMIN_ID)).ok).toBe(true);
    expect(await datasetVersion(project.id, dataset.id)).toBe(2);
    expect(
      (
        await updatePoint(
          project.id,
          dataset.id,
          point.id,
          { easting: 500_001 },
          db,
          ADMIN_ID,
        )
      ).ok,
    ).toBe(true);
    expect(await datasetVersion(project.id, dataset.id)).toBe(3);
    expect((await archivePoint(project.id, dataset.id, point.id, db, ADMIN_ID)).ok).toBe(true);
    expect(await datasetVersion(project.id, dataset.id)).toBe(4);
    expect((await unarchivePoint(project.id, dataset.id, point.id, db, ADMIN_ID)).ok).toBe(true);
    expect(await datasetVersion(project.id, dataset.id)).toBe(5);
  });

  it("a rejected write does not move the version", async () => {
    const { project, dataset } = await seedCrsProject(db);
    await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    expect(await datasetVersion(project.id, dataset.id)).toBe(2);
    const duplicate = await createPoint(
      project.id,
      dataset.id,
      {
        code: "p-001",
        easting: 500_000,
        northing: 1_000_000,
        elevation: 100,
        heightKind: "orthometric",
        crs: TEST_CRS_ID,
      },
      db,
      ADMIN_ID,
    );
    expect(duplicate.ok).toBe(false);
    expect(await datasetVersion(project.id, dataset.id)).toBe(2);
  });
});
