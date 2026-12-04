/**
 * AC-07 tests — SURVEM-PS-01 P-06 (§8).
 *
 * A user without membership in a project can neither read nor modify
 * it, nor learn its details from error messages. The tests assert
 * error EQUIVALENCE: a non-member asking for a real project or dataset
 * gets an error of exactly the same shape as asking for a record that
 * does not exist — same template, single element, no names, no
 * descriptions, no member lists. The only difference is the id the
 * caller itself supplied.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import {
  archiveDataset,
  createDataset,
  getDatasetById,
  listDatasets,
  updateDataset,
} from "../datasets";
import { resolveDatasetScope } from "../dataset-scope";
import { listMembers } from "../memberships";
import {
  archiveProject,
  getProjectById,
  listProjects,
  updateProject,
} from "../projects";
import {
  ADMIN_ID,
  ENGINEER_ID,
  OUTSIDER_ID,
  UNKNOWN_ID,
  createTestDb,
  destroyTestDb,
  seedProject,
} from "./permissions-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

const PROJECT_NOT_FOUND = /^project [0-9a-f-]+ not found$/i;
const DATASET_NOT_FOUND =
  /^dataset [0-9a-f-]+ not found in project [0-9a-f-]+$/i;

describe("AC-07: non-member reads", () => {
  it("reading a project fails exactly like reading a missing project", async () => {
    const { project } = await seedProject(db);
    const missing = await getProjectById(UNKNOWN_ID, db, OUTSIDER_ID);
    const denied = await getProjectById(project.id, db, OUTSIDER_ID);
    expect(missing.ok).toBe(false);
    expect(denied.ok).toBe(false);
    if (!missing.ok && !denied.ok) {
      expect(missing.errors).toHaveLength(1);
      expect(denied.errors).toHaveLength(1);
      expect(missing.errors[0]).toMatch(PROJECT_NOT_FOUND);
      expect(denied.errors[0]).toMatch(PROJECT_NOT_FOUND);
      // No project detail leaks through the error.
      expect(denied.errors.join(" ")).not.toContain(project.name);
      expect(denied.errors.join(" ")).not.toContain("Cairo");
      expect(denied.errors.join(" ")).not.toContain("test project");
    }
  });

  it("reading a dataset fails exactly like reading a missing dataset", async () => {
    const { project, dataset } = await seedProject(db);
    const missing = await getDatasetById(project.id, UNKNOWN_ID, db, ADMIN_ID);
    const denied = await getDatasetById(
      project.id,
      dataset.id,
      db,
      OUTSIDER_ID,
    );
    expect(missing.ok).toBe(false);
    expect(denied.ok).toBe(false);
    if (!missing.ok && !denied.ok) {
      expect(missing.errors).toHaveLength(1);
      expect(denied.errors).toHaveLength(1);
      expect(missing.errors[0]).toMatch(DATASET_NOT_FOUND);
      expect(denied.errors[0]).toMatch(DATASET_NOT_FOUND);
      expect(denied.errors.join(" ")).not.toContain(dataset.name);
    }
  });

  it("listing datasets fails exactly like listing a missing project", async () => {
    const { project } = await seedProject(db);
    const missing = await listDatasets(UNKNOWN_ID, {}, db, OUTSIDER_ID);
    const denied = await listDatasets(project.id, {}, db, OUTSIDER_ID);
    expect(missing.ok).toBe(false);
    expect(denied.ok).toBe(false);
    if (!missing.ok && !denied.ok) {
      expect(missing.errors[0]).toMatch(PROJECT_NOT_FOUND);
      expect(denied.errors[0]).toMatch(PROJECT_NOT_FOUND);
    }
  });

  it("an archived project is indistinguishable from a missing one", async () => {
    const { project } = await seedProject(db);
    expect((await archiveProject(project.id, db, ADMIN_ID)).ok).toBe(true);
    const denied = await getProjectById(project.id, db, OUTSIDER_ID);
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.errors[0]).toMatch(PROJECT_NOT_FOUND);
      expect(denied.errors.join(" ")).not.toContain("archived");
    }
  });

  it("a non-member sees no projects at all in listProjects", async () => {
    await seedProject(db, "Project A");
    await seedProject(db, "Project B");
    expect(await listProjects(db, OUTSIDER_ID)).toEqual([]);
    // Members still see their own projects only.
    expect(await listProjects(db, ENGINEER_ID)).toHaveLength(2);
  });
});

describe("AC-07: non-member writes", () => {
  it("project writes fail exactly like writes to a missing project", async () => {
    const { project } = await seedProject(db);
    const updateMissing = await updateProject(
      UNKNOWN_ID,
      { name: "X" },
      db,
      OUTSIDER_ID,
    );
    const updateDenied = await updateProject(
      project.id,
      { name: "X" },
      db,
      OUTSIDER_ID,
    );
    expect(updateMissing.ok).toBe(false);
    expect(updateDenied.ok).toBe(false);
    if (!updateMissing.ok && !updateDenied.ok) {
      expect(updateMissing.errors[0]).toMatch(PROJECT_NOT_FOUND);
      expect(updateDenied.errors[0]).toMatch(PROJECT_NOT_FOUND);
    }
    const archiveDenied = await archiveProject(project.id, db, OUTSIDER_ID);
    expect(archiveDenied.ok).toBe(false);
    if (!archiveDenied.ok) {
      expect(archiveDenied.errors[0]).toMatch(PROJECT_NOT_FOUND);
    }
    // Nothing changed.
    const reread = await getProjectById(project.id, db, ADMIN_ID);
    if (!reread.ok) {
      throw new Error("setup read failed");
    }
    expect(reread.value.name).toBe("Cairo Metro Line 4");
    expect(reread.value.status).toBe("active");
  });

  it("dataset writes fail without leaking details", async () => {
    const { project, dataset } = await seedProject(db);
    const createDenied = await createDataset(
      {
        projectId: project.id,
        name: "Sneaky",
        type: "field",
        ownerId: OUTSIDER_ID,
        source: { kind: "total-station" },
      },
      db,
      OUTSIDER_ID,
    );
    expect(createDenied.ok).toBe(false);
    if (!createDenied.ok) {
      expect(createDenied.errors.join(" ")).toMatch(
        /parent project .* not found/,
      );
      expect(createDenied.errors.join(" ")).not.toContain(project.name);
    }
    const updateDenied = await updateDataset(
      project.id,
      dataset.id,
      { name: "Hijacked" },
      db,
      OUTSIDER_ID,
    );
    expect(updateDenied.ok).toBe(false);
    if (!updateDenied.ok) {
      expect(updateDenied.errors[0]).toMatch(DATASET_NOT_FOUND);
    }
    const archiveDenied = await archiveDataset(
      project.id,
      dataset.id,
      db,
      OUTSIDER_ID,
    );
    expect(archiveDenied.ok).toBe(false);
    if (!archiveDenied.ok) {
      expect(archiveDenied.errors[0]).toMatch(DATASET_NOT_FOUND);
    }
    // Nothing changed.
    const reread = await getDatasetById(project.id, dataset.id, db, ADMIN_ID);
    if (!reread.ok) {
      throw new Error("setup read failed");
    }
    expect(reread.value.name).toBe("Dataset A");
    expect(reread.value.status).toBe("draft");
  });

  it("the scope gate rejects a non-member exactly like a missing dataset", async () => {
    const { dataset } = await seedProject(db);
    const missing = await resolveDatasetScope(
      { datasetId: UNKNOWN_ID },
      db,
      OUTSIDER_ID,
    );
    const denied = await resolveDatasetScope(
      { datasetId: dataset.id },
      db,
      OUTSIDER_ID,
    );
    expect(missing.ok).toBe(false);
    expect(denied.ok).toBe(false);
    if (!missing.ok && !denied.ok) {
      expect(missing.errors.join(" ")).toMatch(
        /not found — cannot attach a record/,
      );
      expect(denied.errors.join(" ")).toMatch(
        /not found — cannot attach a record/,
      );
      expect(denied.errors.join(" ")).not.toContain(dataset.name);
    }
  });

  it("a non-member cannot list members either", async () => {
    const { project } = await seedProject(db);
    const denied = await listMembers(project.id, db, OUTSIDER_ID);
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.errors[0]).toMatch(PROJECT_NOT_FOUND);
      expect(denied.errors.join(" ")).not.toContain(ADMIN_ID);
      expect(denied.errors.join(" ")).not.toContain(ENGINEER_ID);
    }
  });

  it("a wrong-project dataset read still fails like a missing record (AC-03 under P-06)", async () => {
    const first = await seedProject(db, "Project A");
    const second = await seedProject(db, "Project B");
    // ADMIN_ID is admin of both, so membership passes; the scope
    // check is what fails — exactly like a missing dataset.
    const wrongScope = await getDatasetById(
      second.project.id,
      first.dataset.id,
      db,
      ADMIN_ID,
    );
    expect(wrongScope.ok).toBe(false);
    if (!wrongScope.ok) {
      expect(wrongScope.errors[0]).toMatch(DATASET_NOT_FOUND);
    }
  });
});
