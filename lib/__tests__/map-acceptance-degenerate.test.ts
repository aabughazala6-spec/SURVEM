/**
 * Map degenerate acceptance — SURVEM-PS-08 P-06 (§5.6, D-89,
 * AC-08). The pure degenerate matrix is proven in
 * map-scene.test.ts and the data-layer loads in
 * map-data.test.ts; this file runs each §5.6 case END TO END —
 * stored records → loadMapSnapshot → assessment/fit → scene →
 * hit-test (and the store where inspection/search is the
 * behaviour) — so no layer boundary can silently drop the
 * declaration. Every case is a declared display state with
 * counts, never a black screen, a crash, or a silent value.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import { fitView, worldToScreen } from "../map-geometry";
import { buildMapPointIndex, hitTestMap } from "../map-index";
import {
  assessMapSnapshot,
  buildMapScene,
  selectDisplayedPoints,
} from "../map-scene";
import {
  DEFAULT_MAP_LAYERS,
  type MapLayers,
  type MapScene,
  type MapSnapshot,
} from "../map-types";
import {
  createMemoryStorage,
  createSurvemStore,
  type SurvemStore,
} from "../store";
import type { CrsDescriptor, SurveyPoint } from "../types";
import { createTestDb, destroyTestDb } from "./db-helpers";
import { fabricatedPoint, loadedSnapshot } from "./map-data-helpers";
import {
  ADMIN_ID,
  makeDatasetAs,
  seedCrsProject,
  seedProject,
} from "./permissions-helpers";

const SIZE = { width: 800, height: 420 };
const GEOGRAPHIC_CRS: CrsDescriptor = {
  id: "EPSG:4326",
  name: "WGS84",
  family: "wgs84-geographic",
};

/** Fit + scene the way the panel does for a loaded snapshot. */
function fittedScene(
  snapshot: MapSnapshot,
  layers: MapLayers = DEFAULT_MAP_LAYERS,
): MapScene {
  const assessment = assessMapSnapshot(snapshot, layers);
  const view = fitView(assessment.displayedExtent, SIZE, assessment.units);
  return buildMapScene({
    snapshot,
    view,
    layers,
    size: SIZE,
    selectedPointId: null,
  });
}

