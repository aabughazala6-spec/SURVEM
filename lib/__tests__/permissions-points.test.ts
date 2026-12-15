/**
 * Permission enforcement tests for points — SURVEM-PS-02 P-06
 * (§6.5, §8 AC-07). Observation enforcement lives in
 * permissions-observations.test.ts (same helpers, split so neither
 * file exceeds the 500-line rule).
 *
 * Crosses every point operation with admin / engineer / field /
 * non-member and asserts allowed vs denied at the data layer. The
 * §6.5 rows as data are asserted here row by row (the full-table
 * equality lives in permissions-matrix.test.ts).
 *
 * Error discipline (AC-07): a non-member asking for a real dataset
 * gets an error of exactly the same shape as asking for a dataset
 * that does not exist — same template, single element, no detail
 * leak. A member with the wrong role gets an explicit
 * permission-denied error naming the operation.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import { getDatasetById } from "../datasets";
import { PERMISSION_MATRIX, datasetNotFoundError } from "../permissions";
import {
  archivePoint,
  unarchivePoint,
} from "../points-status";
import {
  createPoint,
  getPoint,
  listPoints,
  updatePoint,
  type CreatePointInput,
} from "../points";
import {
  TEST_CRS_ID,
  TEST_EASTING,
  TEST_NORTHING,
  makePoint,
} from "./db-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  OUTSIDER_ID,
  UNKNOWN_ID,
  createTestDb,
  destroyTestDb,
  seedCrsProject,
} from "./permissions-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

const DATASET_NOT_FOUND =
  /^dataset [0-9a-f-]+ not found in project [0-9a-f-]+$/i;
const PERMISSION_DENIED = /^permission denied: \w+ requires /;

function pointInput(code = "P-001"): CreatePointInput {
  return {
    code,
    easting: TEST_EASTING,
    northing: TEST_NORTHING,
    elevation: 100,
    heightKind: "orthometric",
    crs: TEST_CRS_ID,
  };
}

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

describe("the §6.5 rows as data", () => {
  it("writes are admin/engineer, reads are any assigned member", () => {
    expect(PERMISSION_MATRIX.createPoint).toEqual(["admin", "engineer"]);
    expect(PERMISSION_MATRIX.updatePoint).toEqual(["admin", "engineer"]);
    expect(PERMISSION_MATRIX.archivePoint).toEqual(["admin", "engineer"]);
    expect(PERMISSION_MATRIX.viewPoint).toEqual([
      "admin",
      "engineer",
      "field",
    ]);
    expect(PERMISSION_MATRIX.createObservation).toEqual([
      "admin",
      "engineer",
    ]);
    expect(PERMISSION_MATRIX.archiveObservation).toEqual([
      "admin",
      "engineer",
    ]);
    expect(PERMISSION_MATRIX.viewObservation).toEqual([
      "admin",
      "engineer",
      "field",
    ]);
    // No updateObservation row exists: observations are immutable
    // (D-05), so there is no update operation to govern.
    expect("updateObservation" in PERMISSION_MATRIX).toBe(false);
  });
});

describe("createPoint (§6.5)", () => {
  it("admin and engineer may create points", async () => {
    const { project, dataset } = await seedCrsProject(db);
    for (const [actor, code] of [
      [ADMIN_ID, "P-001"],
      [ENGINEER_ID, "P-002"],
    ] as const) {
      const created = await createPoint(
        project.id,
        dataset.id,
        pointInput(code),
        db,
        actor,
      );
      expect(created.ok).toBe(true);
    }
  });

  it("field gets an explicit permission denial and nothing is written", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const before = await datasetVersion(project.id, dataset.id);
    const denied = await createPoint(
      project.id,
      dataset.id,
      pointInput(),
      db,
      FIELD_ID,
    );
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.errors.join(" ")).toMatch(PERMISSION_DENIED);
      expect(denied.errors.join(" ")).toMatch(/createPoint/);
      expect(denied.errors.join(" ")).toMatch(/admin or engineer/);
    }
    const listed = await listPoints(project.id, dataset.id, {}, db, ADMIN_ID);
    expect(listed.ok).toBe(true);
    if (listed.ok) expect(listed.value).toHaveLength(0);
    expect(await datasetVersion(project.id, dataset.id)).toBe(before);
  });

  it("non-member gets exactly the missing-dataset error (AC-07)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const denied = await createPoint(
      project.id,
      dataset.id,
      pointInput(),
      db,
      OUTSIDER_ID,
    );
    const missing = await createPoint(
      project.id,
      UNKNOWN_ID,
      pointInput(),
      db,
      OUTSIDER_ID,
    );
    expect(denied.ok).toBe(false);
    expect(missing.ok).toBe(false);
    if (!denied.ok && !missing.ok) {
      expect(denied.errors).toHaveLength(1);
      expect(missing.errors).toHaveLength(1);
      expect(denied.errors[0]).toMatch(DATASET_NOT_FOUND);
      expect(missing.errors[0]).toMatch(DATASET_NOT_FOUND);
      expect(denied.errors).toEqual([
        datasetNotFoundError(project.id, dataset.id),
      ]);
      expect(denied.errors.join(" ")).not.toMatch(/permission/i);
    }
    const listed = await listPoints(project.id, dataset.id, {}, db, ADMIN_ID);
    expect(listed.ok).toBe(true);
    if (listed.ok) expect(listed.value).toHaveLength(0);
  });
});

describe("updatePoint (§6.5)", () => {
  it("admin and engineer may update a point, including one another member created", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(
      db,
      project.id,
      dataset.id,
      "P-001",
      {},
      ADMIN_ID,
    );
    const edited = await updatePoint(
      project.id,
      dataset.id,
      point.id,
      { easting: 510_000 },
      db,
      ENGINEER_ID,
    );
    expect(edited.ok).toBe(true);
    if (edited.ok) expect(edited.value.easting).toBe(510_000);
  });

  it("field gets an explicit permission denial and the point is unchanged", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(
      db,
      project.id,
      dataset.id,
      "P-001",
      {},
      ADMIN_ID,
    );
    const denied = await updatePoint(
      project.id,
      dataset.id,
      point.id,
      { easting: 510_000 },
      db,
      FIELD_ID,
    );
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.errors.join(" ")).toMatch(PERMISSION_DENIED);
      expect(denied.errors.join(" ")).toMatch(/updatePoint/);
    }
    const current = await getPoint(
      project.id,
      dataset.id,
      point.id,
      db,
      ADMIN_ID,
    );
    expect(current.ok).toBe(true);
    if (current.ok) expect(current.value.easting).toBe(TEST_EASTING);
  });

  it("non-member gets exactly the missing-dataset error (AC-07)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(
      db,
      project.id,
      dataset.id,
      "P-001",
      {},
      ADMIN_ID,
    );
    const denied = await updatePoint(
      project.id,
      dataset.id,
      point.id,
      { easting: 510_000 },
      db,
      OUTSIDER_ID,
    );
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.errors).toEqual([
        datasetNotFoundError(project.id, dataset.id),
      ]);
      expect(denied.errors.join(" ")).not.toMatch(/permission/i);
    }
  });
});

describe("archivePoint / unarchivePoint (§6.5)", () => {
  it("admin and engineer may archive and unarchive", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const byAdmin = await makePoint(
      db,
      project.id,
      dataset.id,
      "P-001",
      {},
      ADMIN_ID,
    );
    const byEngineer = await makePoint(
      db,
      project.id,
      dataset.id,
      "P-002",
      {},
      ENGINEER_ID,
    );
    const archivedByAdmin = await archivePoint(
      project.id,
      dataset.id,
      byAdmin.id,
      db,
      ADMIN_ID,
    );
    expect(archivedByAdmin.ok).toBe(true);
    if (archivedByAdmin.ok) {
      expect(archivedByAdmin.value.status).toBe("archived");
    }
    const archivedByEngineer = await archivePoint(
      project.id,
      dataset.id,
      byEngineer.id,
      db,
      ENGINEER_ID,
    );
    expect(archivedByEngineer.ok).toBe(true);
    const unarchived = await unarchivePoint(
      project.id,
      dataset.id,
      byEngineer.id,
      db,
      ENGINEER_ID,
    );
    expect(unarchived.ok).toBe(true);
    if (unarchived.ok) expect(unarchived.value.status).toBe("active");
  });

  it("field gets an explicit permission denial and the point stays active", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(
      db,
      project.id,
      dataset.id,
      "P-001",
      {},
      ADMIN_ID,
    );
    const denied = await archivePoint(
      project.id,
      dataset.id,
      point.id,
      db,
      FIELD_ID,
    );
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.errors.join(" ")).toMatch(PERMISSION_DENIED);
      expect(denied.errors.join(" ")).toMatch(/archivePoint/);
    }
    const current = await getPoint(
      project.id,
      dataset.id,
      point.id,
      db,
      ADMIN_ID,
    );
    expect(current.ok).toBe(true);
    if (current.ok) expect(current.value.status).toBe("active");
  });

  it("non-member gets exactly the missing-dataset error (AC-07)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(
      db,
      project.id,
      dataset.id,
      "P-001",
      {},
      ADMIN_ID,
    );
    const denied = await archivePoint(
      project.id,
      dataset.id,
      point.id,
      db,
      OUTSIDER_ID,
    );
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.errors).toEqual([
        datasetNotFoundError(project.id, dataset.id),
      ]);
    }
  });
});

describe("listPoints / getPoint reads (§6.5)", () => {
  it("admin, engineer and field may all read points", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(
      db,
      project.id,
      dataset.id,
      "P-001",
      {},
      ADMIN_ID,
    );
    for (const actor of [ADMIN_ID, ENGINEER_ID, FIELD_ID]) {
      const listed = await listPoints(
        project.id,
        dataset.id,
        {},
        db,
        actor,
      );
      expect(listed.ok).toBe(true);
      if (listed.ok) expect(listed.value.map((p) => p.id)).toEqual([point.id]);
      const read = await getPoint(
        project.id,
        dataset.id,
        point.id,
        db,
        actor,
      );
      expect(read.ok).toBe(true);
      if (read.ok) expect(read.value.id).toBe(point.id);
    }
  });

  it("non-member gets exactly the missing-dataset error on reads (AC-07)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(
      db,
      project.id,
      dataset.id,
      "P-001",
      {},
      ADMIN_ID,
    );
    const listed = await listPoints(
      project.id,
      dataset.id,
      {},
      db,
      OUTSIDER_ID,
    );
    expect(listed.ok).toBe(false);
    if (!listed.ok) {
      expect(listed.errors).toEqual([
        datasetNotFoundError(project.id, dataset.id),
      ]);
    }
    const read = await getPoint(
      project.id,
      dataset.id,
      point.id,
      db,
      OUTSIDER_ID,
    );
    expect(read.ok).toBe(false);
    if (!read.ok) {
      expect(read.errors).toEqual([
        datasetNotFoundError(project.id, dataset.id),
      ]);
      expect(read.errors.join(" ")).not.toMatch(/permission/i);
    }
  });
});

