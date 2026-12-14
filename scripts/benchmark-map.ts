/**
 * Performance benchmark — SURVEM-PS-08 P-06 (AC-09 literal).
 *
 * Run with `npm run bench:map` (vite-node; NOT part of
 * `npm test`), or as the seventh part of `npm run bench`.
 *
 * AC-09's bars, exactly as written (§8, D-86), at 50,000 points
 * with measurements at 1k/5k/10k/50k (Engineering Truth §11):
 *   - snapshot load + first scene build  < 2,000 ms median
 *   - redraw scene build (pan/zoom/layers) < 100 ms median
 *   - one click hit-test                   < 16 ms median
 *
 * What is measured, honestly:
 * - Load + first scene: `loadMapSnapshot` (lib/map-data.ts —
 *   scope/role gate, one consistent readonly transaction, full
 *   records → MapPoints, §4.1 context) over a seeded Dexie
 *   dataset (fake-indexeddb under Node, the PS-01/PS-02 bench
 *   harness), then assess + fit + `buildMapScene` — the exact
 *   first-frame work the panel does. Layers for the timed scene
 *   are labels ON, grid ON, archived ON: archived-on displays
 *   every loaded point, which is stricter than the panel
 *   default (archived off, D-81) — declared, not hidden.
 * - Redraw: three `buildMapScene` series from the held
 *   snapshot, no data re-read, as in the panel (P-07 M4):
 *   fit view with every point in frame (the actual worst
 *   redraw — labels on, archived on), layer-toggle-on to that
 *   same worst shape, and alternating pan/zoom for continuity.
 *   The fit scene's actual labelsShown is asserted/reported —
 *   the overlap rule, not the 300 cap, is what binds at fit.
 *   Canvas paint itself is NOT in
 *   this number (no DOM under Node); the real-browser check is
 *   e2e/map-smoke.spec.ts on a small fixture, and AC-09's
 *   redraw bar is written against scene building (§8: "بناء
 *   مشهد إعادة رسم").
 * - Hit-test: `hitTestMap` for one click at a known point's
 *   screen position, against the grid index the panel builds
 *   once per snapshot/layers, plus a coincident-points series
 *   (every point at one coordinate — the P-07 m1 worst case).
 *   Index build is therefore NOT in the per-click bar; it is
 *   measured and reported separately below so its cost is
 *   declared, not buried.
 *
 * Data shape (realistic, documented): EPSG:22992 (Egypt 1907 /
 * Red Belt, the bench harness CRS), points on a ~10 m grid with
 * sub-metre jitter, description + recorded accuracy +
 * orthometric elevation on every point, every tenth point
 * archived (10% archived fraction — the snapshot carries them,
 * §4.2). Panel size 1200×420 (the panel's declared height at a
 * desktop workspace width). Seeding bypasses the data-layer
 * validators (bulkAdd of shape-valid records, PS-01 bench
 * pattern) and is not timed.
 *
 * Every timed run asserts its result afterwards, outside the
 * timed interval: loaded/displayed/in-frame counts, archived
 * fraction, label cap and hidden count, first/last codes in
 * the drawn batches, identical scene signature across the
 * repeated loads (AC-02), hit identity and candidate count,
 * and zero dataset-version movement (FR-09) — so a fast wrong
 * answer fails the bench. 5 runs per size, the three bars
 * interleaved per round so VM noise is shared, reported per
 * run with median and range. Full results, environment and
 * limits in docs/PS-08-MAP-BENCHMARK.md.
 */
import "fake-indexeddb/auto";

import { ACTOR, POINT_CRS, SIZES, timed } from "./bench-common";
import {
  assertScene,
  benchCode,
  fail,
  reportBench,
  sceneSignature,
  type BarRuns,
} from "./benchmark-map-helpers";
import { SurvemDb } from "../lib/db";
import { loadMapSnapshot } from "../lib/map-data";
import { fitView, worldToScreen } from "../lib/map-geometry";
import {
  buildMapPointIndex,
  hitTestMap,
  type MapPointIndex,
} from "../lib/map-index";
import {
  assessMapSnapshot,
  buildMapScene,
  selectDisplayedPoints,
} from "../lib/map-scene";
import {
  DEFAULT_MAP_LAYERS,
  type MapLayers,
  type MapPoint,
  type MapViewState,
} from "../lib/map-types";
import type {
  Dataset,
  Project,
  ProjectMembership,
  SurveyPoint,
} from "../lib/types";

const RUNS = 5;
const SIZE = { width: 1200, height: 420 };
/** Stricter than the panel default: archived layer ON (header). */
const LAYERS: MapLayers = { ...DEFAULT_MAP_LAYERS, showArchived: true };

