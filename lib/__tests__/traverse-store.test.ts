/**
 * Traverse store tests — SURVEM-PS-05 P-04 (§6.4, §8).
 *
 * The slice through the real store (createSurvemStore on a test
 * Dexie instance): evaluate the closed square and a link, save a
 * run, apply it as adjusted points, and prove the gates — Field
 * evaluates but cannot save or apply, an archived dataset blocks
 * saves but not evaluation, a non-member gets the dataset
 * not-found error, degenerate inputs surface by name, raw circle
 * readings convert at entry (D-40), and a dataset switch clears
 * the transient state (AC-03).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { archiveDataset } from "../datasets";
import { SurvemDb } from "../db";
import { getDatasetById } from "../datasets";
import { LOCAL_USER_ID } from "../local-user";
import { addMember } from "../memberships";
import {
  createMemoryStorage,
  createSurvemStore,
  type SurvemStore,
} from "../store";
import { canWriteTraverse } from "../traverse-store";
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

async function seedSquare(db: SurvemDb) {
  const project = await makeProject(db, "Cairo Metro", CREATOR);
  const dataset = await makeDataset(
    db,
    project.id,
    "Field A",
    "field",
    TEST_CRS,
    CREATOR,
  );
  // 100×100 square, clockwise walk, interior on the right — the
  // same square as the P-02 pure tests and the P-03 helpers.
  await makePoint(db, project.id, dataset.id, "S1", {
    easting: 500000,
    northing: 1000000,
  }, CREATOR);
  await makePoint(db, project.id, dataset.id, "S2", {
    easting: 500000,
    northing: 1000100,
  }, CREATOR);
  await makePoint(db, project.id, dataset.id, "S3", {
    easting: 500100,
    northing: 1000100,
  }, CREATOR);
  await makePoint(db, project.id, dataset.id, "S4", {
    easting: 500100,
    northing: 1000000,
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

/** Fill the form for the closed 100×100 square (zero misclosure). */
function fillSquareForm(store: SurvemStore) {
  const state = store.getState();
  state.setTraverseInput("startPointCode", "S1");
  state.setTraverseInput("backsightPointCode", "S4");
  state.setTraverseInput("closingPointCode", "S1");
  const legs: [string, string][] = [
    ["S1", "S2"],
    ["S2", "S3"],
    ["S3", "S4"],
    ["S4", "S1"],
  ];
  // The form starts with 2 leg rows; add 2 more (chained).
  store.getState().addTraverseLeg();
  store.getState().addTraverseLeg();
  legs.forEach(([from, to], i) => {
    store.getState().setTraverseLeg(i, "fromCode", from);
    store.getState().setTraverseLeg(i, "toCode", to);
    store.getState().setTraverseLeg(i, "angleDeg", "90");
    store.getState().setTraverseLeg(i, "horizontalDistance", "100");
  });
}

/** Fill the form for the S1 → S2 → S3 link (zero misclosure). */
function fillLinkForm(store: SurvemStore) {
  const state = store.getState();
  state.setTraverseType("link");
  state.setTraverseInput("startPointCode", "S1");
  state.setTraverseInput("backsightPointCode", "S4");
  state.setTraverseInput("closingPointCode", "S3");
  state.setTraverseInput("closingAzimuth", "180");
  state.setTraverseInput("closingStationAngle", "90");
  const legs: [string, string][] = [
    ["S1", "S2"],
    ["S2", "S3"],
  ];
  legs.forEach(([from, to], i) => {
    store.getState().setTraverseLeg(i, "fromCode", from);
    store.getState().setTraverseLeg(i, "toCode", to);
    store.getState().setTraverseLeg(i, "angleDeg", "90");
    store.getState().setTraverseLeg(i, "horizontalDistance", "100");
  });
}

