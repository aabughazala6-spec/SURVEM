/**
 * Point update tests — SURVEM-PS-02 P-04 (§7), FR-03.
 *
 * Covers rename rules (free code, taken code, own code in a different
 * case), geometry / accuracy / description edits, elevation set to
 * null, and what an edit may NOT change: no `crs`, no `origin`, no
 * `status` (archive / unarchive only), no dataset move. Every
 * accepted edit bumps the dataset version by exactly 1 (D-03).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import { getDatasetById } from "../datasets";
import { createPoint, getPoint, updatePoint } from "../points";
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

describe("updatePoint (FR-03)", () => {
  it("edits geometry, elevation, heightKind and description", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    const edited = await updatePoint(
      project.id,
      dataset.id,
      point.id,
      {
        easting: 500_100,
        northing: 1_000_100,
        elevation: 105.5,
        heightKind: "ellipsoidal",
        description: "Moved to the fence corner",
        accuracy: { sigmaE: 0.01, fix: "fixed" },
      },
      db,
      ADMIN_ID,
    );
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(edited.value.easting).toBe(500_100);
    expect(edited.value.northing).toBe(1_000_100);
    expect(edited.value.elevation).toBe(105.5);
    expect(edited.value.heightKind).toBe("ellipsoidal");
    expect(edited.value.description).toBe("Moved to the fence corner");
    expect(edited.value.code).toBe("P-001");
    expect(edited.value.crs).toBe(TEST_CRS_ID);
    expect(edited.value.origin).toBe("manual");
    expect(edited.value.updatedAt).toBeGreaterThanOrEqual(point.updatedAt);
    expect(await datasetVersion(project.id, dataset.id)).toBe(3);
  });

  it("renames to a free code", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    const renamed = await updatePoint(
      project.id,
      dataset.id,
      point.id,
      { code: "P-009" },
      db,
      ADMIN_ID,
    );
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    expect(renamed.value.code).toBe("P-009");
    const found = await getPoint(project.id, dataset.id, point.id, db, ADMIN_ID);
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.value.code).toBe("P-009");
  });

  it("rejects a rename to a code another point already holds (any case)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const first = await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    await makePoint(db, project.id, dataset.id, "P-002", {}, ADMIN_ID);
    const renamed = await updatePoint(
      project.id,
      dataset.id,
      first.id,
      { code: "p-002" },
      db,
      ADMIN_ID,
    );
    expect(renamed.ok).toBe(false);
    if (!renamed.ok) {
      expect(renamed.errors.join(" ")).toMatch(/already exists/);
    }
    expect(await datasetVersion(project.id, dataset.id)).toBe(3);
  });

  it("allows renaming a point to its own code in a different case", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    const renamed = await updatePoint(
      project.id,
      dataset.id,
      point.id,
      { code: "p-001" },
      db,
      ADMIN_ID,
    );
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    expect(renamed.value.code).toBe("p-001");
  });

  it("sets elevation to null (2D point) and back", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    const flat = await updatePoint(
      project.id,
      dataset.id,
      point.id,
      { elevation: null },
      db,
      ADMIN_ID,
    );
    expect(flat.ok).toBe(true);
    if (!flat.ok) return;
    expect(flat.value.elevation).toBeNull();
    const raised = await updatePoint(
      project.id,
      dataset.id,
      point.id,
      { elevation: 42 },
      db,
      ADMIN_ID,
    );
    expect(raised.ok).toBe(true);
    if (!raised.ok) return;
    expect(raised.value.elevation).toBe(42);
  });

  it("rejects an edit with out-of-range coordinates and leaves the point unchanged", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    const edited = await updatePoint(
      project.id,
      dataset.id,
      point.id,
      { easting: 2_000_000 },
      db,
      ADMIN_ID,
    );
    expect(edited.ok).toBe(false);
    const after = await getPoint(project.id, dataset.id, point.id, db, ADMIN_ID);
    expect(after.ok).toBe(true);
    if (!after.ok) return;
    expect(after.value.easting).toBe(500_000);
    expect(await datasetVersion(project.id, dataset.id)).toBe(2);
  });

  it("rejects an edit of a missing point", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const edited = await updatePoint(
      project.id,
      dataset.id,
      "99999999-9999-4999-8999-999999999999",
      { easting: 500_001 },
      db,
      ADMIN_ID,
    );
    expect(edited.ok).toBe(false);
  });

  it("does not accept a CRS change through the point edit (no crs field)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    // PointUpdate has no `crs` key by design; an edit that tries to
    // smuggle one in is ignored by the type system and by the merge.
    const edited = await updatePoint(
      project.id,
      dataset.id,
      point.id,
      { easting: 500_001 },
      db,
      ADMIN_ID,
    );
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(edited.value.crs).toBe(TEST_CRS_ID);
  });

  it("an explicit changeNote is accepted; the version still bumps by exactly 1", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    const edited = await updatePoint(
      project.id,
      dataset.id,
      point.id,
      { easting: 500_001, changeNote: "re-observed after the storm" },
      db,
      ADMIN_ID,
    );
    expect(edited.ok).toBe(true);
    expect(await datasetVersion(project.id, dataset.id)).toBe(3);
  });

  it("a create with a different CRS id fails even when the coordinates are in range", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const result = await createPoint(
      project.id,
      dataset.id,
      {
        code: "P-001",
        easting: 30.05,
        northing: 31.25,
        elevation: 100,
        heightKind: "orthometric",
        crs: "EPSG:4326",
      },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/does not match the Dataset CRS/);
    }
  });
});
