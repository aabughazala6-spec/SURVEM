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

import { computeStakeout } from "../lib/stakeout-engine";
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
}

void main();
