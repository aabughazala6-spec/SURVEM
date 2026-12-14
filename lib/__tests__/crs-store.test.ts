/**
 * CRS store tests — SURVEM-PS-09 P-05 (§6.4): readout through
 * the real store, target change clearing, dataset-switch
 * clearing, manual conversion, and the stale-context guard.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findCrsById } from "../crs";
import { SurvemDb } from "../db";
import {
  createMemoryStorage,
  createSurvemStore,
  type SurvemStore,
} from "../store";
import { createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import {
  ADMIN_ID,
  makeDatasetAs,
  seedCrsProject,
} from "./permissions-helpers";

describe("CRS store (PS-09 P-05)", () => {
  let testDb: SurvemDb;
  let store: SurvemStore;

  beforeEach(() => {
    testDb = createTestDb();
    store = createSurvemStore(testDb, createMemoryStorage());
  });

  afterEach(async () => {
    await destroyTestDb(testDb);
  });

  async function seedAndSelect() {
    const { project, dataset: egypt } = await seedCrsProject(testDb);
    const utmCrs = findCrsById("EPSG:32636");
    if (utmCrs === undefined) throw new Error("setup: no EPSG:32636");
    const utm = await makeDatasetAs(
      testDb,
      project.id,
      ADMIN_ID,
      "UTM Dataset",
      "field",
      utmCrs,
    );
    const point = await makePoint(
      testDb,
      project.id,
      utm.id,
      "U1",
      {
        easting: 329899.64304250357,
        northing: 3325016.736225272,
        crs: "EPSG:32636",
      },
      ADMIN_ID,
    );
    store.getState().setActingUserId(ADMIN_ID);
    await store.getState().loadProjects();
    await store.getState().selectProject(project.id);
    await store.getState().selectDataset(utm.id);
    return { project, egypt, utm, point };
  }

  it("converts the selected point; target change clears the readout", async () => {
    const { point } = await seedAndSelect();
    await store.getState().selectPoint(point.id);
    await store.getState().convertSelectedPointAction();
    expect(store.getState().crsReadout?.code).toBe("U1");
    expect(store.getState().crsError).toBeNull();
    store.getState().setCrsTarget("EPSG:32636");
    expect(store.getState().crsReadout).toBeNull();
  });

  it("no selected point is a named message, not a silent no-op", async () => {
    await seedAndSelect();
    await store.getState().convertSelectedPointAction();
    expect(store.getState().crsError).toContain("select a point");
    expect(store.getState().crsWorking).toBe(false);
  });

  it("dataset switch clears CRS state (AC-03)", async () => {
    const { egypt, point } = await seedAndSelect();
    await store.getState().selectPoint(point.id);
    await store.getState().convertSelectedPointAction();
    expect(store.getState().crsReadout).not.toBeNull();
    await store.getState().selectDataset(egypt.id);
    expect(store.getState().crsReadout).toBeNull();
    expect(store.getState().crsError).toBeNull();
    expect(store.getState().crsTarget).toBe("EPSG:4326");
  });

  it("manual conversion validates numeric input by name", async () => {
    await seedAndSelect();
    store.getState().setCrsTarget("EPSG:32636");
    store.getState().setCrsManualAxis("first", "31.2357");
    store.getState().setCrsManualAxis("second", "30.0444");
    store.getState().convertManualAction();
    expect(store.getState().crsManualResult?.converted.kind).toBe("projected");
    store.getState().setCrsManualAxis("first", "not-a-number");
    store.getState().convertManualAction();
    expect(store.getState().crsManualResult).toBeNull();
    expect(store.getState().crsError).toContain("must both be numbers");
  });

  it("m1: readout clears on selection change, update, and archive", async () => {
    const { project, utm, point } = await seedAndSelect();
    const other = await makePoint(
      testDb, project.id, utm.id, "U2",
      { easting: 330000, northing: 3325100, crs: "EPSG:32636" },
      ADMIN_ID,
    );
    await store.getState().loadPoints(0);
    await store.getState().selectPoint(point.id);
    await store.getState().convertSelectedPointAction();
    expect(store.getState().crsReadout?.pointId).toBe(point.id);
    // Selection change retires the old point's readout.
    await store.getState().selectPoint(other.id);
    expect(store.getState().crsReadout).toBeNull();
    await store.getState().convertSelectedPointAction();
    expect(store.getState().crsReadout?.pointId).toBe(other.id);
    // Updating the readout point retires it.
    await store.getState().updatePoint(other.id, { easting: 330100 });
    expect(store.getState().crsReadout).toBeNull();
    await store.getState().convertSelectedPointAction();
    expect(store.getState().crsReadout?.pointId).toBe(other.id);
    // Archiving it retires readout and selection.
    await store.getState().archivePoint(other.id);
    expect(store.getState().crsReadout).toBeNull();
    expect(store.getState().selectedPointId).toBeNull();
    // Clearing the selection retires it too.
    await store.getState().selectPoint(point.id);
    await store.getState().convertSelectedPointAction();
    expect(store.getState().crsReadout).not.toBeNull();
    await store.getState().selectPoint(null);
    expect(store.getState().crsReadout).toBeNull();
  });
});
