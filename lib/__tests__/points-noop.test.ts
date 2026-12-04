/**
 * F-02 no-op tests (P-08) — an updatePoint that changes no stored
 * field is a DOCUMENTED no-op (owner decision 2026-12-04): it must
 * NOT bump the dataset version (D-03) and must NOT write. The
 * changeNote is not a stored field, so a note-only update is a
 * no-op too — and no note validation applies to it, since there is
 * nothing to document.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import { updatePoint } from "../points";
import { createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import { ADMIN_ID, seedCrsProject } from "./permissions-helpers";
import type { SurveyPoint } from "../types";

describe("updatePoint no-op detection (P-08 F-02)", () => {
  let testDb: SurvemDb;
  let projectId: string;
  let datasetId: string;
  let point: SurveyPoint;

  beforeEach(async () => {
    testDb = createTestDb();
    const seeded = await seedCrsProject(testDb);
    projectId = seeded.project.id;
    datasetId = seeded.dataset.id;
    // makePoint supplies the required `crs` (TEST_CRS_ID) and sane
    // defaults; the overrides give the point a full record to compare
    // against (elevation, heightKind, accuracy, description).
    point = await makePoint(
      testDb,
      projectId,
      datasetId,
      "P-001",
      {
        elevation: 120,
        heightKind: "ellipsoidal",
        accuracy: { sigmaE: 0.01, sigmaN: 0.01, fix: "fixed" },
        description: "control",
      },
      ADMIN_ID,
    );
  });

  afterEach(async () => {
    await destroyTestDb(testDb);
  });

  async function datasetVersion(): Promise<number> {
    const ds = await testDb.datasets.get(datasetId);
    if (!ds) {
      throw new Error("dataset missing");
    }
    return ds.version;
  }

  it("an empty update does not bump the version and writes nothing", async () => {
    const before = await datasetVersion();
    const updated = await updatePoint(
      projectId,
      datasetId,
      point.id,
      {},
      testDb,
      ADMIN_ID,
    );
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.value).toEqual(point);
    }
    expect(await datasetVersion()).toBe(before);
  });

  it("a note-only update does not bump the version (owner decision 2026-12-04)", async () => {
    const before = await datasetVersion();
    const updated = await updatePoint(
      projectId,
      datasetId,
      point.id,
      { changeNote: "just a note" },
      testDb,
      ADMIN_ID,
    );
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.value).toEqual(point);
    }
    expect(await datasetVersion()).toBe(before);
  });

  it("a note-only update with an empty note is still a no-op", async () => {
    const before = await datasetVersion();
    const updated = await updatePoint(
      projectId,
      datasetId,
      point.id,
      { changeNote: "" },
      testDb,
      ADMIN_ID,
    );
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.value).toEqual(point);
    }
    expect(await datasetVersion()).toBe(before);
  });

  it("a material update bumps the version by exactly 1", async () => {
    const before = await datasetVersion();
    const updated = await updatePoint(
      projectId,
      datasetId,
      point.id,
      { easting: 500010 },
      testDb,
      ADMIN_ID,
    );
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.value.easting).toBe(500010);
    }
    expect(await datasetVersion()).toBe(before + 1);
  });

  it("a rename to the same code in a different case IS material", async () => {
    const before = await datasetVersion();
    const updated = await updatePoint(
      projectId,
      datasetId,
      point.id,
      { code: "p-001" },
      testDb,
      ADMIN_ID,
    );
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.value.code).toBe("p-001");
    }
    expect(await datasetVersion()).toBe(before + 1);
  });

  it("setting the description to empty on a point with none is a no-op", async () => {
    // The edit form cannot tell "no description" from an empty one.
    const p2 = await makePoint(
      testDb,
      projectId,
      datasetId,
      "P-002",
      {},
      ADMIN_ID,
    );
    const before = await datasetVersion();
    const updated = await updatePoint(
      projectId,
      datasetId,
      p2.id,
      { description: "" },
      testDb,
      ADMIN_ID,
    );
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.value).toEqual(p2);
    }
    expect(await datasetVersion()).toBe(before);
  });

  it("an identical accuracy record is a no-op; a changed one bumps", async () => {
    const before = await datasetVersion();
    const same = await updatePoint(
      projectId,
      datasetId,
      point.id,
      { accuracy: { sigmaE: 0.01, sigmaN: 0.01, fix: "fixed" } },
      testDb,
      ADMIN_ID,
    );
    expect(same.ok).toBe(true);
    expect(await datasetVersion()).toBe(before);
    const changed = await updatePoint(
      projectId,
      datasetId,
      point.id,
      { accuracy: { sigmaE: 0.02, sigmaN: 0.01, fix: "fixed" } },
      testDb,
      ADMIN_ID,
    );
    expect(changed.ok).toBe(true);
    expect(await datasetVersion()).toBe(before + 1);
  });
});
