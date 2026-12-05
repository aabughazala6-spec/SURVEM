/**
 * Points & Observations store tests — SURVEM-PS-02 P-05 (§6.4, §8).
 *
 * Covers: points load on dataset select; switching datasets replaces
 * the points and clears `selectedPointId` (AC-04); `selectedPointId`
 * is NOT persisted across a store re-creation and `restore()` reloads
 * the points but leaves the selection empty; point create/update/
 * archive through the store; `selectPoint` rejects a point of another
 * dataset (AC-03) and an archived point (FR-12); a write into a
 * dataset archived mid-session fails and keeps the previous list,
 * while reads from it still work (AC-06); observations load by
 * dataset and by point, create and archive; pagination at 100/page.
 *
 * fake-indexeddb must be the FIRST import: Dexie captures the
 * IndexedDB globals when its module loads, so the fake must be
 * installed before anything that transitively imports Dexie (see
 * db-helpers.ts).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { archiveDataset } from "../datasets";
import { SurvemDb } from "../db";
import {
  createMemoryStorage,
  createSurvemStore,
  selectActiveDataset,
  type SurvemStore,
} from "../store";
import type { SurveyPoint } from "../types";
import {
  TEST_CRS,
  TEST_EASTING,
  TEST_NORTHING,
  createTestDb,
  destroyTestDb,
  makeDataset,
  makeObservation,
  makePoint,
  makeProject,
} from "./db-helpers";

describe("SurvemStore points slice (PS-02 P-05)", () => {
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

  async function makeProjectWithCrsDatasets(db: SurvemDb, name: string) {
    const project = await makeProject(db, name);
    const first = await makeDataset(db, project.id, `${name} field`, "field", TEST_CRS);
    const second = await makeDataset(db, project.id, `${name} design`, "design", TEST_CRS);
    return { project, first, second };
  }

  async function selectDataset(projectId: string, datasetId: string) {
    await store.getState().selectProject(projectId);
    await store.getState().selectDataset(datasetId);
  }

  it("selectDataset loads the dataset's points", async () => {
    const a = await makeProjectWithCrsDatasets(testDb, "A");
    await makePoint(testDb, a.project.id, a.first.id, "P-001");
    await makePoint(testDb, a.project.id, a.first.id, "P-002");
    await makePoint(testDb, a.project.id, a.second.id, "P-101");

    await store.getState().loadProjects();
    await selectDataset(a.project.id, a.first.id);
    const s = store.getState();
    expect(s.points.map((p) => p.code)).toEqual(["P-001", "P-002"]);
    expect(s.pointsPage).toBe(0);
    expect(s.hasMorePoints).toBe(false);
    expect(s.selectedPointId).toBeNull();
  });

  it("switching datasets replaces the points and clears the selection (AC-04)", async () => {
    const a = await makeProjectWithCrsDatasets(testDb, "A");
    const firstPoint = await makePoint(testDb, a.project.id, a.first.id, "P-001");
    await makePoint(testDb, a.project.id, a.second.id, "P-101");

    await store.getState().loadProjects();
    await selectDataset(a.project.id, a.first.id);
    await store.getState().selectPoint(firstPoint.id);
    expect(store.getState().selectedPointId).toBe(firstPoint.id);

    await store.getState().selectDataset(a.second.id);
    const s = store.getState();
    expect(s.activeDatasetId).toBe(a.second.id);
    expect(s.points.map((p) => p.code)).toEqual(["P-101"]);
    expect(s.selectedPointId).toBeNull();
    expect(s.pointsPage).toBe(0);
  });

  it("selectedPointId is not persisted and restore reloads points with an empty selection", async () => {
    const a = await makeProjectWithCrsDatasets(testDb, "A");
    const point = await makePoint(testDb, a.project.id, a.first.id, "P-001");

    await store.getState().loadProjects();
    await selectDataset(a.project.id, a.first.id);
    await store.getState().selectPoint(point.id);

    // Simulate a reload: a fresh store reading the same storage.
    const reloaded = createSurvemStore(testDb, storage);
    expect(reloaded.getState().activeProjectId).toBe(a.project.id);
    expect(reloaded.getState().activeDatasetId).toBe(a.first.id);
    expect(reloaded.getState().selectedPointId).toBeNull();
    expect(reloaded.getState().points).toEqual([]);

    await reloaded.getState().restore();
    const s = reloaded.getState();
    expect(s.points.map((p) => p.code)).toEqual(["P-001"]);
    expect(s.selectedPointId).toBeNull();
    expect(selectActiveDataset(s)?.id).toBe(a.first.id);
    expect(s.error).toBeNull();
  });

  it("createPoint through the store adds the point and bumps the dataset version", async () => {
    const a = await makeProjectWithCrsDatasets(testDb, "A");
    await store.getState().loadProjects();
    await selectDataset(a.project.id, a.first.id);
    const before = selectActiveDataset(store.getState())?.version;

    await store.getState().createPoint({
      code: "P-001",
      easting: TEST_EASTING,
      northing: TEST_NORTHING,
      elevation: 100,
      heightKind: "orthometric",
    });
    const s = store.getState();
    expect(s.error).toBeNull();
    expect(s.points.map((p) => p.code)).toEqual(["P-001"]);
    expect(selectActiveDataset(s)?.version).toBe((before ?? 1) + 1);
  });

  it("createPoint fails on a dataset with no CRS and keeps the list", async () => {
    const project = await makeProject(testDb, "A");
    const noCrs = await makeDataset(testDb, project.id, "No CRS", "field");
    await store.getState().loadProjects();
    await selectDataset(project.id, noCrs.id);

    await store.getState().createPoint({
      code: "P-001",
      easting: TEST_EASTING,
      northing: TEST_NORTHING,
      elevation: null,
      heightKind: "unknown",
    });
    const s = store.getState();
    expect(s.error).toMatch(/no declared CRS/);
    expect(s.points).toEqual([]);
  });

  it("updatePoint and archivePoint through the store", async () => {
    const a = await makeProjectWithCrsDatasets(testDb, "A");
    const point = await makePoint(testDb, a.project.id, a.first.id, "P-001");
    await store.getState().loadProjects();
    await selectDataset(a.project.id, a.first.id);

    await store.getState().updatePoint(point.id, {
      easting: TEST_EASTING + 10,
    });
    expect(store.getState().error).toBeNull();
    expect(store.getState().points[0]?.easting).toBe(TEST_EASTING + 10);

    await store.getState().selectPoint(point.id);
    await store.getState().archivePoint(point.id);
    const s = store.getState();
    expect(s.error).toBeNull();
    expect(s.points).toEqual([]);
    // An archived point cannot stay selected (FR-12).
    expect(s.selectedPointId).toBeNull();

    await store.getState().setShowArchivedPoints(true);
    expect(store.getState().points.map((p) => p.code)).toEqual(["P-001"]);

    await store.getState().unarchivePoint(point.id);
    await store.getState().setShowArchivedPoints(false);
    expect(store.getState().points.map((p) => p.code)).toEqual(["P-001"]);
  });

  it("selectPoint rejects a point of another dataset and keeps the selection", async () => {
    const a = await makeProjectWithCrsDatasets(testDb, "A");
    const firstPoint = await makePoint(testDb, a.project.id, a.first.id, "P-001");
    const secondPoint = await makePoint(testDb, a.project.id, a.second.id, "P-101");
    await store.getState().loadProjects();
    await selectDataset(a.project.id, a.first.id);
    await store.getState().selectPoint(firstPoint.id);

    await store.getState().selectPoint(secondPoint.id);
    const s = store.getState();
    expect(s.error).toMatch(/not found/);
    expect(s.selectedPointId).toBe(firstPoint.id);
  });

  it("selectPoint rejects an archived point", async () => {
    const a = await makeProjectWithCrsDatasets(testDb, "A");
    const point = await makePoint(testDb, a.project.id, a.first.id, "P-001");
    await store.getState().loadProjects();
    await selectDataset(a.project.id, a.first.id);
    await store.getState().archivePoint(point.id);

    await store.getState().selectPoint(point.id);
    const s = store.getState();
    expect(s.error).toMatch(/archived/);
    expect(s.selectedPointId).toBeNull();
  });

  it("a write into a dataset archived mid-session fails and keeps the list", async () => {
    const a = await makeProjectWithCrsDatasets(testDb, "A");
    await makePoint(testDb, a.project.id, a.first.id, "P-001");
    await store.getState().loadProjects();
    await selectDataset(a.project.id, a.first.id);

    const archived = await archiveDataset(a.project.id, a.first.id, testDb);
    expect(archived.ok).toBe(true);

    await store.getState().createPoint({
      code: "P-002",
      easting: TEST_EASTING,
      northing: TEST_NORTHING,
      elevation: null,
      heightKind: "unknown",
    });
    const s = store.getState();
    expect(s.error).toMatch(/archived/);
    expect(s.points.map((p) => p.code)).toEqual(["P-001"]);
  });

  it("loadPoints still reads a dataset archived mid-session (AC-06)", async () => {
    const a = await makeProjectWithCrsDatasets(testDb, "A");
    await makePoint(testDb, a.project.id, a.first.id, "P-001");
    await store.getState().loadProjects();
    await selectDataset(a.project.id, a.first.id);

    await archiveDataset(a.project.id, a.first.id, testDb);
    await store.getState().loadPoints(0);
    const s = store.getState();
    expect(s.error).toBeNull();
    expect(s.points.map((p) => p.code)).toEqual(["P-001"]);
  });

  it("observations load by dataset and by point, create and archive", async () => {
    const a = await makeProjectWithCrsDatasets(testDb, "A");
    const point = await makePoint(testDb, a.project.id, a.first.id, "P-001");
    await makeObservation(testDb, a.project.id, a.first.id, "P-001", {
      pointId: point.id,
    });
    await makeObservation(testDb, a.project.id, a.first.id, "P-999");
    await store.getState().loadProjects();
    await selectDataset(a.project.id, a.first.id);

    const s = store.getState();
    expect(s.observations).toHaveLength(2);
    expect(s.observationsPointId).toBeNull();

    await store.getState().loadObservations(point.id);
    expect(store.getState().observations).toHaveLength(1);
    expect(store.getState().observationsPointId).toBe(point.id);
    expect(store.getState().observations[0]?.targetCode).toBe("P-001");

    await store.getState().createObservation({
      targetCode: "P-001",
      instrument: "TS-014",
      method: "total-station",
      values: { hzAngle: 10, vAngle: 88.1, slopeDist: 100 },
      measuredAt: 1_700_000_000_000,
      pointId: point.id,
    });
    expect(store.getState().error).toBeNull();
    expect(store.getState().observations).toHaveLength(2);

    const created = store.getState().observations.find(
      (o) => o.values.hzAngle === 10,
    );
    expect(created).toBeDefined();
    await store.getState().archiveObservation(created!.id);
    expect(store.getState().observations).toHaveLength(1);

    await store.getState().unarchiveObservation(created!.id);
    expect(store.getState().observations).toHaveLength(2);
  });

  it("pagination: 100 points per page", async () => {
    const a = await makeProjectWithCrsDatasets(testDb, "A");
    // Seed directly: 105 creates through the data layer would bump
    // the version 105 times and take the slow path for no benefit —
    // the page slicing is what this test proves.
    const records: SurveyPoint[] = [];
    for (let i = 0; i < 105; i += 1) {
      records.push({
        id: crypto.randomUUID(),
        datasetId: a.first.id,
        code: `P-${String(i + 1).padStart(3, "0")}`,
        easting: TEST_EASTING,
        northing: TEST_NORTHING,
        elevation: 100,
        heightKind: "orthometric",
        crs: "EPSG:22992",
        origin: "manual",
        status: "active",
        createdBy: "user-1",
        createdAt: 1_700_000_000_000 + i,
        updatedAt: 1_700_000_000_000 + i,
      });
    }
    await testDb.points.bulkAdd(records);

    await store.getState().loadProjects();
    await selectDataset(a.project.id, a.first.id);
    const page0 = store.getState();
    expect(page0.points).toHaveLength(100);
    expect(page0.points[0]?.code).toBe("P-001");
    expect(page0.hasMorePoints).toBe(true);
    expect(page0.pointsPage).toBe(0);

    await store.getState().loadPoints(1);
    const page1 = store.getState();
    expect(page1.points).toHaveLength(5);
    expect(page1.points[0]?.code).toBe("P-101");
    expect(page1.hasMorePoints).toBe(false);
    expect(page1.pointsPage).toBe(1);

    await store.getState().loadPoints(0);
    expect(store.getState().points).toHaveLength(100);
  });
});
