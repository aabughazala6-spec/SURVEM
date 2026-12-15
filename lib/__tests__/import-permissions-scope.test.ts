/**
 * Import permissions — scope & freeze tests — SURVEM-PS-03 P-06
 * (§6.5, §7, AC-03, AC-06, AC-07).
 *
 * Companion to import-permissions.test.ts (the function × role
 * matrix): cross-project and cross-dataset isolation, and the
 * archived dataset/project cases — import is rejected with the
 * exact freeze error while reads stay unaffected and cancel still
 * works (cancel is cleanup, not a data change). Same exact-error
 * discipline as the matrix file: a non-member gets exactly the
 * dataset not-found error and learns nothing.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import { archiveDataset } from "../datasets";
import { commitImport } from "../import-commit";
import { cancelImport, getImport, listImports } from "../import-reports";
import { createTestDb, destroyTestDb, TEST_CRS } from "./db-helpers";
import {
  ARCHIVED_DATASET,
  ARCHIVED_PROJECT,
  IMPORT_DENIED,
  TWO_ROWS,
  datasetNotFound,
  datasetVersion,
  pointCount,
  previewCsv,
} from "./import-permissions-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  FRESH_ID,
  OUTSIDER_ID,
  makeDatasetAs,
  makeProjectAs,
  seedCrsProject,
} from "./permissions-helpers";
import { archiveProject } from "../projects";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

describe("cross-project / cross-dataset (AC-03, AC-07)", () => {
  it("a member of project A calling into project B gets the exact not-found error naming B, and learns nothing about A's session", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const preview = await previewCsv(db, project.id, dataset.id, TWO_ROWS);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;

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

    const crossPreview = await previewCsv(
      db,
      projectB.id,
      datasetB.id,
      TWO_ROWS,
      ENGINEER_ID,
    );
    expect(crossPreview.ok).toBe(false);
    if (crossPreview.ok) return;
    expect(crossPreview.errors).toEqual([notFoundB]);

    // Naming A's REAL session id inside B's scope still answers
    // with B's not-found error — the session id is never reached.
    const crossGet = await getImport(
      projectB.id,
      datasetB.id,
      preview.value.session.id,
      db,
      ADMIN_ID,
    );
    expect(crossGet.ok).toBe(false);
    if (crossGet.ok) return;
    expect(crossGet.errors).toEqual([notFoundB]);
    const joined = crossGet.errors.join(" ");
    expect(joined).not.toContain(preview.value.session.id);
    expect(joined).not.toContain("points.csv");
  });

  it("a session from dataset A passed to dataset B is rejected; B's list stays empty (AC-03)", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const datasetB = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Dataset B",
      "field",
      TEST_CRS,
    );
    const preview = await previewCsv(db, project.id, dataset.id, TWO_ROWS);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;

    const crossCommit = await commitImport(
      project.id,
      datasetB.id,
      preview.value.session.id,
      preview.value.points,
      db,
      ADMIN_ID,
    );
    expect(crossCommit.ok).toBe(false);
    if (crossCommit.ok) return;
    expect(crossCommit.errors).toEqual([
      `import session ${preview.value.session.id} not found in dataset ${datasetB.id}`,
    ]);
    expect(await pointCount(db, project.id, datasetB.id)).toBe(0);

    const crossGet = await getImport(
      project.id,
      datasetB.id,
      preview.value.session.id,
      db,
      ADMIN_ID,
    );
    expect(crossGet.ok).toBe(false);
    if (crossGet.ok) return;
    expect(crossGet.errors).toEqual([
      `import session ${preview.value.session.id} not found in dataset ${datasetB.id}`,
    ]);

    // A's sessions never appear in B's list.
    const listedB = await listImports(
      project.id,
      datasetB.id,
      {},
      db,
      ADMIN_ID,
    );
    expect(listedB.ok).toBe(true);
    if (!listedB.ok) return;
    expect(listedB.value).toHaveLength(0);
  });
});

describe("archived dataset / project (AC-06)", () => {
  it("import is rejected with the exact freeze error; the role gate still runs first", async () => {
    const { project, dataset } = await seedCrsProject(db);
    await archiveDataset(project.id, dataset.id, db, ADMIN_ID);

    const intoArchived = await previewCsv(
      db,
      project.id,
      dataset.id,
      TWO_ROWS,
      ADMIN_ID,
    );
    expect(intoArchived.ok).toBe(false);
    if (intoArchived.ok) return;
    expect(intoArchived.errors).toEqual([ARCHIVED_DATASET]);

    // A Field member hitting the archived dataset gets the role
    // denial, not the freeze error — the gate runs first.
    const field = await previewCsv(
      db,
      project.id,
      dataset.id,
      TWO_ROWS,
      FIELD_ID,
    );
    expect(field.ok).toBe(false);
    if (field.ok) return;
    expect(field.errors).toEqual([IMPORT_DENIED]);

    // A non-member gets the not-found error, not the freeze error.
    const outsider = await previewCsv(
      db,
      project.id,
      dataset.id,
      TWO_ROWS,
      OUTSIDER_ID,
    );
    expect(outsider.ok).toBe(false);
    if (outsider.ok) return;
    expect(outsider.errors).toEqual([
      datasetNotFound(project.id, dataset.id),
    ]);
  });

  it("commit after the project was archived is rejected with the exact FR-03 error and writes nothing", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const before = await datasetVersion(db, project.id, dataset.id);
    const preview = await previewCsv(db, project.id, dataset.id, TWO_ROWS);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    await archiveProject(project.id, db, ADMIN_ID);
    const committed = await commitImport(
      project.id,
      dataset.id,
      preview.value.session.id,
      preview.value.points,
      db,
      ADMIN_ID,
    );
    expect(committed.ok).toBe(false);
    if (committed.ok) return;
    expect(committed.errors).toEqual([ARCHIVED_PROJECT]);
    expect(await pointCount(db, project.id, dataset.id)).toBe(0);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
  });

  it("reads stay unaffected on an archived dataset and an archived project — including for Field", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const preview = await previewCsv(db, project.id, dataset.id, TWO_ROWS);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    await archiveDataset(project.id, dataset.id, db, ADMIN_ID);

    const listed = await listImports(
      project.id,
      dataset.id,
      {},
      db,
      FIELD_ID,
    );
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value).toHaveLength(1);
    const one = await getImport(
      project.id,
      dataset.id,
      preview.value.session.id,
      db,
      FIELD_ID,
    );
    expect(one.ok).toBe(true);
    if (!one.ok) return;
    expect(one.value.status).toBe("preview");

    const second = await seedCrsProject(db, "Second project");
    const secondPreview = await previewCsv(
      db,
      second.project.id,
      second.dataset.id,
      TWO_ROWS,
    );
    expect(secondPreview.ok).toBe(true);
    if (!secondPreview.ok) return;
    await archiveProject(second.project.id, db, ADMIN_ID);
    const listedAfter = await listImports(
      second.project.id,
      second.dataset.id,
      {},
      db,
      FIELD_ID,
    );
    expect(listedAfter.ok).toBe(true);
    if (!listedAfter.ok) return;
    expect(listedAfter.value).toHaveLength(1);
  });

  it("cancel still works after the dataset or the project is archived — it is cleanup, not a data change", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const preview = await previewCsv(db, project.id, dataset.id, TWO_ROWS);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    await archiveDataset(project.id, dataset.id, db, ADMIN_ID);
    const cancelled = await cancelImport(
      project.id,
      dataset.id,
      preview.value.session.id,
      db,
      ADMIN_ID,
    );
    expect(cancelled.ok).toBe(true);
    if (!cancelled.ok) return;
    expect(cancelled.value.status).toBe("cancelled");

    const second = await seedCrsProject(db, "Second project");
    const secondPreview = await previewCsv(
      db,
      second.project.id,
      second.dataset.id,
      TWO_ROWS,
    );
    expect(secondPreview.ok).toBe(true);
    if (!secondPreview.ok) return;
    await archiveProject(second.project.id, db, ADMIN_ID);
    const cancelledAfter = await cancelImport(
      second.project.id,
      second.dataset.id,
      secondPreview.value.session.id,
      db,
      ADMIN_ID,
    );
    expect(cancelledAfter.ok).toBe(true);
    if (!cancelledAfter.ok) return;
    expect(cancelledAfter.value.status).toBe("cancelled");
  });
});
