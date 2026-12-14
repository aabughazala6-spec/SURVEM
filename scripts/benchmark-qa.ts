/**
 * Performance benchmark — SURVEM-PS-06 P-06 (AC-09 literal).
 *
 * Run with `npm run bench:qa` (vite-node; NOT part of
 * `npm test`), or as the fifth part of `npm run bench`.
 *
 * AC-09's bar, exactly as written (§8, D-62): a full QA run
 * (every check enabled) on 50,000 points under 2,000 ms on the
 * data layer (median of documented runs), with measurements at
 * 1k/5k/10k/50k (Engineering Truth §11 sizes); the UI stays
 * responsive (the browser half is e2e/qa-smoke.spec.ts). Save
 * and resolve are NOT in the bar, so they are not timed here.
 *
 * What is measured, honestly — two layers, both reported:
 *
 * - Pure layer: `runQaChecks` from lib/qa-checks.ts over an
 *   in-memory snapshot (the nine checks, no Dexie).
 * - Application layer: `runQaQc` from lib/qa-runs.ts over a
 *   seeded Dexie dataset (fake-indexeddb under Node, the
 *   PS-01/PS-02 bench harness): scope/role gates, reading the
 *   dataset's points/observations/traverse runs, building the
 *   snapshot, then the same pure checks. D-62 says the bar
 *   accounts for the reading plus all the checks, and this is
 *   the call the panel makes — so the app-layer number is the
 *   literal AC-09 number; the pure number shows how much of it
 *   is the checks themselves.
 *
 * Data shape (realistic, documented): points on a 10 m grid
 * over a survey area (500,000 / 1,000,000 origin, EPSG:22992),
 * description + recorded accuracy + orthometric elevation on
 * every point, with planted findings at a normal density —
 * every 100th point sits 0.03 m from its predecessor (a
 * duplicate-proximity pair, 1%), every 1,000th carries
 * sigmaE 0.2 m (an accuracy error), every 5,000th carries a
 * 130 m elevation among ~100 m neighbours (a MAD outlier).
 * Plus n/10 consistent total-station observations and 20
 * traverse runs (half exceeding closure tolerances), so all
 * nine checks do real work. Every timed run asserts the
 * result (examined count, proximity and accuracy issue
 * counts, fail verdict) — a fast wrong answer fails the bench.
 * Seeding bypasses the data-layer validators (bulkAdd of
 * shape-valid records, PS-01 bench pattern) and is not timed.
 *
 * Stress shape (reported, not barred): a huge crowd mutually
 * within the radius (a duplicated import). Under the P-02
 * R-tree neighbour enumeration this was quadratic — 5,000
 * points in a 0.04 m patch measured ~1,559 ms pure and 50,000
 * extrapolated to ~100 s (P-07 review M2, against FR-02). The
 * P-07 fix discovers components by dual-tree traversal over a
 * kd-tree index with exact closest-pair per cluster
 * (`lib/qa-proximity-clusters.ts`), so the stress section now
 * times BOTH 5,000 and 50,000 points in the patch: the shape
 * must complete promptly at full size, with the same correct
 * answer (one cluster issue, exact member count). AC-09's bar
 * remains the realistic run above; the stress numbers are
 * reported against the same 2,000 ms line for scale, not as a
 * second bar.
 *
 * 5 runs per size (the shared harness uses 3; this VM is noisy,
 * so two extra runs), reported per run with median and range.
 * Full results, environment and limits in
 * docs/PS-06-QA-BENCHMARK.md.
 */
import "fake-indexeddb/auto";

import { ACTOR, POINT_CRS, SIZES, median, timed } from "./bench-common";
import { SurvemDb } from "../lib/db";
import { runQaChecks } from "../lib/qa-checks";
import { runQaQc } from "../lib/qa-runs";
import {
  DEFAULT_QA_PARAMETERS,
  type QaDatasetSnapshot,
} from "../lib/qa-types";
import type { TraverseRun } from "../lib/traverse-types";
import type {
  Dataset,
  Observation,
  Project,
  ProjectMembership,
  SurveyPoint,
} from "../lib/types";

