/**
 * Archived-project freeze tests — SURVEM-PS-01 P-08 fix for F-03
 * (owner decision 2026-12-04).
 *
 * Archiving a project freezes ALL dataset writes inside it: create,
 * update, archive and unarchive of a dataset must fail with a clear
 * error until the project is unarchived. Reads are unaffected —
 * archived data stays readable (AC-06).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import {
  archiveDataset,
  createDataset,
  listDatasets,
  unarchiveDataset,
  updateDataset,
} from "../datasets";
import {
  archiveProject,
  unarchiveProject,
} from "../projects";
import {
  ADMIN_ID,
  createTestDb,
  destroyTestDb,
  makeDatasetAs,
  seedProject,
} from "./permissions-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

describe("archived project freezes dataset writes (F-03)", () => {
  it("dataset create inside an archived project fails", async () => {
    const { project } = await seedProject(db);
    expect((await archiveProject(project.id, db, ADMIN_ID)).ok).toBe(true);
    const result = await createDataset(
      {
        projectId: project.id,
        name: "Too Late",
        type: "field",
        ownerId: ADMIN_ID,
        source: { kind: "manual" },
      },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/project is archived/);
    }
  });

  it("dataset update inside an archived project fails", async () => {
    const { project, dataset } = await seedProject(db);
    expect((await archiveProject(project.id, db, ADMIN_ID)).ok).toBe(true);
    const result = await updateDataset(
      project.id,
      dataset.id,
      { name: "Renamed" },
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/project is archived/);
    }
  });

  it("dataset archive and unarchive inside an archived project fail", async () => {
    const { project, dataset } = await seedProject(db);
    expect((await archiveProject(project.id, db, ADMIN_ID)).ok).toBe(true);
    const archived = await archiveDataset(project.id, dataset.id, db, ADMIN_ID);
    expect(archived.ok).toBe(false);
    if (!archived.ok) {
      expect(archived.errors.join(" ")).toMatch(/project is archived/);
    }
    const unarchived = await unarchiveDataset(
      project.id,
      dataset.id,
      db,
      ADMIN_ID,
    );
    expect(unarchived.ok).toBe(false);
    if (!unarchived.ok) {
      expect(unarchived.errors.join(" ")).toMatch(/project is archived/);
    }
  });

  it("archiving an already-archived dataset inside an archived project still fails", async () => {
    const { project } = await seedProject(db);
    const dataset = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Soon Frozen",
      "field",
    );
    expect(
      (await archiveDataset(project.id, dataset.id, db, ADMIN_ID)).ok,
    ).toBe(true);
    expect((await archiveProject(project.id, db, ADMIN_ID)).ok).toBe(true);
    const again = await archiveDataset(project.id, dataset.id, db, ADMIN_ID);
    expect(again.ok).toBe(false);
    if (!again.ok) {
      expect(again.errors.join(" ")).toMatch(/project is archived/);
    }
  });

  it("reads still work in an archived project, and unarchiving thaws writes", async () => {
    const { project, dataset } = await seedProject(db);
    expect((await archiveProject(project.id, db, ADMIN_ID)).ok).toBe(true);
    const listed = await listDatasets(
      project.id,
      { includeArchived: true },
      db,
      ADMIN_ID,
    );
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.value.map((d) => d.id)).toContain(dataset.id);
    }
    expect((await unarchiveProject(project.id, db, ADMIN_ID)).ok).toBe(true);
    const created = await createDataset(
      {
        projectId: project.id,
        name: "After Thaw",
        type: "design",
        ownerId: ADMIN_ID,
        source: { kind: "manual" },
      },
      db,
      ADMIN_ID,
    );
    expect(created.ok).toBe(true);
  });
});
