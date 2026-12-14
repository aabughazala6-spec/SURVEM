/**
 * Map store tests — SURVEM-PS-08 P-04 (§6.4, §8).
 *
 * The slice through the real store (createSurvemStore on a test
 * Dexie instance): snapshot load with context/counts and zero
 * writes, layer toggles without re-read, search jump and its
 * explicit failure answers (D-83), staleness announcement +
 * explicit reload (D-91), selection sync both ways including
 * the panel-local archived inspection route (D-83), dataset
 * switch clearing, and the stale-context guard (PS-06 m6).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SurvemDb } from "../db";
import { removeMember } from "../memberships";
import { archivePoint } from "../points-status";
import {
  createMemoryStorage,
  createSurvemStore,
  type SurvemStore,
} from "../store";
import { createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import {
  datasetVersion,
  fabricatedPoint,
  seedMapDataset,
} from "./map-data-helpers";
import {
  ADMIN_ID,
  FIELD_ID,
  makeDatasetAs,
  seedCrsProject,
} from "./permissions-helpers";

const SIZE = { width: 800, height: 420 };

async function selectWorkspace(
  store: SurvemStore,
  projectId: string,
  datasetId: string,
  actor: string = ADMIN_ID,
) {
  store.getState().setActingUserId(actor);
  await store.getState().loadProjects();
  await store.getState().selectProject(projectId);
  await store.getState().selectDataset(datasetId);
}

describe("Map store — load, layers, search (P-04, §6.4)", () => {
  let testDb: SurvemDb;
  let store: SurvemStore;

  beforeEach(() => {
    testDb = createTestDb();
    store = createSurvemStore(testDb, createMemoryStorage());
  });

  afterEach(async () => {
    await destroyTestDb(testDb);
  });

  it("loads the snapshot with context and counts, zero writes, no bump", async () => {
    const { project, dataset } = await seedMapDataset(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    const versionBefore = await datasetVersion(
      testDb,
      project.id,
      dataset.id,
    );
    await store.getState().loadMapSnapshotAction();

    const state = store.getState();
    expect(state.mapError).toBeNull();
    expect(state.mapLoaded).toBe(true);
    expect(state.mapLoading).toBe(false);
    expect(state.mapSnapshot?.points).toHaveLength(3);
    expect(state.mapContext?.crs).toBe("EPSG:22992");
    expect(state.mapContext?.units).toBe("metres");
    expect(state.mapContext?.counts.activeLoaded).toBe(3);
    expect(state.mapContext?.datasetVersion).toBe(versionBefore);
    // View stays null until the panel fits with real pixels.
    expect(state.mapView).toBeNull();
    store.getState().fitMapView(SIZE);
    expect(store.getState().mapView).not.toBeNull();
    expect(
      await datasetVersion(testDb, project.id, dataset.id),
    ).toBe(versionBefore);
  });

  it("Field loads and inspects the map — read surface (D-85)", async () => {
    const { project, dataset, points } = await seedMapDataset(testDb);
    await selectWorkspace(store, project.id, dataset.id, FIELD_ID);
    await store.getState().loadMapSnapshotAction();
    expect(store.getState().mapError).toBeNull();
    expect(store.getState().mapSnapshot?.points).toHaveLength(3);
    await store.getState().inspectMapPoint(points[0].id);
    expect(store.getState().selectedPointId).toBe(points[0].id);
    expect(store.getState().mapInspectorPoint?.code).toBe("A1");
  });

  it("layer toggles redraw from the snapshot without re-reading or moving the view", async () => {
    const { project, dataset } = await seedMapDataset(testDb);
    await testDb.points.add(
      fabricatedPoint(dataset.id, { code: "OLD-1", status: "archived" }),
    );
    await selectWorkspace(store, project.id, dataset.id);
    await store.getState().loadMapSnapshotAction();
    store.getState().fitMapView(SIZE);
    const viewBefore = store.getState().mapView;
    const snapshotBefore = store.getState().mapSnapshot;

    store.getState().setMapLayers({ showArchived: true });
    expect(store.getState().mapLayers.showArchived).toBe(true);
    // Same snapshot object (no re-read), same lens (§5.3).
    expect(store.getState().mapSnapshot).toBe(snapshotBefore);
    expect(store.getState().mapView).toBe(viewBefore);
    store.getState().setMapLayers({ showLabels: false, showGrid: false });
    expect(store.getState().mapLayers).toEqual({
      showArchived: true,
      showLabels: false,
      showGrid: false,
    });
  });

  it("search jumps and selects case-insensitively; failures answer explicitly (D-83)", async () => {
    const { project, dataset, points } = await seedMapDataset(testDb);
    await testDb.points.add(
      fabricatedPoint(dataset.id, { code: "OLD-1", status: "archived" }),
    );
    await selectWorkspace(store, project.id, dataset.id);
    await store.getState().loadMapSnapshotAction();
    store.getState().fitMapView(SIZE);

    await store.getState().searchMapCode("a3", SIZE);
    let state = store.getState();
    expect(state.mapSearchMessage).toBeNull();
    expect(state.selectedPointId).toBe(points[2].id);
    expect(state.mapInspectorPoint?.code).toBe("A3");
    expect(state.mapView?.centerEasting).toBe(points[2].easting);
    expect(state.mapView?.centerNorthing).toBe(points[2].northing);
    const viewAfterJump = state.mapView;

    // Absent code: explicit answer, view and selection unmoved.
    await store.getState().searchMapCode("NOPE", SIZE);
    state = store.getState();
    expect(state.mapSearchMessage).toContain("NOPE");
    expect(state.mapView).toBe(viewAfterJump);
    expect(state.selectedPointId).toBe(points[2].id);

    // Archived with its layer off: explicit answer with the fix.
    await store.getState().searchMapCode("OLD-1", SIZE);
    state = store.getState();
    expect(state.mapSearchMessage).toContain("archived");
    expect(state.mapView).toBe(viewAfterJump);

    // Layer on: the jump lands and inspects panel-locally.
    store.getState().setMapLayers({ showArchived: true });
    await store.getState().searchMapCode("old-1", SIZE);
    state = store.getState();
    expect(state.mapSearchMessage).toBeNull();
    expect(state.mapInspectorPoint?.code).toBe("OLD-1");
    expect(state.mapInspectedArchivedId).not.toBeNull();
    // Shared selection cleared so table and card agree (D-83).
    expect(state.selectedPointId).toBeNull();
  });

  it("inspecting an active point drives the shared selection; table selection mirrors into the card", async () => {
    const { project, dataset, points } = await seedMapDataset(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    await store.getState().loadMapSnapshotAction();

    await store.getState().inspectMapPoint(points[1].id);
    expect(store.getState().selectedPointId).toBe(points[1].id);
    expect(store.getState().mapInspectorPoint?.code).toBe("A2");
    expect(store.getState().mapInspectedArchivedId).toBeNull();

    // Selection made outside the map (table) syncs into the card.
    await store.getState().selectPoint(points[0].id);
    await store.getState().syncMapInspectorToSelection();
    expect(store.getState().mapInspectorPoint?.code).toBe("A1");

    // Clearing the selection clears the card.
    await store.getState().selectPoint(null);
    await store.getState().syncMapInspectorToSelection();
    expect(store.getState().mapInspectorPoint).toBeNull();

    // Empty-space clear: both card and selection.
    await store.getState().inspectMapPoint(points[2].id);
    await store.getState().clearMapSelection();
    expect(store.getState().selectedPointId).toBeNull();
    expect(store.getState().mapInspectorPoint).toBeNull();
  });
});

describe("Map store — staleness, switch, races (P-04, D-91/m6)", () => {
  let testDb: SurvemDb;
  let store: SurvemStore;

  beforeEach(() => {
    testDb = createTestDb();
    store = createSurvemStore(testDb, createMemoryStorage());
  });

  afterEach(async () => {
    await destroyTestDb(testDb);
  });

  it("announces staleness after a data change and reloads only explicitly (D-91)", async () => {
    const { project, dataset } = await seedMapDataset(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    await store.getState().loadMapSnapshotAction();
    store.getState().fitMapView(SIZE);
    const snapshotBefore = store.getState().mapSnapshot;
    const viewBefore = store.getState().mapView;

    await store.getState().checkMapFreshnessAction();
    expect(store.getState().mapStale).toBeNull();

    // A point added through the data layer moves version+count.
    await makePoint(
      testDb,
      project.id,
      dataset.id,
      "A4",
      { easting: 500_300 },
      ADMIN_ID,
    );
    await store.getState().checkMapFreshnessAction();
    const stale = store.getState().mapStale;
    expect(stale?.stale).toBe(true);
    expect(stale?.currentPointCount).toBe(4);
    // The drawing still shows the old snapshot — no silent update.
    expect(store.getState().mapSnapshot).toBe(snapshotBefore);
    expect(store.getState().mapSnapshot?.points).toHaveLength(3);

    await store.getState().loadMapSnapshotAction();
    const state = store.getState();
    expect(state.mapStale).toBeNull();
    expect(state.mapSnapshot?.points).toHaveLength(4);
    // Explicit reload keeps the user's lens.
    expect(state.mapView).toBe(viewBefore);
  });

  it("archiving a point after load also announces staleness", async () => {
    const { project, dataset, points } = await seedMapDataset(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    await store.getState().loadMapSnapshotAction();
    const archived = await archivePoint(
      project.id,
      dataset.id,
      points[0].id,
      testDb,
      ADMIN_ID,
    );
    expect(archived.ok).toBe(true);
    await store.getState().checkMapFreshnessAction();
    expect(store.getState().mapStale?.stale).toBe(true);
  });

  it("dataset switch clears all map state (AC-03)", async () => {
    const { project, dataset } = await seedMapDataset(testDb);
    const other = await makeDatasetAs(
      testDb,
      project.id,
      ADMIN_ID,
      "Dataset B",
    );
    await selectWorkspace(store, project.id, dataset.id);
    await store.getState().loadMapSnapshotAction();
    store.getState().fitMapView(SIZE);
    store.getState().setMapLayers({ showArchived: true });
    expect(store.getState().mapLoaded).toBe(true);

    await store.getState().selectDataset(other.id);
    const state = store.getState();
    expect(state.mapSnapshot).toBeNull();
    expect(state.mapContext).toBeNull();
    expect(state.mapLoaded).toBe(false);
    expect(state.mapView).toBeNull();
    expect(state.mapLayers.showArchived).toBe(false);
    expect(state.mapInspectorPoint).toBeNull();
    expect(state.mapStale).toBeNull();
  });

  it("a load landing after a dataset switch never repopulates the old context (m6)", async () => {
    const { project, dataset } = await seedMapDataset(testDb);
    const other = await makeDatasetAs(
      testDb,
      project.id,
      ADMIN_ID,
      "Dataset B",
    );
    await selectWorkspace(store, project.id, dataset.id);

    // Delay the snapshot's read transaction so the dataset
    // switch lands first; without the context guard the stale
    // snapshot would be written into dataset B's map state.
    const original = testDb.transaction.bind(testDb);
    const spy = vi
      .spyOn(testDb, "transaction")
      .mockImplementation((async (...args: unknown[]) => {
        if (args[0] === "r") {
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        return (original as (...a: unknown[]) => Promise<unknown>)(
          ...args,
        );
      }) as typeof testDb.transaction);
    try {
      const loading = store.getState().loadMapSnapshotAction();
      await store.getState().selectDataset(other.id);
      await loading;
    } finally {
      spy.mockRestore();
    }
    const state = store.getState();
    expect(state.activeDatasetId).toBe(other.id);
    expect(state.mapSnapshot).toBeNull();
    expect(state.mapLoaded).toBe(false);
    expect(state.mapError).toBeNull();
  });

  it("an empty dataset loads with the empty assessment, not an error", async () => {
    const { project, dataset } = await seedCrsProject(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    await store.getState().loadMapSnapshotAction();
    const state = store.getState();
    expect(state.mapError).toBeNull();
    expect(state.mapContext?.assessment.kind).toBe("empty");
    expect(state.mapContext?.counts.activeLoaded).toBe(0);
    store.getState().fitMapView(SIZE);
    expect(store.getState().mapView).not.toBeNull();
  });
});

describe("Map store — P-07 fixes (M2/M3/m2)", () => {
  let testDb: SurvemDb;
  let store: SurvemStore;

  beforeEach(() => {
    testDb = createTestDb();
    store = createSurvemStore(testDb, createMemoryStorage());
  });

  afterEach(async () => {
    await destroyTestDb(testDb);
  });

  it("table selection retires an archived inspection (M2 exact sequence)", async () => {
    const { project, dataset, points } = await seedMapDataset(testDb);
    const archived = fabricatedPoint(dataset.id, {
      code: "OLD-1",
      status: "archived",
      easting: 500_050,
    });
    await testDb.points.add(archived);
    await selectWorkspace(store, project.id, dataset.id);
    await store.getState().loadMapSnapshotAction();
    store.getState().setMapLayers({ showArchived: true });

    // Inspect archived A on the map: card A, shared selection cleared.
    await store.getState().inspectMapPoint(archived.id);
    expect(store.getState().mapInspectorPoint?.code).toBe("OLD-1");
    expect(store.getState().mapInspectedArchivedId).toBe(archived.id);
    expect(store.getState().selectedPointId).toBeNull();

    // Click active B in the table: card and ring target follow B.
    await store.getState().selectPoint(points[1].id);
    await store.getState().syncMapInspectorToSelection();
    const state = store.getState();
    expect(state.selectedPointId).toBe(points[1].id);
    expect(state.mapInspectorPoint?.code).toBe("A2");
    expect(state.mapInspectedArchivedId).toBeNull();
    // Panel ring target is archivedId ?? selectedPointId = B.
    expect(state.mapInspectedArchivedId ?? state.selectedPointId).toBe(
      points[1].id,
    );
  });

  it("overlap count threads through and alternative keeps a way back (M3)", async () => {
    const { project, dataset } = await seedMapDataset(testDb);
    const coincident = Array.from({ length: 30 }, (_, i) =>
      fabricatedPoint(dataset.id, {
        code: `C${String(i).padStart(2, "0")}`,
        easting: 500_000,
        northing: 1_000_000,
      }),
    );
    await testDb.points.bulkAdd(coincident);
    await selectWorkspace(store, project.id, dataset.id);
    await store.getState().loadMapSnapshotAction();
    const snapshotPoints = store.getState().mapSnapshot?.points ?? [];
    const byCode = (code: string) =>
      snapshotPoints.find((point) => point.code === code);
    const winner = byCode("C00");
    const alternatives = Array.from({ length: 20 }, (_, i) =>
      byCode(`C${String(i + 1).padStart(2, "0")}`),
    ).filter((point) => point !== undefined);
    expect(winner).toBeDefined();
    expect(alternatives).toHaveLength(20);

    await store
      .getState()
      .inspectMapPoint(winner?.id ?? "", alternatives, 30);
    expect(store.getState().mapInspectorPoint?.code).toBe("C00");
    expect(store.getState().mapInspectorCandidateCount).toBe(30);
    expect(store.getState().mapInspectorAlternatives).toHaveLength(20);

    // Inspect an alternative (panel path: no alternatives arg):
    // the original winner is offered back, total preserved.
    const c01 = byCode("C01");
    await store.getState().inspectMapPoint(c01?.id ?? "");
    expect(store.getState().mapInspectorPoint?.code).toBe("C01");
    expect(store.getState().mapInspectorCandidateCount).toBe(30);
    expect(
      store.getState().mapInspectorAlternatives.map((point) => point.code),
    ).toContain("C00");

    // And back to the winner.
    await store.getState().inspectMapPoint(winner?.id ?? "");
    expect(store.getState().mapInspectorPoint?.code).toBe("C00");
    expect(store.getState().mapInspectorCandidateCount).toBe(30);
    expect(
      store.getState().mapInspectorAlternatives.map((point) => point.code),
    ).toContain("C01");
  });

  it("revoked membership clears the held drawing on reload (m2)", async () => {
    const { project, dataset, points } = await seedMapDataset(testDb);
    await selectWorkspace(store, project.id, dataset.id, FIELD_ID);
    await store.getState().loadMapSnapshotAction();
    store.getState().fitMapView(SIZE);
    await store.getState().inspectMapPoint(points[0].id);
    expect(store.getState().mapSnapshot).not.toBeNull();
    expect(store.getState().mapInspectorPoint?.code).toBe("A1");

    const removed = await removeMember(
      project.id,
      FIELD_ID,
      testDb,
      ADMIN_ID,
    );
    expect(removed.ok).toBe(true);
    await store.getState().loadMapSnapshotAction();

    const state = store.getState();
    expect(state.mapSnapshot).toBeNull();
    expect(state.mapContext).toBeNull();
    expect(state.mapLoaded).toBe(false);
    expect(state.mapView).toBeNull();
    expect(state.mapInspectorPoint).toBeNull();
    expect(state.mapStale).toBeNull();
    expect(state.mapError).toContain("not found");
  });
});
