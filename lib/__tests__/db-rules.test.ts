/**
 * Dexie data-layer tests, part 2 — SURVEM-PS-01 P-03 (§7, §8).
 *
 * Covers the rule tests: the AC-05 scope gate, AC-06 archive behaviour,
 * the AC-08 version rule through the data layer, and D-04 name
 * uniqueness. Schema, project and isolation tests live in db.test.ts.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import {
  archiveDataset,
  createDataset,
  getDatasetById,
  listDatasets,
  unarchiveDataset,
  updateDataset,
} from "../datasets";
import { resolveDatasetScope } from "../dataset-scope";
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

describe("scope gate (AC-05)", () => {
  it("rejects a record without datasetId", async () => {
    expect((await resolveDatasetScope({}, db)).ok).toBe(false);
    expect((await resolveDatasetScope({ x: 1 }, db)).ok).toBe(false);
    expect((await resolveDatasetScope({ datasetId: " " }, db)).ok).toBe(
      false,
    );
  });

  it("rejects a datasetId that names no dataset", async () => {
    const result = await resolveDatasetScope({ datasetId: UNKNOWN_ID }, db);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/not found/);
    }
  });

  it("accepts a record scoped to an existing dataset", async () => {
    const project = await makeProject(db);
    const dataset = await makeDataset(db, project.id, "Dataset A");
    const result = await resolveDatasetScope({ datasetId: dataset.id }, db);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.datasetId).toBe(dataset.id);
    }
  });
});

describe("archiving a dataset (AC-06)", () => {
  it("keeps the data, hides it from the active selection, spares the others", async () => {
    const project = await makeProject(db);
    const a = await makeDataset(db, project.id, "Dataset A");
    const b = await makeDataset(db, project.id, "Dataset B", "design");
    const archived = await archiveDataset(project.id, a.id, db);
    expect(archived.ok).toBe(true);
    if (archived.ok) {
      expect(archived.value.status).toBe("archived");
      expect(archived.value.version).toBe(1);
      expect(archived.value.name).toBe("Dataset A");
    }
    // Still readable, data intact.
    const reread = await getDatasetById(project.id, a.id, db);
    expect(reread.ok).toBe(true);
    if (reread.ok) {
      expect(reread.value.name).toBe("Dataset A");
      expect(reread.value.version).toBe(1);
    }
    // Hidden from the default listing, visible with includeArchived.
    const activeOnly = await listDatasets(project.id, {}, db);
    if (!activeOnly.ok) {
      throw new Error("list failed");
    }
    expect(activeOnly.value.map((dataset) => dataset.id)).toEqual([b.id]);
    const all = await listDatasets(project.id, { includeArchived: true }, db);
    if (!all.ok) {
      throw new Error("list failed");
    }
    expect(all.value.map((dataset) => dataset.id)).toEqual([a.id, b.id]);
    // Unarchiving brings it back to the active selection.
    const restored = await unarchiveDataset(project.id, a.id, db);
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.value.status).toBe("active");
      expect(restored.value.version).toBe(1);
    }
  });
});

describe("version rule through the data layer (AC-08)", () => {
  it("starts at 1 and does not move on metadata-only edits", async () => {
    const project = await makeProject(db);
    const dataset = await makeDataset(db, project.id, "Dataset A");
    expect(dataset.version).toBe(1);
    const renamed = await updateDataset(
      project.id,
      dataset.id,
      { name: "Dataset A renamed" },
      db,
    );
    expect(renamed.ok).toBe(true);
    if (renamed.ok) {
      expect(renamed.value.version).toBe(1);
    }
  });

  it("bumps by exactly 1 per documented material change, and only then", async () => {
    const project = await makeProject(db);
    const dataset = await makeDataset(db, project.id, "Dataset A");
    const undocumented = await updateDataset(
      project.id,
      dataset.id,
      { dataChanged: true },
      db,
    );
    expect(undocumented.ok).toBe(false);
    const first = await updateDataset(
      project.id,
      dataset.id,
      { dataChanged: true, changeNote: "imported 120 points" },
      db,
    );
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.value.version).toBe(2);
    }
    const second = await updateDataset(
      project.id,
      dataset.id,
      { dataChanged: true, changeNote: "removed 3 bad points" },
      db,
    );
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.value.version).toBe(3);
    }
    const reread = await getDatasetById(project.id, dataset.id, db);
    if (!reread.ok) {
      throw new Error("read failed");
    }
    expect(reread.value.version).toBe(3);
  });

  it("preserves lineage fields across edits", async () => {
    const project = await makeProject(db);
    const created = await createDataset(
      {
        projectId: project.id,
        name: "Dataset A",
        type: "imported",
        ownerId: "user-1",
        source: { kind: "csv-import", reference: "points.csv" },
        sourceRecordId: "import-42",
        derivedFrom: "33333333-3333-4333-8333-333333333333",
      },
      db,
    );
    if (!created.ok) {
      throw new Error(`setup failed: ${created.errors.join("; ")}`);
    }
    const edited = await updateDataset(
      project.id,
      created.value.id,
      { name: "Dataset A renamed" },
      db,
    );
    expect(edited.ok).toBe(true);
    if (edited.ok) {
      expect(edited.value.sourceRecordId).toBe("import-42");
      expect(edited.value.derivedFrom).toBe(
        "33333333-3333-4333-8333-333333333333",
      );
    }
  });
});

describe("dataset name uniqueness (D-04)", () => {
  it("rejects an exact duplicate name in the same project", async () => {
    const project = await makeProject(db);
    await makeDataset(db, project.id, "Field Traverse A");
    const duplicate = await createDataset(
      {
        projectId: project.id,
        name: "Field Traverse A",
        type: "design",
        ownerId: "user-1",
        source: { kind: "design-file" },
      },
      db,
    );
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) {
      expect(duplicate.errors.join(" ")).toMatch(/already exists/);
    }
  });

  it("rejects duplicates differing only by case or whitespace", async () => {
    const project = await makeProject(db);
    await makeDataset(db, project.id, "Field Traverse A");
    const wrongCase = await createDataset(
      {
        projectId: project.id,
        name: "FIELD TRAVERSE A",
        type: "design",
        ownerId: "user-1",
        source: { kind: "design-file" },
      },
      db,
    );
    expect(wrongCase.ok).toBe(false);
    const padded = await createDataset(
      {
        projectId: project.id,
        name: "  field traverse a  ",
        type: "design",
        ownerId: "user-1",
        source: { kind: "design-file" },
      },
      db,
    );
    expect(padded.ok).toBe(false);
  });

  it("rejects renaming a dataset to a sibling's name", async () => {
    const project = await makeProject(db);
    const a = await makeDataset(db, project.id, "Dataset A");
    await makeDataset(db, project.id, "Dataset B", "design");
    const renamed = await updateDataset(
      project.id,
      a.id,
      { name: "dataset b" },
      db,
    );
    expect(renamed.ok).toBe(false);
  });

  it("allows the same name in a different project", async () => {
    const first = await makeProject(db, "Project One");
    const second = await makeProject(db, "Project Two");
    await makeDataset(db, first.id, "Field Traverse A");
    const sameName = await makeDataset(db, second.id, "Field Traverse A");
    expect(sameName).toBeDefined();
  });
});
