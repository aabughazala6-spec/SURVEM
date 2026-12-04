/**
 * Performance benchmark — SURVEM-PS-01 P-07 (AC-09) + SURVEM-PS-02
 * P-07 (AC-09 literal, closes PS-01 finding F-05).
 *
 * Run with `npm run bench` (vite-node; NOT part of `npm test`).
 *
 * What is measured, honestly: two sections.
 *
 * 1. PS-01 surfaces — project listing, dataset listing and dataset
 *    switching — over dataset records at the reference sizes
 *    1k / 5k / 10k / 50k, distributed across 10 projects.
 * 2. PS-02 surfaces — point listing (one page and the full scan),
 *    store `selectDataset` with points loaded, and `createPoint` —
 *    over POINT records at the same reference sizes 1k / 5k / 10k /
 *    50k, all in ONE dataset (the realistic case: one dataset holding
 *    thousands of points). This is the literal point-volume
 *    measurement PS-01 deferred (F-05).
 *
 * Neither section measures point rendering: the UI pages points
 * (100/page, §6.4), so the benchmark measures the data layer, not
 * the DOM. Each read is timed as the median of 3 runs.
 *
 * Seeding bypasses the data-layer validators (bulkAdd of pre-built
 * valid records) because the point here is read performance, not
 * validation; the records are shape-valid per lib/types.ts.
 */
import "fake-indexeddb/auto";

import { listDatasets } from "../lib/datasets";
import { SurvemDb } from "../lib/db";
import { LOCAL_USER_ID } from "../lib/local-user";
import { createPoint, listPoints } from "../lib/points";
import { listProjects } from "../lib/projects";
import {
  createMemoryStorage,
  createSurvemStore,
} from "../lib/store";
import type {
  CrsDescriptor,
  Dataset,
  Project,
  ProjectMembership,
  SurveyPoint,
} from "../lib/types";

// The CRS the seeded point dataset declares: Egypt 1907 / Red Belt
// (EPSG:22992), the Baseline's Egypt datum. The towgs84 string is the
// documented Baseline value, recorded only — never used for
// conversion in PS-02.
const POINT_CRS: CrsDescriptor = {
  id: "EPSG:22992",
  name: "Egypt 1907 / Red Belt",
  family: "egypt-1907",
  towgs84: "+towgs84=-130.5,-105.3,145.6,0,0,0,0",
};

// The store always acts as the local user, so the benchmark seeds
// memberships for that same id — otherwise every store call would
// fail fast as a non-member and the timings would measure nothing.
const ACTOR = LOCAL_USER_ID;
const PROJECT_COUNT = 10;
const SIZES = [1000, 5000, 10000, 50000];
const RUNS = 3;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const start = performance.now();
  const value = await fn();
  return { value, ms: performance.now() - start };
}

async function seed(db: SurvemDb, totalDatasets: number): Promise<string> {
  const perProject = totalDatasets / PROJECT_COUNT;
  const stamp = Date.now();
  const projects: Project[] = [];
  const memberships: ProjectMembership[] = [];
  const datasets: Dataset[] = [];
  for (let p = 0; p < PROJECT_COUNT; p += 1) {
    const projectId = crypto.randomUUID();
    projects.push({
      id: projectId,
      name: `Bench project ${p}`,
      description: "benchmark seed",
      status: "active",
      createdBy: ACTOR,
      createdAt: stamp + p,
      updatedAt: stamp + p,
    });
    memberships.push({
      id: crypto.randomUUID(),
      projectId,
      userId: ACTOR,
      role: "admin",
      createdAt: stamp + p,
      updatedAt: stamp + p,
    });
    const types = ["field", "design", "as-built", "imported"] as const;
    for (let i = 0; i < perProject; i += 1) {
      datasets.push({
        id: crypto.randomUUID(),
        projectId,
        name: `Dataset ${i}`,
        type: types[i % types.length],
        status: "draft",
        version: 1,
        ownerId: ACTOR,
        source: { kind: "benchmark" },
        createdAt: stamp + i,
        updatedAt: stamp + i,
      });
    }
  }
  await db.projects.bulkAdd(projects);
  await db.memberships.bulkAdd(memberships);
  await db.datasets.bulkAdd(datasets);
  // Return the first project id: its dataset list is the measured one.
  return projects[0].id;
}