describe("Traverse store — evaluate (P-04, §6.4)", () => {
  let testDb: SurvemDb;
  let store: SurvemStore;

  beforeEach(() => {
    testDb = createTestDb();
    store = createSurvemStore(testDb, createMemoryStorage());
  });

  afterEach(async () => {
    await destroyTestDb(testDb);
  });

  it("evaluates the closed square with zero misclosure and no version bump (AC-01)", async () => {
    const { project, dataset } = await seedSquare(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    const versionBefore = await datasetVersion(
      testDb,
      project.id,
      dataset.id,
    );
    fillSquareForm(store);
    await store.getState().computeTraverseOperation();

    const state = store.getState();
    expect(state.traverseError).toBeNull();
    expect(state.traverseWorking).toBe(false);
    const result = state.traverseResult;
    expect(result).not.toBeNull();
    expect(result?.angularMisclosure).toBe(0);
    expect(result?.linearMisclosure).toBe(0);
    expect(result?.relativePrecision).toBeNull();
    expect(result?.exceedsTolerance).toBe(false);
    expect(result?.adjustedCoordinates).toHaveLength(5);
    expect(result?.adjustedCoordinates[1]).toEqual({
      stationCode: "S2",
      easting: 500000,
      northing: 1000100,
    });
    expect(
      await datasetVersion(testDb, project.id, dataset.id),
    ).toBe(versionBefore);
  });

  it("evaluates a link with zero misclosure (D-37)", async () => {
    const { project, dataset } = await seedSquare(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    fillLinkForm(store);
    await store.getState().computeTraverseOperation();

    const state = store.getState();
    expect(state.traverseError).toBeNull();
    const result = state.traverseResult;
    expect(result).not.toBeNull();
    expect(result?.angularMisclosure).toBe(0);
    expect(result?.linearMisclosure).toBe(0);
    expect(result?.adjustedCoordinates).toHaveLength(3);
  });

  it("surfaces a degenerate input by name and exits the working state (D-49)", async () => {
    const { project, dataset } = await seedSquare(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    fillSquareForm(store);
    store.getState().setTraverseLeg(0, "angleDeg", "0");
    await store.getState().computeTraverseOperation();

    const state = store.getState();
    expect(state.traverseResult).toBeNull();
    expect(state.traverseWorking).toBe(false);
    expect(state.traverseError).toContain(
      "interior angle out of range (0, 360)",
    );
    // The form is usable again: a good run proceeds normally.
    store.getState().setTraverseLeg(0, "angleDeg", "90");
    await store.getState().computeTraverseOperation();
    expect(store.getState().traverseResult).not.toBeNull();
    expect(store.getState().traverseError).toBeNull();
  });

  it("converts a raw circle reading into the interior angle on blur (D-40)", async () => {
    const { project, dataset } = await seedSquare(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    store.getState().setTraverseLegRawReading(0, "270");
    store.getState().convertTraverseLegRawReading(0);
    const leg = store.getState().traverseInputs.legs[0];
    expect(leg.angleDeg).toBe("90");
    expect(leg.rawReading).toBe("");
    // A non-numeric reading is a clear error, not a silent value.
    store.getState().setTraverseLegRawReading(0, "abc");
    store.getState().convertTraverseLegRawReading(0);
    expect(store.getState().traverseError).toContain(
      "leg 1 raw circle reading must be a number",
    );
  });

  it("a closed traverse closes on its start point (§4.2)", async () => {
    const { project, dataset } = await seedSquare(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    const state = store.getState();
    state.setTraverseType("link");
    state.setTraverseInput("startPointCode", "S1");
    state.setTraverseInput("closingPointCode", "S3");
    state.setTraverseInput("closingAzimuth", "180");
    state.setTraverseType("closed");
    const inputs = store.getState().traverseInputs;
    expect(inputs.closingPointCode).toBe("S1");
    expect(inputs.closingAzimuth).toBe("");
  });

  it("adds chained legs and never drops below 2", async () => {
    const { project, dataset } = await seedSquare(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    const state = store.getState();
    state.setTraverseLeg(0, "toCode", "S2");
    state.setTraverseLeg(1, "fromCode", "S2");
    state.setTraverseLeg(1, "toCode", "S3");
    state.addTraverseLeg();
    const legs = store.getState().traverseInputs.legs;
    expect(legs).toHaveLength(3);
    expect(legs[2].fromCode).toBe("S3");
    store.getState().removeTraverseLeg(2);
    expect(store.getState().traverseInputs.legs).toHaveLength(2);
    store.getState().removeTraverseLeg(1);
    expect(store.getState().traverseInputs.legs).toHaveLength(2);
  });
});

describe("Traverse store — save and apply (P-04, D-47)", () => {
  let testDb: SurvemDb;
  let store: SurvemStore;

  beforeEach(() => {
    testDb = createTestDb();
    store = createSurvemStore(testDb, createMemoryStorage());
  });

  afterEach(async () => {
    await destroyTestDb(testDb);
  });

  async function computeAndSave() {
    const { project, dataset } = await seedSquare(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    fillSquareForm(store);
    await store.getState().computeTraverseOperation();
    const versionBefore = await datasetVersion(
      testDb,
      project.id,
      dataset.id,
    );
    store.getState().setTraverseSaveName("TR-01");
    await store.getState().saveTraverseRunAction();
    return { project, dataset, versionBefore };
  }

  it("saves a run without bumping the version and lists it (AC-04)", async () => {
    const { project, dataset, versionBefore } = await computeAndSave();
    const state = store.getState();
    expect(state.traverseError).toBeNull();
    expect(state.traverseSavedRun?.name).toBe("TR-01");
    expect(state.traverseRuns).toHaveLength(1);
    expect(state.traverseRuns[0].status).toBe("computed");
    expect(
      await datasetVersion(testDb, project.id, dataset.id),
    ).toBe(versionBefore);
  });

  it("applies a run as adjusted points with exactly +1 version (AC-08)", async () => {
    const { project, dataset, versionBefore } = await computeAndSave();
    const saved = store.getState().traverseSavedRun;
    expect(saved).not.toBeNull();
    store.getState().openTraverseApply(saved!);
    // Prefilled codes use the -ADJ suggestion (§4.4).
    expect(store.getState().traverseApplyCodes).toEqual({
      S2: "S2-ADJ",
      S3: "S3-ADJ",
      S4: "S4-ADJ",
    });
    expect(store.getState().traverseApplyDescription).toBe(
      "Adjusted from traverse TR-01",
    );
    await store.getState().applyTraverseRun();

    const state = store.getState();
    expect(state.traverseError).toBeNull();
    expect(state.traverseAppliedResult?.points).toHaveLength(3);
    expect(
      state.traverseAppliedResult?.points.map((p) => p.code),
    ).toEqual(["S2-ADJ", "S3-ADJ", "S4-ADJ"]);
    expect(
      state.traverseAppliedResult?.points[0].origin,
    ).toBe("adjusted");
    expect(state.traverseAppliedResult?.datasetVersion).toBe(
      versionBefore + 1,
    );
    expect(
      await datasetVersion(testDb, project.id, dataset.id),
    ).toBe(versionBefore + 1);
    expect(state.traverseRuns[0].status).toBe("applied");
    // The applied points show in the reloaded points list.
    expect(state.points.map((p) => p.code)).toContain("S2-ADJ");
  });

  it("a second apply of the same run is refused (AC-08)", async () => {
    const { project, dataset } = await computeAndSave();
    const saved = store.getState().traverseSavedRun;
    expect(saved).not.toBeNull();
    store.getState().openTraverseApply(saved!);
    await store.getState().applyTraverseRun();
    expect(store.getState().traverseError).toBeNull();
    // The store still holds the applied run id: applying again fails
    // at the data layer with the named error.
    await store.getState().applyTraverseRun();
    expect(store.getState().traverseError).toContain(
      "traverse run already applied",
    );
  });
});

describe("Traverse store — gates (P-04, §6.5)", () => {
  let testDb: SurvemDb;
  let store: SurvemStore;

  beforeEach(() => {
    testDb = createTestDb();
    store = createSurvemStore(testDb, createMemoryStorage());
  });

  afterEach(async () => {
    await destroyTestDb(testDb);
  });

  it("Field evaluates but cannot save or apply (D-48, AC-07)", async () => {
    const { project, dataset } = await seedSquare(testDb);
    await addMember(project.id, FIELD_ID, "field", testDb, CREATOR);
    await selectWorkspace(store, project.id, dataset.id);
    store.getState().setActingUserId(FIELD_ID);
    await store.getState().loadTraverseRole();
    expect(canWriteTraverse(store.getState().traverseRole)).toBe(false);
    fillSquareForm(store);
    await store.getState().computeTraverseOperation();
    expect(store.getState().traverseResult).not.toBeNull();
    expect(store.getState().traverseError).toBeNull();
    store.getState().setTraverseSaveName("TR-01");
    await store.getState().saveTraverseRunAction();
    expect(store.getState().traverseError).toContain("permission denied");
    expect(store.getState().traverseSavedRun).toBeNull();
  });

  it("a non-member gets the dataset not-found error (AC-07)", async () => {
    const { project, dataset } = await seedSquare(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    store.getState().setActingUserId(OUTSIDER_ID);
    fillSquareForm(store);
    await store.getState().computeTraverseOperation();
    expect(store.getState().traverseResult).toBeNull();
    expect(store.getState().traverseError).toContain(
      `dataset ${dataset.id} not found in project ${project.id}`,
    );
  });

  it("an archived dataset blocks saves but not evaluation (§5.1 invariant 4)", async () => {
    const { project, dataset } = await seedSquare(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    fillSquareForm(store);
    await store.getState().computeTraverseOperation();
    expect(store.getState().traverseResult).not.toBeNull();
    await archiveDataset(project.id, dataset.id, testDb, CREATOR);
    // Evaluation still works on the archived dataset (a read).
    await store.getState().computeTraverseOperation();
    expect(store.getState().traverseResult).not.toBeNull();
    expect(store.getState().traverseError).toBeNull();
    // Saving is frozen.
    store.getState().setTraverseSaveName("TR-01");
    await store.getState().saveTraverseRunAction();
    expect(store.getState().traverseError).toContain("archived");
  });

  it("a dataset switch clears the transient traverse state (AC-03)", async () => {
    const { project, dataset } = await seedSquare(testDb);
    const other = await makeDataset(
      testDb,
      project.id,
      "Field B",
      "field",
      TEST_CRS,
      CREATOR,
    );
    await selectWorkspace(store, project.id, dataset.id);
    fillSquareForm(store);
    await store.getState().computeTraverseOperation();
    expect(store.getState().traverseResult).not.toBeNull();
    await store.getState().selectDataset(other.id);
    const state = store.getState();
    expect(state.traverseResult).toBeNull();
    expect(state.traverseInputs.startPointCode).toBe("");
    expect(state.traverseRuns).toHaveLength(0);
  });

  it("adding a leg clears the shown result (P-07 review m4)", async () => {
    const { project, dataset } = await seedSquare(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    fillSquareForm(store);
    await store.getState().computeTraverseOperation();
    expect(store.getState().traverseResult).not.toBeNull();
    store.getState().addTraverseLeg();
    const state = store.getState();
    expect(state.traverseInputs.legs).toHaveLength(5);
    expect(state.traverseResult).toBeNull();
    expect(state.traverseSavedRun).toBeNull();
  });

  it("saved runs page newest-first; older pages append (P-07 review m5)", async () => {
    const { project, dataset } = await seedSquare(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    fillSquareForm(store);
    await store.getState().computeTraverseOperation();
    store.getState().setTraverseSaveName("TR-01");
    await store.getState().saveTraverseRunAction();
    const saved = store.getState().traverseSavedRun;
    expect(saved).not.toBeNull();
    if (saved === null) return;
    // 104 clones of the saved record, each newer than the last —
    // 105 runs total, one more than a page.
    const clones = Array.from({ length: 104 }, (_, i) => ({
      ...saved,
      id: crypto.randomUUID(),
      name: `TR-C${i + 1}`,
      createdAt: saved.createdAt + i + 1,
      updatedAt: saved.createdAt + i + 1,
    }));
    await testDb.traverses.bulkAdd(clones);

    await store.getState().loadTraverseRuns();
    let state = store.getState();
    expect(state.traverseRuns).toHaveLength(100);
    expect(state.traverseRunsHasMore).toBe(true);
    // Newest first: the last clone leads, TR-01 is not on page 1.
    expect(state.traverseRuns[0].name).toBe("TR-C104");
    expect(state.traverseRuns.some((run) => run.name === "TR-01")).toBe(
      false,
    );

    await store.getState().loadMoreTraverseRuns();
    state = store.getState();
    expect(state.traverseRuns).toHaveLength(105);
    expect(state.traverseRunsHasMore).toBe(false);
    expect(state.traverseRuns[104].name).toBe("TR-01");
  });
});
