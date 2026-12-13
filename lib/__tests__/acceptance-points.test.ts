/**
 * Acceptance tests — SURVEM-PS-02 P-07 (§8).
 *
 * This file fills the gaps the P-07 audit found in the existing suite.
 * The audit first: AC-01–AC-08 are already proved by the P-02–P-06
 * suites (see docs/ACCEPTANCE-PS-02.md for the map). What was missing:
 *
 * - AC-01 / AC-04 as one end-to-end journey (§3.2): create the first
 *   project, create datasets with a CRS, create points and an
 *   observation, enter the workspace through the store, switch
 *   datasets, reload and restore the same context, archive mid-session.
 *   The earlier suites prove each step in isolation; this file proves
 *   the whole journey holds together through the store and data layer.
 * - §8 failure case "lost connection during local save" for POINT and
 *   OBSERVATION writes: a storage write that fails (simulated by
 *   making the Dexie table method reject once, as a failed IndexedDB
 *   write would) must come back as a visible `{ ok: false }` error —
 *   never a thrown exception, never a silent partial write, and never
 *   a version bump on a write that did not land. The PS-01 suites
 *   proved this for project/dataset writes; points and observations
 *   were not covered.
 *
 * fake-indexeddb must be the FIRST import: Dexie captures the
 * IndexedDB globals when its module loads (see db-helpers.ts).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { archiveDataset, getDatasetById } from "../datasets";
import { SurvemDb } from "../db";
import { LOCAL_USER_ID } from "../local-user";
import { createObservation, listObservations } from "../observations";
import {
  createPoint,
  getPoint,
  listPoints,
  updatePoint,
} from "../points";
import {
  createMemoryStorage,
  createSurvemStore,
  selectActiveDataset,
  selectActiveProject,
  type SurvemStore,
} from "../store";
import {
  TEST_CRS,
  TEST_CRS_ID,
  TEST_EASTING,
  TEST_NORTHING,
  createTestDb,
  destroyTestDb,
  makeDataset,
  makeObservation,
  makePoint,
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

  it("runs the points journey end to end and restores it after reload", async () => {
    // AC-01: creating points creates valid records, visible only to
    // the authorized user — never to an outsider.
    const project = await makeProject(
      testDb,
      "Cairo Metro Line 4",
      CREATOR,
    );
    const field = await makeDataset(
      testDb,
      project.id,
      "Field survey",
      "field",
      TEST_CRS,
      CREATOR,
    );
    const design = await makeDataset(
      testDb,
      project.id,
      "Design data",
      "design",
      TEST_CRS,
      CREATOR,
    );
    expect(field.version).toBe(1);
    expect(design.version).toBe(1);

    const p1 = await makePoint(testDb, project.id, field.id, "P-001", {}, CREATOR);
    const p2 = await makePoint(testDb, project.id, field.id, "P-002", {}, CREATOR);
    const observation = await makeObservation(
      testDb,
      project.id,
      field.id,
      "P-001",
      { pointId: p1.id },
      CREATOR,
    );
    expect(observation.targetCode).toBe("P-001");

    // An outsider sees none of it (AC-07 discipline, proved in
    // detail by permissions-points.test.ts): the dataset reads as
    // missing, so the points are unreachable.
    const outsiderList = await listPoints(
      project.id,
      field.id,
      {},
      testDb,
      OUTSIDER,
    );
    expect(outsiderList.ok).toBe(false);
    if (!outsiderList.ok) {
      expect(outsiderList.errors.join(" ")).toMatch(/not found/);
    }

    // Enter the workspace through the store (AC-01): the dataset's
    // points and observations load, nothing is selected yet.
    await store.getState().loadProjects();
    await store.getState().selectProject(project.id);
    expect(selectActiveProject(store.getState())?.id).toBe(project.id);
    await store.getState().selectDataset(field.id);
    expect(selectActiveDataset(store.getState())?.id).toBe(field.id);
    expect(store.getState().points.map((p) => p.code)).toEqual([
      "P-001",
      "P-002",
    ]);
    expect(store.getState().selectedPointId).toBeNull();
    expect(store.getState().observations.map((o) => o.id)).toEqual([
      observation.id,
    ]);
    expect(store.getState().error).toBeNull();

    // Selecting a point scopes the observations to it (FR-12).
    await store.getState().selectPoint(p1.id);
    expect(store.getState().selectedPointId).toBe(p1.id);
    expect(store.getState().observations.map((o) => o.id)).toEqual([
      observation.id,
    ]);

    // AC-04: switch A -> B replaces the point list completely and
    // clears the selection.
    await store.getState().selectDataset(design.id);
    const afterSwitch = store.getState();
    expect(selectActiveDataset(afterSwitch)?.id).toBe(design.id);
    expect(afterSwitch.points).toHaveLength(0);
    expect(afterSwitch.selectedPointId).toBeNull();
    expect(afterSwitch.observations).toHaveLength(0);
    expect(afterSwitch.error).toBeNull();

    // AC-04 after reload: a fresh store on the same storage restores
    // the same context — points reloaded, selection still empty, no
    // residue from the previous session's A.
    const reloaded = createSurvemStore(testDb, storage);
    await reloaded.getState().restore();
    expect(selectActiveProject(reloaded.getState())?.id).toBe(project.id);
    expect(selectActiveDataset(reloaded.getState())?.id).toBe(design.id);
    expect(reloaded.getState().points).toHaveLength(0);
    expect(reloaded.getState().selectedPointId).toBeNull();

    // Back on A, then A is archived mid-session — switching to it
    // fails and the context stays on B.
    await store.getState().selectDataset(field.id);
    expect(selectActiveDataset(store.getState())?.id).toBe(field.id);
    expect(store.getState().points.map((p) => p.code)).toEqual([
      "P-001",
      "P-002",
    ]);
    const archived = await archiveDataset(
      project.id,
      field.id,
      testDb,
      CREATOR,
    );
    expect(archived.ok).toBe(true);
    await store.getState().selectDataset(design.id);
    // Archived dataset opens read-only (PS-06 P-07 m7): selection
    // succeeds, writes stay frozen by the data layer.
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

describe("§8 failure case — lost connection during a point/observation save", () => {
  let testDb: SurvemDb;

  beforeEach(() => {
    testDb = createTestDb();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await destroyTestDb(testDb);
  });

  async function seedCrsDataset() {
    const project = await makeProject(
      testDb,
      "Cairo Metro Line 4",
      CREATOR,
    );
    const dataset = await makeDataset(
      testDb,
      project.id,
      "Field survey",
      "field",
      TEST_CRS,
      CREATOR,
    );
    return { project, dataset };
  }

  it("a failing point write returns a visible error and writes nothing — no point, no version bump", async () => {
    const { project, dataset } = await seedCrsDataset();
    vi.spyOn(testDb.points, "add").mockRejectedValueOnce(
      new Error("QuotaExceededError: storage full"),
    );

    const result = await createPoint(
      project.id,
      dataset.id,
      {
        code: "P-001",
        easting: TEST_EASTING,
        northing: TEST_NORTHING,
        elevation: 100,
        heightKind: "orthometric",
        crs: TEST_CRS_ID,
      },
      testDb,
      CREATOR,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/local storage failed/i);
    }
    const listed = await listPoints(project.id, dataset.id, {}, testDb, CREATOR);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.value).toHaveLength(0);
    }
    // The transaction aborted, so the version bump never landed.
    const reread = await getDatasetById(project.id, dataset.id, testDb, CREATOR);
    expect(reread.ok).toBe(true);
    if (reread.ok) {
      expect(reread.value.version).toBe(1);
    }
  });

  it("a failing observation write returns a visible error and writes nothing — no observation, no version bump", async () => {
    const { project, dataset } = await seedCrsDataset();
    vi.spyOn(testDb.observations, "add").mockRejectedValueOnce(
      new Error("QuotaExceededError: storage full"),
    );

    const result = await createObservation(
      project.id,
      dataset.id,
      {
        targetCode: "P-001",
        instrument: "TS-014",
        method: "total-station",
        values: { hzAngle: 123.456, vAngle: 89.123, slopeDist: 45.67 },
        measuredAt: 1_700_000_000_000,
      },
      testDb,
      CREATOR,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/local storage failed/i);
    }
    const listed = await listObservations(
      project.id,
      dataset.id,
      {},
      testDb,
      CREATOR,
    );
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.value).toHaveLength(0);
    }
    const reread = await getDatasetById(project.id, dataset.id, testDb, CREATOR);
    expect(reread.ok).toBe(true);
    if (reread.ok) {
      expect(reread.value.version).toBe(1);
    }
  });

  it("a failing point update returns a visible error and leaves the record and version unchanged", async () => {
    const { project, dataset } = await seedCrsDataset();
    const point = await makePoint(
      testDb,
      project.id,
      dataset.id,
      "P-001",
      {},
      CREATOR,
    );
    vi.spyOn(testDb.points, "put").mockRejectedValueOnce(
      new Error("QuotaExceededError: storage full"),
    );

    const result = await updatePoint(
      project.id,
      dataset.id,
      point.id,
      { easting: 501_000 },
      testDb,
      CREATOR,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/local storage failed/i);
    }
    const reread = await getPoint(
      project.id,
      dataset.id,
      point.id,
      testDb,
      CREATOR,
    );
    expect(reread.ok).toBe(true);
    if (reread.ok) {
      expect(reread.value.easting).toBe(TEST_EASTING);
    }
    // The create bumped the version to 2; the failed update did not move it.
    const datasetReread = await getDatasetById(
      project.id,
      dataset.id,
      testDb,
      CREATOR,
    );
    expect(datasetReread.ok).toBe(true);
    if (datasetReread.ok) {
      expect(datasetReread.value.version).toBe(2);
    }
  });
});