const RUNS = 5;
const BAR_MS = 2000;
const STRESS_SIZES = [5000, 50000];
const TRAVERSE_RUNS = 20;

function code(i: number): string {
  return `P-${String(i + 1).padStart(6, "0")}`;
}

/** Grid points with planted findings (see header). */
function makePoints(datasetId: string, total: number): SurveyPoint[] {
  const stamp = 1_700_000_000_000;
  const cols = Math.ceil(Math.sqrt(total));
  const points: SurveyPoint[] = [];
  for (let i = 0; i < total; i += 1) {
    let easting = 500_000 + (i % cols) * 10;
    let northing = 1_000_000 + Math.floor(i / cols) * 10;
    if (i % 100 === 99) {
      // Duplicate of the predecessor, 0.03 m east of it.
      const prev = points[i - 1];
      easting = prev.easting + 0.03;
      northing = prev.northing;
    }
    points.push({
      id: crypto.randomUUID(),
      datasetId,
      code: code(i),
      easting,
      northing,
      elevation: i % 5000 === 4999 ? 130 : 100 + ((i * 37) % 100) / 100,
      heightKind: "orthometric",
      crs: POINT_CRS.id,
      description: "benchmark point",
      accuracy:
        i % 1000 === 999
          ? { sigmaE: 0.2, sigmaN: 0.01, sigmaH: 0.02 }
          : { sigmaE: 0.01, sigmaN: 0.01, sigmaH: 0.02 },
      origin: "manual",
      status: "active",
      createdBy: ACTOR,
      createdAt: stamp + i,
      updatedAt: stamp + i,
    });
  }
  return points;
}

/** n/10 consistent observations targeting existing point codes. */
function makeObservations(
  datasetId: string,
  totalPoints: number,
): Observation[] {
  const stamp = 1_700_000_000_000;
  const count = Math.floor(totalPoints / 10);
  return Array.from({ length: count }, (_, i) => ({
    id: crypto.randomUUID(),
    datasetId,
    targetCode: code(i * 10),
    instrument: "TS-014",
    method: "total-station" as const,
    values: { hzAngle: 123.456, vAngle: 89.123, slopeDist: 45.67 },
    measuredAt: stamp,
    status: "active" as const,
    createdBy: ACTOR,
    createdAt: stamp + i,
    updatedAt: stamp + i,
  }));
}

/** 20 closed-square runs; half exceed both closure tolerances. */
function makeTraverseRuns(datasetId: string): TraverseRun[] {
  const stamp = 1_700_000_000_000;
  const legs = [
    { fromCode: "S1", toCode: "S2", angleDeg: 90, horizontalDistance: 100 },
    { fromCode: "S2", toCode: "S3", angleDeg: 90, horizontalDistance: 100 },
    { fromCode: "S3", toCode: "S4", angleDeg: 90, horizontalDistance: 100 },
    { fromCode: "S4", toCode: "S1", angleDeg: 90, horizontalDistance: 100 },
  ];
  const coords = [
    { stationCode: "S1", easting: 500_000, northing: 1_000_000 },
    { stationCode: "S2", easting: 500_000, northing: 1_000_100 },
    { stationCode: "S3", easting: 500_100, northing: 1_000_100 },
    { stationCode: "S4", easting: 500_100, northing: 1_000_000 },
    { stationCode: "S1", easting: 500_000, northing: 1_000_000 },
  ];
  const corrections = coords.map((c) => ({
    stationCode: c.stationCode,
    dE: 0,
    dN: 0,
  }));
  return Array.from({ length: TRAVERSE_RUNS }, (_, i) => {
    const bad = i % 2 === 1;
    return {
      id: crypto.randomUUID(),
      datasetId,
      name: `TR-${String(i + 1).padStart(2, "0")}`,
      type: "closed" as const,
      startPointCode: "S1",
      startAzimuth: 0,
      closingPointCode: "S1",
      legs,
      angularMisclosure: bad ? 1 : 0,
      linearMisclosureE: 0,
      linearMisclosureN: bad ? 1 : 0,
      linearMisclosure: bad ? 1 : 0,
      relativePrecision: bad ? 100 : null,
      exceedsTolerance: bad,
      adjustmentMethod: "compass" as const,
      crs: POINT_CRS.id,
      datasetVersion: 1,
      unadjustedCoordinates: coords,
      adjustedCoordinates: coords,
      corrections,
      status: "computed" as const,
      units: { distance: "metres" as const, angle: "degrees" as const },
      computedAt: stamp,
      createdBy: ACTOR,
      createdAt: stamp + i,
      updatedAt: stamp + i,
    };
  });
}

