/**
 * COGO permissions — scope & freeze tests — SURVEM-PS-04 P-05
 * (§6.5, §7, AC-03, AC-05, AC-07).
 *
 * Companion to cogo-permissions.test.ts (the function × role
 * matrix): cross-project and cross-dataset isolation, and the
 * archived dataset/project cases — a save is rejected with the
 * exact freeze error while runs stay unaffected (a run is a read,
 * FR-12). Same exact-error discipline as the matrix file: a
 * non-member gets exactly the dataset not-found error and learns
 * nothing about the other project's points, results or codes.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCogo } from "../cogo-points";
import { saveCogoPoint } from "../cogo-save";
import { archiveDataset } from "../datasets";
import { SurvemDb } from "../db";
import { listPoints } from "../points";
import { archiveProject } from "../projects";
import { createTestDb, destroyTestDb, TEST_CRS } from "./db-helpers";
import {
  ARCHIVED_DATASET,
  ARCHIVED_PROJECT,
  SAVE_DENIED,
  datasetNotFound,
} from "./cogo-permissions-helpers";
import {
  datasetVersion,
  forwardResult,
  pointCount,
  seedCogo,
} from "./cogo-points-helpers";
import { makePoint } from "./db-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  FRESH_ID,
  OUTSIDER_ID,
  makeDatasetAs,
  makeProjectAs,
} from "./permissions-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

describe("cross-project / cross-dataset (AC-03, AC-07)", () => {
  it("a member of project A calling into project B gets the exact not-found error naming B, and learns nothing about A's points", async () => {
    const { project, dataset } = await seedCogo(db);
    const result = await forwardResult(db, project.id, dataset.id, ADMIN_ID);

    // Project B belongs to FRESH_ID: ADMIN_ID and ENGINEER_ID are
    // members of nothing there.
    const projectB = await makeProjectAs(db, FRESH_ID, "Project B");
    const datasetB = await makeDatasetAs(
      db,
      projectB.id,
      FRESH_ID,
      "Dataset B",
      "field",
      TEST_CRS,
    );
    const notFoundB = datasetNotFound(projectB.id, datasetB.id);

    // Naming A's REAL point codes inside B's scope still answers
    // with B's not-found error — the scope gate fires before any
    // code resolution, so the codes never leak into the error.
    const crossRun = await runCogo(
      projectB.id,
      datasetB.id,
      { function: "inverse", from: "P1", to: "P2" },
      db,
      ENGINEER_ID,
    );
    expect(crossRun.ok).toBe(false);
    if (crossRun.ok) return;
    expect(crossRun.errors).toEqual([notFoundB]);
    expect(crossRun.errors.join(" ")).not.toContain("P1");
    expect(crossRun.errors.join(" ")).not.toContain("P2");

    const crossSave = await saveCogoPoint(
      projectB.id,
      datasetB.id,
      { result, code: "C-01" },
      db,
      ADMIN_ID,
    );
    expect(crossSave.ok).toBe(false);
    if (crossSave.ok) return;
    expect(crossSave.errors).toEqual([notFoundB]);
    expect(crossSave.errors.join(" ")).not.toContain("C-01");
    expect(crossSave.errors.join(" ")).not.toContain("cogo:forward");
    // B's owner reads it back: nothing landed there. (pointCount
    // reads as ADMIN_ID, who is a member of nothing in B.)
    const listedB = await listPoints(projectB.id, datasetB.id, {}, db, FRESH_ID);
    expect(listedB.ok).toBe(true);
    if (!listedB.ok) return;
    expect(listedB.value).toHaveLength(0);
  });

  it("a result from dataset A passed to dataset B is rejected; a result computed in B saves into B only (AC-03)", async () => {
    const { project, dataset } = await seedCogo(db);
    const datasetB = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Dataset B",
      "field",
      TEST_CRS,
    );
    const resultA = await forwardResult(
      db,
      project.id,
      dataset.id,
      ADMIN_ID,
    );

    const crossSave = await saveCogoPoint(
      project.id,
      datasetB.id,
      { result: resultA, code: "C-01" },
      db,
      ADMIN_ID,
    );
    expect(crossSave.ok).toBe(false);
    if (crossSave.ok) return;
    expect(crossSave.errors).toEqual([
      `COGO result belongs to dataset ${dataset.id}, not ${datasetB.id}`,
    ]);
    expect(await pointCount(db, project.id, datasetB.id)).toBe(0);

    // A's points are never silently included in B's computation:
    // P1 does not resolve in B at all.
    const crossRun = await runCogo(
      project.id,
      datasetB.id,
      { function: "inverse", from: "P1", to: "P2" },
      db,
      ADMIN_ID,
    );
    expect(crossRun.ok).toBe(false);
    if (crossRun.ok) return;
    expect(crossRun.errors).toEqual([
      `point code "P1" not found in dataset ${datasetB.id}`,
    ]);

    // A result computed in B saves into B only; A is untouched.
    await makePoint(db, project.id, datasetB.id, "B1", {}, ADMIN_ID);
    const resultB = await runCogo(
      project.id,
      datasetB.id,
      { function: "forward", from: "B1", azimuth: 45, distance: 100 },
      db,
      ADMIN_ID,
    );
    expect(resultB.ok).toBe(true);
    if (!resultB.ok) return;
    const savedB = await saveCogoPoint(
      project.id,
      datasetB.id,
      { result: resultB.value, code: "C-B1" },
      db,
      ADMIN_ID,
    );
    expect(savedB.ok).toBe(true);
    expect(await pointCount(db, project.id, datasetB.id)).toBe(2);
    expect(await pointCount(db, project.id, dataset.id)).toBe(6);
  });
});

describe("archived dataset / project (AC-05)", () => {
  it("save into an archived dataset is rejected with the exact freeze error; the role gate still runs first; runs stay unaffected", async () => {
    const { project, dataset } = await seedCogo(db);
    const before = await datasetVersion(db, project.id, dataset.id);
    const result = await forwardResult(db, project.id, dataset.id, ADMIN_ID);
    await archiveDataset(project.id, dataset.id, db, ADMIN_ID);

    const intoArchived = await saveCogoPoint(
      project.id,
      dataset.id,
      { result, code: "C-01" },
      db,
      ADMIN_ID,
    );
    expect(intoArchived.ok).toBe(false);
    if (intoArchived.ok) return;
    expect(intoArchived.errors).toEqual([ARCHIVED_DATASET]);
    expect(await pointCount(db, project.id, dataset.id)).toBe(6);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);

    // A Field member hitting the archived dataset gets the role
    // denial, not the freeze error — the gate runs first.
    const field = await saveCogoPoint(
      project.id,
      dataset.id,
      { result, code: "C-01" },
      db,
      FIELD_ID,
    );
    expect(field.ok).toBe(false);
    if (field.ok) return;
    expect(field.errors).toEqual([SAVE_DENIED]);

    // A non-member gets the not-found error, not the freeze error.
    const outsider = await saveCogoPoint(
      project.id,
      dataset.id,
      { result, code: "C-01" },
      db,
      OUTSIDER_ID,
    );
    expect(outsider.ok).toBe(false);
    if (outsider.ok) return;
    expect(outsider.errors).toEqual([
      datasetNotFound(project.id, dataset.id),
    ]);

    // Runs are reads: still fine on the archived dataset, including
    // for Field (FR-12, §5.1 invariant 4).
    const run = await runCogo(
      project.id,
      dataset.id,
      { function: "inverse", from: "P1", to: "P2" },
      db,
      FIELD_ID,
    );
    expect(run.ok).toBe(true);
    if (!run.ok) return;
    expect(run.value.outputs).toMatchObject({ distance: 5 });
  });

  it("save after the project was archived is rejected with the exact FR-03 error and writes nothing; runs stay unaffected", async () => {
    const { project, dataset } = await seedCogo(db);
    const before = await datasetVersion(db, project.id, dataset.id);
    const result = await forwardResult(db, project.id, dataset.id, ADMIN_ID);
    await archiveProject(project.id, db, ADMIN_ID);

    const saved = await saveCogoPoint(
      project.id,
      dataset.id,
      { result, code: "C-01" },
      db,
      ADMIN_ID,
    );
    expect(saved.ok).toBe(false);
    if (saved.ok) return;
    expect(saved.errors).toEqual([ARCHIVED_PROJECT]);
    expect(await pointCount(db, project.id, dataset.id)).toBe(6);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);

    const run = await runCogo(
      project.id,
      dataset.id,
      { function: "inverse", from: "P1", to: "P2" },
      db,
      FIELD_ID,
    );
    expect(run.ok).toBe(true);
    if (!run.ok) return;
    expect(run.value.outputs).toMatchObject({ distance: 5 });
  });
});

describe("safe errors (AC-07)", () => {
  it("a non-member naming a real result and code learns nothing from the error", async () => {
    const { project, dataset } = await seedCogo(db);
    const notFound = datasetNotFound(project.id, dataset.id);
    const result = await forwardResult(db, project.id, dataset.id, ADMIN_ID);

    const outsiderSave = await saveCogoPoint(
      project.id,
      dataset.id,
      { result, code: "C-01" },
      db,
      OUTSIDER_ID,
    );
    expect(outsiderSave.ok).toBe(false);
    if (outsiderSave.ok) return;
    expect(outsiderSave.errors).toEqual([notFound]);
    const joinedSave = outsiderSave.errors.join(" ");
    expect(joinedSave).not.toContain("C-01");
    expect(joinedSave).not.toContain("derivedFrom");
    expect(joinedSave).not.toContain("cogo:forward");
    expect(joinedSave).not.toContain("P1");

    const outsiderRun = await runCogo(
      project.id,
      dataset.id,
      { function: "inverse", from: "P1", to: "P2" },
      db,
      OUTSIDER_ID,
    );
    expect(outsiderRun.ok).toBe(false);
    if (outsiderRun.ok) return;
    expect(outsiderRun.errors).toEqual([notFound]);
    const joinedRun = outsiderRun.errors.join(" ");
    expect(joinedRun).not.toContain("P1");
    expect(joinedRun).not.toContain("P2");
  });
});
