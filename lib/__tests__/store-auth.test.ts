/**
 * Store acting-user tests — Auth wiring (decision D-01).
 *
 * The store holds `actingUserId` (the session user's id when signed
 * in, the local-user placeholder while signed out) and passes it
 * explicitly to every data-layer call. These tests prove the actor
 * flows through: switching the actor changes which projects the store
 * sees, and a wrong-actor selection fails exactly like a missing
 * project (AC-07). The default actor is the local-user placeholder,
 * so the signed-out path behaves exactly as before Auth wiring.
 *
 * fake-indexeddb must be the FIRST import: Dexie captures the IndexedDB
 * globals when its module loads, so the fake must be installed before
 * anything that transitively imports Dexie (see db-helpers.ts).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import { LOCAL_USER_ID } from "../local-user";
import {
  createMemoryStorage,
  createSurvemStore,
  type SurvemStore,
} from "../store";
import {
  createTestDb,
  destroyTestDb,
  makeProject,
} from "./db-helpers";

describe("SurvemStore acting user (Auth wiring)", () => {
  let testDb: SurvemDb;
  let storage: ReturnType<typeof createMemoryStorage>;
  let store: SurvemStore;
  let betaId: string;

  beforeEach(async () => {
    testDb = createTestDb();
    storage = createMemoryStorage();
    store = createSurvemStore(testDb, storage);
    // One project per actor; each creator is its project's admin.
    await makeProject(testDb, "Alpha", "user-a");
    const beta = await makeProject(testDb, "Beta", "user-b");
    betaId = beta.id;
    await makeProject(testDb, "Local");
  });

  afterEach(async () => {
    await destroyTestDb(testDb);
  });

  it("defaults to the local-user placeholder", () => {
    expect(store.getState().actingUserId).toBe(LOCAL_USER_ID);
  });

  it("signed-out loads only the local-user projects", async () => {
    await store.getState().loadProjects();
    expect(store.getState().projects.map((p) => p.name)).toEqual([
      "Local",
    ]);
  });

  it("setActingUserId switches which projects the store sees", async () => {
    store.getState().setActingUserId("user-a");
    await store.getState().loadProjects();
    expect(store.getState().projects.map((p) => p.name)).toEqual([
      "Alpha",
    ]);

    store.getState().setActingUserId("user-b");
    await store.getState().loadProjects();
    expect(store.getState().projects.map((p) => p.name)).toEqual([
      "Beta",
    ]);
  });

  it("setActingUserId falls back to local-user for a blank id", () => {
    store.getState().setActingUserId("user-a");
    expect(store.getState().actingUserId).toBe("user-a");
    store.getState().setActingUserId("   ");
    expect(store.getState().actingUserId).toBe(LOCAL_USER_ID);
  });

  it("reset preserves the acting user but clears the data", async () => {
    store.getState().setActingUserId("user-a");
    await store.getState().loadProjects();
    expect(store.getState().projects).toHaveLength(1);
    store.getState().reset();
    expect(store.getState().actingUserId).toBe("user-a");
    expect(store.getState().projects).toEqual([]);
    expect(store.getState().activeProjectId).toBeNull();
  });

  it("selectProject as the wrong actor fails like a missing project", async () => {
    // "Beta" belongs to user-b; acting as user-a it must be
    // indistinguishable from missing (AC-07).
    store.getState().setActingUserId("user-a");
    await store.getState().loadProjects();
    await store.getState().selectProject(betaId);
    expect(store.getState().activeProjectId).toBeNull();
    expect(store.getState().error).toContain("not found");
  });
});
