/**
 * PS-04 P-03 tests: `saveCogoPoint` — happy path, gates (roles,
 * archive freeze, duplicate codes, foreign/stale results,
 * out-of-range results), and the M1 in-transaction re-checks
 * (archive / membership removal landing between the gates and the
 * transaction).
 */
import "fake-indexeddb/auto";

import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import type { SurvemDb } from "../db";
import { archiveDataset, createDataset } from "../datasets";
import { removeMember } from "../memberships";
import { archiveProject } from "../projects";
import { runCogo } from "../cogo-points";
import { saveCogoPoint } from "../cogo-save";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  OUTSIDER_ID,
} from "./permissions-helpers";
import { createTestDb, destroyTestDb } from "./db-helpers";
import {
  datasetVersion,
  forwardResult,
  pointCount,
  seedCogo,
} from "./cogo-points-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

describe("saveCogoPoint happy path", () => {
  it("saves a forward result as a derived point, version +1 exactly (AC-04/AC-08)", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await forwardResult(db, project.id, dataset.id, ADMIN_ID);
    const before = await datasetVersion(db, project.id, dataset.id);
    const saved = await saveCogoPoint(
      project.id,
      dataset.id,
      { result, code: "C-01" },
      db,
      ADMIN_ID,
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.value.point.origin).toBe("derived");
    expect(saved.value.point.code).toBe("C-01");
    expect(saved.value.point.easting).toBeCloseTo(500070.711, 3);
    expect(saved.value.point.northing).toBeCloseTo(1000070.711, 3);
    expect(saved.value.point.elevation).toBeNull();
    expect(saved.value.point.heightKind).toBe("unknown");
    expect(saved.value.point.crs).toBe("EPSG:22992");
    expect(saved.value.point.status).toBe("active");
    expect(saved.value.point.derivedFrom).toBe(
      `cogo:forward:P1:az=45.0000:dist=100.000:v=${result.datasetVersion}`,
    );
    expect(saved.value.datasetVersion).toBe(before + 1);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before + 1);
    expect(await pointCount(db, project.id, dataset.id)).toBe(7);
  });

  it("saves the selected distanceDistance solution, with sol= in derivedFrom", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await runCogo(
      project.id,
      dataset.id,
      {
        function: "distanceDistance",
        from: "P1",
        radius1: 5,
        to: "P6",
        radius2: 5,
      },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const saved = await saveCogoPoint(
      project.id,
      dataset.id,
      { result: result.value, solutionIndex: 1, code: "C-02" },
      db,
      ADMIN_ID,
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.value.point.easting).toBeCloseTo(500003, 3);
    expect(saved.value.point.northing).toBeCloseTo(999996, 3);
    expect(saved.value.point.derivedFrom).toBe(
      `cogo:distanceDistance:P1,P6:r1=5.000:r2=5.000:sol=1:v=${result.value.datasetVersion}`,
    );
  });

  it("passes an explicit description through; an engineer may save (D-31)", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await runCogo(
      project.id,
      dataset.id,
      { function: "offset", from: "P1", azimuth: 90, distance: -5 },
      db,
      ENGINEER_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const saved = await saveCogoPoint(
      project.id,
      dataset.id,
      { result: result.value, code: "C-03", description: "offset from P1" },
      db,
      ENGINEER_ID,
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.value.point.description).toBe("offset from P1");
    expect(saved.value.point.derivedFrom).toBe(
      `cogo:offset:P1:az=90.0000:dist=-5.000:v=${result.value.datasetVersion}`,
    );
  });

});