function makePoints(datasetId: string, total: number): SurveyPoint[] {
  const stamp = 1_700_000_000_000;
  const cols = Math.ceil(Math.sqrt(total));
  return Array.from({ length: total }, (_, i) => ({
    id: crypto.randomUUID(),
    datasetId,
    code: benchCode(i),
    easting: 500_000 + (i % cols) * 10 + ((i * 37) % 100) / 1000,
    northing:
      1_000_000 + Math.floor(i / cols) * 10 + ((i * 53) % 100) / 1000,
    elevation: 100 + ((i * 37) % 100) / 100,
    heightKind: "orthometric" as const,
    crs: POINT_CRS.id,
    description: "benchmark point",
    accuracy: { sigmaE: 0.01, sigmaN: 0.01, sigmaH: 0.02 },
    origin: "manual" as const,
    status: (i + 1) % 10 === 0 ? ("archived" as const) : ("active" as const),
    createdBy: ACTOR,
    createdAt: stamp + i,
    updatedAt: stamp + i,
  }));
}

async function seedBench(
  db: SurvemDb,
  total: number,
): Promise<{ projectId: string; datasetId: string }> {
  const stamp = Date.now();
  const projectId = crypto.randomUUID();
  const datasetId = crypto.randomUUID();
  const project: Project = {
    id: projectId,
    name: "Bench Map project",
    description: "benchmark seed",
    status: "active",
    createdBy: ACTOR,
    createdAt: stamp,
    updatedAt: stamp,
  };
  const membership: ProjectMembership = {
    id: crypto.randomUUID(),
    projectId,
    userId: ACTOR,
    role: "admin",
    createdAt: stamp,
    updatedAt: stamp,
  };
  const dataset: Dataset = {
    id: datasetId,
    projectId,
    name: "Bench Map Dataset",
    type: "field",
    status: "active",
    version: 1,
    ownerId: ACTOR,
    source: { kind: "benchmark" },
    crs: POINT_CRS,
    createdAt: stamp,
    updatedAt: stamp,
  };
  await db.projects.bulkAdd([project]);
  await db.memberships.bulkAdd([membership]);
  await db.datasets.bulkAdd([dataset]);
  await db.points.bulkAdd(makePoints(datasetId, total));
  return { projectId, datasetId };
}

