/**
 * COGO permissions tests — SURVEM-PS-04 P-05 (§6.5, §7, AC-07).
 *
 * Full matrix enforcement on both COGO data-layer functions
 * (run / save) × every role (admin / engineer / field / non-member
 * / anonymous), with EXACT error-string assertions: a non-member
 * gets exactly the dataset not-found error (never a point code, a
 * derivedFrom string or a coordinate); a Field member gets the
 * explicit permission-denied error naming `saveCogoPoint` and the
 * roles that may do it. Cross-project, cross-dataset and archived
 * cases live in cogo-permissions-scope.test.ts. The P-03 gates were
 * already complete except for the row names — this file is the
 * proof that the named `runCogo` / `saveCogoPoint` rows now govern.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCogo } from "../cogo-points";
import { saveCogoPoint } from "../cogo-save";
import { SurvemDb } from "../db";
import {
  PERMISSION_MATRIX,
  canPerform,
  permissionDeniedError,
} from "../permissions";
import { createTestDb, destroyTestDb } from "./db-helpers";
import {
  RUN_DENIED,
  SAVE_DENIED,
  datasetNotFound,
} from "./cogo-permissions-helpers";
import {
  datasetVersion,
  forwardResult,
  pointCount,
  seedCogo,
} from "./cogo-points-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  OUTSIDER_ID,
} from "./permissions-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

describe("the named rows as data (§6.5)", () => {
  it("runCogo is any assigned member; saveCogoPoint is admin/engineer only", () => {
    expect(PERMISSION_MATRIX.runCogo).toEqual([
      "admin",
      "engineer",
      "field",
    ]);
    expect(PERMISSION_MATRIX.saveCogoPoint).toEqual(["admin", "engineer"]);
    for (const role of ["admin", "engineer", "field"] as const) {
      expect(canPerform("runCogo", role)).toBe(true);
    }
    expect(canPerform("runCogo", null)).toBe(false);
    for (const role of ["admin", "engineer"] as const) {
      expect(canPerform("saveCogoPoint", role)).toBe(true);
    }
    expect(canPerform("saveCogoPoint", "field")).toBe(false);
    expect(canPerform("saveCogoPoint", null)).toBe(false);
    expect(
      permissionDeniedError("runCogo", PERMISSION_MATRIX.runCogo),
    ).toBe(RUN_DENIED);
    expect(
      permissionDeniedError(
        "saveCogoPoint",
        PERMISSION_MATRIX.saveCogoPoint,
      ),
    ).toBe(SAVE_DENIED);
  });
});

describe("runCogo matrix (§6.5, AC-07)", () => {
  it("admin, engineer and field may run; outsider and anonymous get the exact not-found error; a run writes nothing", async () => {
    const { project, dataset } = await seedCogo(db);
    const notFound = datasetNotFound(project.id, dataset.id);
    const before = await datasetVersion(db, project.id, dataset.id);
    const request = { function: "inverse", from: "P1", to: "P2" } as const;

    // The 3-4-5 triangle: every role sees the same 5.000 m result.
    for (const actor of [ADMIN_ID, ENGINEER_ID, FIELD_ID]) {
      const run = await runCogo(
        project.id,
        dataset.id,
        request,
        db,
        actor,
      );
      expect(run.ok).toBe(true);
      if (!run.ok) return;
      expect(run.value.outputs).toMatchObject({ distance: 5 });
      expect(run.value.datasetVersion).toBe(before);
    }

    const outsider = await runCogo(
      project.id,
      dataset.id,
      request,
      db,
      OUTSIDER_ID,
    );
    expect(outsider.ok).toBe(false);
    if (outsider.ok) return;
    expect(outsider.errors).toEqual([notFound]);

    // Anonymous: no acting user at all — resolves to the local-user
    // placeholder, who is a member of nothing here.
    const anon = await runCogo(project.id, dataset.id, request, db);
    expect(anon.ok).toBe(false);
    if (anon.ok) return;
    expect(anon.errors).toEqual([notFound]);

    // A run writes nothing: no points, no version bump, for any role.
    expect(await pointCount(db, project.id, dataset.id)).toBe(6);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
  });
});

describe("saveCogoPoint matrix (§6.5, AC-07)", () => {
  it("admin and engineer may save; field gets the exact denial and writes nothing; outsider and anonymous get the exact not-found error", async () => {
    const { project, dataset } = await seedCogo(db);
    const notFound = datasetNotFound(project.id, dataset.id);
    const before = await datasetVersion(db, project.id, dataset.id);

    // Field may RUN the function (see the run matrix) but may not
    // save its result — the denial names saveCogoPoint, not the
    // reused createPoint row P-03 gated on.
    const fieldResult = await forwardResult(
      db,
      project.id,
      dataset.id,
      FIELD_ID,
    );
    const field = await saveCogoPoint(
      project.id,
      dataset.id,
      { result: fieldResult, code: "C-01" },
      db,
      FIELD_ID,
    );
    expect(field.ok).toBe(false);
    if (field.ok) return;
    expect(field.errors).toEqual([SAVE_DENIED]);
    expect(await pointCount(db, project.id, dataset.id)).toBe(6);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);

    const engineerResult = await forwardResult(
      db,
      project.id,
      dataset.id,
      ENGINEER_ID,
    );
    const engineer = await saveCogoPoint(
      project.id,
      dataset.id,
      { result: engineerResult, code: "C-01" },
      db,
      ENGINEER_ID,
    );
    expect(engineer.ok).toBe(true);
    expect(await pointCount(db, project.id, dataset.id)).toBe(7);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      before + 1,
    );

    const adminResult = await forwardResult(
      db,
      project.id,
      dataset.id,
      ADMIN_ID,
    );
    const admin = await saveCogoPoint(
      project.id,
      dataset.id,
      { result: adminResult, code: "C-02" },
      db,
      ADMIN_ID,
    );
    expect(admin.ok).toBe(true);
    expect(await pointCount(db, project.id, dataset.id)).toBe(8);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      before + 2,
    );

    // A fresh result for the non-member attempts: the role gate
    // fires before any result or code check.
    const fresh = await forwardResult(db, project.id, dataset.id, ADMIN_ID);
    const outsider = await saveCogoPoint(
      project.id,
      dataset.id,
      { result: fresh, code: "C-03" },
      db,
      OUTSIDER_ID,
    );
    expect(outsider.ok).toBe(false);
    if (outsider.ok) return;
    expect(outsider.errors).toEqual([notFound]);

    const anon = await saveCogoPoint(
      project.id,
      dataset.id,
      { result: fresh, code: "C-03" },
      db,
    );
    expect(anon.ok).toBe(false);
    if (anon.ok) return;
    expect(anon.errors).toEqual([notFound]);

    // Nothing more was written by the denied saves.
    expect(await pointCount(db, project.id, dataset.id)).toBe(8);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      before + 2,
    );
  });
});
