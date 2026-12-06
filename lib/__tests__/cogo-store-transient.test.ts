/**
 * COGO store tests — transient chaining (SURVEM-PS-04 P-07 m3, §4.2).
 *
 * Split out of `cogo-store.test.ts` by the 500-line rule: the
 * slice through the real store (createSurvemStore on a test Dexie
 * instance) — use-last-result feeds the next run, the transient
 * survives function switches, typing a From code / the clear
 * action / a dataset switch clears it, inverse results have
 * nothing to chain, and the description suggestion names a
 * transient source.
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
import type { InverseOutput } from "../cogo-types";
import {
  TEST_CRS,
  createTestDb,
  destroyTestDb,
  makeDataset,
  makePoint,
  makeProject,
} from "./db-helpers";

const CREATOR = LOCAL_USER_ID;

async function seedCogo(db: SurvemDb) {
  const project = await makeProject(db, "Cairo Metro", CREATOR);
  const dataset = await makeDataset(
    db,
    project.id,
    "Field A",
    "field",
    TEST_CRS,
    CREATOR,
  );
  // 3-4-5 triangle: P1 -> P2 is 5 m at azimuth atan2(3, 4).
  await makePoint(db, project.id, dataset.id, "P1", {
    easting: 500000,
    northing: 1000000,
    elevation: 100,
    heightKind: "orthometric",
  }, CREATOR);
  await makePoint(db, project.id, dataset.id, "P2", {
    easting: 500003,
    northing: 1000004,
    elevation: 104,
    heightKind: "orthometric",
  }, CREATOR);
  // 100x100 square P1/P3/P4/P5 for the polygon.
  await makePoint(db, project.id, dataset.id, "P3", {
    easting: 500100,
    northing: 1000000,
  }, CREATOR);
  await makePoint(db, project.id, dataset.id, "P4", {
    easting: 500100,
    northing: 1000100,
  }, CREATOR);
  await makePoint(db, project.id, dataset.id, "P5", {
    easting: 500000,
    northing: 1000100,
  }, CREATOR);
  return { project, dataset };
}

async function selectWorkspace(
  store: SurvemStore,
  projectId: string,
  datasetId: string,
) {
  await store.getState().loadProjects();
  await store.getState().selectProject(projectId);
  await store.getState().selectDataset(datasetId);
}

describe("COGO store — transient chaining (P-07 m3, §4.2)", () => {
  let testDb: SurvemDb;
  let store: SurvemStore;

  beforeEach(() => {
    testDb = createTestDb();
    store = createSurvemStore(testDb, createMemoryStorage());
  });

  afterEach(async () => {
    await destroyTestDb(testDb);
  });

  async function runForwardFromP1(): Promise<void> {
    const state = store.getState();
    state.setCogoFunction("forward");
    state.setCogoInput("from", "P1");
    state.setCogoInput("azimuth", "45");
    state.setCogoInput("distance", "100");
    await store.getState().runCogoOperation();
    expect(store.getState().cogoResult).not.toBeNull();
    expect(store.getState().cogoError).toBeNull();
  }

  // The forward result at full precision: 100 m at 45° from P1.
  const transientEasting = 500_000 + 100 * Math.SQRT1_2;
  const transientNorthing = 1_000_000 + 100 * Math.SQRT1_2;

  it("chains forward → inverse: use-last-result feeds the next run", async () => {
    const { project, dataset } = await seedCogo(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    await runForwardFromP1();

    store.getState().useLastResultAsFrom();
    expect(store.getState().cogoTransientFrom).toEqual({
      easting: transientEasting,
      northing: transientNorthing,
    });
    // The From code field is cleared: the slot is either a code
    // or a transient, never both.
    expect(store.getState().cogoInputs.from).toBe("");

    // Switching function KEEPS the transient: chaining means
    // taking one function's result into ANOTHER function.
    store.getState().setCogoFunction("inverse");
    expect(store.getState().cogoTransientFrom).toEqual({
      easting: transientEasting,
      northing: transientNorthing,
    });
    store.getState().setCogoInput("to", "P2");
    await store.getState().runCogoOperation();

    const result = store.getState().cogoResult;
    expect(result).not.toBeNull();
    expect(store.getState().cogoError).toBeNull();
    expect(result?.function).toBe("inverse");
    expect(result?.inputs.from).toEqual({
      easting: transientEasting,
      northing: transientNorthing,
      transient: true,
    });
    expect(
      (result?.outputs as InverseOutput).distance,
    ).toBeCloseTo(
      Math.hypot(
        500_003 - transientEasting,
        1_000_004 - transientNorthing,
      ),
      6,
    );
  });

  it("typing a From code clears the transient", async () => {
    const { project, dataset } = await seedCogo(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    await runForwardFromP1();
    store.getState().useLastResultAsFrom();
    expect(store.getState().cogoTransientFrom).not.toBeNull();

    store.getState().setCogoInput("from", "P1");
    expect(store.getState().cogoTransientFrom).toBeNull();
    expect(store.getState().cogoInputs.from).toBe("P1");
  });

  it("clearCogoTransientFrom clears the transient", async () => {
    const { project, dataset } = await seedCogo(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    await runForwardFromP1();
    store.getState().useLastResultAsFrom();
    expect(store.getState().cogoTransientFrom).not.toBeNull();

    store.getState().clearCogoTransientFrom();
    expect(store.getState().cogoTransientFrom).toBeNull();
  });

  it("useLastResultAsFrom is a no-op for inverse results (no coordinate)", async () => {
    const { project, dataset } = await seedCogo(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    const state = store.getState();
    state.setCogoInput("from", "P1");
    state.setCogoInput("to", "P2");
    await store.getState().runCogoOperation();
    expect(store.getState().cogoResult?.function).toBe("inverse");

    store.getState().useLastResultAsFrom();
    expect(store.getState().cogoTransientFrom).toBeNull();
  });

  it("a dataset switch clears the transient (AC-03)", async () => {
    const { project, dataset } = await seedCogo(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    await runForwardFromP1();
    store.getState().useLastResultAsFrom();
    expect(store.getState().cogoTransientFrom).not.toBeNull();

    store.getState().clearCogo();
    expect(store.getState().cogoTransientFrom).toBeNull();
  });

  it("the description suggestion names a transient source", async () => {
    const { project, dataset } = await seedCogo(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    await runForwardFromP1();
    store.getState().useLastResultAsFrom();
    // Chain forward → forward from the transient.
    const state = store.getState();
    state.setCogoInput("azimuth", "45");
    state.setCogoInput("distance", "10");
    await store.getState().runCogoOperation();

    expect(store.getState().cogoError).toBeNull();
    expect(store.getState().cogoSaveDescription).toBe(
      "Derived from forward from transient (500070.711, 1000070.711)",
    );
  });
});