async function benchSize(total: number): Promise<void> {
  const db = new SurvemDb(`bench-map-${total}`);
  try {
    const { projectId, datasetId } = await seedBench(db, total);
    const runs: BarRuns = {
      loadScene: [],
      redrawFit: [],
      redrawLayer: [],
      redrawPanZoom: [],
      hit: [],
      hitCoincident: [],
    };
    let signature: string | null = null;
    let indexBuildMs = 0;
    let fitLabelsShown = 0;
    // Coincident worst case (m1): every point at one coordinate,
    // index built once outside the timed click, as in the panel.
    const coincidentPoints: MapPoint[] = Array.from(
      { length: total },
      (_, i) => ({
        id: `coincident-${i}`,
        code: benchCode(i),
        easting: 500_000,
        northing: 1_000_000,
        elevation: null,
        heightKind: "unknown" as const,
        origin: "manual" as const,
        status: "active" as const,
      }),
    );
    const coincidentIndex = buildMapPointIndex(coincidentPoints);
    const coincidentView: MapViewState = {
      centerEasting: 500_000,
      centerNorthing: 1_000_000,
      scale: 1,
    };

    for (let run = 0; run < RUNS; run += 1) {
      // Bar 1: load + assess + fit + first scene.
      const load = await timed(async () => {
        const result = await loadMapSnapshot(projectId, datasetId, db, ACTOR);
        if (!result.ok) {
          throw new Error(`load failed: ${result.errors.join("; ")}`);
        }
        const { snapshot } = result.value;
        const assessment = assessMapSnapshot(snapshot, LAYERS);
        const view = fitView(
          assessment.displayedExtent,
          SIZE,
          assessment.units,
        );
        const scene = buildMapScene({
          snapshot,
          view,
          layers: LAYERS,
          size: SIZE,
          selectedPointId: null,
        });
        return { snapshot, view, scene };
      });
      assertScene(`load+scene ${total} run ${run}`, total, load.value.scene);
      const runSignature = sceneSignature(load.value.scene);
      if (signature !== null && signature !== runSignature) {
        fail(`load+scene ${total}`, "scene signature moved between loads");
      }
      signature = runSignature;
      runs.loadScene.push(load.ms);

      const { snapshot, view } = load.value;

      // Bar 2a: redraw at fit — every point in frame, labels
      // and archived on: the actual worst redraw (P-07 M4).
      const redrawFit = await timed(async () =>
        buildMapScene({
          snapshot,
          view,
          layers: LAYERS,
          size: SIZE,
          selectedPointId: null,
        }),
      );
      assertScene(`redraw-fit ${total} run ${run}`, total, redrawFit.value);
      fitLabelsShown = redrawFit.value.counts.labelsShown;
      runs.redrawFit.push(redrawFit.ms);

      // Bar 2b: layer-toggle-on redraw to that same worst shape
      // (archived layer switched on at the fit view).
      const redrawLayer = await timed(async () =>
        buildMapScene({
          snapshot,
          view,
          layers: { ...LAYERS, showArchived: true },
          size: SIZE,
          selectedPointId: null,
        }),
      );
      assertScene(
        `redraw-layer ${total} run ${run}`,
        total,
        redrawLayer.value,
      );
      runs.redrawLayer.push(redrawLayer.ms);

      // Bar 2c: alternating pan/zoom redraw (continuity series;
      // fewer points in frame, not the worst case).
      const redrawView: MapViewState =
        run % 2 === 0
          ? {
              ...view,
              centerEasting: view.centerEasting + 25 * (run + 1),
              centerNorthing: view.centerNorthing - 10 * (run + 1),
            }
          : { ...view, scale: view.scale * 1.25 };
      const redraw = await timed(async () =>
        buildMapScene({
          snapshot,
          view: redrawView,
          layers: LAYERS,
          size: SIZE,
          selectedPointId: null,
        }),
      );
      if (
        redraw.value.counts.displayedActive +
          redraw.value.counts.displayedArchived !==
        total
      ) {
        fail(`redraw-pan/zoom ${total} run ${run}`, "displayed count moved");
      }
      runs.redrawPanZoom.push(redraw.ms);

      // Bar 3: one click hit-test at a known point's position.
      // The index is built once (panel useMemo) — timed and
      // reported separately on the first round only.
      const displayed = selectDisplayedPoints(snapshot.points, LAYERS);
      let index: MapPointIndex;
      if (run === 0) {
        const built = await timed(async () =>
          buildMapPointIndex(displayed),
        );
        index = built.value;
        indexBuildMs = built.ms;
        if (index.points.length !== total) {
          fail(`index ${total}`, `indexed ${index.points.length}`);
        }
      } else {
        index = buildMapPointIndex(displayed);
      }
      const target = snapshot.points[Math.floor(total / 2)];
      const click = worldToScreen(
        view,
        SIZE,
        target.easting,
        target.northing,
      );
      const hit = await timed(async () =>
        hitTestMap(index, view, SIZE, click),
      );
      if (hit.value === null) {
        fail(`hit-test ${total} run ${run}`, "click on a point missed");
      }
      // Grid spacing at fit scale can put neighbours inside the
      // 10 px radius; the winner must still be the clicked point
      // itself (distance ~0), with the overlap counted.
      if (hit.value.point.id !== target.id) {
        fail(
          `hit-test ${total} run ${run}`,
          `hit ${hit.value.point.code}, expected ${target.code}`,
        );
      }
      if (hit.value.distancePx > 1e-6 || hit.value.candidateCount < 1) {
        fail(`hit-test ${total} run ${run}`, "hit distance/count wrong");
      }
      runs.hit.push(hit.ms);

      // Bar 3b: coincident hit-test — all points in one cell.
      const coincidentHit = await timed(async () =>
        hitTestMap(coincidentIndex, coincidentView, SIZE, {
          x: SIZE.width / 2,
          y: SIZE.height / 2,
        }),
      );
      if (
        coincidentHit.value === null ||
        coincidentHit.value.point.code !== benchCode(0) ||
        coincidentHit.value.candidateCount !== total ||
        coincidentHit.value.alternatives.length !==
          Math.min(20, total - 1)
      ) {
        fail(`hit-coincident ${total} run ${run}`, "winner/count wrong");
      }
      runs.hitCoincident.push(coincidentHit.ms);

      console.log(
        `  run ${run}: ${total} points load+scene = ${load.ms.toFixed(2)}ms, ` +
          `redraw-fit = ${redrawFit.ms.toFixed(2)}ms, ` +
          `redraw-layer = ${redrawLayer.ms.toFixed(2)}ms, ` +
          `redraw-pan/zoom = ${redraw.ms.toFixed(2)}ms, ` +
          `hit = ${hit.ms.toFixed(3)}ms ` +
          `(candidates ${hit.value.candidateCount}), ` +
          `hit-coincident = ${coincidentHit.ms.toFixed(3)}ms`,
      );
    }

    reportBench(total, runs, indexBuildMs, fitLabelsShown);

    // The map never writes (FR-09): version unmoved after loads.
    const dataset = await db.datasets.get(datasetId);
    if (dataset?.version !== 1) {
      fail(`${total}`, `dataset version moved to ${dataset?.version}`);
    }
  } finally {
    await db.delete();
  }
}

async function main(): Promise<void> {
  console.log(
    "SURVEM-PS-08 benchmark (AC-09 literal) — load+first scene / redraw / hit-test",
  );
  console.log(
    "EPSG:22992 ~10 m grid, 10% archived, description+accuracy+elevation,",
  );
  console.log(
    "labels+grid+archived layers ON (stricter than panel default), 1200x420.",
  );
  console.log(
    "Median of 5 interleaved rounds, range reported. Bars at 50k: " +
      "load+scene <2000ms, redraw (fit/layer/pan-zoom) <100ms, " +
      "hit + hit-coincident <16ms.",
  );
  console.log(
    "Data layer = loadMapSnapshot over Dexie (fake-indexeddb) + pure scene;",
  );
  console.log("canvas paint not measured (no DOM) — see header.");
  console.log("");
  for (const total of SIZES) {
    await benchSize(total);
    console.log("");
  }
  console.log("done");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
