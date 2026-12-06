/**
 * In-transaction freeze re-checks for observations — freeze-gap fix.
 *
 * `createObservation` and `setObservationStatus` (archive /
 * unarchive) used to re-check membership + role inside the
 * transaction (PS-04 P-07 M2) but never the freeze: an archive
 * landing between the pre-transaction gate and the transaction let
 * the write through. The point writes re-check freeze inside the
 * transaction via `openDatasetForWrite` (PS-03 §5.1.6, P-08 M1);
 * the observation paths now do the same.
 *
 * Technique (same as write-membership-race.test.ts): spy on
 * `db.transaction` with mockImplementationOnce, archive inside the
 * mock, then call the original transaction — the mocked call IS the
 * exact window the freeze re-check closes. Each test was verified
 * to FAIL against the unfixed code (the write lands, version bumps)
 * before the fix was applied. The actor is the engineer in every
 * test: engineers may write observations, and the archive itself is
 * done by the admin. Archiving moves no version (PS-01), so the
 * version assertions below are exact.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SurvemDb } from "../db";
import { archiveDataset, getDatasetById } from "../datasets";
import {
  archiveObservation,
  createObservation,
  getObservation,
  listObservations,
} from "../observations";
import { archiveProject } from "../projects";
import { createTestDb, destroyTestDb, makeObservation } from "./db-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  seedCrsProject,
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

async function observationCount(
  projectId: string,
  datasetId: string,
): Promise<number> {
  const result = await listObservations(projectId, datasetId, {}, db, ADMIN_ID);
  if (!result.ok) {
    throw new Error(`setup failed: ${result.errors.join("; ")}`);
  }
  return result.value.length;
}

/**
 * Run `fn` with `db.transaction` mocked once: `midWrite` runs
 * between the pre-transaction gates and the real transaction, then
 * the original transaction runs. Returns `fn`'s result.
 */
async function withMidWriteInterference<T>(
  midWrite: () => Promise<void>,
  fn: () => Promise<T>,
): Promise<T> {
  const originalTransaction = db.transaction.bind(db);
  const txSpy = vi.spyOn(db, "transaction").mockImplementationOnce(
    (async (...args: unknown[]) => {
      await midWrite();
      return (
        originalTransaction as (...a: unknown[]) => Promise<unknown>
      )(...args);
    }) as typeof db.transaction,
  );
  try {
    return await fn();
  } finally {
    txSpy.mockRestore();
  }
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

describe("createObservation in-transaction freeze re-check (freeze gap)", () => {
  it("rejects the create when the dataset is archived mid-write: exact F-08, zero observations, zero bump", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const before = await datasetVersion(project.id, dataset.id);

    const created = await withMidWriteInterference(
      async () => {
        const archived = await archiveDataset(
          project.id,
          dataset.id,
          db,
          ADMIN_ID,
        );
        expect(archived.ok).toBe(true);
      },
      () =>
        createObservation(
          project.id,
          dataset.id,
          observationInput("P-001"),
          db,
          ENGINEER_ID,
        ),
    );
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.errors.join(" ")).toBe(
      "dataset is archived — unarchive it before changing its observations (F-08)",
    );
    expect(await observationCount(project.id, dataset.id)).toBe(0);
    expect(await datasetVersion(project.id, dataset.id)).toBe(before);
  });

  it("rejects the create when the project is archived mid-write: exact FR-03, zero observations, zero bump", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const before = await datasetVersion(project.id, dataset.id);

    const created = await withMidWriteInterference(
      async () => {
        const archived = await archiveProject(project.id, db, ADMIN_ID);
        expect(archived.ok).toBe(true);
      },
      () =>
        createObservation(
          project.id,
          dataset.id,
          observationInput("P-001"),
          db,
          ENGINEER_ID,
        ),
    );
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.errors.join(" ")).toBe(
      "project is archived — unarchive the project before changing its datasets (FR-03)",
    );
    expect(await observationCount(project.id, dataset.id)).toBe(0);
    expect(await datasetVersion(project.id, dataset.id)).toBe(before);
  });
});

describe("setObservationStatus in-transaction freeze re-check (freeze gap)", () => {
  it("rejects the archive when the dataset is archived mid-write: exact F-08, observation unchanged, zero bump", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const seeded = await makeObservation(
      db,
      project.id,
      dataset.id,
      "P-001",
      {},
      ADMIN_ID,
    );
    const before = await datasetVersion(project.id, dataset.id);

    const archived = await withMidWriteInterference(
      async () => {
        const frozen = await archiveDataset(
          project.id,
          dataset.id,
          db,
          ADMIN_ID,
        );
        expect(frozen.ok).toBe(true);
      },
      () =>
        archiveObservation(
          project.id,
          dataset.id,
          seeded.id,
          db,
          ENGINEER_ID,
        ),
    );
    expect(archived.ok).toBe(false);
    if (archived.ok) return;
    expect(archived.errors.join(" ")).toBe(
      "dataset is archived — unarchive it before changing its observations (F-08)",
    );
    const current = await getObservation(
      project.id,
      dataset.id,
      seeded.id,
      db,
      ADMIN_ID,
    );
    expect(current.ok).toBe(true);
    if (!current.ok) return;
    expect(current.value.status).toBe("active");
    expect(await datasetVersion(project.id, dataset.id)).toBe(before);
  });

  it("rejects the archive when the project is archived mid-write: exact FR-03, observation unchanged, zero bump", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const seeded = await makeObservation(
      db,
      project.id,
      dataset.id,
      "P-001",
      {},
      ADMIN_ID,
    );
    const before = await datasetVersion(project.id, dataset.id);

    const archived = await withMidWriteInterference(
      async () => {
        const frozen = await archiveProject(project.id, db, ADMIN_ID);
        expect(frozen.ok).toBe(true);
      },
      () =>
        archiveObservation(
          project.id,
          dataset.id,
          seeded.id,
          db,
          ENGINEER_ID,
        ),
    );
    expect(archived.ok).toBe(false);
    if (archived.ok) return;
    expect(archived.errors.join(" ")).toBe(
      "project is archived — unarchive the project before changing its datasets (FR-03)",
    );
    const current = await getObservation(
      project.id,
      dataset.id,
      seeded.id,
      db,
      ADMIN_ID,
    );
    expect(current.ok).toBe(true);
    if (!current.ok) return;
    expect(current.value.status).toBe("active");
    expect(await datasetVersion(project.id, dataset.id)).toBe(before);
  });
});