async function runSize(totalDatasets: number): Promise<void> {
  const db = new SurvemDb(`bench-${totalDatasets}`);
  const seedTimed = await timed(() => seed(db, totalDatasets));

  const listProjectsMs: number[] = [];
  const listDatasetsMs: number[] = [];
  const selectProjectMs: number[] = [];
  const selectDatasetMs: number[] = [];
  let datasetCount = 0;
  let firstDatasetId = "";

  for (let run = 0; run < RUNS; run += 1) {
    listProjectsMs.push((await timed(() => listProjects(db, ACTOR))).ms);
    const firstProjectId = (await listProjects(db, ACTOR))[0].id;
    const listed = await timed(() =>
      listDatasets(firstProjectId, {}, db, ACTOR),
    );
    listDatasetsMs.push(listed.ms);
    if (!listed.value.ok) {
      throw new Error(`seeded list failed: ${listed.value.errors.join("; ")}`);
    }
    datasetCount = listed.value.value.length;
    firstDatasetId = listed.value.value[0].id;

    const store = createSurvemStore(db, createMemoryStorage());
    const sp = await timed(() =>
      store.getState().selectProject(firstProjectId),
    );
    selectProjectMs.push(sp.ms);
    const sd = await timed(() =>
      store.getState().selectDataset(firstDatasetId),
    );
    selectDatasetMs.push(sd.ms);
    if (store.getState().error !== null) {
      throw new Error(
        `store switch failed: ${store.getState().error ?? "unknown"}`,
      );
    }
    console.log(
      `  run ${run}: listDatasets=${listed.ms.toFixed(0)}ms selectProject=${sp.ms.toFixed(0)}ms selectDataset=${sd.ms.toFixed(0)}ms storeDatasets=${store.getState().datasets.length}`,
    );
  }

  console.log(
    [
      `${totalDatasets}`.padStart(6),
      `seed ${seedTimed.ms.toFixed(0).padStart(7)} ms`,
      `listProjects ${median(listProjectsMs).toFixed(1).padStart(7)} ms`,
      `listDatasets(${datasetCount} rows) ${median(listDatasetsMs).toFixed(1).padStart(7)} ms`,
      `selectProject ${median(selectProjectMs).toFixed(1).padStart(7)} ms`,
      `selectDataset ${median(selectDatasetMs).toFixed(1).padStart(7)} ms`,
    ].join(" | "),
  );
  await db.delete();
}

async function seedPoints(
  db: SurvemDb,
  totalPoints: number,
): Promise<{ projectId: string; datasetId: string }> {
  const stamp = Date.now();
  const projectId = crypto.randomUUID();
  const datasetId = crypto.randomUUID();
  const project: Project = {
    id: projectId,
    name: "Bench points project",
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
    name: "Bench points dataset",
    type: "field",
    status: "active",
    version: 1,
    ownerId: ACTOR,
    source: { kind: "benchmark" },
    crs: POINT_CRS,
    createdAt: stamp,
    updatedAt: stamp,
  };
  const points: SurveyPoint[] = [];
  for (let i = 0; i < totalPoints; i += 1) {
    points.push({
      id: crypto.randomUUID(),
      datasetId,
      code: `P-${String(i + 1).padStart(6, "0")}`,
      // In range for egypt-1907 (easting 0..1e6, northing 0..2e6).
      easting: 100_000 + (i % 800_000),
      northing: 1_000_000 + (i % 900_000),
      elevation: 100,
      heightKind: "orthometric",
      crs: POINT_CRS.id,
      origin: "manual",
      status: "active",
      createdBy: ACTOR,
      createdAt: stamp + i,
      updatedAt: stamp + i,
    });
  }
  await db.projects.bulkAdd([project]);
  await db.memberships.bulkAdd([membership]);
  await db.datasets.bulkAdd([dataset]);
  await db.points.bulkAdd(points);
  return { projectId, datasetId };
}

