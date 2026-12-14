/**
 * Map acceptance tests — SURVEM-PS-08 P-06 (§8 AC-02/04/05/06/08).
 *
 * P-02–P-05 prove the pure layer, data layer, store and panel in
 * isolation; this file fills the COMPOSED journeys as the panel
 * drives them: load → fit → scene → hit-test at the scene's own
 * coordinates → inspect → selection/inspector/ring agreeing;
 * selection sync map↔table both ways incl. panel-local archived;
 * the D-91 announce→reload cycle; search-jump framing; archived
 * distinction in scene + hit-test; geographic vs projected scale
 * bar/readout; determinism across reloads and shuffling.
 * Degenerate cases: map-acceptance-degenerate.test.ts. Browser:
 * e2e/map-smoke.spec.ts. AC-09: scripts/benchmark-map.ts.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import { formatCoordinateReadout, worldToScreen } from "../map-geometry";
import { buildMapPointIndex, hitTestMap } from "../map-index";
import { buildMapScene, selectDisplayedPoints } from "../map-scene";
import {
  DEFAULT_MAP_LAYERS,
  type MapScene,
  type PointsCommand,
} from "../map-types";
import {
  createMemoryStorage,
  createSurvemStore,
  type SurvemStore,
} from "../store";
import type { CrsDescriptor } from "../types";
import { createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import {
  datasetVersion,
  fabricatedPoint,
  loadedSnapshot,
  seedMapDataset,
} from "./map-data-helpers";
import { ADMIN_ID, makeDatasetAs } from "./permissions-helpers";

const SIZE = { width: 800, height: 420 };
const GEOGRAPHIC_CRS: CrsDescriptor = {
  id: "EPSG:4326",
  name: "WGS84",
  family: "wgs84-geographic",
};

async function selectWorkspace(
  store: SurvemStore,
  projectId: string,
  datasetId: string,
) {
  store.getState().setActingUserId(ADMIN_ID);
  await store.getState().loadProjects();
  await store.getState().selectProject(projectId);
  await store.getState().selectDataset(datasetId);
}

/** The scene exactly as MapPanel builds it from store state. */
function sceneFromStore(store: SurvemStore): MapScene {
  const state = store.getState();
  if (state.mapSnapshot === null || state.mapView === null) {
    throw new Error("setup failed: no snapshot/view in store");
  }
  return buildMapScene({
    snapshot: state.mapSnapshot,
    view: state.mapView,
    layers: state.mapLayers,
    size: SIZE,
    selectedPointId:
      state.mapInspectedArchivedId ?? state.selectedPointId,
  });
}

function pointsBatches(scene: MapScene): PointsCommand[] {
  return scene.commands.filter(
    (command): command is PointsCommand => command.type === "points",
  );
}

