/**
 * COGO store tests — SURVEM-PS-04 P-04 (§6.4, §8).
 *
 * The slice through the real store (createSurvemStore on a test
 * Dexie instance): run each function, save a derived point, and
 * prove the gates — Field runs but cannot save, an archived dataset
 * blocks saves but not runs, a non-member gets the dataset
 * not-found error, degenerate inputs surface by name, and a dataset
 * switch clears the transient state (AC-03).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { archiveDataset } from "../datasets";
import { SurvemDb } from "../db";
import { LOCAL_USER_ID } from "../local-user";
import { addMember } from "../memberships";
import { getDatasetById } from "../datasets";
import {
  createMemoryStorage,
  createSurvemStore,
  type SurvemStore,
} from "../store";
import { canSaveCogo } from "../cogo-store";
import type { CogoResult, InverseOutput } from "../cogo-types";
import {
  TEST_CRS,
  createTestDb,
  destroyTestDb,
  makeDataset,
  makePoint,
  makeProject,
} from "./db-helpers";

const CREATOR = LOCAL_USER_ID;
const FIELD_ID = "user-field";
const OUTSIDER_ID = "user-outsider";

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

async function datasetVersion(
  db: SurvemDb,
  projectId: string,
  datasetId: string,
): Promise<number> {
  const found = await getDatasetById(projectId, datasetId, db, CREATOR);
  if (!found.ok) throw new Error("setup failed: dataset missing");
  return found.value.version;
}

describe("COGO store — run (P-04, §6.4)", () => {
  let testDb: SurvemDb;
  let store: SurvemStore;

  beforeEach(() => {
    testDb = createTestDb();
    store = createSurvemStore(testDb, createMemoryStorage());
  });

  afterEach(async () => {
    await destroyTestDb(testDb);
  });

  it("runs inverse with full context and no version bump (AC-01, AC-02)", async () => {
    const { project, dataset } = await seedCogo(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    const state = store.getState();
    state.setCogoInput("from", "P1");
    state.setCogoInput("to", "P2");
    await store.getState().runCogoOperation();

    const result = store.getState().cogoResult as CogoResult<InverseOutput> | null;
    expect(result).not.toBeNull();
    expect(result?.function).toBe("inverse");
    expect(result?.crs).toBe("EPSG:22992");
    // Seeding created 5 points, each bumping the version (D-03) —
    // the result carries the version at compute time, whatever it is.
    const version = await datasetVersion(testDb, project.id, dataset.id);
    expect(result?.datasetVersion).toBe(version);
    expect(result?.units).toEqual({ distance: "metres", angle: "degrees" });
    expect(result?.outputs.distance).toBeCloseTo(5, 9);
    expect(result?.outputs.azimuth).toBeCloseTo(36.86989765, 4);
    expect(result?.outputs.deltaH).toBeCloseTo(4, 9);
    expect(result?.outputs.distance3d).toBeCloseTo(6.403124237, 6);
    expect(store.getState().cogoError).toBeNull();
    // A run writes nothing (D-27/D-35).
    expect(await datasetVersion(testDb, project.id, dataset.id)).toBe(
      version,
    );
  });

  it("runs forward with a DMS azimuth (§4.3, D-26)", async () => {
    const { project, dataset } = await seedCogo(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    const state = store.getState();
    state.setCogoFunction("forward");
    state.setCogoInput("from", "P1");
    state.setCogoInput("azimuth", "45°00'00\"");
    state.setCogoInput("distance", "100");
    await store.getState().runCogoOperation();

    const result = store.getState().cogoResult;
    expect(result).not.toBeNull();
    expect((result?.outputs as { easting: number }).easting).toBeCloseTo(
      500070.710678,
      6,
    );
    expect((result?.outputs as { northing: number }).northing).toBeCloseTo(
      1000070.710678,
      6,
    );
    // A savable result gets the §4.4 description suggestion.
    expect(store.getState().cogoSaveDescription).toBe(
      "Derived from forward from P1",
    );
  });

  it("runs angle, bearingBearing, offset and polygon", async () => {
    const { project, dataset } = await seedCogo(testDb);
    await selectWorkspace(store, project.id, dataset.id);

    const run = async () => {
      await store.getState().runCogoOperation();
      expect(store.getState().cogoError).toBeNull();
      return store.getState().cogoResult;
    };

    store.getState().setCogoFunction("angle");
    store.getState().setCogoInput("at", "P1");
    store.getState().setCogoInput("from", "P2");
    store.getState().setCogoInput("to", "P3");
    const angleResult = await run();
    expect(
      (angleResult?.outputs as { angle: number }).angle,
    ).toBeCloseTo(53.13010235, 4);

    store.getState().setCogoFunction("bearingBearing");
    store.getState().setCogoInput("from", "P1");
    store.getState().setCogoInput("azimuth1", "45");
    store.getState().setCogoInput("to", "P3");
    store.getState().setCogoInput("azimuth2", "315");
    const bb = await run();
    expect((bb?.outputs as { easting: number }).easting).toBeCloseTo(
      500050,
      6,
    );
    expect((bb?.outputs as { northing: number }).northing).toBeCloseTo(
      1000050,
      6,
    );

    store.getState().setCogoFunction("offset");
    store.getState().setCogoInput("from", "P1");
    store.getState().setCogoInput("azimuth", "0");
    store.getState().setCogoInput("distance", "10");
    const off = await run();
    expect((off?.outputs as { easting: number }).easting).toBeCloseTo(
      500010,
      6,
    );

    store.getState().setCogoFunction("polygon");
    store.getState().setCogoVertex(0, "P1");
    store.getState().setCogoVertex(1, "P3");
    store.getState().setCogoVertex(2, "P4");
    store.getState().addCogoVertex();
    store.getState().setCogoVertex(3, "P5");
    const poly = await run();
    const outputs = poly?.outputs as {
      area: number;
      perimeter: number;
      centroid: { easting: number; northing: number };
    };
    expect(outputs.area).toBeCloseTo(10000, 6);
    expect(outputs.perimeter).toBeCloseTo(400, 6);
    expect(outputs.centroid.easting).toBeCloseTo(500050, 6);
    expect(outputs.centroid.northing).toBeCloseTo(1000050, 6);
  });

  it("surfaces degenerate inputs by name (D-33)", async () => {
    const { project, dataset } = await seedCogo(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    const state = store.getState();
    state.setCogoInput("from", "P1");
    state.setCogoInput("to", "P1");
    await store.getState().runCogoOperation();
    expect(store.getState().cogoResult).toBeNull();
    expect(store.getState().cogoError).toMatch(/coincident points/);
    expect(store.getState().cogoWorking).toBe(false);
  });

  it("a non-member run fails with the dataset not-found error (AC-07)", async () => {
    const { project, dataset } = await seedCogo(testDb);
    // The workspace page itself blocks an outsider before the panel
    // loads — inject the context (as a persisted session would) and
    // prove the slice fails exactly like the data layer does.
    store.setState({
      activeProjectId: project.id,
      activeDatasetId: dataset.id,
    });
    store.getState().setActingUserId(OUTSIDER_ID);
    store.getState().setCogoInput("from", "P1");
    store.getState().setCogoInput("to", "P2");
    await store.getState().runCogoOperation();
    expect(store.getState().cogoError).toMatch(
      new RegExp(`dataset ${dataset.id} not found in project ${project.id}`),
    );
  });

  it("switching datasets clears the transient result (AC-03)", async () => {
    const { project, dataset } = await seedCogo(testDb);
    const other = await makeDataset(
      testDb,
      project.id,
      "Field B",
      "field",
      TEST_CRS,
      CREATOR,
    );
    await selectWorkspace(store, project.id, dataset.id);
    store.getState().setCogoInput("from", "P1");
    store.getState().setCogoInput("to", "P2");
    await store.getState().runCogoOperation();
    expect(store.getState().cogoResult).not.toBeNull();

    await store.getState().selectDataset(other.id);
    expect(store.getState().cogoResult).toBeNull();
    expect(store.getState().cogoInputs.from).toBe("");
  });
});

describe("COGO store — save (P-04, §4.4)", () => {
  let testDb: SurvemDb;
  let store: SurvemStore;

  beforeEach(() => {
    testDb = createTestDb();
    store = createSurvemStore(testDb, createMemoryStorage());
  });

  afterEach(async () => {
    await destroyTestDb(testDb);
  });

  async function runForward(): Promise<void> {
    const state = store.getState();
    state.setCogoFunction("forward");
    state.setCogoInput("from", "P1");
    state.setCogoInput("azimuth", "45");
    state.setCogoInput("distance", "100");
    await store.getState().runCogoOperation();
    expect(store.getState().cogoResult).not.toBeNull();
  }

  it("saves a derived point with origin derived and version +1 (AC-04, D-35)", async () => {
    const { project, dataset } = await seedCogo(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    const before = await datasetVersion(testDb, project.id, dataset.id);
    await runForward();
    store.getState().setCogoSaveCode("C-01");
    await store.getState().saveCogoResult();

    const saved = store.getState().cogoSavedPoint;
    expect(saved).not.toBeNull();
    expect(saved?.code).toBe("C-01");
    expect(saved?.origin).toBe("derived");
    // v= is the dataset version at COMPUTE time (P-07 m4) — the
    // result's version, not the bumped version after the save.
    expect(saved?.derivedFrom).toBe(
      `cogo:forward:P1:az=45.0000:dist=100.000:v=${store.getState().cogoResult?.datasetVersion}`,
    );
    expect(saved?.description).toBe("Derived from forward from P1");
    expect(saved?.easting).toBeCloseTo(500070.710678, 6);
    expect(store.getState().cogoError).toBeNull();
    expect(await datasetVersion(testDb, project.id, dataset.id)).toBe(
      before + 1,
    );
    // The saved point shows in the reloaded page.
    expect(store.getState().points.map((p) => p.code)).toContain("C-01");
  });

  it("saving with a duplicate code fails with zero bump (AC-05)", async () => {
    const { project, dataset } = await seedCogo(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    const before = await datasetVersion(testDb, project.id, dataset.id);
    await runForward();
    store.getState().setCogoSaveCode("P1");
    await store.getState().saveCogoResult();
    expect(store.getState().cogoSavedPoint).toBeNull();
    expect(store.getState().cogoError).toMatch(/already exists/);
    expect(await datasetVersion(testDb, project.id, dataset.id)).toBe(
      before,
    );
  });

  it("Field runs but cannot save (D-31, AC-07)", async () => {
    const { project, dataset } = await seedCogo(testDb);
    await addMember(project.id, FIELD_ID, "field", testDb, CREATOR);
    store.getState().setActingUserId(FIELD_ID);
    await selectWorkspace(store, project.id, dataset.id);
    await store.getState().loadCogoRole();
    expect(store.getState().cogoRole).toBe("field");
    expect(canSaveCogo(store.getState().cogoRole)).toBe(false);

    // Run works for Field.
    store.getState().setCogoInput("from", "P1");
    store.getState().setCogoInput("to", "P2");
    await store.getState().runCogoOperation();
    expect(store.getState().cogoResult).not.toBeNull();

    // Save is refused by the data layer.
    const before = await datasetVersion(testDb, project.id, dataset.id);
    await runForward();
    store.getState().setCogoSaveCode("C-01");
    await store.getState().saveCogoResult();
    expect(store.getState().cogoSavedPoint).toBeNull();
    expect(store.getState().cogoError).toMatch(/permission denied/);
    expect(await datasetVersion(testDb, project.id, dataset.id)).toBe(
      before,
    );
  });

  it("archived dataset blocks the save but not the run (FR-12)", async () => {
    const { project, dataset } = await seedCogo(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    const archived = await archiveDataset(
      project.id,
      dataset.id,
      testDb,
      CREATOR,
    );
    expect(archived.ok).toBe(true);

    // Run still works on archived data (read).
    store.getState().setCogoInput("from", "P1");
    store.getState().setCogoInput("to", "P2");
    await store.getState().runCogoOperation();
    expect(store.getState().cogoResult).not.toBeNull();

    // Save is frozen (F-08).
    await runForward();
    store.getState().setCogoSaveCode("C-01");
    await store.getState().saveCogoResult();
    expect(store.getState().cogoSavedPoint).toBeNull();
    expect(store.getState().cogoError).toMatch(/archived/);
  });

  it("distance–distance saves the selected solution (D-25)", async () => {
    const { project, dataset } = await seedCogo(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    const state = store.getState();
    state.setCogoFunction("distanceDistance");
    state.setCogoInput("from", "P1");
    state.setCogoInput("radius1", "5");
    state.setCogoInput("to", "P2");
    state.setCogoInput("radius2", "5");
    await store.getState().runCogoOperation();

    const result = store.getState().cogoResult;
    const solutions = (result?.outputs as { solutions: unknown[] }).solutions;
    expect(solutions).toHaveLength(2);
    // Pick the second solution (index 1): the southern one —
    // Pm − h·n with n = (−uy, ux) is (500004.9641, 999999.4019).
    store.getState().setCogoSolutionIndex(1);
    store.getState().setCogoSaveCode("C-02");
    await store.getState().saveCogoResult();
    const saved = store.getState().cogoSavedPoint;
    expect(saved).not.toBeNull();
    expect(saved?.derivedFrom).toContain("sol=1");
    expect(saved?.easting).toBeCloseTo(500004.9641, 4);
    expect(saved?.northing).toBeCloseTo(999999.4019, 4);
  });
});
