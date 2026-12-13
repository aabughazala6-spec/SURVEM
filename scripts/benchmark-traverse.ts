/**
 * Performance benchmark — SURVEM-PS-05 P-06 (AC-09 literal).
 *
 * Run with `npm run bench:traverse` (vite-node; NOT part of
 * `npm test`), or as the fourth part of `npm run bench`.
 *
 * AC-09's bar, exactly as written (§8): a closed 100-leg traverse
 * (closure evaluation + compass adjustment) under 100 ms on the
 * data layer; a 1,000-leg traverse under 1,000 ms; the UI stays
 * responsive (the browser half is e2e/traverse-smoke.spec.ts).
 * Save/apply are NOT in the bar, so they are not timed here.
 *
 * What is measured, honestly — two layers, both reported:
 *
 * - Pure layer: `computeTraverse` from lib/traverse.ts (azimuth
 *   propagation, closure, compass corrections — O(n), no Dexie).
 * - Application layer: `computeTraverse` from lib/traverse-runs.ts
 *   over a seeded Dexie dataset (fake-indexeddb under Node, the
 *   PS-01/PS-02 bench harness): scope/role/CRS gates, resolving
 *   every station code to its point, then the same pure math.
 *   This is the call the panel makes, so it is the literal
 *   data-layer number; the pure number shows how much of it is
 *   the mathematics.
 *
 * Geometry: a regular n-gon, 10 m legs, interior angle
 * (n−2)·180/n, start azimuth 0° — it closes exactly, so every
 * timed run also asserts the result (linear misclosure < 1 mm,
 * adjusted closing station within 1 mm of the start, §5.4).
 * Seeding bypasses the data-layer validators (bulkAdd of
 * shape-valid records, PS-01 bench pattern) and is not timed.
 *
 * 5 runs per size (the shared harness uses 3; traverse compute
 * is cheap and this VM is noisy, so two extra runs), reported
 * per run with median and range. Full results, environment and
 * limits in docs/PS-05-TRAVERSE-BENCHMARK.md.
 */
import "fake-indexeddb/auto";

import { ACTOR, POINT_CRS, median, timed } from "./bench-common";
import { SurvemDb } from "../lib/db";
import { computeTraverse as computePure } from "../lib/traverse";
import {
  computeTraverse as computeApp,
  type TraverseDefinition,
} from "../lib/traverse-runs";
import type {
  TraverseComputeInput,
  TraverseLegInput,
} from "../lib/traverse-types";
import type {
  Dataset,
  Project,
  ProjectMembership,
  SurveyPoint,
} from "../lib/types";

const RUNS = 5;
const SIZES = [100, 1000] as const;
const LEG_LENGTH_M = 10;
const START = { easting: 500_000, northing: 1_000_000 };

function barMs(legs: number): number {
  return legs === 100 ? 100 : 1000;
}

/** Regular n-gon legs: interior angle (n−2)·180/n, walk order. */
function regularLegs(n: number): TraverseLegInput[] {
  const angleDeg = ((n - 2) * 180) / n;
  return Array.from({ length: n }, (_, i) => ({
    fromCode: `T${i}`,
    toCode: `T${(i + 1) % n}`,
    angleDeg,
    horizontalDistance: LEG_LENGTH_M,
  }));
}

/**
 * Station coordinates of the regular n-gon: leg i leaves at
 * azimuth i·360/n (each interior angle turns the azimuth by
 * +360/n), so the walk closes exactly on the start.
 */
function stationCoordinates(
  n: number,
): { easting: number; northing: number }[] {
  const coords = [{ ...START }];
  for (let i = 0; i < n - 1; i += 1) {
    const azimuthRad = ((i * 360) / n) * (Math.PI / 180);
    const prev = coords[i];
    coords.push({
      easting: prev.easting + LEG_LENGTH_M * Math.sin(azimuthRad),
      northing: prev.northing + LEG_LENGTH_M * Math.cos(azimuthRad),
    });
  }
  return coords;
}

function assertClosed(
  label: string,
  linearMisclosure: number,
  closing: { easting: number; northing: number },
): void {
  if (linearMisclosure >= 0.001) {
    throw new Error(
      `${label}: linear misclosure ${linearMisclosure} m, expected < 0.001`,
    );
  }
  if (
    Math.abs(closing.easting - START.easting) >= 0.001 ||
    Math.abs(closing.northing - START.northing) >= 0.001
  ) {
    throw new Error(
      `${label}: adjusted closing ${JSON.stringify(closing)} is not the start within 1 mm`,
    );
  }
}

