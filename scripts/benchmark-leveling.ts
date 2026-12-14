/**
 * Performance benchmark — SURVEM-PS-12 P-06 (AC-09 / D-150).
 *
 * Run with `npm run bench:leveling` (vite-node; NOT part of
 * `npm test`), or as part of `npm run bench`.
 *
 * D-150's bar, exactly as written: a 100-setup leveling run
 * (closure evaluation + distance-proportional distribution)
 * under 100 ms on the data layer; a 1,000-setup run (the cap)
 * under 1,000 ms; medians of 5 runs. Save/apply are NOT in
 * the bar, so they are not timed here.
 *
 * What is measured, honestly — two layers, both reported,
 * following `benchmark-traverse.ts`:
 *
 * - Pure layer: `computeLevelingRun` from lib/leveling.ts
 *   (walk, misclosure, distribution — O(n), no Dexie).
 * - Application layer: `computeLeveling` from
 *   lib/leveling-runs.ts over a seeded Dexie dataset
 *   (fake-indexeddb under Node): scope/role gates, resolving
 *   the benchmark points, then the same pure math. This is
 *   the call the panel makes, so it is the literal
 *   data-layer number.
 *
 * Geometry: a link run of n setups, 50 m each, backsight =
 * foresight = 1.500 m (Δh = 0) with one intermediate sight
 * per setup, start elevation 100.000 m and closing benchmark
 * 100.008 m — a known −8 mm misclosure, so every timed run
 * also asserts the result (adjusted closing elevation equals
 * the closing benchmark, closing correction = −e, §5.4).
 * Seeding bypasses the data-layer validators (bulkAdd of
 * shape-valid records, PS-01 bench pattern) and is not timed.
 *
 * 5 runs per size, reported per run with median and range.
 * Literal medians are recorded in docs/ACCEPTANCE-PS-12.md.
 */
import "fake-indexeddb/auto";

import { ACTOR, POINT_CRS, median, timed } from "./bench-common";
import { SurvemDb } from "../lib/db";
import { computeLevelingRun } from "../lib/leveling";
import {
  computeLeveling,
  type LevelingDefinition,
} from "../lib/leveling-runs";
import type {
  LevelingComputeInput,
  LevelingSetupInput,
} from "../lib/leveling-types";
import type {
  Dataset,
  Project,
  ProjectMembership,
  SurveyPoint,
} from "../lib/types";

const RUNS = 5;
const SIZES = [100, 1000] as const;
const SETUP_DISTANCE_M = 50;
const START_ELEVATION_M = 100;
const CLOSING_ELEVATION_M = 100.008;

function barMs(setups: number): number {
  return setups === 100 ? 100 : 1000;
}

/** n chained setups S0→S1→…→Sn, Δh = 0, one intermediate each. */
function chainedSetups(n: number): LevelingSetupInput[] {
  return Array.from({ length: n }, (_, i) => ({
    fromCode: `S${i}`,
    toCode: `S${i + 1}`,
    backsightM: 1.5,
    foresightM: 1.5,
    distanceM: SETUP_DISTANCE_M,
    intermediates: [{ code: `I${i}`, readingM: 1.4 }],
  }));
}

function assertClosed(
  label: string,
  misclosureM: number,
  adjustedClosingM: number,
  closingCorrectionM: number,
): void {
  if (Math.abs(misclosureM - -0.008) > 1e-9) {
    throw new Error(
      `${label}: misclosure ${misclosureM} m, expected -0.008`,
    );
  }
  if (Math.abs(adjustedClosingM - CLOSING_ELEVATION_M) > 1e-9) {
    throw new Error(
      `${label}: adjusted closing ${adjustedClosingM} m is not ` +
        `${CLOSING_ELEVATION_M} within 1e-9`,
    );
  }
  if (Math.abs(closingCorrectionM - 0.008) > 1e-9) {
    throw new Error(
      `${label}: closing correction ${closingCorrectionM} m, ` +
        `expected -e = 0.008`,
    );
  }
}

function report(label: string, setups: number, runsMs: number[]): void {
  const med = median(runsMs);
  const range = `${Math.min(...runsMs).toFixed(2)}–${Math.max(...runsMs).toFixed(2)}`;
  console.log(
    [
      `${setups}`.padStart(6),
      label.padEnd(12),
      `median ${med.toFixed(2).padStart(9)} ms`,
      `range ${range.padStart(15)} ms`,
      med < barMs(setups)
        ? `BAR <${barMs(setups)}ms: PASS`
        : `BAR <${barMs(setups)}ms: FAIL`,
    ].join(" | "),
  );
}

