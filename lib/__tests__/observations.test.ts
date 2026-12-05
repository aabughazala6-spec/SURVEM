/**
 * Observation data-layer tests — SURVEM-PS-02 P-04 (§7), FR-07.
 *
 * Covers create (with and without `pointId`), list by dataset /
 * point / targetCode, scoped reads, the missing-`targetCode`
 * rejection, the absence of any update path (D-05), archive /
 * unarchive, and the dataset version bump on every accepted
 * observation write (D-03 / D-12).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import { archiveDataset, getDatasetById, unarchiveDataset } from "../datasets";
import * as observationsModule from "../observations";
import {
  archiveObservation,
  createObservation,
  getObservation,
  listObservations,
  listObservationsByPoint,
  listObservationsByTargetCode,
  unarchiveObservation,
} from "../observations";
import { archiveProject, unarchiveProject } from "../projects";
import {
  UNKNOWN_ID,
  createTestDb,
  destroyTestDb,
  makeDataset,
  makeObservation,
  makePoint,
} from "./db-helpers";
import {
  ADMIN_ID,
  OUTSIDER_ID,
  TEST_CRS,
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

describe("createObservation (FR-07)", () => {
  it("creates an observation linked to a point by pointId", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    const result = await createObservation(
      project.id,
      dataset.id,
      {
        pointId: point.id,
        targetCode: "P-001",
        instrument: "TS-014",
        method: "total-station",
        values: { hzAngle: 123.456, vAngle: 89.123, slopeDist: 45.67 },
        measuredAt: 1_700_000_000_000,
      },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.pointId).toBe(point.id);
    expect(result.value.targetCode).toBe("P-001");
    expect(result.value.status).toBe("active");
    expect(result.value.createdBy).toBe(ADMIN_ID);
    expect(result.value.createdAt).toBe(result.value.updatedAt);
  });

  it("creates an observation without pointId — observations may precede their points (§4.6)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const result = await makeObservation(db, project.id, dataset.id, "P-099", {}, ADMIN_ID);
    expect(result.pointId).toBeUndefined();
    expect(result.targetCode).toBe("P-099");
  });

  it("rejects a missing targetCode", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const result = await createObservation(
      project.id,
      dataset.id,
      {
        targetCode: "   ",
        instrument: "TS-014",
        method: "total-station",
        values: { hzAngle: 1, vAngle: 88.1, slopeDist: 100 },
        measuredAt: 1_700_000_000_000,
      },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/targetCode/);
    }
  });

  it("rejects a pointId that names no point, or a point of another dataset", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const missing = await createObservation(
      project.id,
      dataset.id,
      {
        pointId: UNKNOWN_ID,
        targetCode: "P-001",
        instrument: "TS-014",
        method: "total-station",
        values: { hzAngle: 1, vAngle: 88.1, slopeDist: 100 },
        measuredAt: 1_700_000_000_000,
      },
      db,
      ADMIN_ID,
    );
    expect(missing.ok).toBe(false);
    const point = await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    const datasetB = await makeDataset(
      db,
      project.id,
      "Dataset B",
      "field",
      TEST_CRS,
      ADMIN_ID,
    );
    const foreign = await createObservation(
      project.id,
      datasetB.id,
      {
        pointId: point.id,
        targetCode: "P-001",
        instrument: "TS-014",
        method: "total-station",
        values: { hzAngle: 1, vAngle: 88.1, slopeDist: 100 },
        measuredAt: 1_700_000_000_000,
      },
      db,
      ADMIN_ID,
    );
    expect(foreign.ok).toBe(false);
    if (!foreign.ok) {
      expect(foreign.errors.join(" ")).toMatch(/not found in dataset/);
    }
  });

  it("rejects non-finite values and an unknown method", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const nan = await createObservation(
      project.id,
      dataset.id,
      {
        targetCode: "P-001",
        instrument: "TS-014",
        method: "total-station",
        values: { hzAngle: Number.NaN, vAngle: 88.1, slopeDist: 100 },
        measuredAt: 1_700_000_000_000,
      },
      db,
      ADMIN_ID,
    );
    expect(nan.ok).toBe(false);
    const badMethod = await createObservation(
      project.id,
      dataset.id,
      {
        targetCode: "P-001",
        instrument: "TS-014",
        method: "laser-scan" as never,
        values: { hzAngle: 1, vAngle: 88.1, slopeDist: 100 },
        measuredAt: 1_700_000_000_000,
      },
      db,
      ADMIN_ID,
    );
    expect(badMethod.ok).toBe(false);
  });

  it("exposes no update function (D-05: a correction is a new observation)", () => {
    expect("updateObservation" in observationsModule).toBe(false);
    expect("editObservation" in observationsModule).toBe(false);
  });

  it("a non-member gets the dataset not-found error (AC-07)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const result = await createObservation(
      project.id,
      dataset.id,
      {
        targetCode: "P-001",
        instrument: "TS-014",
        method: "total-station",
        values: { hzAngle: 1, vAngle: 88.1, slopeDist: 100 },
        measuredAt: 1_700_000_000_000,
      },
      db,
      OUTSIDER_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/dataset .* not found/);
    }
  });
});

describe("listObservations (FR-07, §4.6)", () => {
  it("lists by dataset in creation order, active only by default", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const first = await makeObservation(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    await makeObservation(db, project.id, dataset.id, "P-002", {}, ADMIN_ID);
    expect((await archiveObservation(project.id, dataset.id, first.id, db, ADMIN_ID)).ok).toBe(true);
    const active = await listObservations(project.id, dataset.id, {}, db, ADMIN_ID);
    expect(active.ok).toBe(true);
    if (!active.ok) return;
    expect(active.value.map((observation) => observation.targetCode)).toEqual(["P-002"]);
    const all = await listObservations(
      project.id,
      dataset.id,
      { includeArchived: true },
      db,
      ADMIN_ID,
    );
    expect(all.ok).toBe(true);
    if (!all.ok) return;
    expect(all.value.map((observation) => observation.targetCode)).toEqual(["P-001", "P-002"]);
  });

  it("lists by point — only observations linked to that point", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    await makeObservation(
      db,
      project.id,
      dataset.id,
      "P-001",
      { pointId: point.id },
      ADMIN_ID,
    );
    await makeObservation(db, project.id, dataset.id, "P-002", {}, ADMIN_ID);
    const byPoint = await listObservationsByPoint(
      project.id,
      dataset.id,
      point.id,
      {},
      db,
      ADMIN_ID,
    );
    expect(byPoint.ok).toBe(true);
    if (!byPoint.ok) return;
    expect(byPoint.value).toHaveLength(1);
    expect(byPoint.value[0]?.targetCode).toBe("P-001");
  });

  it("lists by targetCode — the link while pointId does not exist yet", async () => {
    const { project, dataset } = await seedCrsProject(db);
    await makeObservation(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    await makeObservation(db, project.id, dataset.id, "P-001", { instrument: "GNSS-01", method: "gnss", values: { satellites: 8, hdop: 1.2 } }, ADMIN_ID);
    await makeObservation(db, project.id, dataset.id, "P-002", {}, ADMIN_ID);
    const byCode = await listObservationsByTargetCode(
      project.id,
      dataset.id,
      "P-001",
      {},
      db,
      ADMIN_ID,
    );
    expect(byCode.ok).toBe(true);
    if (!byCode.ok) return;
    expect(byCode.value).toHaveLength(2);
    const empty = await listObservationsByTargetCode(
      project.id,
      dataset.id,
      "P-999",
      {},
      db,
      ADMIN_ID,
    );
    expect(empty.ok).toBe(true);
    if (!empty.ok) return;
    expect(empty.value).toHaveLength(0);
  });

  it("list by point of another dataset fails like a missing point", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const point = await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    const datasetB = await makeDataset(
      db,
      project.id,
      "Dataset B",
      "field",
      TEST_CRS,
      ADMIN_ID,
    );
    const result = await listObservationsByPoint(
      project.id,
      datasetB.id,
      point.id,
      {},
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
  });
});

describe("getObservation / archive (FR-07, §4.5)", () => {
  it("getObservation returns the observation; another dataset's fails like a missing one", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const observation = await makeObservation(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    const found = await getObservation(project.id, dataset.id, observation.id, db, ADMIN_ID);
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.value.targetCode).toBe("P-001");
    const datasetB = await makeDataset(
      db,
      project.id,
      "Dataset B",
      "field",
      TEST_CRS,
      ADMIN_ID,
    );
    const wrongDataset = await getObservation(
      project.id,
      datasetB.id,
      observation.id,
      db,
      ADMIN_ID,
    );
    expect(wrongDataset.ok).toBe(false);
  });

  it("archive / unarchive moves the status and bumps the version; reads keep working", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const observation = await makeObservation(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    expect(await datasetVersion(project.id, dataset.id)).toBe(2);
    const archived = await archiveObservation(project.id, dataset.id, observation.id, db, ADMIN_ID);
    expect(archived.ok).toBe(true);
    if (!archived.ok) return;
    expect(archived.value.status).toBe("archived");
    expect(await datasetVersion(project.id, dataset.id)).toBe(3);
    const restored = await unarchiveObservation(project.id, dataset.id, observation.id, db, ADMIN_ID);
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.value.status).toBe("active");
    expect(await datasetVersion(project.id, dataset.id)).toBe(4);
  });
});

describe("dataset version on observation writes (D-03 / D-12)", () => {
  it("bumps the version by exactly 1 per accepted write, and not on reads", async () => {
    const { project, dataset } = await seedCrsProject(db);
    expect(await datasetVersion(project.id, dataset.id)).toBe(1);
    const observation = await makeObservation(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    expect(await datasetVersion(project.id, dataset.id)).toBe(2);
    expect((await listObservations(project.id, dataset.id, {}, db, ADMIN_ID)).ok).toBe(true);
    expect((await getObservation(project.id, dataset.id, observation.id, db, ADMIN_ID)).ok).toBe(true);
    expect((await listObservationsByTargetCode(project.id, dataset.id, "P-001", {}, db, ADMIN_ID)).ok).toBe(true);
    expect(await datasetVersion(project.id, dataset.id)).toBe(2);
  });

  it("a rejected observation write does not move the version", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const rejected = await createObservation(
      project.id,
      dataset.id,
      {
        targetCode: "",
        instrument: "TS-014",
        method: "total-station",
        values: { hzAngle: 1, vAngle: 88.1, slopeDist: 100 },
        measuredAt: 1_700_000_000_000,
      },
      db,
      ADMIN_ID,
    );
    expect(rejected.ok).toBe(false);
    expect(await datasetVersion(project.id, dataset.id)).toBe(1);
  });
});

describe("freeze (F-03 / F-08)", () => {
  it("an archived project freezes observation writes but not reads", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const observation = await makeObservation(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    expect((await archiveProject(project.id, db, ADMIN_ID)).ok).toBe(true);
    const write = await createObservation(
      project.id,
      dataset.id,
      {
        targetCode: "P-002",
        instrument: "TS-014",
        method: "total-station",
        values: { hzAngle: 1, vAngle: 88.1, slopeDist: 100 },
        measuredAt: 1_700_000_000_000,
      },
      db,
      ADMIN_ID,
    );
    expect(write.ok).toBe(false);
    if (!write.ok) {
      expect(write.errors.join(" ")).toMatch(/project is archived/);
    }
    expect(
      (await archiveObservation(project.id, dataset.id, observation.id, db, ADMIN_ID)).ok,
    ).toBe(false);
    expect((await listObservations(project.id, dataset.id, {}, db, ADMIN_ID)).ok).toBe(true);
    expect((await unarchiveProject(project.id, db, ADMIN_ID)).ok).toBe(true);
    expect(
      (
        await createObservation(
          project.id,
          dataset.id,
          {
            targetCode: "P-002",
            instrument: "TS-014",
            method: "total-station",
            values: { hzAngle: 1, vAngle: 88.1, slopeDist: 100 },
            measuredAt: 1_700_000_000_000,
          },
          db,
          ADMIN_ID,
        )
      ).ok,
    ).toBe(true);
  });

  it("an archived dataset freezes observation writes but not reads", async () => {
    const { project, dataset } = await seedCrsProject(db);
    await makeObservation(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    expect((await archiveDataset(project.id, dataset.id, db, ADMIN_ID)).ok).toBe(true);
    const write = await createObservation(
      project.id,
      dataset.id,
      {
        targetCode: "P-002",
        instrument: "TS-014",
        method: "total-station",
        values: { hzAngle: 1, vAngle: 88.1, slopeDist: 100 },
        measuredAt: 1_700_000_000_000,
      },
      db,
      ADMIN_ID,
    );
    expect(write.ok).toBe(false);
    if (!write.ok) {
      expect(write.errors.join(" ")).toMatch(/dataset is archived/);
    }
    expect((await listObservations(project.id, dataset.id, {}, db, ADMIN_ID)).ok).toBe(true);
    expect((await unarchiveDataset(project.id, dataset.id, db, ADMIN_ID)).ok).toBe(true);
    expect(
      (
        await createObservation(
          project.id,
          dataset.id,
          {
            targetCode: "P-002",
            instrument: "TS-014",
            method: "total-station",
            values: { hzAngle: 1, vAngle: 88.1, slopeDist: 100 },
            measuredAt: 1_700_000_000_000,
          },
          db,
          ADMIN_ID,
        )
      ).ok,
    ).toBe(true);
  });
});
