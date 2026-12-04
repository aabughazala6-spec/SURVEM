/**
 * Dexie data-layer tests, part 1 — SURVEM-PS-01 P-03 (§7, §8).
 *
 * Covers the schema, project operations, AC-02 (independent datasets in
 * one project) and the AC-03 negative isolation tests. The rule tests
 * (AC-05, AC-06, AC-08, D-04) live in db-rules.test.ts.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import {
  createDataset,
  getDatasetById,
  listDatasets,
  updateDataset,
} from "../datasets";
import {
  archiveProject,
  createProject,
  getProjectById,
  listProjects,
  unarchiveProject,
  updateProject,
} from "../projects";
import {
  UNKNOWN_ID,
  createTestDb,
  destroyTestDb,
  makeDataset,
  makeProject,
} from "./db-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

describe("Dexie schema (P-03)", () => {
  it("declares indexes on status and createdAt for projects", () => {
    const names = db.projects.schema.indexes.map((index) => index.name);
    expect(db.projects.schema.primKey.name).toBe("id");
    expect(names).toContain("status");
    expect(names).toContain("createdAt");
  });

  it("declares indexes on projectId, status and the compound for datasets (v3: [projectId+status] removed, F-11)", () => {
    const names = db.datasets.schema.indexes.map((index) => index.name);
    expect(db.datasets.schema.primKey.name).toBe("id");
    expect(names).toContain("projectId");
    expect(names).toContain("status");
    expect(names).not.toContain("[projectId+status]");
    expect(names).toContain("[projectId+name]");
    expect(names).toContain("createdAt");
  });
});

describe("projects", () => {
  it("creates, lists and reads projects back", async () => {
    const first = await makeProject(db, "Project A");
    const second = await makeProject(db, "Project B");
    const listed = await listProjects(db);
    expect(listed.map((project) => project.id)).toEqual([
      first.id,
      second.id,
    ]);
    const read = await getProjectById(first.id, db);
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.value.name).toBe("Project A");
      expect(read.value.status).toBe("active");
    }
  });

  it("rejects a project with a missing name through the data layer", async () => {
    const result = await createProject(
      { name: "   ", createdBy: "user-1" },
      db,
    );
    expect(result.ok).toBe(false);
  });

  it("returns a clear error for a missing project (FR-10)", async () => {
    const result = await getProjectById(UNKNOWN_ID, db);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/not found/);
    }
  });

  it("returns a clear error for a malformed id", async () => {
    expect((await getProjectById("not-a-uuid", db)).ok).toBe(false);
  });

  it("edits name and description of an active project", async () => {
    const project = await makeProject(db);
    const updated = await updateProject(
      project.id,
      { name: "Renamed", description: "new description" },
      db,
    );
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.value.name).toBe("Renamed");
      expect(updated.value.updatedAt).toBeGreaterThanOrEqual(
        project.createdAt,
      );
    }
  });

  it("blocks edits on an archived project until it is unarchived (FR-03)", async () => {
    const project = await makeProject(db);
    expect((await archiveProject(project.id, db)).ok).toBe(true);
    const blocked = await updateProject(
      project.id,
      { name: "Should fail" },
      db,
    );
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.errors.join(" ")).toMatch(/archived/);
    }
    expect((await unarchiveProject(project.id, db)).ok).toBe(true);
    const allowed = await updateProject(
      project.id,
      { name: "Renamed after unarchive" },
      db,
    );
    expect(allowed.ok).toBe(true);
  });

  it("archive and unarchive are idempotent", async () => {
    const project = await makeProject(db);
    expect((await archiveProject(project.id, db)).ok).toBe(true);
    expect((await archiveProject(project.id, db)).ok).toBe(true);
    expect((await unarchiveProject(project.id, db)).ok).toBe(true);
    expect((await unarchiveProject(project.id, db)).ok).toBe(true);
  });
});

describe("datasets in one project (AC-02)", () => {
  it("holds several independent datasets, each editable on its own", async () => {
    const project = await makeProject(db);
    const a = await makeDataset(db, project.id, "Field Traverse A", "field");
    const b = await makeDataset(db, project.id, "Design Grid", "design");
    const c = await makeDataset(db, project.id, "As-Built Check", "as-built");
    const listed = await listDatasets(project.id, {}, db);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.value.map((dataset) => dataset.id)).toEqual([
        a.id,
        b.id,
        c.id,
      ]);
    }
    const renamed = await updateDataset(
      project.id,
      b.id,
      { name: "Design Grid v2" },
      db,
    );
    expect(renamed.ok).toBe(true);
    const rereadA = await getDatasetById(project.id, a.id, db);
    const rereadC = await getDatasetById(project.id, c.id, db);
    if (rereadA.ok && rereadC.ok) {
      expect(rereadA.value.name).toBe("Field Traverse A");
      expect(rereadC.value.name).toBe("As-Built Check");
    } else {
      throw new Error("setup read failed");
    }
  });

  it("returns an empty list for a project with no datasets (FR-10)", async () => {
    const project = await makeProject(db);
    const listed = await listDatasets(project.id, {}, db);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.value).toEqual([]);
    }
  });

  it("returns a clear error when listing datasets of a missing project", async () => {
    const listed = await listDatasets(UNKNOWN_ID, {}, db);
    expect(listed.ok).toBe(false);
  });

  it("rejects creating a dataset under a missing project", async () => {
    const result = await createDataset(
      {
        projectId: UNKNOWN_ID,
        name: "Orphan",
        type: "field",
        ownerId: "user-1",
        source: { kind: "total-station" },
      },
      db,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/parent project .* not found/);
    }
  });
});

describe("dataset isolation (AC-03)", () => {
  it("an operation on A leaves B byte-identical", async () => {
    const project = await makeProject(db);
    const a = await makeDataset(db, project.id, "Dataset A");
    const b = await makeDataset(db, project.id, "Dataset B", "design");
    const beforeB = await getDatasetById(project.id, b.id, db);
    if (!beforeB.ok) {
      throw new Error("setup read failed");
    }
    const edited = await updateDataset(
      project.id,
      a.id,
      {
        name: "Dataset A renamed",
        dataChanged: true,
        changeNote: "imported 120 points",
      },
      db,
    );
    expect(edited.ok).toBe(true);
    if (edited.ok) {
      expect(edited.value.version).toBe(2);
    }
    const afterB = await getDatasetById(project.id, b.id, db);
    expect(afterB.ok).toBe(true);
    if (afterB.ok) {
      expect(afterB.value).toEqual(beforeB.value);
    }
  });

  it("a scoped read with the wrong project fails like a missing record", async () => {
    const project = await makeProject(db);
    const other = await makeProject(db, "Other Project");
    const dataset = await makeDataset(db, project.id, "Dataset A");
    const wrongScope = await getDatasetById(other.id, dataset.id, db);
    expect(wrongScope.ok).toBe(false);
    if (!wrongScope.ok) {
      expect(wrongScope.errors.join(" ")).toMatch(/not found in project/);
    }
    // The dataset itself is untouched in its own project.
    const rightScope = await getDatasetById(project.id, dataset.id, db);
    expect(rightScope.ok).toBe(true);
  });

  it("a scoped write with the wrong project fails and changes nothing", async () => {
    const project = await makeProject(db);
    const other = await makeProject(db, "Other Project");
    const dataset = await makeDataset(db, project.id, "Dataset A");
    const wrongScope = await updateDataset(
      other.id,
      dataset.id,
      { name: "Hijacked" },
      db,
    );
    expect(wrongScope.ok).toBe(false);
    const reread = await getDatasetById(project.id, dataset.id, db);
    if (!reread.ok) {
      throw new Error("setup read failed");
    }
    expect(reread.value.name).toBe("Dataset A");
    expect(reread.value.version).toBe(1);
  });

  it("listing datasets of one project never includes another project's", async () => {
    const first = await makeProject(db, "Project One");
    const second = await makeProject(db, "Project Two");
    await makeDataset(db, first.id, "Only in One");
    await makeDataset(db, second.id, "Only in Two");
    const listed = await listDatasets(first.id, {}, db);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.value.map((dataset) => dataset.name)).toEqual([
        "Only in One",
      ]);
    }
  });
});