async function benchPure(setups: number): Promise<void> {
  const input: LevelingComputeInput = {
    type: "link",
    startCode: "S0",
    startElevationM: START_ELEVATION_M,
    closingCode: `S${setups}`,
    closingElevationM: CLOSING_ELEVATION_M,
    setups: chainedSetups(setups),
  };
  const runsMs: number[] = [];
  for (let run = 0; run < RUNS; run += 1) {
    const { value, ms } = await timed(async () =>
      computeLevelingRun(input),
    );
    assertClosed(
      `pure ${setups}`,
      value.misclosureM,
      value.adjustedElevations[value.adjustedElevations.length - 1]
        .elevationM,
      value.corrections[value.corrections.length - 1].correctionM,
    );
    runsMs.push(ms);
    console.log(`  run ${run}: pure ${setups} setups = ${ms.toFixed(2)}ms`);
  }
  report("pure", setups, runsMs);
}

async function seedLevelingDataset(
  db: SurvemDb,
  setups: number,
): Promise<{ projectId: string; datasetId: string }> {
  const stamp = Date.now();
  const projectId = crypto.randomUUID();
  const datasetId = crypto.randomUUID();
  const project: Project = {
    id: projectId,
    name: "Bench leveling project",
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
    name: "Bench leveling dataset",
    type: "field",
    status: "active",
    version: 1,
    ownerId: ACTOR,
    source: { kind: "benchmark" },
    crs: POINT_CRS,
    createdAt: stamp,
    updatedAt: stamp,
  };
  const points: SurveyPoint[] = Array.from(
    { length: setups + 1 },
    (_, i) => ({
      id: crypto.randomUUID(),
      datasetId,
      code: `S${i}`,
      easting: 500_000 + i * SETUP_DISTANCE_M,
      northing: 1_000_000,
      elevation:
        i === setups ? CLOSING_ELEVATION_M : START_ELEVATION_M,
      heightKind: "orthometric" as const,
      crs: POINT_CRS.id,
      origin: "manual" as const,
      status: "active" as const,
      createdBy: ACTOR,
      createdAt: stamp + i,
      updatedAt: stamp + i,
    }),
  );
  await db.projects.bulkAdd([project]);
  await db.memberships.bulkAdd([membership]);
  await db.datasets.bulkAdd([dataset]);
  await db.points.bulkAdd(points);
  return { projectId, datasetId };
}

async function benchApp(setups: number): Promise<void> {
  const db = new SurvemDb(`bench-leveling-${setups}`);
  try {
    const { projectId, datasetId } = await seedLevelingDataset(
      db,
      setups,
    );
    const definition: LevelingDefinition = {
      type: "link",
      start: { code: "S0" },
      closing: { code: `S${setups}` },
      setups: chainedSetups(setups),
    };
    const runsMs: number[] = [];
    for (let run = 0; run < RUNS; run += 1) {
      const { value, ms } = await timed(() =>
        computeLeveling(projectId, datasetId, definition, db, ACTOR),
      );
      if (!value.ok) {
        throw new Error(
          `app ${setups}: compute failed: ${value.errors.join("; ")}`,
        );
      }
      assertClosed(
        `app ${setups}`,
        value.value.misclosureM,
        value.value.adjustedElevations[
          value.value.adjustedElevations.length - 1
        ].elevationM,
        value.value.corrections[value.value.corrections.length - 1]
          .correctionM,
      );
      runsMs.push(ms);
      console.log(
        `  run ${run}: app ${setups} setups = ${ms.toFixed(2)}ms`,
      );
    }
    report("app-layer", setups, runsMs);
  } finally {
    await db.delete();
  }
}

async function main(): Promise<void> {
  console.log(
    "SURVEM-PS-12 benchmark (AC-09 / D-150) — link leveling, closure + distribution",
  );
  console.log(
    "50 m setups, Δh = 0, one intermediate each, −8 mm misclosure.",
  );
  console.log("Median of 5 runs, range reported.");
  console.log(
    "Pure = lib/leveling.ts under Node. App-layer = lib/leveling-runs.ts",
  );
  console.log(
    "over a seeded Dexie dataset (fake-indexeddb), the panel's call.",
  );
  console.log("");
  for (const setups of SIZES) {
    await benchPure(setups);
    await benchApp(setups);
    console.log("");
  }
  console.log("done");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