describe("saveCogoPoint gates", () => {
  it("Field cannot save — explicit permission denial (D-31)", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await forwardResult(db, project.id, dataset.id, FIELD_ID);
    const saved = await saveCogoPoint(
      project.id,
      dataset.id,
      { result, code: "C-01" },
      db,
      FIELD_ID,
    );
    expect(saved.ok).toBe(false);
    if (saved.ok) return;
    expect(saved.errors).toEqual([
      "permission denied: saveCogoPoint requires admin or engineer",
    ]);
    expect(await pointCount(db, project.id, dataset.id)).toBe(6);
  });

  it("non-member gets exactly the dataset not-found error (AC-07)", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await forwardResult(db, project.id, dataset.id, ADMIN_ID);
    const saved = await saveCogoPoint(
      project.id,
      dataset.id,
      { result, code: "C-01" },
      db,
      OUTSIDER_ID,
    );
    expect(saved.ok).toBe(false);
    if (saved.ok) return;
    expect(saved.errors).toEqual([
      `dataset ${dataset.id} not found in project ${project.id}`,
    ]);
  });

  it("duplicate code is rejected — no overwrite, no rename, zero bump (D-07)", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await forwardResult(db, project.id, dataset.id, ADMIN_ID);
    const before = await datasetVersion(db, project.id, dataset.id);
    const saved = await saveCogoPoint(
      project.id,
      dataset.id,
      { result, code: "P1" },
      db,
      ADMIN_ID,
    );
    expect(saved.ok).toBe(false);
    if (saved.ok) return;
    expect(saved.errors.join(" ")).toMatch(/already exists in this Dataset/);
    expect(await pointCount(db, project.id, dataset.id)).toBe(6);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
  });

  it("duplicate code is case-insensitive (D-07)", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await forwardResult(db, project.id, dataset.id, ADMIN_ID);
    const saved = await saveCogoPoint(
      project.id,
      dataset.id,
      { result, code: "p1" },
      db,
      ADMIN_ID,
    );
    expect(saved.ok).toBe(false);
    if (saved.ok) return;
    expect(saved.errors.join(" ")).toMatch(/already exists in this Dataset/);
  });

  it("archived dataset rejects the save (F-08) — zero points, zero bump", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await forwardResult(db, project.id, dataset.id, ADMIN_ID);
    const archived = await archiveDataset(
      project.id,
      dataset.id,
      db,
      ADMIN_ID,
    );
    expect(archived.ok).toBe(true);
    const before = await datasetVersion(db, project.id, dataset.id);
    const saved = await saveCogoPoint(
      project.id,
      dataset.id,
      { result, code: "C-01" },
      db,
      ADMIN_ID,
    );
    expect(saved.ok).toBe(false);
    if (saved.ok) return;
    expect(saved.errors).toEqual([
      "dataset is archived — unarchive it before changing its points (F-08)",
    ]);
    expect(await pointCount(db, project.id, dataset.id)).toBe(6);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
  });

  it("archived project rejects the save (FR-03)", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await forwardResult(db, project.id, dataset.id, ADMIN_ID);
    const archived = await archiveProject(project.id, db, ADMIN_ID);
    expect(archived.ok).toBe(true);
    const saved = await saveCogoPoint(
      project.id,
      dataset.id,
      { result, code: "C-01" },
      db,
      ADMIN_ID,
    );
    expect(saved.ok).toBe(false);
    if (saved.ok) return;
    expect(saved.errors).toEqual([
      "project is archived — unarchive the project before changing its datasets (FR-03)",
    ]);
  });

  it("a result from another dataset cannot be saved here", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await forwardResult(db, project.id, dataset.id, ADMIN_ID);
    const other = await createDataset(
      {
        projectId: project.id,
        name: "Dataset B",
        type: "field",
        ownerId: ADMIN_ID,
        source: { kind: "total-station", reference: "TS-014" },
        crs: {
          id: "EPSG:22992",
          name: "Egypt 1907 / Red Belt",
          family: "egypt-1907",
        },
      },
      db,
      ADMIN_ID,
    );
    expect(other.ok).toBe(true);
    if (!other.ok) return;
    const saved = await saveCogoPoint(
      project.id,
      other.value.id,
      { result, code: "C-01" },
      db,
      ADMIN_ID,
    );
    expect(saved.ok).toBe(false);
    if (saved.ok) return;
    expect(saved.errors.join(" ")).toMatch(/belongs to dataset/);
  });

  it("a result with a mismatched CRS cannot be saved", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await forwardResult(db, project.id, dataset.id, ADMIN_ID);
    const saved = await saveCogoPoint(
      project.id,
      dataset.id,
      { result: { ...result, crs: "EPSG:32636" }, code: "C-01" },
      db,
      ADMIN_ID,
    );
    expect(saved.ok).toBe(false);
    if (saved.ok) return;
    expect(saved.errors.join(" ")).toMatch(/does not match the Dataset CRS/);
  });

  it("inverse / angle / polygon results produce no coordinate to save (§4.4)", async () => {
    const { project, dataset } = await seedCogo(db);
    const inverse = await runCogo(
      project.id,
      dataset.id,
      { function: "inverse", from: "P1", to: "P2" },
      db,
      ADMIN_ID,
    );
    expect(inverse.ok).toBe(true);
    if (!inverse.ok) return;
    const saved = await saveCogoPoint(
      project.id,
      dataset.id,
      { result: inverse.value, code: "C-01" },
      db,
      ADMIN_ID,
    );
    expect(saved.ok).toBe(false);
    if (saved.ok) return;
    expect(saved.errors.join(" ")).toMatch(/produces no coordinate to save/);
  });

  it("distanceDistance without a chosen solution is rejected", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await runCogo(
      project.id,
      dataset.id,
      {
        function: "distanceDistance",
        from: "P1",
        radius1: 5,
        to: "P6",
        radius2: 5,
      },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const saved = await saveCogoPoint(
      project.id,
      dataset.id,
      { result: result.value, code: "C-01" },
      db,
      ADMIN_ID,
    );
    expect(saved.ok).toBe(false);
    if (saved.ok) return;
    expect(saved.errors.join(" ")).toMatch(/choose one to save/);
  });

  it("distanceDistance with an out-of-range solutionIndex is rejected", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await runCogo(
      project.id,
      dataset.id,
      {
        function: "distanceDistance",
        from: "P1",
        radius1: 5,
        to: "P6",
        radius2: 5,
      },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const saved = await saveCogoPoint(
      project.id,
      dataset.id,
      { result: result.value, solutionIndex: 2, code: "C-01" },
      db,
      ADMIN_ID,
    );
    expect(saved.ok).toBe(false);
    if (saved.ok) return;
    expect(saved.errors.join(" ")).toMatch(/out of range/);
  });

  it("a result outside the CRS family range is rejected — zero points, zero bump (§5.3)", async () => {
    const { project, dataset } = await seedCogo(db);
    const far = await runCogo(
      project.id,
      dataset.id,
      { function: "forward", from: "P1", azimuth: 90, distance: 600_000 },
      db,
      ADMIN_ID,
    );
    expect(far.ok).toBe(true);
    if (!far.ok) return;
    const before = await datasetVersion(db, project.id, dataset.id);
    const saved = await saveCogoPoint(
      project.id,
      dataset.id,
      { result: far.value, code: "C-01" },
      db,
      ADMIN_ID,
    );
    expect(saved.ok).toBe(false);
    if (saved.ok) return;
    expect(saved.errors.join(" ")).toMatch(/outside the egypt-1907 range/);
    expect(await pointCount(db, project.id, dataset.id)).toBe(6);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
  });
});