function report(
  label: string,
  legs: number,
  runsMs: number[],
): void {
  const med = median(runsMs);
  const range = `${Math.min(...runsMs).toFixed(2)}–${Math.max(...runsMs).toFixed(2)}`;
  console.log(
    [
      `${legs}`.padStart(6),
      label.padEnd(12),
      `median ${med.toFixed(2).padStart(9)} ms`,
      `range ${range.padStart(15)} ms`,
      med < barMs(legs)
        ? `BAR <${barMs(legs)}ms: PASS`
        : `BAR <${barMs(legs)}ms: FAIL`,
    ].join(" | "),
  );
}

async function benchPure(legs: number): Promise<void> {
  const input: TraverseComputeInput = {
    type: "closed",
    start: START,
    startAzimuthDeg: 0,
    closingPoint: START,
    legs: regularLegs(legs),
  };
  const runsMs: number[] = [];
  for (let run = 0; run < RUNS; run += 1) {
    const { value, ms } = await timed(async () => computePure(input));
    assertClosed(
      `pure ${legs}`,
      value.linearMisclosure,
      value.adjustedCoordinates[value.adjustedCoordinates.length - 1],
    );
    runsMs.push(ms);
    console.log(`  run ${run}: pure ${legs} legs = ${ms.toFixed(2)}ms`);
  }
  report("pure", legs, runsMs);
}

async function seedTraverseDataset(
  db: SurvemDb,
  legs: number,
): Promise<{ projectId: string; datasetId: string }> {
  const stamp = Date.now();
  const projectId = crypto.randomUUID();
  const datasetId = crypto.randomUUID();
  const project: Project = {
    id: projectId,
    name: "Bench traverse project",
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
    name: "Bench traverse dataset",
    type: "field",
    status: "active",
    version: 1,
    ownerId: ACTOR,
    source: { kind: "benchmark" },
    crs: POINT_CRS,
    createdAt: stamp,
    updatedAt: stamp,
  };
  const coords = stationCoordinates(legs);
  const points: SurveyPoint[] = coords.map((coord, i) => ({
    id: crypto.randomUUID(),
    datasetId,
    code: `T${i}`,
    easting: coord.easting,
    northing: coord.northing,
    elevation: null,
    heightKind: "unknown",
    crs: POINT_CRS.id,
    origin: "manual",
    status: "active",
    createdBy: ACTOR,
    createdAt: stamp + i,
    updatedAt: stamp + i,
  }));
  await db.projects.bulkAdd([project]);
  await db.memberships.bulkAdd([membership]);
  await db.datasets.bulkAdd([dataset]);
  await db.points.bulkAdd(points);
  return { projectId, datasetId };
}

async function benchApp(legs: number): Promise<void> {
  const db = new SurvemDb(`bench-traverse-${legs}`);
  try {
    const { projectId, datasetId } = await seedTraverseDataset(db, legs);
    // Backsight T_{n-1} is the previous station in the loop: with
    // θ₁ = (n−2)·180/n the derived leg-1 azimuth α₀ = β − θ₁ = 0°
    // (D-40/D-42, P-07 review M1) — same walk as the pure bench.
    const definition: TraverseDefinition = {
      type: "closed",
      startPointCode: "T0",
      backsightPointCode: `T${legs - 1}`,
      closingPointCode: "T0",
      legs: regularLegs(legs),
    };
    const runsMs: number[] = [];
    for (let run = 0; run < RUNS; run += 1) {
      const { value, ms } = await timed(() =>
        computeApp(projectId, datasetId, definition, db, ACTOR),
      );
      if (!value.ok) {
        throw new Error(
          `app ${legs}: compute failed: ${value.errors.join("; ")}`,
        );
      }
      assertClosed(
        `app ${legs}`,
        value.value.linearMisclosure,
        value.value.adjustedCoordinates[
          value.value.adjustedCoordinates.length - 1
        ],
      );
      runsMs.push(ms);
      console.log(`  run ${run}: app ${legs} legs = ${ms.toFixed(2)}ms`);
    }
    report("app-layer", legs, runsMs);
  } finally {
    await db.delete();
  }
}

async function main(): Promise<void> {
  console.log(
    "SURVEM-PS-05 benchmark (AC-09 literal) — closed traverse, closure + compass",
  );
  console.log(
    "Regular n-gon, 10 m legs. Median of 5 runs, range reported.",
  );
  console.log(
    "Pure = lib/traverse.ts under Node. App-layer = lib/traverse-runs.ts",
  );
  console.log(
    "over a seeded Dexie dataset (fake-indexeddb), the panel's call.",
  );
  console.log("");
  for (const legs of SIZES) {
    await benchPure(legs);
    await benchApp(legs);
    console.log("");
  }
  console.log("done");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