function snapshot(
  datasetId: string,
  total: number,
): QaDatasetSnapshot {
  return {
    datasetCrs: POINT_CRS.id,
    points: makePoints(datasetId, total),
    observations: makeObservations(datasetId, total),
    traverseRuns: makeTraverseRuns(datasetId),
    levelingRuns: [],
    archivedPointIds: [],
    archivedCounts: { points: 0, observations: 0 },
  };
}

/** Every timed run must also be the right answer. */
function assertEvaluation(
  label: string,
  total: number,
  verdict: string,
  examinedPoints: number,
  issueCountOf: (checkId: string) => number,
): void {
  if (verdict !== "fail") {
    throw new Error(`${label}: verdict ${verdict}, expected fail`);
  }
  if (examinedPoints !== total) {
    throw new Error(
      `${label}: examined ${examinedPoints} points, expected ${total}`,
    );
  }
  const proximity = issueCountOf("duplicate-proximity");
  if (proximity !== Math.floor(total / 100)) {
    throw new Error(
      `${label}: ${proximity} proximity issues, expected ${total / 100}`,
    );
  }
  const accuracy = issueCountOf("accuracy-verdict");
  if (accuracy !== Math.floor(total / 1000)) {
    throw new Error(
      `${label}: ${accuracy} accuracy issues, expected ${total / 1000}`,
    );
  }
}

function report(label: string, size: number, runsMs: number[]): void {
  const med = median(runsMs);
  const range = `${Math.min(...runsMs).toFixed(2)}–${Math.max(...runsMs).toFixed(2)}`;
  const bar =
    size === 50000
      ? med < BAR_MS
        ? `BAR <${BAR_MS}ms: PASS`
        : `BAR <${BAR_MS}ms: FAIL`
      : "(bar is at 50k)";
  console.log(
    [
      `${size}`.padStart(6),
      label.padEnd(12),
      `median ${med.toFixed(2).padStart(9)} ms`,
      `range ${range.padStart(15)} ms`,
      bar,
    ].join(" | "),
  );
}

async function benchPure(total: number): Promise<void> {
  const snap = snapshot("bench-pure", total);
  const runsMs: number[] = [];
  for (let run = 0; run < RUNS; run += 1) {
    const { value, ms } = await timed(async () =>
      runQaChecks(snap, DEFAULT_QA_PARAMETERS),
    );
    assertEvaluation(
      `pure ${total}`,
      total,
      value.verdict,
      value.examined.points,
      (checkId) =>
        value.checkResults.find((r) => r.checkId === checkId)
          ?.issueCount ?? -1,
    );
    runsMs.push(ms);
    console.log(`  run ${run}: pure ${total} points = ${ms.toFixed(2)}ms`);
  }
  report("pure", total, runsMs);
}