describe("saveCogoPoint in-transaction re-checks (M1)", () => {
  it("rejects a save when the dataset is archived between the gates and the transaction", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await forwardResult(db, project.id, dataset.id, ADMIN_ID);
    const before = await datasetVersion(db, project.id, dataset.id);

    // The archive lands AFTER the pre-transaction gates and BEFORE
    // the transaction: the mocked `db.transaction` is the exact
    // window M1 closes. The dataset is active when the gates run,
    // so only the in-transaction re-check inside
    // `openDatasetForWrite` can reject this save.
    const originalTransaction = db.transaction.bind(db);
    const txSpy = vi.spyOn(db, "transaction").mockImplementationOnce(
      (async (...args: unknown[]) => {
        const archived = await archiveDataset(
          project.id,
          dataset.id,
          db,
          ADMIN_ID,
        );
        expect(archived.ok).toBe(true);
        return (
          originalTransaction as (...a: unknown[]) => Promise<unknown>
        )(...args);
      }) as typeof db.transaction,
    );
    try {
      const saved = await saveCogoPoint(
        project.id,
        dataset.id,
        { result, code: "C-01" },
        db,
        ADMIN_ID,
      );
      expect(saved.ok).toBe(false);
      if (saved.ok) return;
      expect(saved.errors.join(" ")).toMatch(/dataset is archived/);
    } finally {
      txSpy.mockRestore();
    }
    expect(await pointCount(db, project.id, dataset.id)).toBe(6);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
  });

  it("rejects a save when the actor is removed between the gates and the transaction", async () => {
    const { project, dataset } = await seedCogo(db);
    // Save as the engineer: engineers may save, and the engineer
    // can be removed (unlike the sole admin).
    const result = await forwardResult(db, project.id, dataset.id, ENGINEER_ID);
    const before = await datasetVersion(db, project.id, dataset.id);

    const originalTransaction = db.transaction.bind(db);
    const txSpy = vi.spyOn(db, "transaction").mockImplementationOnce(
      (async (...args: unknown[]) => {
        const removed = await removeMember(
          project.id,
          ENGINEER_ID,
          db,
          ADMIN_ID,
        );
        expect(removed.ok).toBe(true);
        return (
          originalTransaction as (...a: unknown[]) => Promise<unknown>
        )(...args);
      }) as typeof db.transaction,
    );
    try {
      const saved = await saveCogoPoint(
        project.id,
        dataset.id,
        { result, code: "C-01" },
        db,
        ENGINEER_ID,
      );
      expect(saved.ok).toBe(false);
      if (saved.ok) return;
      // A non-member gets exactly the dataset not-found error.
      expect(saved.errors.join(" ")).toMatch(
        /dataset .* not found in project/,
      );
    } finally {
      txSpy.mockRestore();
    }
    expect(await pointCount(db, project.id, dataset.id)).toBe(6);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
  });
});
