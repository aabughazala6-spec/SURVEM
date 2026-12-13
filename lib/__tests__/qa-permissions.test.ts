/**
 * QA permissions tests — SURVEM-PS-06 P-05 (§6.5, §7, AC-07).
 *
 * Full matrix enforcement on the QA data-layer writes/evaluation
 * (runQaQc / saveQaRun / resolveQaIssue) × every role (admin /
 * engineer / field / non-member / anonymous), with EXACT
 * error-string assertions: a non-member gets exactly the dataset
 * not-found error (never a point code, a run name or a measured
 * value); a Field member gets the explicit permission-denied error
 * naming `saveQaRun` / `resolveQaIssue` and the roles that may do
 * them. The run/issue reads, cross-project and cross-dataset
 * cases, and archived-dataset reads live in
 * qa-permissions-scope.test.ts. The mid-write race tests live in
 * qa-runs-save.test.ts / qa-issues.test.ts and now assert the
 * named denials. The P-03 gates were already complete except for
 * the row names — this file is the proof that the named
 * `runQaQc` / `saveQaRun` / `resolveQaIssue` / `viewQaRun` rows
 * now govern.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import {
  PERMISSION_MATRIX,
  canPerform,
  permissionDeniedError,
} from "../permissions";
import { DEFAULT_QA_PARAMETERS } from "../qa-types";
import { resolveQaIssue, runQaQc, saveQaRun } from "../qa-runs";
import { createTestDb, destroyTestDb } from "./db-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  OUTSIDER_ID,
} from "./permissions-helpers";
import {
  RESOLVE_DENIED,
  RUN_DENIED,
  SAVE_DENIED,
  VIEW_DENIED,
  datasetNotFound,
} from "./qa-permissions-helpers";
import {
  datasetVersion,
  evaluatedRun,
  seedQaDataset,
  seedWithIssue,
} from "./qa-runs-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

describe("the named rows as data (§6.5)", () => {
  it("runQaQc/viewQaRun are any assigned member; saveQaRun/resolveQaIssue are admin/engineer only", () => {
    expect(PERMISSION_MATRIX.runQaQc).toEqual([
      "admin",
      "engineer",
      "field",
    ]);
    expect(PERMISSION_MATRIX.saveQaRun).toEqual(["admin", "engineer"]);
    expect(PERMISSION_MATRIX.resolveQaIssue).toEqual([
      "admin",
      "engineer",
    ]);
    expect(PERMISSION_MATRIX.viewQaRun).toEqual([
      "admin",
      "engineer",
      "field",
    ]);
    for (const role of ["admin", "engineer", "field"] as const) {
      expect(canPerform("runQaQc", role)).toBe(true);
      expect(canPerform("viewQaRun", role)).toBe(true);
    }
    expect(canPerform("runQaQc", null)).toBe(false);
    expect(canPerform("viewQaRun", null)).toBe(false);
    for (const role of ["admin", "engineer"] as const) {
      expect(canPerform("saveQaRun", role)).toBe(true);
      expect(canPerform("resolveQaIssue", role)).toBe(true);
    }
    expect(canPerform("saveQaRun", "field")).toBe(false);
    expect(canPerform("resolveQaIssue", "field")).toBe(false);
    expect(canPerform("saveQaRun", null)).toBe(false);
    expect(canPerform("resolveQaIssue", null)).toBe(false);
    expect(
      permissionDeniedError("runQaQc", PERMISSION_MATRIX.runQaQc),
    ).toBe(RUN_DENIED);
    expect(
      permissionDeniedError("saveQaRun", PERMISSION_MATRIX.saveQaRun),
    ).toBe(SAVE_DENIED);
    expect(
      permissionDeniedError(
        "resolveQaIssue",
        PERMISSION_MATRIX.resolveQaIssue,
      ),
    ).toBe(RESOLVE_DENIED);
    expect(
      permissionDeniedError("viewQaRun", PERMISSION_MATRIX.viewQaRun),
    ).toBe(VIEW_DENIED);
  });
});

describe("runQaQc matrix (§6.5, AC-07)", () => {
  it("admin, engineer and field may evaluate the same verdict; outsider and anonymous get the exact not-found error; an evaluation writes nothing", async () => {
    const { project, dataset } = await seedQaDataset(db);
    const notFound = datasetNotFound(project.id, dataset.id);
    const before = await datasetVersion(db, project.id, dataset.id);

    for (const actor of [ADMIN_ID, ENGINEER_ID, FIELD_ID]) {
      const run = await runQaQc(
        project.id,
        dataset.id,
        DEFAULT_QA_PARAMETERS,
        db,
        actor,
      );
      expect(run.ok).toBe(true);
      if (!run.ok) return;
      expect(run.value.datasetVersion).toBe(before);
      expect(run.value.issueCounts).toEqual({
        error: 0,
        warning: 0,
        info: 0,
      });
    }

    const outsider = await runQaQc(
      project.id,
      dataset.id,
      DEFAULT_QA_PARAMETERS,
      db,
      OUTSIDER_ID,
    );
    expect(outsider.ok).toBe(false);
    if (!outsider.ok) {
      expect(outsider.errors).toEqual([notFound]);
    }

    // Anonymous: no acting user at all — resolves to the local-user
    // placeholder, who is a member of nothing here.
    const anon = await runQaQc(
      project.id,
      dataset.id,
      DEFAULT_QA_PARAMETERS,
      db,
    );
    expect(anon.ok).toBe(false);
    if (!anon.ok) {
      expect(anon.errors).toEqual([notFound]);
    }

    // An evaluation writes nothing: no runs, no issues, no bump.
    expect(await db.qaRuns.count()).toBe(0);
    expect(await db.qaIssues.count()).toBe(0);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
  });
});

describe("saveQaRun matrix (§6.5, AC-07)", () => {
  it("admin and engineer may save with no version bump; field gets the exact denial naming saveQaRun; outsider and anonymous get the exact not-found error", async () => {
    const { project, dataset } = await seedQaDataset(db);
    const notFound = datasetNotFound(project.id, dataset.id);
    const before = await datasetVersion(db, project.id, dataset.id);
    const computed = await evaluatedRun(
      db,
      project.id,
      dataset.id,
      DEFAULT_QA_PARAMETERS,
      FIELD_ID,
    );

    // Field may EVALUATE the run (see the runQaQc matrix) but may
    // not save it — the denial names saveQaRun, not the reused
    // createPoint row P-03 gated on.
    const field = await saveQaRun(
      project.id,
      dataset.id,
      { run: computed, name: "QA-01" },
      db,
      FIELD_ID,
    );
    expect(field.ok).toBe(false);
    if (!field.ok) {
      expect(field.errors).toEqual([SAVE_DENIED]);
    }
    expect(await db.qaRuns.count()).toBe(0);
    expect(await db.qaIssues.count()).toBe(0);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);

    const engineer = await saveQaRun(
      project.id,
      dataset.id,
      { run: computed, name: "QA-01" },
      db,
      ENGINEER_ID,
    );
    expect(engineer.ok).toBe(true);
    expect(await db.qaRuns.count()).toBe(1);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);

    const admin = await saveQaRun(
      project.id,
      dataset.id,
      { run: computed, name: "QA-02" },
      db,
      ADMIN_ID,
    );
    expect(admin.ok).toBe(true);
    expect(await db.qaRuns.count()).toBe(2);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);

    const outsider = await saveQaRun(
      project.id,
      dataset.id,
      { run: computed, name: "QA-03" },
      db,
      OUTSIDER_ID,
    );
    expect(outsider.ok).toBe(false);
    if (!outsider.ok) {
      expect(outsider.errors).toEqual([notFound]);
    }

    const anon = await saveQaRun(
      project.id,
      dataset.id,
      { run: computed, name: "QA-03" },
      db,
    );
    expect(anon.ok).toBe(false);
    if (!anon.ok) {
      expect(anon.errors).toEqual([notFound]);
    }

    // Nothing more was written by the denied saves.
    expect(await db.qaRuns.count()).toBe(2);
    expect(await db.qaIssues.count()).toBe(0);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
  });
});

describe("resolveQaIssue matrix (§6.5, AC-07)", () => {
  it("admin and engineer may resolve with no version bump; field gets the exact denial naming resolveQaIssue; outsider and anonymous get the exact not-found error", async () => {
    const { project, dataset, issue } = await seedWithIssue(db);
    const notFound = datasetNotFound(project.id, dataset.id);
    const before = await datasetVersion(db, project.id, dataset.id);

    // Field may EVALUATE and may READ the issue, but may not
    // resolve it — the denial names resolveQaIssue, not the reused
    // createPoint row P-03 gated on.
    const field = await resolveQaIssue(
      project.id,
      dataset.id,
      { issueId: issue.id, status: "resolved" },
      db,
      FIELD_ID,
    );
    expect(field.ok).toBe(false);
    if (!field.ok) {
      expect(field.errors).toEqual([RESOLVE_DENIED]);
    }
    expect((await db.qaIssues.get(issue.id))?.status).toBe("open");
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);

    const engineer = await resolveQaIssue(
      project.id,
      dataset.id,
      { issueId: issue.id, status: "acknowledged" },
      db,
      ENGINEER_ID,
    );
    expect(engineer.ok).toBe(true);
    if (engineer.ok) {
      expect(engineer.value.status).toBe("acknowledged");
      expect(engineer.value.resolvedBy).toBe(ENGINEER_ID);
    }
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);

    const admin = await resolveQaIssue(
      project.id,
      dataset.id,
      { issueId: issue.id, status: "resolved" },
      db,
      ADMIN_ID,
    );
    expect(admin.ok).toBe(true);
    if (admin.ok) {
      expect(admin.value.status).toBe("resolved");
      expect(admin.value.resolvedBy).toBe(ADMIN_ID);
    }
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);

    const outsider = await resolveQaIssue(
      project.id,
      dataset.id,
      { issueId: issue.id, status: "open" },
      db,
      OUTSIDER_ID,
    );
    expect(outsider.ok).toBe(false);
    if (!outsider.ok) {
      expect(outsider.errors).toEqual([notFound]);
    }

    const anon = await resolveQaIssue(
      project.id,
      dataset.id,
      { issueId: issue.id, status: "open" },
      db,
    );
    expect(anon.ok).toBe(false);
    if (!anon.ok) {
      expect(anon.errors).toEqual([notFound]);
    }

    // The denied resolves moved nothing.
    expect((await db.qaIssues.get(issue.id))?.status).toBe("resolved");
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
  });
});