async function seedQaDataset(
  db: SurvemDb,
  total: number,
): Promise<{ projectId: string; datasetId: string }> {
  const stamp = Date.now();
  const projectId = crypto.randomUUID();
  const datasetId = crypto.randomUUID();
  const project: Project = {
    id: projectId,
    name: "Bench QA project",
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
    name: "Bench QA dataset",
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
  await db.observations.bulkAdd(makeObservations(datasetId, total));
  await db.traverses.bulkAdd(makeTraverseRuns(datasetId));
  return { projectId, datasetId };
}

async function benchApp(total: number): Promise<void> {
  const db = new SurvemDb(`bench-qa-${total}`);
  try {
    const { projectId, datasetId } = await seedQaDataset(db, total);
    const runsMs: number[] = [];
    for (let run = 0; run < RUNS; run += 1) {
      const { value, ms } = await timed(() =>
        runQaQc(projectId, datasetId, DEFAULT_QA_PARAMETERS, db, ACTOR),
      );
      if (!value.ok) {
        throw new Error(
          `app ${total}: evaluation failed: ${value.errors.join("; ")}`,
        );
      }
      assertEvaluation(
        `app ${total}`,
        total,
        value.value.verdict,
        value.value.examined.points,
        (checkId) =>
          value.value.checkResults.find((r) => r.checkId === checkId)
            ?.issueCount ?? -1,
      );
      runsMs.push(ms);
      console.log(`  run ${run}: app ${total} points = ${ms.toFixed(2)}ms`);
    }
    report("app-layer", total, runsMs);
  } finally {
    await db.delete();
  }
}

/**
 * Stress shape, pure layer only: `total` distinct points inside
 * a 0.04 m × 0.04 m patch — every point within the 0.05 m radius
 * of nearly every other. One cluster issue is the correct
 * answer; the time proves the M2 fix (dual-tree components, no
 * neighbour-pair enumeration) at both sizes.
 */
async function benchStress(total: number): Promise<void> {
  const stamp = 1_700_000_000_000;
  const cols = Math.ceil(Math.sqrt(total));
  const points: SurveyPoint[] = Array.from({ length: total }, (_, i) => ({
    id: crypto.randomUUID(),
    datasetId: "bench-stress",
    code: code(i),
    easting: 500_000 + (i % cols) * (0.04 / cols),
    northing: 1_000_000 + Math.floor(i / cols) * (0.04 / cols),
    elevation: 100,
    heightKind: "orthometric" as const,
    crs: POINT_CRS.id,
    description: "stress point",
    accuracy: { sigmaE: 0.01, sigmaN: 0.01, sigmaH: 0.02 },
    origin: "manual" as const,
    status: "active" as const,
    createdBy: ACTOR,
    createdAt: stamp + i,
    updatedAt: stamp + i,
  }));
  const snap: QaDatasetSnapshot = {
    datasetCrs: POINT_CRS.id,
    points,
    observations: [],
    traverseRuns: [],
    levelingRuns: [],
    archivedPointIds: [],
    archivedCounts: { points: 0, observations: 0 },
  };
  const runsMs: number[] = [];
  for (let run = 0; run < 3; run += 1) {
    const { value, ms } = await timed(async () =>
      runQaChecks(snap, DEFAULT_QA_PARAMETERS),
    );
    const proximity = value.issues.filter(
      (issue) => issue.checkId === "duplicate-proximity",
    );
    if (
      proximity.length !== 1 ||
      proximity[0].measured.memberCount !== total
    ) {
      throw new Error(
        `stress ${total}: expected one cluster of ${total}, got ` +
          `${proximity.length} issues`,
      );
    }
    runsMs.push(ms);
    console.log(
      `  run ${run}: stress pure ${total} points in 0.04m patch = ${ms.toFixed(2)}ms`,
    );
  }
  const med = median(runsMs);
  console.log(
    `${total}`.padStart(6) +
      ` | stress-pure  | median ${med.toFixed(2).padStart(9)} ms | ` +
      `range ${Math.min(...runsMs).toFixed(2)}–${Math.max(...runsMs).toFixed(2)} ms | ` +
      "(no bar — documented shape, see header)",
  );
}

async function main(): Promise<void> {
  console.log(
    "SURVEM-PS-06 benchmark (AC-09 literal) — full QA run, all checks enabled",
  );
  console.log(
    "10 m grid, 1% duplicate pairs, 0.1% accuracy errors, n/10 observations,",
  );
  console.log(
    "20 traverse runs. Median of 5 runs, range reported. Bar: 50k < 2000 ms.",
  );
  console.log(
    "Pure = lib/qa-checks.ts under Node. App-layer = lib/qa-runs.ts runQaQc",
  );
  console.log(
    "over a seeded Dexie dataset (fake-indexeddb), the panel's call.",
  );
  console.log("");
  for (const total of SIZES) {
    await benchPure(total);
    await benchApp(total);
    console.log("");
  }
  for (const total of STRESS_SIZES) {
    await benchStress(total);
  }
  console.log("");
  console.log("done");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
