/**
 * Performance benchmark — SURVEM-PS-01 P-07 (AC-09).
 *
 * Run with `npm run bench` (vite-node; NOT part of `npm test`).
 *
 * What is measured, honestly: the PS-01 surfaces — project listing,
 * dataset listing and dataset switching — over dataset records at the
 * reference sizes 1k / 5k / 10k / 50k, distributed across 10 projects.
 * The Point model lands in a later spec, so this does NOT measure
 * point rendering or point queries; it measures that the lists and the
 * switch stay responsive as the number of dataset records grows, with
 * no UI freeze. Each read is timed as the median of 3 runs.
 *
 * Seeding bypasses the data-layer validators (bulkAdd of pre-built
 * valid records) because the point here is read performance, not
 * validation; the records are shape-valid per lib/types.ts.
 */
import "fake-indexeddb/auto";

import { listDatasets } from "../lib/datasets";
import { SurvemDb } from "../lib/db";
import { listProjects } from "../lib/projects";
import {
  createMemoryStorage,
  createSurvemStore,
} from "../lib/store";
import { LOCAL_USER_ID } from "../lib/local-user";
import type { Dataset, Project, ProjectMembership } from "../lib/types";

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
    // Profile the query shape: the listDatasets path is
    // where("[projectId+status]").anyOf(...).sortBy("createdAt") — time
    // each stage so a slow step can be named, not guessed.
    const rawMs = (
      await timed(() =>
        db.datasets.where("projectId").equals(firstProjectId).toArray(),
      )
    ).ms;
    const anyOfMs = (
      await timed(() =>
        db.datasets
          .where("[projectId+status]")
          .anyOf([
            [firstProjectId, "draft"],
            [firstProjectId, "active"],
          ])
          .toArray(),
      )
    ).ms;
    const sortMs = (
      await timed(() =>
        db.datasets
          .where("[projectId+status]")
          .anyOf([
            [firstProjectId, "draft"],
            [firstProjectId, "active"],
          ])
          .sortBy("createdAt"),
      )
    ).ms;
    console.log(
      `  run ${run}: listDatasets=${listed.ms.toFixed(0)}ms selectProject=${sp.ms.toFixed(0)}ms selectDataset=${sd.ms.toFixed(0)}ms rawWhere=${rawMs.toFixed(0)}ms anyOf=${anyOfMs.toFixed(0)}ms anyOf+sortBy=${sortMs.toFixed(0)}ms storeDatasets=${store.getState().datasets.length}`,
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
  console.log("done");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
