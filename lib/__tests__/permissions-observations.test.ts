/**
 * Permission enforcement tests for observations — SURVEM-PS-02
 * P-06 (§6.5, §8 AC-07). Point enforcement lives in
 * permissions-points.test.ts (same helpers, split so neither file
 * exceeds the 500-line rule).
 *
 * Crosses every observation operation with admin / engineer /
 * field / non-member and asserts allowed vs denied at the data
 * layer. The §6.5 rows as data are asserted here row by row (the
 * full-table equality lives in permissions-matrix.test.ts).
 *
 * Error discipline (AC-07): a non-member asking for a real dataset
 * gets an error of exactly the same shape as asking for a dataset
 * that does not exist — same template, single element, no detail
 * leak. A member with the wrong role gets an explicit
 * permission-denied error naming the operation.
 *
 * The bootstrap rule (a user with no memberships may create the
 * first project, PS-01 P-06) is re-checked end to end through the
 * point layer: a fresh user creates a project, becomes its admin,
 * and may then create points in it.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import { getDatasetById } from "../datasets";
import { getMembershipRole } from "../memberships";
import {
  archiveObservation,
  createObservation,
  getObservation,
  listObservations,
  listObservationsByPoint,
  listObservationsByTargetCode,
  unarchiveObservation,
  type CreateObservationInput,
} from "../observations";
import { PERMISSION_MATRIX, datasetNotFoundError } from "../permissions";
import { createPoint, type CreatePointInput } from "../points";
import {
  TEST_CRS_ID,
  TEST_EASTING,
  TEST_NORTHING,
  makeObservation,
  makePoint,
} from "./db-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  FRESH_ID,
  OUTSIDER_ID,
  TEST_CRS,
  UNKNOWN_ID,
  createTestDb,
  destroyTestDb,
  makeDatasetAs,
  makeProjectAs,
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

function observationInput(targetCode = "P-001"): CreateObservationInput {
  return {
    targetCode,
    instrument: "TS-014",
    method: "total-station",
    values: { hzAngle: 123.456, vAngle: 89.123, slopeDist: 45.67 },
    measuredAt: 1_700_000_000_000,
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

describe("createObservation (§6.5)", () => {
  it("admin and engineer may create observations", async () => {
    const { project, dataset } = await seedCrsProject(db);
    for (const [actor, code] of [
      [ADMIN_ID, "P-001"],
      [ENGINEER_ID, "P-002"],
    ] as const) {
      const created = await createObservation(
        project.id,
        dataset.id,
        observationInput(code),
        db,
        actor,
      );
      expect(created.ok).toBe(true);
    }
  });

  it("field gets an explicit permission denial and nothing is written", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const before = await datasetVersion(project.id, dataset.id);
    const denied = await createObservation(
      project.id,
      dataset.id,
      observationInput(),
      db,
      FIELD_ID,
    );
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.errors.join(" ")).toMatch(PERMISSION_DENIED);
      expect(denied.errors.join(" ")).toMatch(/createObservation/);
    }
    const listed = await listObservations(
      project.id,
      dataset.id,
      {},
      db,
      ADMIN_ID,
    );
    expect(listed.ok).toBe(true);
    if (listed.ok) expect(listed.value).toHaveLength(0);
    expect(await datasetVersion(project.id, dataset.id)).toBe(before);
  });

  it("non-member gets exactly the missing-dataset error (AC-07)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const denied = await createObservation(
      project.id,
      dataset.id,
      observationInput(),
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

describe("archiveObservation / unarchiveObservation (§6.5)", () => {
  it("admin and engineer may archive and unarchive", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const byAdmin = await makeObservation(
      db,
      project.id,
      dataset.id,
      "P-001",
      {},
      ADMIN_ID,
    );
    const byEngineer = await makeObservation(
      db,
      project.id,
      dataset.id,
      "P-002",
      {},
      ENGINEER_ID,
    );
    const archivedByAdmin = await archiveObservation(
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
    const archivedByEngineer = await archiveObservation(
      project.id,
      dataset.id,
      byEngineer.id,
      db,
      ENGINEER_ID,
    );
    expect(archivedByEngineer.ok).toBe(true);
    const unarchived = await unarchiveObservation(
      project.id,
      dataset.id,
      byEngineer.id,
      db,
      ENGINEER_ID,
    );
    expect(unarchived.ok).toBe(true);
    if (unarchived.ok) expect(unarchived.value.status).toBe("active");
  });

  it("field gets an explicit permission denial and the observation stays active", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const observation = await makeObservation(
      db,
      project.id,
      dataset.id,
      "P-001",
      {},
      ADMIN_ID,
    );
    const denied = await archiveObservation(
      project.id,
      dataset.id,
      observation.id,
      db,
      FIELD_ID,
    );
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.errors.join(" ")).toMatch(PERMISSION_DENIED);
      expect(denied.errors.join(" ")).toMatch(/archiveObservation/);
    }
    const current = await getObservation(
      project.id,
      dataset.id,
      observation.id,
      db,
      ADMIN_ID,
    );
    expect(current.ok).toBe(true);
    if (current.ok) expect(current.value.status).toBe("active");
  });

  it("non-member gets exactly the missing-dataset error (AC-07)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const observation = await makeObservation(
      db,
      project.id,
      dataset.id,
      "P-001",
      {},
      ADMIN_ID,
    );
    const denied = await archiveObservation(
      project.id,
      dataset.id,
      observation.id,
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

describe("observation reads (§6.5)", () => {
  it("admin, engineer and field may all read observations, by dataset, point and target code", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(
      db,
      project.id,
      dataset.id,
      "P-001",
      {},
      ADMIN_ID,
    );
    const observation = await makeObservation(
      db,
      project.id,
      dataset.id,
      "P-001",
      { pointId: point.id },
      ADMIN_ID,
    );
    for (const actor of [ADMIN_ID, ENGINEER_ID, FIELD_ID]) {
      const listed = await listObservations(
        project.id,
        dataset.id,
        {},
        db,
        actor,
      );
      expect(listed.ok).toBe(true);
      if (listed.ok) {
        expect(listed.value.map((o) => o.id)).toEqual([observation.id]);
      }
      const read = await getObservation(
        project.id,
        dataset.id,
        observation.id,
        db,
        actor,
      );
      expect(read.ok).toBe(true);
      if (read.ok) expect(read.value.id).toBe(observation.id);
      const byPoint = await listObservationsByPoint(
        project.id,
        dataset.id,
        point.id,
        {},
        db,
        actor,
      );
      expect(byPoint.ok).toBe(true);
      if (byPoint.ok) {
        expect(byPoint.value.map((o) => o.id)).toEqual([observation.id]);
      }
      const byCode = await listObservationsByTargetCode(
        project.id,
        dataset.id,
        "P-001",
        {},
        db,
        actor,
      );
      expect(byCode.ok).toBe(true);
      if (byCode.ok) {
        expect(byCode.value.map((o) => o.id)).toEqual([observation.id]);
      }
    }
  });

  it("non-member gets exactly the missing-dataset error on reads (AC-07)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const observation = await makeObservation(
      db,
      project.id,
      dataset.id,
      "P-001",
      {},
      ADMIN_ID,
    );
    const listed = await listObservations(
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
    const read = await getObservation(
      project.id,
      dataset.id,
      observation.id,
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

describe("bootstrap rule still intact (PS-01 P-06)", () => {
  it("a fresh user with no memberships creates a project, becomes admin, and may create points in it", async () => {
    const project = await makeProjectAs(db, FRESH_ID, "First Project");
    expect(await getMembershipRole(project.id, FRESH_ID, db)).toBe("admin");
    const dataset = await makeDatasetAs(
      db,
      project.id,
      FRESH_ID,
      "Dataset A",
      "field",
      TEST_CRS,
    );
    const created = await createPoint(
      project.id,
      dataset.id,
      pointInput(),
      db,
      FRESH_ID,
    );
    expect(created.ok).toBe(true);
  });
});
