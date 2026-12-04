/**
 * Concurrent dataset-write tests — SURVEM-PS-01 P-08 fix for F-01.
 *
 * D-04 (dataset name unique within its project) used to be
 * check-then-write: two concurrent creates with names differing only
 * by case both passed the check before either wrote, and the project
 * ended with two rows of the same name. The check + add/put now run
 * in one Dexie readwrite transaction, so IndexedDB serializes the
 * overlapping writers and exactly one of them wins.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import { createDataset, listDatasets, updateDataset } from "../datasets";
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

describe("concurrent dataset writes (F-01, D-04)", () => {
  it("two concurrent creates with names differing only by case leave exactly one dataset", async () => {
    const { project } = await seedProject(db);
    const [first, second] = await Promise.all([
      createDataset(
        {
          projectId: project.id,
          name: "Race",
          type: "field",
          ownerId: ADMIN_ID,
          source: { kind: "manual" },
        },
        db,
        ADMIN_ID,
      ),
      createDataset(
        {
          projectId: project.id,
          name: "race",
          type: "design",
          ownerId: ADMIN_ID,
          source: { kind: "manual" },
        },
        db,
        ADMIN_ID,
      ),
    ]);
    const successes = [first, second].filter((r) => r.ok);
    const failures = [first, second].filter((r) => !r.ok);
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect(failures[0].errors.join(" ")).toMatch(/already exists/);
    const listed = await listDatasets(
      project.id,
      { includeArchived: true },
      db,
      ADMIN_ID,
    );
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(
        listed.value.filter((d) => d.name.toLowerCase() === "race"),
      ).toHaveLength(1);
    }
  });

  it("two concurrent renames to the same name leave exactly one dataset with that name", async () => {
    const { project } = await seedProject(db);
    const alpha = await makeDatasetAs(db, project.id, ADMIN_ID, "Alpha", "field");
    const beta = await makeDatasetAs(db, project.id, ADMIN_ID, "Beta", "design");
    const [first, second] = await Promise.all([
      updateDataset(project.id, alpha.id, { name: "Gamma" }, db, ADMIN_ID),
      updateDataset(project.id, beta.id, { name: "gamma" }, db, ADMIN_ID),
    ]);
    const successes = [first, second].filter((r) => r.ok);
    const failures = [first, second].filter((r) => !r.ok);
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect(failures[0].errors.join(" ")).toMatch(/already exists/);
    const listed = await listDatasets(
      project.id,
      { includeArchived: true },
      db,
      ADMIN_ID,
    );
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(
        listed.value.filter((d) => d.name.toLowerCase() === "gamma"),
      ).toHaveLength(1);
    }
  });
});
