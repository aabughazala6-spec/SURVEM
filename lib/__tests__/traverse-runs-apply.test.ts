/**
 * Traverse apply tests — SURVEM-PS-05 P-03 (§6.3, §8 AC-05/AC-06).
 *
 * applyTraverse creates the adjusted points as NEW points in ONE
 * atomic transaction and bumps the dataset version by exactly 1
 * (D-47). Any failure must leave zero points, zero bump, and the
 * run still "computed" — the same structural-atomicity rule as
 * commitImport (PS-03 P-08 m1).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { archiveDataset } from "../datasets";
import { archiveProject } from "../projects";
import { listPoints } from "../points";
import { changeMemberRole, removeMember } from "../memberships";
import type { SurvemDb } from "../db";
import { createTestDb, destroyTestDb } from "./db-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  OUTSIDER_ID,
} from "./permissions-helpers";
import { applyTraverse, getTraverseRun } from "../traverse-apply";
import {
  datasetVersion,
  pointCount,
  savedSquareRun,
  seedSquare,
} from "./traverse-runs-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

/**
 * Run `fn` with `db.transaction` mocked once: `midWrite` runs
 * between the pre-transaction gates and the real transaction, then
 * the original transaction runs. Same technique as
 * write-membership-race.test.ts.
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

const SQUARE_CODES = {
  S2: "S2-ADJ",
  S3: "S3-ADJ",
  S4: "S4-ADJ",
} as const;

describe("applyTraverse — happy path (D-46/D-47, AC-05)", () => {
  it("creates adjusted points, bumps the version by exactly 1, marks the run applied", async () => {
    const { project, dataset } = await seedSquare(db);
    const before = await datasetVersion(db, project.id, dataset.id);
    const run = await savedSquareRun(db, project.id, dataset.id);
    const applied = await applyTraverse(
      project.id,
      dataset.id,
      { runId: run.id, codes: SQUARE_CODES, description: "traverse TR-01" },
      db,
      ADMIN_ID,
    );
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.value.points).toHaveLength(3);
    expect(applied.value.datasetVersion).toBe(before + 1);
    const runAfter = await getTraverseRun(project.id, dataset.id, run.id, db, ADMIN_ID);
    expect(runAfter.ok).toBe(true);
    if (!runAfter.ok) return;
    expect(runAfter.value.status).toBe("applied");
    expect(runAfter.value.datasetVersion).toBe(before);
    // The new points are the square corners, origin "adjusted".
    const listed = await listPoints(project.id, dataset.id, {}, db, ADMIN_ID);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    const byCode = new Map(listed.value.map((p) => [p.code, p]));
    expect(byCode.get("S2-ADJ")?.easting).toBe(500_000);
    expect(byCode.get("S2-ADJ")?.northing).toBeCloseTo(1_000_100, 3);
    expect(byCode.get("S3-ADJ")?.easting).toBeCloseTo(500_100, 3);
    expect(byCode.get("S3-ADJ")?.northing).toBeCloseTo(1_000_100, 3);
    expect(byCode.get("S4-ADJ")?.easting).toBeCloseTo(500_100, 3);
    expect(byCode.get("S4-ADJ")?.northing).toBeCloseTo(1_000_000, 3);
    for (const code of ["S2-ADJ", "S3-ADJ", "S4-ADJ"]) {
      const point = byCode.get(code);
      expect(point?.origin).toBe("adjusted");
      expect(point?.elevation).toBeNull();
      expect(point?.heightKind).toBe("unknown");
      expect(point?.description).toBe("traverse TR-01");
      expect(point?.derivedFrom).toBe(`trav:${run.id}:${code.replace("-ADJ", "")}:v=${before}`);
    }
    // The control points were never touched.
    expect(byCode.get("S1")?.origin).toBe("manual");
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before + 1);
    const fetched = await getTraverseRun(project.id, dataset.id, run.id, db, ADMIN_ID);
    expect(fetched.ok).toBe(true);
    if (!fetched.ok) return;
    expect(fetched.value.status).toBe("applied");
  });

  it("lets Engineer apply", async () => {
    const { project, dataset } = await seedSquare(db);
    const run = await savedSquareRun(db, project.id, dataset.id);
    const applied = await applyTraverse(
      project.id,
      dataset.id,
      { runId: run.id, codes: SQUARE_CODES },
      db,
      ENGINEER_ID,
    );
    expect(applied.ok).toBe(true);
  });

  it("rejects a second apply of the same run", async () => {
    const { project, dataset } = await seedSquare(db);
    const before = await datasetVersion(db, project.id, dataset.id);
    const run = await savedSquareRun(db, project.id, dataset.id);
    const first = await applyTraverse(
      project.id,
      dataset.id,
      { runId: run.id, codes: SQUARE_CODES },
      db,
      ADMIN_ID,
    );
    expect(first.ok).toBe(true);
    const second = await applyTraverse(
      project.id,
      dataset.id,
      { runId: run.id, codes: SQUARE_CODES },
      db,
      ADMIN_ID,
    );
    expect(second.ok).toBe(false);
    if (!second.ok) {
      expect(second.errors).toContain("traverse run already applied");
    }
    expect(await pointCount(db, project.id, dataset.id)).toBe(7);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before + 1);
  });
});

describe("applyTraverse — atomicity (AC-06)", () => {
  it("writes nothing when a code clashes with an existing point", async () => {
    const { project, dataset } = await seedSquare(db);
    const before = await datasetVersion(db, project.id, dataset.id);
    const run = await savedSquareRun(db, project.id, dataset.id);
    const applied = await applyTraverse(
      project.id,
      dataset.id,
      { runId: run.id, codes: { S2: "S2-ADJ", S3: "S3", S4: "S4-ADJ" } },
      db,
      ADMIN_ID,
    );
    expect(applied.ok).toBe(false);
    if (!applied.ok) {
      expect(applied.errors[0]).toContain('code "S3" already exists in this Dataset');
    }
    expect(await pointCount(db, project.id, dataset.id)).toBe(4);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
    const fetched = await getTraverseRun(project.id, dataset.id, run.id, db, ADMIN_ID);
    expect(fetched.ok).toBe(true);
    if (!fetched.ok) return;
    expect(fetched.value.status).toBe("computed");
  });

  it("writes nothing when two stations map to the same code", async () => {
    const { project, dataset } = await seedSquare(db);
    const before = await datasetVersion(db, project.id, dataset.id);
    const run = await savedSquareRun(db, project.id, dataset.id);
    const applied = await applyTraverse(
      project.id,
      dataset.id,
      { runId: run.id, codes: { S2: "X-1", S3: "x-1", S4: "S4-ADJ" } },
      db,
      ADMIN_ID,
    );
    expect(applied.ok).toBe(false);
    if (!applied.ok) {
      // The batch's own codes clash case-insensitively ("X-1" vs
      // "x-1"), reported by the same D-07 clash check.
      expect(applied.errors[0]).toContain('code "X-1" already exists in this Dataset');
    }
    expect(await pointCount(db, project.id, dataset.id)).toBe(4);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
  });

  it("rejects a missing code, a control-station code, and an unknown station", async () => {
    const { project, dataset } = await seedSquare(db);
    const before = await datasetVersion(db, project.id, dataset.id);
    const run = await savedSquareRun(db, project.id, dataset.id);
    const missing = await applyTraverse(
      project.id,
      dataset.id,
      { runId: run.id, codes: { S2: "S2-ADJ", S4: "S4-ADJ" } },
      db,
      ADMIN_ID,
    );
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.errors).toContain("missing code for station S3");
    }
    const control = await applyTraverse(
      project.id,
      dataset.id,
      { runId: run.id, codes: { ...SQUARE_CODES, S1: "S1-ADJ" } },
      db,
      ADMIN_ID,
    );
    expect(control.ok).toBe(false);
    if (!control.ok) {
      expect(control.errors[0]).toContain("code supplied for control station S1");
    }
    const unknown = await applyTraverse(
      project.id,
      dataset.id,
      { runId: run.id, codes: { ...SQUARE_CODES, SX: "SX-ADJ" } },
      db,
      ADMIN_ID,
    );
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) {
      expect(unknown.errors).toContain("unknown station SX");
    }
    expect(await pointCount(db, project.id, dataset.id)).toBe(4);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
  });
});

describe("applyTraverse — gates and freeze (D-48, F-08/FR-03)", () => {
  it("denies Field and hides the dataset from a non-member", async () => {
    const { project, dataset } = await seedSquare(db);
    const before = await datasetVersion(db, project.id, dataset.id);
    const run = await savedSquareRun(db, project.id, dataset.id);
    const field = await applyTraverse(
      project.id,
      dataset.id,
      { runId: run.id, codes: SQUARE_CODES },
      db,
      FIELD_ID,
    );
    expect(field.ok).toBe(false);
    if (!field.ok) {
      expect(field.errors).toContain(
        "permission denied: applyTraverse requires admin or engineer",
      );
    }
    const outsider = await applyTraverse(
      project.id,
      dataset.id,
      { runId: run.id, codes: SQUARE_CODES },
      db,
      OUTSIDER_ID,
    );
    expect(outsider.ok).toBe(false);
    if (!outsider.ok) {
      expect(outsider.errors).toContain(
        `dataset ${dataset.id} not found in project ${project.id}`,
      );
    }
    expect(await pointCount(db, project.id, dataset.id)).toBe(4);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
  });

  it("freezes applies in an archived dataset and an archived project", async () => {
    const { project, dataset } = await seedSquare(db);
    const before = await datasetVersion(db, project.id, dataset.id);
    const run = await savedSquareRun(db, project.id, dataset.id);
    const archived = await archiveDataset(project.id, dataset.id, db, ADMIN_ID);
    expect(archived.ok).toBe(true);
    const frozen = await applyTraverse(
      project.id,
      dataset.id,
      { runId: run.id, codes: SQUARE_CODES },
      db,
      ADMIN_ID,
    );
    expect(frozen.ok).toBe(false);
    if (!frozen.ok) {
      expect(frozen.errors).toContain(
        "dataset is archived — unarchive it before changing its points (F-08)",
      );
    }
    const { project: project2, dataset: dataset2 } = await seedSquare(db);
    const run2 = await savedSquareRun(db, project2.id, dataset2.id);
    const archivedProject = await archiveProject(project2.id, db, ADMIN_ID);
    expect(archivedProject.ok).toBe(true);
    const frozenProject = await applyTraverse(
      project2.id,
      dataset2.id,
      { runId: run2.id, codes: SQUARE_CODES },
      db,
      ADMIN_ID,
    );
    expect(frozenProject.ok).toBe(false);
    if (!frozenProject.ok) {
      expect(frozenProject.errors).toContain(
        "project is archived — unarchive the project before changing its datasets (FR-03)",
      );
    }
    expect(await pointCount(db, project.id, dataset.id)).toBe(4);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
  });
});

describe("applyTraverse — in-transaction re-checks (PS-04 P-07 M2)", () => {
  it("rejects the apply when the engineer is removed mid-write: zero points, zero bump", async () => {
    const { project, dataset } = await seedSquare(db);
    const before = await datasetVersion(db, project.id, dataset.id);
    const run = await savedSquareRun(db, project.id, dataset.id);
    const applied = await withMidWriteInterference(
      async () => {
        const removed = await removeMember(project.id, ENGINEER_ID, db, ADMIN_ID);
        expect(removed.ok).toBe(true);
      },
      async () =>
        applyTraverse(
          project.id,
          dataset.id,
          { runId: run.id, codes: SQUARE_CODES },
          db,
          ENGINEER_ID,
        ),
    );
    expect(applied.ok).toBe(false);
    if (!applied.ok) {
      // A removed member gets exactly the dataset not-found error —
      // the same surface as createPoint's race test (M2).
      expect(applied.errors.join(" ")).toMatch(/dataset .* not found in project/);
    }
    expect(await pointCount(db, project.id, dataset.id)).toBe(4);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
    const fetched = await getTraverseRun(project.id, dataset.id, run.id, db, ADMIN_ID);
    expect(fetched.ok).toBe(true);
    if (!fetched.ok) return;
    expect(fetched.value.status).toBe("computed");
  });

  it("rejects the apply when the engineer is demoted to field mid-write: zero points, zero bump", async () => {
    const { project, dataset } = await seedSquare(db);
    const before = await datasetVersion(db, project.id, dataset.id);
    const run = await savedSquareRun(db, project.id, dataset.id);
    const applied = await withMidWriteInterference(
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
      async () =>
        applyTraverse(
          project.id,
          dataset.id,
          { runId: run.id, codes: SQUARE_CODES },
          db,
          ENGINEER_ID,
        ),
    );
    expect(applied.ok).toBe(false);
    if (!applied.ok) {
      expect(applied.errors).toContain(
        "permission denied: applyTraverse requires admin or engineer",
      );
    }
    expect(await pointCount(db, project.id, dataset.id)).toBe(4);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
  });

  it("rejects the apply when the dataset is archived mid-write: zero points, zero bump", async () => {
    const { project, dataset } = await seedSquare(db);
    const before = await datasetVersion(db, project.id, dataset.id);
    const run = await savedSquareRun(db, project.id, dataset.id);
    const applied = await withMidWriteInterference(
      async () => {
        const archived = await archiveDataset(project.id, dataset.id, db, ADMIN_ID);
        expect(archived.ok).toBe(true);
      },
      async () =>
        applyTraverse(
          project.id,
          dataset.id,
          { runId: run.id, codes: SQUARE_CODES },
          db,
          ADMIN_ID,
        ),
    );
    expect(applied.ok).toBe(false);
    if (!applied.ok) {
      expect(applied.errors).toContain(
        "dataset is archived — unarchive it before changing its points (F-08)",
      );
    }
    expect(await pointCount(db, project.id, dataset.id)).toBe(4);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
  });
});
