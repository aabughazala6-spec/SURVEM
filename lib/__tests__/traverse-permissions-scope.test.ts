/**
 * Traverse permissions scope tests — SURVEM-PS-05 P-05 (§6.5, §7,
 * AC-07).
 *
 * The run-record reads (`listTraverseRuns` / `getTraverseRun`) ×
 * every role, cross-project and cross-dataset isolation, reads on
 * an archived dataset (reads are never frozen — the freeze gates
 * writes, not reads), and the deterministic mid-write race tests
 * for `saveTraverseRun`: membership removal, demotion and dataset
 * archive between the pre-transaction gates and the transaction
 * must be caught by the in-transaction re-checks (PS-04 P-07 M2
 * pattern, `db.transaction` spy). The apply race tests live in
 * traverse-runs-apply.test.ts and now assert the named
 * `applyTraverse` denial.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { archiveDataset } from "../datasets";
import { changeMemberRole, removeMember } from "../memberships";
import { makeProjectAs } from "./permissions-helpers";
import type { SurvemDb } from "../db";
import { createTestDb, destroyTestDb } from "./db-helpers";
import {
  ARCHIVED_DATASET,
  SAVE_DENIED,
  datasetNotFound,
} from "./traverse-permissions-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  OUTSIDER_ID,
  makeDatasetAs,
} from "./permissions-helpers";
import { getTraverseRun, listTraverseRuns } from "../traverse-apply";
import {
  computedSquareRun,
  datasetVersion,
  runCount,
  savedSquareRun,
  seedSquare,
  squareDefinition,
} from "./traverse-runs-helpers";
import { computeTraverse, saveTraverseRun } from "../traverse-runs";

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
 * write-membership-race.test.ts and traverse-runs-apply.test.ts.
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

describe("listTraverseRuns / getTraverseRun matrix (§6.5, AC-07)", () => {
  it("admin, engineer and field may list and get; outsider and anonymous get the exact not-found error", async () => {
    const { project, dataset } = await seedSquare(db);
    const notFound = datasetNotFound(project.id, dataset.id);
    const run = await savedSquareRun(db, project.id, dataset.id);

    for (const actor of [ADMIN_ID, ENGINEER_ID, FIELD_ID]) {
      const listed = await listTraverseRuns(
        project.id,
        dataset.id,
        {},
        db,
        actor,
      );
      expect(listed.ok).toBe(true);
      if (!listed.ok) return;
      expect(listed.value.map((r) => r.id)).toEqual([run.id]);

      const got = await getTraverseRun(
        project.id,
        dataset.id,
        run.id,
        db,
        actor,
      );
      expect(got.ok).toBe(true);
      if (!got.ok) return;
      expect(got.value.id).toBe(run.id);
      expect(got.value.name).toBe("TR-01");
    }

    for (const actor of [OUTSIDER_ID, undefined]) {
      const listed = await listTraverseRuns(
        project.id,
        dataset.id,
        {},
        db,
        actor,
      );
      expect(listed.ok).toBe(false);
      if (!listed.ok) {
        expect(listed.errors).toEqual([notFound]);
      }
      const got = await getTraverseRun(
        project.id,
        dataset.id,
        run.id,
        db,
        actor,
      );
      expect(got.ok).toBe(false);
      if (!got.ok) {
        expect(got.errors).toEqual([notFound]);
      }
    }
  });

  it("a run from another dataset is invisible: empty list, not-found on get", async () => {
    const { project, dataset } = await seedSquare(db);
    const run = await savedSquareRun(db, project.id, dataset.id);
    const other = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Dataset B",
      "field",
    );

    const listed = await listTraverseRuns(
      project.id,
      other.id,
      {},
      db,
      ADMIN_ID,
    );
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value).toEqual([]);

    const got = await getTraverseRun(
      project.id,
      other.id,
      run.id,
      db,
      ADMIN_ID,
    );
    expect(got.ok).toBe(false);
    if (!got.ok) {
      expect(got.errors).toEqual([
        `traverse run ${run.id} not found in dataset ${other.id}`,
      ]);
    }
  });

  it("a dataset in another project is invisible at every traverse call", async () => {
    const { project, dataset } = await seedSquare(db);
    const otherProject = await makeProjectAs(db, "user-admin-2", "Project B");
    const notFound = datasetNotFound(otherProject.id, dataset.id);

    for (const call of [
      () =>
        computeTraverse(
          otherProject.id,
          dataset.id,
          squareDefinition(),
          db,
          ADMIN_ID,
        ),
      () => listTraverseRuns(otherProject.id, dataset.id, {}, db, ADMIN_ID),
      () =>
        getTraverseRun(
          otherProject.id,
          dataset.id,
          "no-such-run",
          db,
          ADMIN_ID,
        ),
    ]) {
      const result = await call();
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors).toEqual([notFound]);
      }
    }
  });

  it("reads are never frozen: an archived dataset still computes, lists and gets", async () => {
    const { project, dataset } = await seedSquare(db);
    const run = await savedSquareRun(db, project.id, dataset.id);
    expect(
      (await archiveDataset(project.id, dataset.id, db, ADMIN_ID)).ok,
    ).toBe(true);

    const computed = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition(),
      db,
      FIELD_ID,
    );
    expect(computed.ok).toBe(true);

    const listed = await listTraverseRuns(
      project.id,
      dataset.id,
      {},
      db,
      FIELD_ID,
    );
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.value.map((r) => r.id)).toEqual([run.id]);
    }

    const got = await getTraverseRun(
      project.id,
      dataset.id,
      run.id,
      db,
      FIELD_ID,
    );
    expect(got.ok).toBe(true);
  });
});

describe("saveTraverseRun — in-transaction re-checks (PS-04 P-07 M2)", () => {
  it("rejects the save when the engineer is removed mid-write: zero runs, zero bump", async () => {
    const { project, dataset } = await seedSquare(db);
    const notFound = datasetNotFound(project.id, dataset.id);
    const before = await datasetVersion(db, project.id, dataset.id);
    const computed = await computedSquareRun(
      db,
      project.id,
      dataset.id,
      ENGINEER_ID,
    );

    const saved = await withMidWriteInterference(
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
        saveTraverseRun(
          project.id,
          dataset.id,
          { run: computed, name: "TR-01" },
          db,
          ENGINEER_ID,
        ),
    );
    expect(saved.ok).toBe(false);
    if (!saved.ok) {
      expect(saved.errors).toEqual([notFound]);
    }
    expect(await runCount(db, project.id, dataset.id)).toBe(0);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
  });

  it("rejects the save when the engineer is demoted to field mid-write: the exact saveTraverseRun denial, zero runs", async () => {
    const { project, dataset } = await seedSquare(db);
    const before = await datasetVersion(db, project.id, dataset.id);
    const computed = await computedSquareRun(
      db,
      project.id,
      dataset.id,
      ENGINEER_ID,
    );

    const saved = await withMidWriteInterference(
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
        saveTraverseRun(
          project.id,
          dataset.id,
          { run: computed, name: "TR-01" },
          db,
          ENGINEER_ID,
        ),
    );
    expect(saved.ok).toBe(false);
    if (!saved.ok) {
      // The in-transaction re-check fires under the NAMED row, not
      // the reused createPoint row P-03 gated on.
      expect(saved.errors).toEqual([SAVE_DENIED]);
    }
    expect(await runCount(db, project.id, dataset.id)).toBe(0);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
  });

  it("rejects the save when the dataset is archived mid-write: the exact F-08 error, zero runs", async () => {
    const { project, dataset } = await seedSquare(db);
    const before = await datasetVersion(db, project.id, dataset.id);
    const computed = await computedSquareRun(
      db,
      project.id,
      dataset.id,
      ENGINEER_ID,
    );

    const saved = await withMidWriteInterference(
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
        saveTraverseRun(
          project.id,
          dataset.id,
          { run: computed, name: "TR-01" },
          db,
          ENGINEER_ID,
        ),
    );
    expect(saved.ok).toBe(false);
    if (!saved.ok) {
      expect(saved.errors).toEqual([ARCHIVED_DATASET]);
    }
    expect(await runCount(db, project.id, dataset.id)).toBe(0);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
  });
});
