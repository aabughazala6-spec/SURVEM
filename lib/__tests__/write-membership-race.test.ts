/**
 * In-transaction membership re-checks — SURVEM-PS-04 P-07 M2.
 *
 * createPoint / updatePoint / createObservation used to check
 * membership + role ONLY at the pre-transaction gates: a removal or
 * demotion landing between the gate and the transaction let the
 * write through. The shared helper `requireMembershipInTransaction`
 * (lib/dataset-write.ts) now re-checks inside the transaction, the
 * same technique as saveCogoPoint / commitImport (PS-03 P-08 M1).
 *
 * Technique (same as the saveCogoPoint race tests): spy on
 * `db.transaction` with mockImplementationOnce, perform the
 * removal/demotion inside the mock, then call the original
 * transaction — the mocked call IS the exact window M2 closes.
 * The actor is the engineer in every test: engineers may write,
 * and unlike the sole admin they can be removed or demoted.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SurvemDb } from "../db";
import { getDatasetById } from "../datasets";
import { changeMemberRole, removeMember } from "../memberships";
import {
  archiveObservation,
  createObservation,
  getObservation,
  listObservations,
} from "../observations";
import {
  createPoint,
  getPoint,
  listPoints,
  updatePoint,
} from "../points";
import { TEST_CRS_ID, createTestDb, destroyTestDb } from "./db-helpers";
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

async function pointCount(projectId: string, datasetId: string): Promise<number> {
  const result = await listPoints(projectId, datasetId, {}, db, ADMIN_ID);
  if (!result.ok) {
    throw new Error(`setup failed: ${result.errors.join("; ")}`);
  }
  return result.value.length;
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

function observationInput(targetCode: string) {
  return {
    targetCode,
    instrument: "TS-014",
    method: "total-station" as const,
    values: { hzAngle: 123.456, vAngle: 89.123, slopeDist: 45.67 },
    measuredAt: 1_700_000_000_000,
  };
}

describe("createPoint in-transaction membership re-check (P-07 M2)", () => {
  it("rejects the create when the engineer is removed mid-write: zero points, zero bump", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const before = await datasetVersion(project.id, dataset.id);

    const created = await withMidWriteInterference(
      async () => {
        const removed = await removeMember(
          project.id,
          ENGINEER_ID,
          db,
          ADMIN_ID,
        );
        expect(removed.ok).toBe(true);
      },
      () =>
        createPoint(
          project.id,
          dataset.id,
          pointInput("P-001"),
          db,
          ENGINEER_ID,
        ),
    );
    expect(created.ok).toBe(false);
    if (created.ok) return;
    // A non-member gets exactly the dataset not-found error.
    expect(created.errors.join(" ")).toMatch(/dataset .* not found in project/);
    expect(await pointCount(project.id, dataset.id)).toBe(0);
    expect(await datasetVersion(project.id, dataset.id)).toBe(before);
  });

  it("rejects the create when the engineer is demoted to field mid-write: zero points, zero bump", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const before = await datasetVersion(project.id, dataset.id);

    const created = await withMidWriteInterference(
      async () => {
        const demoted = await changeMemberRole(
          project.id,
          ENGINEER_ID,
          "field",
          db,
          ADMIN_ID,
        );
        expect(demoted.ok).toBe(true);
      },
      () =>
        createPoint(
          project.id,
          dataset.id,
          pointInput("P-001"),
          db,
          ENGINEER_ID,
        ),
    );
    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.errors.join(" ")).toMatch(
      /permission denied: createPoint requires admin or engineer/,
    );
    expect(await pointCount(project.id, dataset.id)).toBe(0);
    expect(await datasetVersion(project.id, dataset.id)).toBe(before);
  });
});

describe("updatePoint in-transaction membership re-check (P-07 M2)", () => {
  it("rejects the update when the engineer is removed mid-write: point unchanged, zero bump", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const seeded = await createPoint(
      project.id,
      dataset.id,
      pointInput("P-001"),
      db,
      ADMIN_ID,
    );
    expect(seeded.ok).toBe(true);
    if (!seeded.ok) return;
    const before = await datasetVersion(project.id, dataset.id);

    // A real change, so the update reaches the transaction (a
    // no-op update returns before it — P-08 F-02).
    const edited = await withMidWriteInterference(
      async () => {
        const removed = await removeMember(
          project.id,
          ENGINEER_ID,
          db,
          ADMIN_ID,
        );
        expect(removed.ok).toBe(true);
      },
      () =>
        updatePoint(
          project.id,
          dataset.id,
          seeded.value.id,
          { easting: 500_001 },
          db,
          ENGINEER_ID,
        ),
    );
    expect(edited.ok).toBe(false);
    if (edited.ok) return;
    expect(edited.errors.join(" ")).toMatch(/dataset .* not found in project/);
    const current = await getPoint(
      project.id,
      dataset.id,
      seeded.value.id,
      db,
      ADMIN_ID,
    );
    expect(current.ok).toBe(true);
    if (!current.ok) return;
    expect(current.value.easting).toBe(500_000);
    expect(await datasetVersion(project.id, dataset.id)).toBe(before);
  });
});

describe("createObservation in-transaction membership re-check (P-07 M2)", () => {
  it("rejects the create when the engineer is removed mid-write: zero observations, zero bump", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const before = await datasetVersion(project.id, dataset.id);

    const created = await withMidWriteInterference(
      async () => {
        const removed = await removeMember(
          project.id,
          ENGINEER_ID,
          db,
          ADMIN_ID,
        );
        expect(removed.ok).toBe(true);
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
    expect(created.errors.join(" ")).toMatch(/dataset .* not found in project/);
    expect(await observationCount(project.id, dataset.id)).toBe(0);
    expect(await datasetVersion(project.id, dataset.id)).toBe(before);
  });
});

describe("setObservationStatus in-transaction membership re-check (freeze-gap correction)", () => {
  it("rejects the archive when the engineer is removed mid-write: observation unchanged, zero bump", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const seeded = await createObservation(
      project.id,
      dataset.id,
      observationInput("P-001"),
      db,
      ADMIN_ID,
    );
    expect(seeded.ok).toBe(true);
    if (!seeded.ok) return;
    const before = await datasetVersion(project.id, dataset.id);

    const archived = await withMidWriteInterference(
      async () => {
        const removed = await removeMember(
          project.id,
          ENGINEER_ID,
          db,
          ADMIN_ID,
        );
        expect(removed.ok).toBe(true);
      },
      () =>
        archiveObservation(
          project.id,
          dataset.id,
          seeded.value.id,
          db,
          ENGINEER_ID,
        ),
    );
    expect(archived.ok).toBe(false);
    if (archived.ok) return;
    // A non-member gets exactly the dataset not-found error.
    expect(archived.errors.join(" ")).toMatch(/dataset .* not found in project/);
    const current = await getObservation(
      project.id,
      dataset.id,
      seeded.value.id,
      db,
      ADMIN_ID,
    );
    expect(current.ok).toBe(true);
    if (!current.ok) return;
    expect(current.value.status).toBe("active");
    expect(await datasetVersion(project.id, dataset.id)).toBe(before);
  });
});
