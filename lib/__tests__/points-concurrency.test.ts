/**
 * Concurrent point-write tests — SURVEM-PS-02 P-04, F-01 pattern.
 *
 * D-07 (point code unique within its dataset, case-insensitive) used
 * to be at risk the same way dataset names were in PS-01: two
 * concurrent creates with codes differing only by case could both
 * pass the check before either wrote. The sibling-code check + add /
 * put + version bump now run in one Dexie readwrite transaction, so
 * IndexedDB serializes the overlapping writers and exactly one of
 * them wins — and the dataset version ends at exactly 1 + the number
 * of successful writes.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import { getDatasetById } from "../datasets";
import { createPoint, listPoints, updatePoint } from "../points";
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

function pointInput(code: string) {
  return {
    code,
    easting: 500_000,
    northing: 1_000_000,
    elevation: 100,
    heightKind: "orthometric" as const,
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

describe("concurrent point writes (F-01 pattern, D-07)", () => {
  it("two concurrent creates with codes differing only by case leave exactly one point", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const [first, second] = await Promise.all([
      createPoint(project.id, dataset.id, pointInput("P-001"), db, ADMIN_ID),
      createPoint(project.id, dataset.id, pointInput("p-001"), db, ADMIN_ID),
    ]);
    const winners = [first, second].filter((result) => result.ok);
    expect(winners).toHaveLength(1);
    const listed = await listPoints(project.id, dataset.id, {}, db, ADMIN_ID);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value).toHaveLength(1);
    expect(listed.value[0]?.code.toLowerCase()).toBe("p-001");
    expect(await datasetVersion(project.id, dataset.id)).toBe(2);
  });

  it("two concurrent creates with different codes both win and bump the version twice", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const [first, second] = await Promise.all([
      createPoint(project.id, dataset.id, pointInput("P-001"), db, ADMIN_ID),
      createPoint(project.id, dataset.id, pointInput("P-002"), db, ADMIN_ID),
    ]);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    const listed = await listPoints(project.id, dataset.id, {}, db, ADMIN_ID);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value).toHaveLength(2);
    expect(await datasetVersion(project.id, dataset.id)).toBe(3);
  });

  it("two concurrent renames to the same code (any case) leave exactly one renamed point", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const first = await makePoint(db, project.id, dataset.id, "P-001", {}, ADMIN_ID);
    const second = await makePoint(db, project.id, dataset.id, "P-002", {}, ADMIN_ID);
    const [firstRename, secondRename] = await Promise.all([
      updatePoint(project.id, dataset.id, first.id, { code: "P-009" }, db, ADMIN_ID),
      updatePoint(project.id, dataset.id, second.id, { code: "p-009" }, db, ADMIN_ID),
    ]);
    const winners = [firstRename, secondRename].filter((result) => result.ok);
    expect(winners).toHaveLength(1);
    const listed = await listPoints(project.id, dataset.id, {}, db, ADMIN_ID);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    const codes = listed.value.map((point) => point.code.toLowerCase()).sort();
    expect(codes).toContain("p-009");
    expect(codes).toHaveLength(2);
    expect(await datasetVersion(project.id, dataset.id)).toBe(4);
  });
});