describe("Map degenerate matrix end to end (P-06, §5.6/D-89)", () => {
  let testDb: SurvemDb;
  let store: SurvemStore;

  beforeEach(() => {
    testDb = createTestDb();
    store = createSurvemStore(testDb, createMemoryStorage());
  });

  afterEach(async () => {
    await destroyTestDb(testDb);
  });

  async function seedWith(points: Array<Partial<SurveyPoint>>) {
    const { project, dataset } = await seedCrsProject(testDb);
    await testDb.points.bulkAdd(
      points.map((overrides) => fabricatedPoint(dataset.id, overrides)),
    );
    const loaded = await loadedSnapshot(testDb, project.id, dataset.id);
    return { project, dataset, loaded };
  }

  it("empty dataset: declared empty scene with grid, zero counts, no points", async () => {
    const { loaded } = await seedWith([]);
    expect(loaded.context.assessment.kind).toBe("empty");
    expect(loaded.context.totalLoaded).toBe(0);
    const scene = fittedScene(loaded.snapshot);
    expect(scene.zeroSize).toBe(false);
    expect(scene.counts).toMatchObject({
      activeLoaded: 0,
      archivedLoaded: 0,
      displayedActive: 0,
      inFrame: 0,
      labelsShown: 0,
    });
    expect(
      scene.commands.some((command) => command.type === "points"),
    ).toBe(false);
    // The declared default extent still draws grid + scale bar +
    // north arrow — explained emptiness, not a black screen.
    expect(
      scene.commands.some((command) => command.type === "grid-line"),
    ).toBe(true);
    expect(
      scene.commands.some((command) => command.type === "north-arrow"),
    ).toBe(true);
  });

  it("single point: unit-margin fit centers and labels it, hit-test captures it", async () => {
    const { loaded } = await seedWith([{ code: "ONLY-1" }]);
    expect(loaded.context.assessment.kind).toBe("single-displayed");
    const assessment = assessMapSnapshot(
      loaded.snapshot,
      DEFAULT_MAP_LAYERS,
    );
    const view = fitView(
      assessment.displayedExtent,
      SIZE,
      assessment.units,
    );
    expect(view.centerEasting).toBe(500_000);
    expect(view.centerNorthing).toBe(1_000_000);
    const scene = fittedScene(loaded.snapshot);
    expect(scene.counts.inFrame).toBe(1);
    expect(
      scene.commands.some(
        (command) => command.type === "label" && command.code === "ONLY-1",
      ),
    ).toBe(true);
    const index = buildMapPointIndex(
      selectDisplayedPoints(loaded.snapshot.points, DEFAULT_MAP_LAYERS),
    );
    const hit = hitTestMap(index, view, SIZE, {
      x: SIZE.width / 2,
      y: SIZE.height / 2,
    });
    expect(hit?.point.code).toBe("ONLY-1");
    expect(hit?.candidateCount).toBe(1);
  });

  it("coincident points: deterministic winner, alternatives declared and inspectable", async () => {
    const { project, dataset, loaded } = await seedWith([
      { code: "C-2" },
      { code: "C-1" },
      { code: "C-3" },
    ]);
    expect(loaded.context.assessment.kind).toBe("zero-extent");
    const scene = fittedScene(loaded.snapshot);
    expect(scene.counts.inFrame).toBe(3);

    const assessment = assessMapSnapshot(
      loaded.snapshot,
      DEFAULT_MAP_LAYERS,
    );
    const view = fitView(
      assessment.displayedExtent,
      SIZE,
      assessment.units,
    );
    const index = buildMapPointIndex(
      selectDisplayedPoints(loaded.snapshot.points, DEFAULT_MAP_LAYERS),
    );
    const hit = hitTestMap(index, view, SIZE, {
      x: SIZE.width / 2,
      y: SIZE.height / 2,
    });
    // Same stored coordinates: smaller code wins, the overlap is
    // counted and the alternatives listed in code order.
    expect(hit?.point.code).toBe("C-1");
    expect(hit?.candidateCount).toBe(3);
    expect(hit?.alternatives.map((point) => point.code)).toEqual([
      "C-2",
      "C-3",
    ]);

    // Through the store: the inspector declares the alternatives
    // and inspecting one swaps the card without losing the rest.
    store.getState().setActingUserId(ADMIN_ID);
    await store.getState().loadProjects();
    await store.getState().selectProject(project.id);
    await store.getState().selectDataset(dataset.id);
    await store.getState().loadMapSnapshotAction();
    await store.getState().inspectMapPoint(
      hit?.point.id ?? "",
      hit?.alternatives ?? [],
    );
    expect(store.getState().mapInspectorPoint?.code).toBe("C-1");
    expect(
      store.getState().mapInspectorAlternatives.map((p) => p.code),
    ).toEqual(["C-2", "C-3"]);
    const c2 = hit?.alternatives[0];
    await store.getState().inspectMapPoint(
      c2?.id ?? "",
      (hit?.alternatives ?? []).filter((p) => p.id !== c2?.id),
    );
    expect(store.getState().mapInspectorPoint?.code).toBe("C-2");
    expect(store.getState().selectedPointId).toBe(c2?.id);
  });

  it("far outlier: fit extent is honest (no clipping) and search still reaches the cluster", async () => {
    const { project, dataset, loaded } = await seedWith([
      { code: "A1" },
      { code: "A2", easting: 500_100 },
      // ~100 km away: a stored blunder the map must SHOW, not hide.
      { code: "FAR-1", easting: 600_000, northing: 1_100_000 },
    ]);
    expect(loaded.context.assessment.displayedExtent).toMatchObject({
      minEasting: 500_000,
      maxEasting: 600_000,
      minNorthing: 1_000_000,
      maxNorthing: 1_100_000,
    });
    const scene = fittedScene(loaded.snapshot);
    // All three in frame under the honest fit — nothing clipped.
    expect(scene.counts.inFrame).toBe(3);
    expect(scene.counts.displayedActive).toBe(3);

    store.getState().setActingUserId(ADMIN_ID);
    await store.getState().loadProjects();
    await store.getState().selectProject(project.id);
    await store.getState().selectDataset(dataset.id);
    await store.getState().loadMapSnapshotAction();
    store.getState().fitMapView(SIZE);
    await store.getState().searchMapCode("A1", SIZE);
    expect(store.getState().mapInspectorPoint?.code).toBe("A1");
    expect(store.getState().mapView?.centerEasting).toBe(500_000);
  });

  it("all archived with the layer off: declared hidden state, layer on draws them", async () => {
    const { loaded } = await seedWith([
      { code: "OLD-1", status: "archived" },
      { code: "OLD-2", status: "archived", easting: 500_100 },
    ]);
    expect(loaded.context.assessment.kind).toBe("all-archived-hidden");
    expect(loaded.context.counts.archivedLoaded).toBe(2);
    expect(loaded.context.displayedCount).toBe(0);
    const hidden = fittedScene(loaded.snapshot);
    expect(
      hidden.commands.some((command) => command.type === "points"),
    ).toBe(false);

    const shown = fittedScene(loaded.snapshot, {
      ...DEFAULT_MAP_LAYERS,
      showArchived: true,
    });
    expect(shown.assessment.kind).toBe("normal");
    expect(shown.counts.displayedArchived).toBe(2);
    expect(shown.counts.inFrame).toBe(2);
  });

  it("non-finite stored coordinates: counted undrawable, the rest draw and pick (FR-10)", async () => {
    const { loaded } = await seedWith([
      { code: "A1" },
      { code: "A2", easting: 500_100, northing: 1_000_100 },
      { code: "BAD-NAN", easting: Number.NaN },
      { code: "BAD-INF", northing: Number.POSITIVE_INFINITY },
    ]);
    expect(loaded.context.counts.undrawable).toBe(2);
    expect(loaded.context.counts.undrawableCodes).toEqual([
      "BAD-INF",
      "BAD-NAN",
    ]);
    // The extent is the drawable points' alone — a non-finite
    // value never poisons the fit.
    expect(loaded.context.assessment.displayedExtent).toMatchObject({
      minEasting: 500_000,
      maxEasting: 500_100,
    });
    const scene = fittedScene(loaded.snapshot);
    expect(scene.counts.displayedActive).toBe(2);
    expect(scene.counts.inFrame).toBe(2);
    const drawn = scene.commands
      .filter((command) => command.type === "points")
      .flatMap((command) =>
        command.type === "points"
          ? command.points.map((point) => point.code)
          : [],
      );
    expect(drawn).toEqual(["A1", "A2"]);
  });

  it("undeclared CRS: stored points plot raw with unknown units, no invented CRS", async () => {
    const { project, dataset } = await seedProject(testDb);
    await testDb.points.bulkAdd([
      fabricatedPoint(dataset.id, { code: "RAW-1", crs: "" }),
      fabricatedPoint(dataset.id, {
        code: "RAW-2",
        easting: 500_100,
        crs: "",
      }),
    ]);
    const loaded = await loadedSnapshot(testDb, project.id, dataset.id);
    expect(loaded.context.crs).toBeNull();
    expect(loaded.context.units).toBe("unknown");
    expect(loaded.context.assessment.crsDeclared).toBe(false);
    const scene = fittedScene(loaded.snapshot);
    expect(scene.counts.inFrame).toBe(2);
    const bar = scene.commands.find(
      (command) => command.type === "scale-bar",
    );
    // No unit is claimed for undeclared axes (D-88).
    expect(bar?.type === "scale-bar" ? bar.label : "").not.toMatch(
      /m|°/,
    );
  });

  it("geographic out-of-range: drawn raw at stored values and counted, never wrapped", async () => {
    const { project } = await seedCrsProject(testDb);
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
      // Longitude 200° stored: outside range — plotted at 200,
      // not wrapped to -160 and not clipped away (§5.6).
      fabricatedPoint(geoDataset.id, {
        code: "G-FAR",
        easting: 200,
        northing: 30.05,
        crs: "EPSG:4326",
      }),
    ]);
    const loaded = await loadedSnapshot(
      testDb,
      project.id,
      geoDataset.id,
    );
    expect(loaded.context.counts.outOfRangeGeographic).toBe(1);
    expect(loaded.context.assessment.displayedExtent?.maxEasting).toBe(
      200,
    );
    const scene = fittedScene(loaded.snapshot);
    expect(scene.counts.inFrame).toBe(2);
    const assessment = assessMapSnapshot(
      loaded.snapshot,
      DEFAULT_MAP_LAYERS,
    );
    const view = fitView(
      assessment.displayedExtent,
      SIZE,
      assessment.units,
    );
    const expected = worldToScreen(view, SIZE, 200, 30.05);
    const drawn = scene.commands
      .filter((command) => command.type === "points")
      .flatMap((command) =>
        command.type === "points" ? command.points : [],
      )
      .find((point) => point.code === "G-FAR");
    expect(drawn?.x).toBe(expected.x);
    expect(drawn?.y).toBe(expected.y);
  });

  it("zero-size panel: empty declared scene, counts intact, then real size draws", async () => {
    const { loaded } = await seedWith([{ code: "A1" }]);
    const view = { centerEasting: 500_000, centerNorthing: 1_000_000, scale: 2 };
    const zero = buildMapScene({
      snapshot: loaded.snapshot,
      view,
      layers: DEFAULT_MAP_LAYERS,
      size: { width: 0, height: 0 },
      selectedPointId: null,
    });
    expect(zero.zeroSize).toBe(true);
    expect(zero.commands).toEqual([]);
    expect(zero.counts.displayedActive).toBe(1);
    const real = buildMapScene({
      snapshot: loaded.snapshot,
      view,
      layers: DEFAULT_MAP_LAYERS,
      size: SIZE,
      selectedPointId: null,
    });
    expect(real.zeroSize).toBe(false);
    expect(real.counts.inFrame).toBe(1);
  });
});
