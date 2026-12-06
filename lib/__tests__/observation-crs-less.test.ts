/**
 * Observations in a CRS-less dataset — contract regression cover.
 *
 * Observations carry no CRS and the pre-transaction path of
 * `createObservation` has no CRS gate, so creating an observation
 * (and archiving / unarchiving it) in a dataset with no declared
 * CRS must keep working. The in-transaction freeze re-check calls
 * `openDatasetForWrite`, which bundles the freeze check with a CRS
 * check — when it is called with no CRS to require, it must not
 * reject a CRS-less dataset with FR-09.
 *
 * This test was verified to FAIL on the pre-correction code
 * (create returns the FR-09 "no declared CRS" error) and PASS
 * after the fix.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import { getDatasetById } from "../datasets";
import {
  archiveObservation,
  createObservation,
  getObservation,
  listObservations,
  unarchiveObservation,
} from "../observations";
import { createTestDb, destroyTestDb } from "./db-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  seedProject,
} from "./permissions-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

async function datasetVersion(projectId: string, datasetId: string): Promise<number> {
  const result = await getDatasetById(projectId, datasetId, db, ADMIN_ID);
  if (!result.ok) {
    throw new Error(`setup failed: ${result.errors.join("; ")}`);
  }
  return result.value.version;
}

function observationInput(targetCode: string) {
  return {
    targetCode,
    instrument: "TS-014",
    method: "total-station" as const,
    values: { hzAngle: 123.456, vAngle: 89.123, slopeDist: 45.67 },
    measuredAt: 1_700_000_000_000,
  };
}

describe("observations in a CRS-less dataset", () => {
  it("creates an observation and archives / unarchives it, each bumping the version by exactly 1", async () => {
    // seedProject seeds a dataset with NO declared CRS.
    const { project, dataset } = await seedProject(db);
    expect(dataset.crs).toBeUndefined();
    const before = await datasetVersion(project.id, dataset.id);

    const created = await createObservation(
      project.id,
      dataset.id,
      observationInput("P-001"),
      db,
      ENGINEER_ID,
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(await datasetVersion(project.id, dataset.id)).toBe(before + 1);

    const listed = await listObservations(project.id, dataset.id, {}, db, ADMIN_ID);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value.map((o) => o.id)).toContain(created.value.id);

    const archived = await archiveObservation(
      project.id,
      dataset.id,
      created.value.id,
      db,
      ENGINEER_ID,
    );
    expect(archived.ok).toBe(true);
    if (!archived.ok) return;
    expect(archived.value.status).toBe("archived");
    expect(await datasetVersion(project.id, dataset.id)).toBe(before + 2);

    const unarchived = await unarchiveObservation(
      project.id,
      dataset.id,
      created.value.id,
      db,
      ENGINEER_ID,
    );
    expect(unarchived.ok).toBe(true);
    if (!unarchived.ok) return;
    expect(unarchived.value.status).toBe("active");
    expect(await datasetVersion(project.id, dataset.id)).toBe(before + 3);

    const current = await getObservation(
      project.id,
      dataset.id,
      created.value.id,
      db,
      ADMIN_ID,
    );
    expect(current.ok).toBe(true);
    if (!current.ok) return;
    expect(current.value.status).toBe("active");
  });
});