describe("Map acceptance — composed journeys (P-06, §8)", () => {
  let testDb: SurvemDb;
  let store: SurvemStore;

  beforeEach(() => {
    testDb = createTestDb();
    store = createSurvemStore(testDb, createMemoryStorage());
  });

  afterEach(async () => {
    await destroyTestDb(testDb);
  });

  it("load → fit → scene → hit-test → inspect agree end to end (AC-04)", async () => {
    const { project, dataset, points } = await seedMapDataset(testDb);
    await testDb.points.bulkAdd([
      fabricatedPoint(dataset.id, {
        code: "OLD-1",
        status: "archived",
        easting: 500_050,
        northing: 1_000_050,
      }),
      fabricatedPoint(dataset.id, {
        code: "BAD-1",
        easting: Number.NaN,
      }),
    ]);
    await selectWorkspace(store, project.id, dataset.id);
    const versionBefore = await datasetVersion(
      testDb,
      project.id,
      dataset.id,
    );
    await store.getState().loadMapSnapshotAction();
    store.getState().fitMapView(SIZE);
    // Context and scene counts are the same derivation (§4.1):
    // 3 active shown, 1 archived hidden, 1 undrawable counted.
    const state = store.getState();
    expect(state.mapContext?.counts).toMatchObject({
      activeLoaded: 4,
      archivedLoaded: 1,
      undrawable: 1,
      undrawableCodes: ["BAD-1"],
    });
    const scene = sceneFromStore(store);
    expect(scene.counts).toMatchObject({
      displayedActive: 3,
      displayedArchived: 0,
      inFrame: 3,
    });
    expect(scene.counts.activeLoaded).toBe(
      state.mapContext?.counts.activeLoaded,
    );
    // Hit-test at the scene's OWN screen position for A3 — the
    // coordinates the canvas draws are the ones that pick.
    const active = pointsBatches(scene).find(
      (batch) => batch.status === "active",
    );
    const a3Scene = active?.points.find((point) => point.code === "A3");
    if (a3Scene === undefined || state.mapSnapshot === null ||
        state.mapView === null) {
      throw new Error("setup failed: A3 not in scene");
    }
    const index = buildMapPointIndex(
      selectDisplayedPoints(state.mapSnapshot.points, state.mapLayers),
    );
    const hit = hitTestMap(index, state.mapView, SIZE, {
      x: a3Scene.x,
      y: a3Scene.y,
    });
    expect(hit?.point.id).toBe(points[2].id);
    expect(hit?.distancePx).toBeLessThan(1e-9);

    await store.getState().inspectMapPoint(
      hit?.point.id ?? "",
      hit?.alternatives ?? [],
    );
    const after = store.getState();
    expect(after.selectedPointId).toBe(points[2].id);
    expect(after.mapInspectorPoint?.code).toBe("A3");
    expect(after.mapInspectorPoint?.easting).toBe(points[2].easting);
    // The rebuilt scene rings and labels the inspected point at
    // the same screen position it was picked from.
    const selectedScene = sceneFromStore(store);
    const ring = selectedScene.commands.find(
      (command) => command.type === "selected",
    );
    expect(ring).toMatchObject({ id: points[2].id, x: a3Scene.x, y: a3Scene.y });
    expect(
      selectedScene.commands.some(
        (command) => command.type === "label" && command.code === "A3",
      ),
    ).toBe(true);
    // Empty-space click: hit-test misses, clear empties both the
    // shared selection and the card, and no interaction moved
    // the dataset version (FR-09).
    const miss = hitTestMap(index, state.mapView, SIZE, { x: 2, y: 2 });
    expect(miss).toBeNull();
    await store.getState().clearMapSelection();
    expect(store.getState().selectedPointId).toBeNull();
    expect(store.getState().mapInspectorPoint).toBeNull();
    expect(
      sceneFromStore(store).commands.some(
        (command) => command.type === "selected",
      ),
    ).toBe(false);
    expect(await datasetVersion(testDb, project.id, dataset.id)).toBe(
      versionBefore,
    );
  });

  it("selection syncs map↔table both ways; archived inspection stays panel-local (AC-04/06)", async () => {
    const { project, dataset, points } = await seedMapDataset(testDb);
    const archived = fabricatedPoint(dataset.id, {
      code: "OLD-1",
      status: "archived",
      easting: 500_050,
      northing: 1_000_050,
    });
    await testDb.points.add(archived);
    await selectWorkspace(store, project.id, dataset.id);
    await store.getState().loadMapSnapshotAction();
    store.getState().fitMapView(SIZE);
    // Table → map: selecting in the table mirrors into the card
    // and the scene ring follows the shared selection.
    await store.getState().selectPoint(points[0].id);
    await store.getState().syncMapInspectorToSelection();
    expect(store.getState().mapInspectorPoint?.code).toBe("A1");
    expect(
      sceneFromStore(store).commands.find(
        (command) => command.type === "selected",
      ),
    ).toMatchObject({ id: points[0].id });
    // Map → table: inspecting on the map drives the shared
    // selection the table highlight reads.
    await store.getState().inspectMapPoint(points[1].id);
    expect(store.getState().selectedPointId).toBe(points[1].id);
    // Archived (layer on): full card, panel-local — the shared
    // selection clears so table and card never disagree, and
    // the ring follows the archived inspection.
    store.getState().setMapLayers({ showArchived: true });
    await store.getState().inspectMapPoint(archived.id);
    const state = store.getState();
    expect(state.mapInspectorPoint?.code).toBe("OLD-1");
    expect(state.mapInspectedArchivedId).toBe(archived.id);
    expect(state.selectedPointId).toBeNull();
    expect(
      sceneFromStore(store).commands.find(
        (command) => command.type === "selected",
      ),
    ).toMatchObject({ id: archived.id });
    // A table-side sync does not steal the archived card.
    await store.getState().syncMapInspectorToSelection();
    expect(store.getState().mapInspectorPoint?.code).toBe("OLD-1");
  });

  it("staleness announces, drawing holds, explicit reload lands the new point (AC-08, D-91)", async () => {
    const { project, dataset } = await seedMapDataset(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    await store.getState().loadMapSnapshotAction();
    store.getState().fitMapView(SIZE);
    const viewBefore = store.getState().mapView;
    // A point added through the data layer (the same-workspace
    // form path) moves the data past the snapshot.
    await makePoint(
      testDb,
      project.id,
      dataset.id,
      "A4",
      { easting: 500_300, northing: 1_000_200 },
      ADMIN_ID,
    );
    await store.getState().checkMapFreshnessAction();
    const stale = store.getState();
    expect(stale.mapStale?.stale).toBe(true);
    expect(stale.mapStale?.snapshotPointCount).toBe(3);
    expect(stale.mapStale?.currentPointCount).toBe(4);
    // The held drawing does NOT silently gain the point, and
    // search honestly answers from the snapshot it shows.
    expect(stale.mapSnapshot?.points).toHaveLength(3);
    await store.getState().searchMapCode("A4", SIZE);
    expect(store.getState().mapSearchMessage).toContain("A4");
    // Explicit reload: announcement clears, the lens is kept,
    // the inspector clears, and the new point is in the scene
    // and searchable.
    await store.getState().loadMapSnapshotAction();
    const reloaded = store.getState();
    expect(reloaded.mapStale).toBeNull();
    expect(reloaded.mapSnapshot?.points).toHaveLength(4);
    expect(reloaded.mapView).toBe(viewBefore);
    expect(reloaded.mapInspectorPoint).toBeNull();
    expect(sceneFromStore(store).counts.displayedActive).toBe(4);
    await store.getState().searchMapCode("a4", SIZE);
    expect(store.getState().mapSearchMessage).toBeNull();
    expect(store.getState().mapInspectorPoint?.code).toBe("A4");
    await store.getState().checkMapFreshnessAction();
    expect(store.getState().mapStale).toBeNull();
  });

  it("search jump frames the point centered at the declared scale; a closer scale is kept (AC-06)", async () => {
    const { project, dataset, points } = await seedMapDataset(testDb);
    await selectWorkspace(store, project.id, dataset.id);
    await store.getState().loadMapSnapshotAction();
    store.getState().fitMapView(SIZE);

    await store.getState().searchMapCode("A2", SIZE);
    const jumped = store.getState();
    // Declared framing: 50 m half-extent on the smaller side
    // (420 px) → 4.2 px/m, centered exactly on the point.
    expect(jumped.mapView?.centerEasting).toBe(points[1].easting);
    expect(jumped.mapView?.centerNorthing).toBe(points[1].northing);
    expect(jumped.mapView?.scale).toBeCloseTo(420 / 100, 10);
    const scene = sceneFromStore(store);
    const a2 = pointsBatches(scene)
      .flatMap((batch) => batch.points)
      .find((point) => point.code === "A2");
    expect(a2?.x).toBeCloseTo(SIZE.width / 2, 9);
    expect(a2?.y).toBeCloseTo(SIZE.height / 2, 9);
    // Already closer than the framing: the jump recenters but
    // never zooms the user back out.
    const closer = { ...jumped.mapView!, scale: 20 };
    store.getState().setMapView(closer);
    await store.getState().searchMapCode("A3", SIZE);
    expect(store.getState().mapView?.scale).toBe(20);
    expect(store.getState().mapView?.centerEasting).toBe(points[2].easting);
  });

  it("archived layer: distinguished batch, counts, hit-test gating, view unmoved (AC-06)", async () => {
    const { project, dataset } = await seedMapDataset(testDb);
    const archived = fabricatedPoint(dataset.id, {
      code: "OLD-1",
      status: "archived",
      easting: 500_050,
      northing: 1_000_050,
    });
    await testDb.points.add(archived);
    await selectWorkspace(store, project.id, dataset.id);
    await store.getState().loadMapSnapshotAction();
    store.getState().fitMapView(SIZE);
    const viewBefore = store.getState().mapView;
    // Default: archived counted as hidden, absent from scene
    // commands, and not capturable at its own position.
    let scene = sceneFromStore(store);
    expect(pointsBatches(scene).map((batch) => batch.status)).toEqual([
      "active",
    ]);
    expect(scene.counts.archivedLoaded).toBe(1);
    expect(scene.counts.displayedArchived).toBe(0);
    const state = store.getState();
    if (state.mapSnapshot === null || state.mapView === null) {
      throw new Error("setup failed: no snapshot/view");
    }
    const archivedScreen = worldToScreen(
      state.mapView,
      SIZE,
      archived.easting,
      archived.northing,
    );
    const hiddenIndex = buildMapPointIndex(
      selectDisplayedPoints(state.mapSnapshot.points, state.mapLayers),
    );
    expect(
      hitTestMap(hiddenIndex, state.mapView, SIZE, archivedScreen)
        ?.point.code,
    ).not.toBe("OLD-1");
    // Layer on: hollow-square archived batch drawn BEFORE the
    // active circles, counts flip, the point becomes
    // capturable — and the lens never moved (§5.3).
    store.getState().setMapLayers({ showArchived: true });
    expect(store.getState().mapView).toBe(viewBefore);
    scene = sceneFromStore(store);
    const batches = pointsBatches(scene);
    expect(batches.map((batch) => [batch.status, batch.shape])).toEqual([
      ["archived", "hollow-square"],
      ["active", "circle"],
    ]);
    expect(batches[0].points.map((point) => point.code)).toEqual(["OLD-1"]);
    expect(scene.counts.displayedArchived).toBe(1);
    const shownIndex = buildMapPointIndex(
      selectDisplayedPoints(
        state.mapSnapshot.points,
        store.getState().mapLayers,
      ),
    );
    expect(
      hitTestMap(shownIndex, state.mapView, SIZE, archivedScreen)?.point
        .code,
    ).toBe("OLD-1");
  });

  it("geographic vs projected: scale bar and readout never claim metres on degrees (AC-05)", async () => {
    const { project, dataset } = await seedMapDataset(testDb);
    const geoDataset = await makeDatasetAs(
      testDb,
      project.id,
      ADMIN_ID,
      "Geo dataset",
      "field",
      GEOGRAPHIC_CRS,
    );
    await testDb.points.bulkAdd([
      fabricatedPoint(geoDataset.id, {
        code: "G1",
        easting: 31.25,
        northing: 30.05,
        crs: "EPSG:4326",
      }),
      fabricatedPoint(geoDataset.id, {
        code: "G2",
        easting: 31.26,
        northing: 30.06,
        crs: "EPSG:4326",
      }),
    ]);

    const projected = await loadedSnapshot(testDb, project.id, dataset.id);
    const geographic = await loadedSnapshot(
      testDb,
      project.id,
      geoDataset.id,
    );
    expect(projected.context.units).toBe("metres");
    expect(geographic.context.units).toBe("degrees");
    expect(geographic.context.assessment.geographicDistortion).toBe(true);
    expect(projected.context.assessment.geographicDistortion).toBe(false);

    const scaleBarOf = (loaded: typeof projected, scale: number) => {
      const scene = buildMapScene({
        snapshot: loaded.snapshot,
        view: {
          centerEasting: loaded.snapshot.points[0].easting,
          centerNorthing: loaded.snapshot.points[0].northing,
          scale,
        },
        layers: DEFAULT_MAP_LAYERS,
        size: SIZE,
        selectedPointId: null,
      });
      return scene.commands.find(
        (command) => command.type === "scale-bar",
      );
    };
    expect(scaleBarOf(projected, 2)?.label).toMatch(/ m$/);
    const geoBar = scaleBarOf(geographic, 20_000);
    expect(geoBar?.label).toContain("°");
    expect(geoBar?.label).not.toContain("m");

    expect(
      formatCoordinateReadout(500_000, 1_000_000, "metres"),
    ).toBe("E 500000.000 · N 1000000.000");
    expect(formatCoordinateReadout(31.25, 30.05, "degrees")).toBe(
      "Lon 31.250000 · Lat 30.050000",
    );
    // Coordinates are plotted raw: the geographic scene point
    // sits exactly where the declared transform puts the stored
    // degrees — no conversion anywhere in the path (D-79).
    const geoScene = buildMapScene({
      snapshot: geographic.snapshot,
      view: { centerEasting: 31.255, centerNorthing: 30.055, scale: 20_000 },
      layers: DEFAULT_MAP_LAYERS,
      size: SIZE,
      selectedPointId: null,
    });
    const g1 = pointsBatches(geoScene)
      .flatMap((batch) => batch.points)
      .find((point) => point.code === "G1");
    const expected = worldToScreen(
      { centerEasting: 31.255, centerNorthing: 30.055, scale: 20_000 },
      SIZE,
      31.25,
      30.05,
    );
    expect(g1?.x).toBe(expected.x);
    expect(g1?.y).toBe(expected.y);
  });

  it("scene is identical across reloads and input-order shuffling (AC-02)", async () => {
    const { project, dataset } = await seedMapDataset(testDb);
    await testDb.points.bulkAdd([
      fabricatedPoint(dataset.id, {
        code: "OLD-1",
        status: "archived",
        easting: 500_050,
        northing: 1_000_050,
      }),
      fabricatedPoint(dataset.id, { code: "BAD-1", easting: Number.NaN }),
    ]);
    const layers = { ...DEFAULT_MAP_LAYERS, showArchived: true };
    const view = {
      centerEasting: 500_100,
      centerNorthing: 1_000_050,
      scale: 2,
    };
    const sceneOf = (points: typeof first.snapshot.points) =>
      buildMapScene({
        snapshot: { ...first.snapshot, points },
        view,
        layers,
        size: SIZE,
        selectedPointId: null,
      });

    const first = await loadedSnapshot(testDb, project.id, dataset.id);
    const second = await loadedSnapshot(testDb, project.id, dataset.id);
    expect(JSON.stringify(sceneOf(second.snapshot.points))).toBe(
      JSON.stringify(sceneOf(first.snapshot.points)),
    );
    // Deterministic shuffle (reverse + rotate): database/input
    // order must not change commands, labels, or counts.
    const shuffled = [...first.snapshot.points].reverse();
    shuffled.push(shuffled.shift()!);
    expect(JSON.stringify(sceneOf(shuffled))).toBe(
      JSON.stringify(sceneOf(first.snapshot.points)),
    );
  });
});
