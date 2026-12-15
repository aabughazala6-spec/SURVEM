/**
 * Stakeout benchmark — SURVEM-PS-15 P-06 (D-193).
 *
 * Bar: 50,000 design points × 50,000 as-built points
 * match + compute < 2000 ms median. The engine hash-joins on
 * the normalized code (no quadratic scan); this bench proves
 * it on deterministic data with known verdicts, so a fast
 * but wrong run cannot pass: every 10th as-built point is
 * displaced 0.05 m east (outside the 0.025 m default), the
 * rest sit 0.01 m east (within), heights match kind with
 * ΔH 0.005 m (within the 0.020 m default).
 *
 * Run: npm run bench:stakeout
 */

import "fake-indexeddb/auto";
import { SurvemDb } from "../lib/db";
import { computeStakeout } from "../lib/stakeout-engine";
import { readLatestStakeoutRun } from "../lib/stakeout-runs";
import type { StakeoutRun } from "../lib/stakeout-types";
import type { StakeoutDatasetContext } from "../lib/stakeout-engine";
import {
  STAKEOUT_DEFAULT_TOLERANCES,
} from "../lib/stakeout-types";
import type { SurveyPoint } from "../lib/types";
import { median, timed } from "./bench-common";

const N = 50_000;
const RUNS = 5;
const BAR_MS = 2000;

function point(
  datasetId: string,
  index: number,
  easting: number,
  northing: number,
): SurveyPoint {
  return {
    id: `${datasetId}-${index}`,
    datasetId,
    code: `P${index}`,
    easting,
    northing,
    elevation: 100 + index * 0.001,
    heightKind: "orthometric",
    crs: "EPSG:32636",
    origin: "manual",
    status: "active",
    createdBy: "bench",
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  };
}

function context(
  id: string,
  type: "design" | "as-built",
): StakeoutDatasetContext {
  return {
    id,
    projectId: "bench-project",
    type,
    status: "active",
    version: 1,
    crsId: "EPSG:32636",
  };
}

async function main(): Promise<void> {
  const designPoints: SurveyPoint[] = [];
  const asBuiltPoints: SurveyPoint[] = [];
  for (let i = 0; i < N; i++) {
    const easting = 500_000 + (i % 250) * 10;
    const northing = 3_300_000 + Math.floor(i / 250) * 10;
    designPoints.push(point("design", i, easting, northing));
    const displaced = i % 10 === 0 ? 0.05 : 0.01;
    const asBuilt = point(
      "asbuilt",
      i,
      easting + displaced,
      northing,
    );
    asBuilt.elevation = (asBuilt.elevation ?? 0) + 0.005;
    asBuiltPoints.push(asBuilt);
  }
  const input = {
    design: context("design", "design"),
    asBuilt: context("asbuilt", "as-built"),
    designPoints,
    asBuiltPoints,
    tolerances: STAKEOUT_DEFAULT_TOLERANCES,
    projectArchived: false,
  };

  const times: number[] = [];
  for (let run = 0; run < RUNS; run++) {
    const { value, ms } = await timed(async () =>
      computeStakeout(input),
    );
    if (!value.ok) {
      throw new Error(`bench compute refused: ${value.refusal.message}`);
    }
    const summary = value.value.summary;
    if (
      summary.matchedCount !== N ||
      summary.outsideCount !== N / 10 ||
      summary.withinCount !== N - N / 10 ||
      summary.verdict !== "outside" ||
      summary.maxHorizontalM === null ||
      Math.abs(summary.maxHorizontalM - 0.05) > 1e-9
    ) {
      throw new Error(
        `bench verdict mismatch: ${JSON.stringify(summary)}`,
      );
    }
    times.push(ms);
    console.log(`run ${run + 1}: ${ms.toFixed(1)} ms`);
  }
  const med = median(times);
  console.log(
    `stakeout 50k x 50k match+compute median: ${med.toFixed(1)} ms ` +
      `(bar ${BAR_MS} ms) — ${med < BAR_MS ? "PASS" : "FAIL"}`,
  );
  if (med >= BAR_MS) process.exitCode = 1;

  // P-07 M4 measure: latest-run read over a history of full
  // runs. Reverse index cursor (stops at the latest sane
  // stamp) vs the old whole-history toArray materialization.
  const benchDb = new SurvemDb("bench-stakeout-latest");
  const result = {
    code: "A1", asBuiltCode: "A1", deltaE: 0.01, deltaN: 0,
    horizontalM: 0.01, deltaH: 0.005,
    deltaHUnavailableReason: null, heightKind: "orthometric" as const,
    verdict: "within" as const, horizontalOnly: false,
  };
  const runs: StakeoutRun[] = Array.from({ length: 100 }, (_, i) => ({
    id: `run-${String(i).padStart(3, "0")}`,
    projectId: "bench-project",
    datasetId: "asbuilt",
    datasetVersion: 1,
    designDatasetId: "design",
    designDatasetVersion: 1,
    crs: "EPSG:32636",
    tolerances: { ...STAKEOUT_DEFAULT_TOLERANCES },
    designApproval: {
      status: "unapproved", recordId: null, approvedBy: null,
      approvedAt: null, datasetVersion: null, qaVerdict: null,
      selfApproval: false, previousVersionApproval: false,
      previousVersion: null,
    },
    results: Array.from({ length: 2000 }, () => ({ ...result })),
    unmatchedDesignCodes: [],
    unmatchedAsBuiltCodes: [],
    summary: {
      designActiveCount: 2000, asBuiltActiveCount: 2000,
      matchedCount: 2000, unmatchedDesignCount: 0,
      unmatchedAsBuiltCount: 0, archivedDesignCount: 0,
      archivedAsBuiltCount: 0, withinCount: 2000,
      outsideCount: 0, horizontalOnlyCount: 0,
      maxHorizontalM: 0.01, maxAbsDeltaH: 0.005,
      verdict: "within" as const,
    },
    createdBy: "bench",
    createdAt: 1_700_000_000_000 + i * 1000,
  }));
  await benchDb.stakeoutRuns.bulkAdd(runs);
  const cursorTimes: number[] = [];
  const fullTimes: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const cursor = await timed(async () =>
      readLatestStakeoutRun(benchDb, "asbuilt"),
    );
    if (cursor.value?.id !== "run-099") {
      throw new Error(`latest mismatch: ${cursor.value?.id}`);
    }
    cursorTimes.push(cursor.ms);
    const full = await timed(async () =>
      benchDb.stakeoutRuns
        .where("datasetId").equals("asbuilt").toArray(),
    );
    if (full.value.length !== 100) throw new Error("history mismatch");
    fullTimes.push(full.ms);
  }
  console.log(
    `stakeout latest-run cursor median: ${median(cursorTimes).toFixed(1)} ms ` +
      `vs whole-history toArray median: ${median(fullTimes).toFixed(1)} ms ` +
      `(100 runs x 2000 results, fake-indexeddb)`,
  );
  await benchDb.delete();
}

void main();
