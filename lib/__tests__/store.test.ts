/**
 * Zustand store tests — SURVEM-PS-01 P-04 (§7, §8).
 *
 * Covers: initial state, loading, project/dataset selection, the AC-04
 * full-context switch (including the reload case), the §8 failure cases
 * (switch to a dataset archived mid-session, cross-project selection,
 * selection with no active project, unknown project), and
 * refresh-after-archive (AC-06).
 *
 * fake-indexeddb must be the FIRST import: Dexie captures the IndexedDB
 * globals when its module loads, so the fake must be installed before
 * anything that transitively imports Dexie (see db-helpers.ts).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { archiveDataset } from "../datasets";
import { SurvemDb } from "../db";
import {
  createMemoryStorage,
  createSurvemStore,
  selectActiveDataset,
  selectActiveProject,
  type SurvemStore,
} from "../store";
import {
  UNKNOWN_ID,
  createTestDb,
  destroyTestDb,
  makeDataset,
  makeProject,
} from "./db-helpers";

describe("SurvemStore (P-04)", () => {
  let testDb: SurvemDb;
  let storage: ReturnType<typeof createMemoryStorage>;
  let store: SurvemStore;

  beforeEach(() => {
    testDb = createTestDb();
    storage = createMemoryStorage();
    store = createSurvemStore(testDb, storage);
  });

  afterEach(async () => {
    await destroyTestDb(testDb);
  });

  async function makeProjectWithDatasets(db: SurvemDb, name: string) {
    const project = await makeProject(db, name);
    const first = await makeDataset(db, project.id, `${name} field`, "field");
    const second = await makeDataset(
      db,
      project.id,
      `${name} design`,
      "design",
    );
    return { project, first, second };
  }

  it("starts empty", () => {
    const s = store.getState();
    expect(s.projects).toEqual([]);
    expect(s.activeProjectId).toBeNull();
    expect(s.datasets).toEqual([]);
    expect(s.activeDatasetId).toBeNull();
    expect(s.loading).toBe(false);
    expect(s.error).toBeNull();
    expect(selectActiveProject(s)).toBeNull();
    expect(selectActiveDataset(s)).toBeNull();
  });

  it("loadProjects loads the projects", async () => {
    await makeProject(testDb, "Alpha");
    await makeProject(testDb, "Beta");
    await store.getState().loadProjects();
    expect(store.getState().projects.map((p) => p.name)).toEqual([
      "Alpha",
      "Beta",
    ]);
    expect(store.getState().loading).toBe(false);
  });

  it("selectProject sets the project, loads its datasets and clears the active dataset", async () => {
    const a = await makeProjectWithDatasets(testDb, "A");
    const b = await makeProjectWithDatasets(testDb, "B");
    await store.getState().loadProjects();
    await store.getState().selectProject(a.project.id);
    await store.getState().selectDataset(a.first.id);
    expect(store.getState().activeDatasetId).toBe(a.first.id);

    await store.getState().selectProject(b.project.id);
    const s = store.getState();
    expect(s.activeProjectId).toBe(b.project.id);
    expect(s.activeDatasetId).toBeNull();
    expect(s.datasets.map((d) => d.id)).toEqual([b.first.id, b.second.id]);
    expect(selectActiveProject(s)?.id).toBe(b.project.id);
    expect(selectActiveDataset(s)).toBeNull();
  });

  it("switching datasets replaces the active context completely (AC-04)", async () => {
    const a = await makeProjectWithDatasets(testDb, "A");
    await store.getState().loadProjects();
    await store.getState().selectProject(a.project.id);
    await store.getState().selectDataset(a.first.id);
    await store.getState().selectDataset(a.second.id);

    const s = store.getState();
    expect(s.activeDatasetId).toBe(a.second.id);
    const active = selectActiveDataset(s);
    expect(active?.id).toBe(a.second.id);
    expect(active?.name).toBe(a.second.name);
    expect(active?.version).toBe(a.second.version);
    // Nothing of the previous dataset survives in the active context.
    expect(active?.id).not.toBe(a.first.id);
    expect(active?.name).not.toBe(a.first.name);
    // The project context is untouched by a dataset switch.
    expect(s.activeProjectId).toBe(a.project.id);
    expect(s.datasets).toHaveLength(2);
  });

  it("reload restores the same context from the persisted ids (AC-04)", async () => {
    const a = await makeProjectWithDatasets(testDb, "A");
    await store.getState().loadProjects();
    await store.getState().selectProject(a.project.id);
    await store.getState().selectDataset(a.second.id);

    // Simulate a reload: a fresh store reading the same storage.
    const reloaded = createSurvemStore(testDb, storage);
    expect(reloaded.getState().activeProjectId).toBe(a.project.id);
    expect(reloaded.getState().activeDatasetId).toBe(a.second.id);

    await reloaded.getState().restore();
    const s = reloaded.getState();
    expect(selectActiveProject(s)?.id).toBe(a.project.id);
    expect(selectActiveDataset(s)?.id).toBe(a.second.id);
    expect(s.datasets.map((d) => d.id)).toEqual([a.first.id, a.second.id]);
    expect(s.error).toBeNull();
  });

  it("switching to an archived dataset opens it read-only (PS-06 P-07 m7)", async () => {
    const a = await makeProjectWithDatasets(testDb, "A");
    await store.getState().loadProjects();
    await store.getState().selectProject(a.project.id);
    await store.getState().selectDataset(a.first.id);

    const archived = await archiveDataset(a.project.id, a.second.id, testDb);
    expect(archived.ok).toBe(true);

    // Selection is a read: the archived dataset opens (QA
    // evaluation / saved-run reading, §3.2); writes stay frozen
    // by the workspace disabled state + data-layer guards.
    await store.getState().selectDataset(a.second.id);
    const s = store.getState();
    expect(s.error).toBeNull();
    expect(s.activeDatasetId).toBe(a.second.id);
    expect(selectActiveDataset(s)?.status).toBe("archived");
  });

  it("refresh after archiving the active dataset keeps it open (m7)", async () => {
    const a = await makeProjectWithDatasets(testDb, "A");
    await store.getState().loadProjects();
    await store.getState().selectProject(a.project.id);
    await store.getState().selectDataset(a.first.id);

    await archiveDataset(a.project.id, a.first.id, testDb);
    await store.getState().refreshDatasets();
    const s = store.getState();
    // Archived is openable (m7): selection survives the refresh,
    // the record stays derivable, no error.
    expect(s.activeDatasetId).toBe(a.first.id);
    expect(selectActiveDataset(s)?.status).toBe("archived");
    expect(s.datasets.map((d) => d.id)).toEqual([a.first.id, a.second.id]);
    expect(s.error).toBeNull();
  });

  it("selecting a dataset of another project is rejected", async () => {
    const a = await makeProjectWithDatasets(testDb, "A");
    const b = await makeProjectWithDatasets(testDb, "B");
    await store.getState().loadProjects();
    await store.getState().selectProject(a.project.id);
    await store.getState().selectDataset(a.first.id);

    await store.getState().selectDataset(b.first.id);
    const s = store.getState();
    expect(s.error).toMatch(/not found/);
    expect(s.activeDatasetId).toBe(a.first.id);
    expect(s.activeProjectId).toBe(a.project.id);
  });

  it("selectDataset with no active project fails", async () => {
    const a = await makeProjectWithDatasets(testDb, "A");
    await store.getState().selectDataset(a.first.id);
    const s = store.getState();
    expect(s.error).toMatch(/no active project/);
    expect(s.activeDatasetId).toBeNull();
  });

  it("selecting an unknown project fails and keeps the previous context", async () => {
    const a = await makeProjectWithDatasets(testDb, "A");
    await store.getState().loadProjects();
    await store.getState().selectProject(a.project.id);
    await store.getState().selectDataset(a.first.id);

    await store.getState().selectProject(UNKNOWN_ID);
    const s = store.getState();
    expect(s.error).toMatch(/not found/);
    expect(s.activeProjectId).toBe(a.project.id);
    expect(s.activeDatasetId).toBe(a.first.id);
    expect(s.datasets).toHaveLength(2);
  });

  it("restore with no saved ids loads the projects and selects nothing", async () => {
    await makeProject(testDb, "Alpha");
    await store.getState().restore();
    const s = store.getState();
    expect(s.projects.map((p) => p.name)).toEqual(["Alpha"]);
    expect(s.activeProjectId).toBeNull();
    expect(s.activeDatasetId).toBeNull();
    expect(s.error).toBeNull();
  });

  it("restore reopens a saved dataset archived meanwhile (m7)", async () => {
    const a = await makeProjectWithDatasets(testDb, "A");
    await store.getState().loadProjects();
    await store.getState().selectProject(a.project.id);
    await store.getState().selectDataset(a.first.id);

    await archiveDataset(a.project.id, a.first.id, testDb);
    const reloaded = createSurvemStore(testDb, storage);
    await reloaded.getState().restore();
    const s = reloaded.getState();
    // Archived is openable (m7): the saved context restores with
    // the archived record derivable; writes stay frozen.
    expect(s.activeProjectId).toBe(a.project.id);
    expect(s.activeDatasetId).toBe(a.first.id);
    expect(selectActiveDataset(s)?.status).toBe("archived");
    expect(s.datasets.map((d) => d.id)).toEqual([a.first.id, a.second.id]);
    expect(s.error).toBeNull();
  });

  it("restore clears saved ids when the saved project is no longer available", async () => {
    const a = await makeProjectWithDatasets(testDb, "A");
    await store.getState().loadProjects();
    await store.getState().selectProject(a.project.id);

    // Wipe the database out from under the store (another profile).
    await destroyTestDb(testDb);
    const freshDb = new SurvemDb(testDb.name);
    const reloaded = createSurvemStore(freshDb, storage);
    await reloaded.getState().restore();
    const s = reloaded.getState();
    expect(s.activeProjectId).toBeNull();
    expect(s.activeDatasetId).toBeNull();
    expect(s.datasets).toEqual([]);
    expect(s.error).toMatch(/no longer available to you/);
    await destroyTestDb(freshDb);
  });

  it("restore drops a saved dataset from another project without claiming it was archived (P-08 F-04)", async () => {
    const a = await makeProjectWithDatasets(testDb, "A");
    const b = await makeProjectWithDatasets(testDb, "B");
    await store.getState().loadProjects();
    await store.getState().selectProject(a.project.id);
    await store.getState().selectDataset(a.first.id);
    // Tamper the persisted ids: the saved dataset belongs to project
    // B, not to the saved project A (review RT-10).
    const raw = await storage.getItem("survem-store");
    expect(raw).not.toBeNull();
    const parsed = JSON.parse(raw ?? "{}") as {
      state: { activeProjectId: string; activeDatasetId: string };
    };
    storage.setItem(
      "survem-store",
      JSON.stringify({
        ...parsed,
        state: { ...parsed.state, activeDatasetId: b.first.id },
      }),
    );
    const restored = createSurvemStore(testDb, storage);
    await restored.getState().restore();
    const s = restored.getState();
    expect(s.activeProjectId).toBe(a.project.id);
    expect(s.activeDatasetId).toBeNull();
    expect(s.error).toMatch(/no longer available to you/);
    expect(s.error).not.toMatch(/archived/);
  });

  it("clearError clears the error", async () => {
    await store.getState().selectProject(UNKNOWN_ID);
    expect(store.getState().error).not.toBeNull();
    store.getState().clearError();
    expect(store.getState().error).toBeNull();
  });
});
