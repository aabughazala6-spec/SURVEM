/**
 * Acceptance tests — SURVEM-PS-01 P-07 (§8).
 *
 * This file fills the gaps the P-07 audit found in the existing suite:
 *
 * - AC-01 / AC-04 as one end-to-end journey (§3.2): create the first
 *   project, create its first datasets, enter the workspace, switch
 *   datasets, reload and restore the same context, archive mid-session.
 *   The earlier suites prove each step in isolation; this file proves
 *   the whole journey holds together through the store and data layer.
 * - §8 failure case "lost connection during local save": a storage
 *   write that fails (simulated by making the Dexie table method
 *   reject once, as a failed IndexedDB write would) must come back as
 *   a visible `{ ok: false }` error — never a thrown exception the
 *   caller did not ask for, never a silent partial write, and never a
 *   stuck UI. The data layer's contract is that every function returns
 *   a Result; a storage exception escaping as a throw breaks it
 *   (fixed by `withStorageErrors` in lib/storage-errors.ts).
 *
 * fake-indexeddb must be the FIRST import: Dexie captures the
 * IndexedDB globals when its module loads (see db-helpers.ts).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  archiveDataset,
  createDataset,
  getDatasetById,
  listDatasets,
  updateDataset,
} from "../datasets";
import { SurvemDb } from "../db";
import { LOCAL_USER_ID } from "../local-user";
import { createProject, getProjectById, listProjects } from "../projects";
import {
  createMemoryStorage,
  createSurvemStore,
  selectActiveDataset,
  selectActiveProject,
  type SurvemStore,
} from "../store";
import {
  createTestDb,
  destroyTestDb,
  makeDataset,
  makeProject,
} from "./db-helpers";

// The journey runs as the local user, because the store always acts
// as the local-user placeholder — so the creator here must be that
// same id, or the store would (correctly) see nothing (FR-02).
const CREATOR = LOCAL_USER_ID;
const OUTSIDER = "journey-outsider";

describe("Acceptance journey — AC-01 + AC-04 (§3.2, §8)", () => {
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

  it("runs the first-project journey end to end and restores it after reload", async () => {
    // AC-01: creating a project creates a valid record, visible only
    // to its creator (who becomes admin) — never to an outsider.
    const created = await createProject(
      {
        name: "Cairo Metro Line 4",
        description: "test project",
        createdBy: CREATOR,
      },
      testDb,
      CREATOR,
    );
    expect(created.ok).toBe(true);
    if (!created.ok) {
      throw new Error("setup failed");
    }
    const project = created.value;
    expect(project.status).toBe("active");
    expect(project.createdBy).toBe(CREATOR);

    const creatorList = await listProjects(testDb, CREATOR);
    expect(creatorList.map((p) => p.id)).toContain(project.id);
    expect(await listProjects(testDb, OUTSIDER)).toHaveLength(0);
    const outsiderRead = await getProjectById(project.id, testDb, OUTSIDER);
    expect(outsiderRead.ok).toBe(false);
    if (!outsiderRead.ok) {
      // Same shape as a missing project (AC-07, proved in detail by
      // permissions-ac07.test.ts): no leak, just "not found".
      expect(outsiderRead.errors.join(" ")).toMatch(/not found/);
    }

    // Create the first datasets (FR-04, FR-05) and enter the workspace.
    const field = await makeDataset(
      testDb,
      project.id,
      "Field survey",
      "field",
      undefined,
      CREATOR,
    );
    const design = await makeDataset(
      testDb,
      project.id,
      "Design data",
      "design",
      undefined,
      CREATOR,
    );
    expect(field.version).toBe(1);
    expect(design.version).toBe(1);

    await store.getState().loadProjects();
    await store.getState().selectProject(project.id);
    expect(selectActiveProject(store.getState())?.id).toBe(project.id);
    expect(store.getState().datasets.map((d) => d.id)).toEqual([
      field.id,
      design.id,
    ]);

    // AC-04: switch A -> B replaces the context completely.
    await store.getState().selectDataset(field.id);
    expect(selectActiveDataset(store.getState())?.id).toBe(field.id);
    await store.getState().selectDataset(design.id);
    const afterSwitch = store.getState();
    expect(selectActiveDataset(afterSwitch)?.id).toBe(design.id);
    expect(afterSwitch.activeProjectId).toBe(project.id);
    expect(afterSwitch.datasets.map((d) => d.id)).toEqual([
      field.id,
      design.id,
    ]);
    expect(afterSwitch.error).toBeNull();

    // AC-04 after reload: a fresh store on the same storage restores
    // the same context — no residue from the previous session's A.
    const reloaded = createSurvemStore(testDb, storage);
    await reloaded.getState().restore();
    expect(selectActiveProject(reloaded.getState())?.id).toBe(project.id);
    expect(selectActiveDataset(reloaded.getState())?.id).toBe(design.id);

    // Archived sibling (PS-06 P-07 m7): switching to it now
    // OPENS it read-only (QA evaluation / saved-run reading);
    // writes stay frozen by the data layer. Refresh keeps the
    // archived record derivable alongside the active list.
    const archived = await archiveDataset(
      project.id,
      field.id,
      testDb,
      CREATOR,
    );
    expect(archived.ok).toBe(true);
    await store.getState().selectDataset(field.id);
    expect(store.getState().error).toBeNull();
    expect(selectActiveDataset(store.getState())?.id).toBe(field.id);
    expect(selectActiveDataset(store.getState())?.status).toBe("archived");
    await store.getState().refreshDatasets();
    expect(store.getState().datasets.map((d) => d.id)).toEqual([
      field.id,
      design.id,
    ]);
    expect(selectActiveDataset(store.getState())?.id).toBe(field.id);
  });
});

describe("§8 failure case — lost connection during local save", () => {
  let testDb: SurvemDb;

  beforeEach(() => {
    testDb = createTestDb();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await destroyTestDb(testDb);
  });

  it("a failing dataset write returns a visible error and writes nothing", async () => {
    const project = await makeProject(testDb, "Cairo Metro Line 4", CREATOR);
    vi.spyOn(testDb.datasets, "add").mockRejectedValueOnce(
      new Error("QuotaExceededError: storage full"),
    );

    const result = await createDataset(
      {
        projectId: project.id,
        name: "Field survey",
        type: "field",
        ownerId: CREATOR,
        source: { kind: "total-station", reference: "TS-014" },
      },
      testDb,
      CREATOR,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/local storage failed/i);
    }
    const listed = await listDatasets(project.id, {}, testDb, CREATOR);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.value).toHaveLength(0);
    }
  });

  it("a failing project write returns a visible error and leaves no partial project or orphan membership", async () => {
    vi.spyOn(testDb.projects, "add").mockRejectedValueOnce(
      new Error("QuotaExceededError: storage full"),
    );

    const result = await createProject(
      { name: "Cairo Metro Line 4", createdBy: CREATOR },
      testDb,
      CREATOR,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/local storage failed/i);
    }
    // No partial record: the project list is still empty, and a retry
    // with working storage succeeds — the database is still usable.
    expect(await listProjects(testDb, CREATOR)).toHaveLength(0);
    const retry = await createProject(
      { name: "Cairo Metro Line 4", createdBy: CREATOR },
      testDb,
      CREATOR,
    );
    expect(retry.ok).toBe(true);
  });

  it("a failing dataset update returns a visible error and leaves the record unchanged", async () => {
    const project = await makeProject(testDb, "Cairo Metro Line 4", CREATOR);
    const dataset = await makeDataset(
      testDb,
      project.id,
      "Field survey",
      "field",
      undefined,
      CREATOR,
    );
    vi.spyOn(testDb.datasets, "put").mockRejectedValueOnce(
      new Error("QuotaExceededError: storage full"),
    );

    const result = await updateDataset(
      project.id,
      dataset.id,
      { name: "Renamed survey" },
      testDb,
      CREATOR,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/local storage failed/i);
    }
    const reread = await getDatasetById(
      project.id,
      dataset.id,
      testDb,
      CREATOR,
    );
    expect(reread.ok).toBe(true);
    if (reread.ok) {
      expect(reread.value.name).toBe("Field survey");
      expect(reread.value.version).toBe(1);
    }
  });
});
