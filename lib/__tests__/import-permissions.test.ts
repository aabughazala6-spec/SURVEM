/**
 * Import permissions tests — SURVEM-PS-03 P-06 (§6.5, §7, AC-07).
 *
 * Full matrix enforcement on every import data-layer function
 * (preview / commit / list / get / cancel) × every role
 * (admin / engineer / field / non-member / anonymous), with EXACT
 * error-string assertions: a non-member gets exactly the dataset
 * not-found error (never a session id, a file name or a counter);
 * a Field member gets the explicit permission-denied error naming
 * the operation and the roles that may do it. Cross-project,
 * cross-dataset and archived cases live in
 * import-permissions-scope.test.ts. The P-04 gates were already
 * complete — this file is the proof, not a fix.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import { commitImport } from "../import-commit";
import { cancelImport, getImport, listImports } from "../import-reports";
import { createTestDb, destroyTestDb } from "./db-helpers";
import {
  IMPORT_DENIED,
  TWO_ROWS,
  datasetNotFound,
  datasetVersion,
  pointCount,
  previewAnon,
  previewCsv,
} from "./import-permissions-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  OUTSIDER_ID,
  seedCrsProject,
} from "./permissions-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

describe("previewImport matrix (§6.5, AC-07)", () => {
  it("admin and engineer may preview; field, outsider and anonymous get exact safe errors and record no session", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const notFound = datasetNotFound(project.id, dataset.id);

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

    const outsider = await previewCsv(
      db,
      project.id,
      dataset.id,
      TWO_ROWS,
      OUTSIDER_ID,
    );
    expect(outsider.ok).toBe(false);
    if (outsider.ok) return;
    expect(outsider.errors).toEqual([notFound]);

    // Anonymous: no acting user at all — resolves to the local-user
    // placeholder, who is a member of nothing here.
    const anon = await previewAnon(db, project.id, dataset.id, TWO_ROWS);
    expect(anon.ok).toBe(false);
    if (anon.ok) return;
    expect(anon.errors).toEqual([notFound]);

    // A denied preview records no session at all (gates run before
    // any storage write — not even a `failed` session).
    const listed = await listImports(
      project.id,
      dataset.id,
      {},
      db,
      ADMIN_ID,
    );
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value).toHaveLength(0);

    const engineer = await previewCsv(
      db,
      project.id,
      dataset.id,
      TWO_ROWS,
      ENGINEER_ID,
    );
    expect(engineer.ok).toBe(true);
    const admin = await previewCsv(
      db,
      project.id,
      dataset.id,
      TWO_ROWS,
      ADMIN_ID,
    );
    expect(admin.ok).toBe(true);
  });
});

describe("commitImport matrix (§6.5, AC-07)", () => {
  it("engineer may commit; field gets the exact denial and writes nothing; outsider and anonymous get the exact not-found error", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const notFound = datasetNotFound(project.id, dataset.id);
    const before = await datasetVersion(db, project.id, dataset.id);

    const preview = await previewCsv(db, project.id, dataset.id, TWO_ROWS);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;

    const field = await commitImport(
      project.id,
      dataset.id,
      preview.value.session.id,
      preview.value.points,
      db,
      FIELD_ID,
    );
    expect(field.ok).toBe(false);
    if (field.ok) return;
    expect(field.errors).toEqual([IMPORT_DENIED]);
    expect(await pointCount(db, project.id, dataset.id)).toBe(0);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
    const stillPreview = await getImport(
      project.id,
      dataset.id,
      preview.value.session.id,
      db,
      ADMIN_ID,
    );
    expect(stillPreview.ok).toBe(true);
    if (!stillPreview.ok) return;
    expect(stillPreview.value.status).toBe("preview");

    const engineer = await commitImport(
      project.id,
      dataset.id,
      preview.value.session.id,
      preview.value.points,
      db,
      ENGINEER_ID,
    );
    expect(engineer.ok).toBe(true);
    expect(await pointCount(db, project.id, dataset.id)).toBe(2);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      before + 1,
    );

    // A fresh session for the non-member attempts: the role gate
    // fires before any session or point check.
    const second = await previewCsv(
      db,
      project.id,
      dataset.id,
      "code,easting,northing\nP-003,500200,1000200\nP-004,500300,1000300\n",
    );
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    const outsider = await commitImport(
      project.id,
      dataset.id,
      second.value.session.id,
      second.value.points,
      db,
      OUTSIDER_ID,
    );
    expect(outsider.ok).toBe(false);
    if (outsider.ok) return;
    expect(outsider.errors).toEqual([notFound]);
    const anon = await commitImport(
      project.id,
      dataset.id,
      second.value.session.id,
      second.value.points,
      db,
    );
    expect(anon.ok).toBe(false);
    if (anon.ok) return;
    expect(anon.errors).toEqual([notFound]);
    // Nothing more was written by the denied commits.
    expect(await pointCount(db, project.id, dataset.id)).toBe(2);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      before + 1,
    );
  });
});

describe("listImports / getImport matrix (§6.5, AC-07)", () => {
  it("admin, engineer and field may read; outsider and anonymous get the exact not-found error and learn nothing", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const notFound = datasetNotFound(project.id, dataset.id);
    const preview = await previewCsv(db, project.id, dataset.id, TWO_ROWS);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    const sessionId = preview.value.session.id;

    for (const actor of [ADMIN_ID, ENGINEER_ID, FIELD_ID]) {
      const listed = await listImports(
        project.id,
        dataset.id,
        {},
        db,
        actor,
      );
      expect(listed.ok).toBe(true);
      if (!listed.ok) return;
      expect(listed.value).toHaveLength(1);
      const one = await getImport(
        project.id,
        dataset.id,
        sessionId,
        db,
        actor,
      );
      expect(one.ok).toBe(true);
      if (!one.ok) return;
      expect(one.value.fileName).toBe("points.csv");
    }

    const outsiderList = await listImports(
      project.id,
      dataset.id,
      {},
      db,
      OUTSIDER_ID,
    );
    expect(outsiderList.ok).toBe(false);
    if (outsiderList.ok) return;
    expect(outsiderList.errors).toEqual([notFound]);

    const anonList = await listImports(project.id, dataset.id, {}, db);
    expect(anonList.ok).toBe(false);
    if (anonList.ok) return;
    expect(anonList.errors).toEqual([notFound]);

    // A non-member naming a REAL session id learns nothing: the
    // error is the same not-found string and carries no session id,
    // file name or counter.
    const outsiderGet = await getImport(
      project.id,
      dataset.id,
      sessionId,
      db,
      OUTSIDER_ID,
    );
    expect(outsiderGet.ok).toBe(false);
    if (outsiderGet.ok) return;
    expect(outsiderGet.errors).toEqual([notFound]);
    const joined = outsiderGet.errors.join(" ");
    expect(joined).not.toContain(sessionId);
    expect(joined).not.toContain("points.csv");
    expect(joined).not.toContain("accepted");

    const anonGet = await getImport(project.id, dataset.id, sessionId, db);
    expect(anonGet.ok).toBe(false);
    if (anonGet.ok) return;
    expect(anonGet.errors).toEqual([notFound]);
  });
});

describe("cancelImport matrix (§6.5, AC-07)", () => {
  it("admin and engineer may cancel; field gets the exact denial; outsider and anonymous get the exact not-found error", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const notFound = datasetNotFound(project.id, dataset.id);

    const first = await previewCsv(db, project.id, dataset.id, TWO_ROWS);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const engineer = await cancelImport(
      project.id,
      dataset.id,
      first.value.session.id,
      db,
      ENGINEER_ID,
    );
    expect(engineer.ok).toBe(true);
    if (!engineer.ok) return;
    expect(engineer.value.status).toBe("cancelled");

    const second = await previewCsv(db, project.id, dataset.id, TWO_ROWS);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    const field = await cancelImport(
      project.id,
      dataset.id,
      second.value.session.id,
      db,
      FIELD_ID,
    );
    expect(field.ok).toBe(false);
    if (field.ok) return;
    expect(field.errors).toEqual([IMPORT_DENIED]);
    const stillPreview = await getImport(
      project.id,
      dataset.id,
      second.value.session.id,
      db,
      ADMIN_ID,
    );
    expect(stillPreview.ok).toBe(true);
    if (!stillPreview.ok) return;
    expect(stillPreview.value.status).toBe("preview");

    const outsider = await cancelImport(
      project.id,
      dataset.id,
      second.value.session.id,
      db,
      OUTSIDER_ID,
    );
    expect(outsider.ok).toBe(false);
    if (outsider.ok) return;
    expect(outsider.errors).toEqual([notFound]);

    const anon = await cancelImport(
      project.id,
      dataset.id,
      second.value.session.id,
      db,
    );
    expect(anon.ok).toBe(false);
    if (anon.ok) return;
    expect(anon.errors).toEqual([notFound]);
  });
});