async function runPointsSize(totalPoints: number): Promise<void> {
  const db = new SurvemDb(`bench-points-${totalPoints}`);
  const seedTimed = await timed(() => seedPoints(db, totalPoints));
  const seeded = seedTimed.value;

  const pageMs: number[] = [];
  const fullMs: number[] = [];
  const selectDatasetMs: number[] = [];
  const createPointMs: number[] = [];
  let pageCount = 0;
  let fullCount = 0;

  for (let run = 0; run < RUNS; run += 1) {
    const page = await timed(() =>
      listPoints(seeded.projectId, seeded.datasetId, {}, db, ACTOR),
    );
    if (!page.value.ok) {
      throw new Error(`seeded listPoints failed: ${page.value.errors.join("; ")}`);
    }
    pageMs.push(page.ms);
    pageCount = page.value.value.length;

    const full = await timed(() =>
      listPoints(
        seeded.projectId,
        seeded.datasetId,
        { limit: totalPoints },
        db,
        ACTOR,
      ),
    );
    if (!full.value.ok) {
      throw new Error(`seeded listPoints (full) failed: ${full.value.errors.join("; ")}`);
    }
    fullMs.push(full.ms);
    fullCount = full.value.value.length;

    const store = createSurvemStore(db, createMemoryStorage());
    await store.getState().selectProject(seeded.projectId);
    const sd = await timed(() =>
      store.getState().selectDataset(seeded.datasetId),
    );
    selectDatasetMs.push(sd.ms);
    if (store.getState().error !== null) {
      throw new Error(
        `store switch failed: ${store.getState().error ?? "unknown"}`,
      );
    }
    if (store.getState().points.length !== 100) {
      throw new Error(
        `selectDataset loaded ${store.getState().points.length} points, expected the first page of 100`,
      );
    }

    const created = await timed(() =>
      createPoint(
        seeded.projectId,
        seeded.datasetId,
        {
          code: `BENCH-${totalPoints}-${run}`,
          easting: 500_000,
          northing: 1_000_000,
          elevation: 100,
          heightKind: "orthometric",
          crs: POINT_CRS.id,
        },
        db,
        ACTOR,
      ),
    );
    if (!created.value.ok) {
      throw new Error(
        `createPoint at volume failed: ${created.value.errors.join("; ")}`,
      );
    }
    createPointMs.push(created.ms);
    console.log(
      `  run ${run}: listPoints(page)=${page.ms.toFixed(1)}ms listPoints(all ${fullCount})=${full.ms.toFixed(1)}ms selectDataset=${sd.ms.toFixed(1)}ms createPoint=${created.ms.toFixed(1)}ms`,
    );
  }

  console.log(
    [
      `${totalPoints}`.padStart(6),
      `seed ${seedTimed.ms.toFixed(0).padStart(7)} ms`,
      `listPoints(page ${pageCount}) ${median(pageMs).toFixed(1).padStart(7)} ms`,
      `listPoints(all ${fullCount}) ${median(fullMs).toFixed(1).padStart(7)} ms`,
      `selectDataset ${median(selectDatasetMs).toFixed(1).padStart(7)} ms`,
      `createPoint ${median(createPointMs).toFixed(1).padStart(7)} ms`,
    ].join(" | "),
  );
  await db.delete();
}

async function main(): Promise<void> {
  console.log("SURVEM-PS-01 benchmark (AC-09) — dataset records across 10 projects");
  console.log("Median of 3 runs per size. The Point model is a later spec;");
  console.log("this measures the PS-01 surfaces: lists and switching.");
  console.log(
    "  size | seed | listProjects | listDatasets | selectProject | selectDataset",
  );
  for (const size of SIZES) {
    await runSize(size);
  }
  console.log("");
  console.log("SURVEM-PS-02 benchmark (AC-09 literal, closes F-05) — POINT records in ONE dataset");
  console.log("Median of 3 runs per size. The UI pages points (100/page, §6.4);");
  console.log("this measures the data layer: one page, the full scan, the switch, and a create at volume.");
  console.log(
    "  size | seed | listPoints(page) | listPoints(all) | selectDataset | createPoint",
  );
  for (const size of SIZES) {
    await runPointsSize(size);
  }
  console.log("done");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
