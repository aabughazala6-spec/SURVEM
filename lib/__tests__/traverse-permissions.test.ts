/**
 * Traverse permissions tests — SURVEM-PS-05 P-05 (§6.5, §7, AC-07).
 *
 * Full matrix enforcement on the traverse data-layer functions
 * (compute / save / apply) × every role (admin / engineer / field /
 * non-member / anonymous), with EXACT error-string assertions: a
 * non-member gets exactly the dataset not-found error (never a
 * station code, a derivedFrom string or a coordinate); a Field
 * member gets the explicit permission-denied error naming
 * `saveTraverseRun` / `applyTraverse` and the roles that may do
 * them. The run-record reads (list/get), cross-project and
 * cross-dataset cases, and the mid-write race tests live in
 * traverse-permissions-scope.test.ts. The P-03 gates were already
 * complete except for the row names — this file is the proof that
 * the named `computeTraverse` / `saveTraverseRun` / `applyTraverse`
 * / `viewTraverseRun` rows now govern.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyTraverse } from "../traverse-apply";
import {
  PERMISSION_MATRIX,
  canPerform,
  permissionDeniedError,
} from "../permissions";
import type { SurvemDb } from "../db";
import { createTestDb, destroyTestDb } from "./db-helpers";
import {
  APPLY_DENIED,
  COMPUTE_DENIED,
  SAVE_DENIED,
  VIEW_DENIED,
  datasetNotFound,
} from "./traverse-permissions-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  OUTSIDER_ID,
} from "./permissions-helpers";
import {
  computedSquareRun,
  datasetVersion,
  pointCount,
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

const SQUARE_CODES = {
  S2: "S2-ADJ",
  S3: "S3-ADJ",
  S4: "S4-ADJ",
} as const;

const SQUARE_CODES_B = {
  S2: "S2-B",
  S3: "S3-B",
  S4: "S4-B",
} as const;

describe("the named rows as data (§6.5)", () => {
  it("computeTraverse/viewTraverseRun are any assigned member; saveTraverseRun/applyTraverse are admin/engineer only", () => {
    expect(PERMISSION_MATRIX.computeTraverse).toEqual([
      "admin",
      "engineer",
      "field",
    ]);
    expect(PERMISSION_MATRIX.saveTraverseRun).toEqual([
      "admin",
      "engineer",
    ]);
    expect(PERMISSION_MATRIX.applyTraverse).toEqual([
      "admin",
      "engineer",
    ]);
    expect(PERMISSION_MATRIX.viewTraverseRun).toEqual([
      "admin",
      "engineer",
      "field",
    ]);
    for (const role of ["admin", "engineer", "field"] as const) {
      expect(canPerform("computeTraverse", role)).toBe(true);
      expect(canPerform("viewTraverseRun", role)).toBe(true);
    }
    expect(canPerform("computeTraverse", null)).toBe(false);
    expect(canPerform("viewTraverseRun", null)).toBe(false);
    for (const role of ["admin", "engineer"] as const) {
      expect(canPerform("saveTraverseRun", role)).toBe(true);
      expect(canPerform("applyTraverse", role)).toBe(true);
    }
    expect(canPerform("saveTraverseRun", "field")).toBe(false);
    expect(canPerform("applyTraverse", "field")).toBe(false);
    expect(canPerform("saveTraverseRun", null)).toBe(false);
    expect(canPerform("applyTraverse", null)).toBe(false);
    expect(
      permissionDeniedError(
        "computeTraverse",
        PERMISSION_MATRIX.computeTraverse,
      ),
    ).toBe(COMPUTE_DENIED);
    expect(
      permissionDeniedError(
        "saveTraverseRun",
        PERMISSION_MATRIX.saveTraverseRun,
      ),
    ).toBe(SAVE_DENIED);
    expect(
      permissionDeniedError(
        "applyTraverse",
        PERMISSION_MATRIX.applyTraverse,
      ),
    ).toBe(APPLY_DENIED);
    expect(
      permissionDeniedError(
        "viewTraverseRun",
        PERMISSION_MATRIX.viewTraverseRun,
      ),
    ).toBe(VIEW_DENIED);
  });
});

describe("computeTraverse matrix (§6.5, AC-07)", () => {
  it("admin, engineer and field may compute the same result; outsider and anonymous get the exact not-found error; a compute writes nothing", async () => {
    const { project, dataset } = await seedSquare(db);
    const notFound = datasetNotFound(project.id, dataset.id);
    const before = await datasetVersion(db, project.id, dataset.id);

    // The perfect square: every role sees the same zero misclosure.
    for (const actor of [ADMIN_ID, ENGINEER_ID, FIELD_ID]) {
      const run = await computeTraverse(
        project.id,
        dataset.id,
        squareDefinition(),
        db,
        actor,
      );
      expect(run.ok).toBe(true);
      if (!run.ok) return;
      expect(Math.abs(run.value.angularMisclosure ?? 0)).toBeLessThan(1e-9);
      expect(Math.abs(run.value.linearMisclosure)).toBeLessThan(1e-9);
      expect(run.value.datasetVersion).toBe(before);
    }

    const outsider = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition(),
      db,
      OUTSIDER_ID,
    );
    expect(outsider.ok).toBe(false);
    if (outsider.ok) return;
    expect(outsider.errors).toEqual([notFound]);

    // Anonymous: no acting user at all — resolves to the local-user
    // placeholder, who is a member of nothing here.
    const anon = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition(),
      db,
    );
    expect(anon.ok).toBe(false);
    if (anon.ok) return;
    expect(anon.errors).toEqual([notFound]);

    // A compute writes nothing: no points, no runs, no version bump.
    expect(await pointCount(db, project.id, dataset.id)).toBe(4);
    expect(await runCount(db, project.id, dataset.id)).toBe(0);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
  });
});

describe("saveTraverseRun matrix (§6.5, AC-07)", () => {
  it("admin and engineer may save with no version bump; field gets the exact denial naming saveTraverseRun; outsider and anonymous get the exact not-found error", async () => {
    const { project, dataset } = await seedSquare(db);
    const notFound = datasetNotFound(project.id, dataset.id);
    const before = await datasetVersion(db, project.id, dataset.id);
    const computed = await computedSquareRun(
      db,
      project.id,
      dataset.id,
      FIELD_ID,
    );

    // Field may COMPUTE the run (see the compute matrix) but may
    // not save it — the denial names saveTraverseRun, not the
    // reused createPoint row P-03 gated on.
    const field = await saveTraverseRun(
      project.id,
      dataset.id,
      { run: computed, name: "TR-01" },
      db,
      FIELD_ID,
    );
    expect(field.ok).toBe(false);
    if (!field.ok) {
      expect(field.errors).toEqual([SAVE_DENIED]);
    }
    expect(await runCount(db, project.id, dataset.id)).toBe(0);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);

    const engineer = await saveTraverseRun(
      project.id,
      dataset.id,
      { run: computed, name: "TR-01" },
      db,
      ENGINEER_ID,
    );
    expect(engineer.ok).toBe(true);
    expect(await runCount(db, project.id, dataset.id)).toBe(1);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);

    const admin = await saveTraverseRun(
      project.id,
      dataset.id,
      { run: computed, name: "TR-02" },
      db,
      ADMIN_ID,
    );
    expect(admin.ok).toBe(true);
    expect(await runCount(db, project.id, dataset.id)).toBe(2);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);

    // A non-member attempt: the role gate fires before any name
    // or run check.
    const outsider = await saveTraverseRun(
      project.id,
      dataset.id,
      { run: computed, name: "TR-03" },
      db,
      OUTSIDER_ID,
    );
    expect(outsider.ok).toBe(false);
    if (!outsider.ok) {
      expect(outsider.errors).toEqual([notFound]);
    }

    const anon = await saveTraverseRun(
      project.id,
      dataset.id,
      { run: computed, name: "TR-03" },
      db,
    );
    expect(anon.ok).toBe(false);
    if (!anon.ok) {
      expect(anon.errors).toEqual([notFound]);
    }

    // Nothing more was written by the denied saves.
    expect(await runCount(db, project.id, dataset.id)).toBe(2);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
  });
});

describe("applyTraverse matrix (§6.5, AC-07)", () => {
  it("admin and engineer may apply; field gets the exact denial naming applyTraverse and writes nothing; outsider and anonymous get the exact not-found error", async () => {
    const { project, dataset } = await seedSquare(db);
    const notFound = datasetNotFound(project.id, dataset.id);
    const before = await datasetVersion(db, project.id, dataset.id);
    const first = await savedSquareRun(db, project.id, dataset.id, "TR-01");
    const second = await savedSquareRun(
      db,
      project.id,
      dataset.id,
      "TR-02",
    );

    // Field may COMPUTE and may READ the run, but may not apply
    // it — the denial names applyTraverse, not the reused
    // createPoint row P-03 gated on.
    const field = await applyTraverse(
      project.id,
      dataset.id,
      { runId: first.id, codes: SQUARE_CODES },
      db,
      FIELD_ID,
    );
    expect(field.ok).toBe(false);
    if (!field.ok) {
      expect(field.errors).toEqual([APPLY_DENIED]);
    }
    expect(await pointCount(db, project.id, dataset.id)).toBe(4);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);

    const engineer = await applyTraverse(
      project.id,
      dataset.id,
      { runId: first.id, codes: SQUARE_CODES },
      db,
      ENGINEER_ID,
    );
    expect(engineer.ok).toBe(true);
    expect(await pointCount(db, project.id, dataset.id)).toBe(7);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      before + 1,
    );

    const admin = await applyTraverse(
      project.id,
      dataset.id,
      { runId: second.id, codes: SQUARE_CODES_B },
      db,
      ADMIN_ID,
    );
    expect(admin.ok).toBe(true);
    expect(await pointCount(db, project.id, dataset.id)).toBe(10);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      before + 2,
    );

    // Non-member attempts: the role gate fires before the
    // already-applied check, so even the applied run answers
    // not-found.
    const outsider = await applyTraverse(
      project.id,
      dataset.id,
      { runId: first.id, codes: SQUARE_CODES },
      db,
      OUTSIDER_ID,
    );
    expect(outsider.ok).toBe(false);
    if (!outsider.ok) {
      expect(outsider.errors).toEqual([notFound]);
    }

    const anon = await applyTraverse(
      project.id,
      dataset.id,
      { runId: second.id, codes: SQUARE_CODES_B },
      db,
    );
    expect(anon.ok).toBe(false);
    if (!anon.ok) {
      expect(anon.errors).toEqual([notFound]);
    }

    // Nothing more was written by the denied applies.
    expect(await pointCount(db, project.id, dataset.id)).toBe(10);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      before + 2,
    );
  });
});
