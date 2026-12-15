/**
 * Surface benchmark — SURVEM-PS-16 P-06 (D-210).
 *
 * Bars: build 50,000 points < 2000 ms median (incl. the
 * D-196 self-integrity check), contour generation on a
 * 50,000-point surface < 2000 ms median, indexed height
 * query < 16 ms median (index build declared separately —
 * the panel builds it once per surface, queries are the
 * interactive path). Deterministic mulberry32 data at UTM
 * magnitudes with known shape, so a fast but wrong run
 * cannot pass: triangle count must satisfy Euler, contour
 * polylines must exist, the query must hit inside the hull.
 *
 * Run: npm run bench:surface
 */
import { generateContours } from "../lib/surface-contour";
import { computeSurface } from "../lib/surface-engine";
import { buildSurfaceIndex, querySurfaceIndex } from "../lib/surface-query";
import type { SurveyPoint } from "../lib/types";
import { median, timed } from "./bench-common";

const N = 50_000;
const RUNS = 5;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makePoints(): SurveyPoint[] {
  const rand = mulberry32(20261215);
  const points: SurveyPoint[] = [];
  for (let i = 0; i < N; i += 1) {
    const easting = 500_000 + rand() * 2000;
    const northing = 3_300_000 + rand() * 2000;
    points.push({
      id: `bench-${i}`,
      datasetId: "bench-dataset",
      code: `P${String(i).padStart(6, "0")}`,
      easting,
      northing,
      elevation:
        100 +
        20 * Math.sin(easting / 300) * Math.cos(northing / 300) +
        rand(),
      heightKind: "orthometric",
      crs: "EPSG:32636",
      origin: "manual",
      status: "active",
      createdBy: "bench",
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    });
  }
  return points;
}

async function main(): Promise<void> {
  const points = makePoints();
  const input = {
    dataset: {
      id: "bench-dataset",
      projectId: "bench-project",
      type: "field" as const,
      status: "active" as const,
      version: 1,
      crsId: "EPSG:32636",
    },
    points,
    heightKind: "orthometric" as const,
    parameters: { maxEdgeLengthM: null },
    projectArchived: false,
  };

  const buildTimes: number[] = [];
  let computation = null as ReturnType<typeof computeSurface> | null;
  for (let run = 0; run < RUNS; run += 1) {
    const { value, ms } = await timed(async () => computeSurface(input));
    computation = value;
    buildTimes.push(ms);
  }
  if (computation === null || !computation.ok) {
    throw new Error("surface build refused in benchmark");
  }
  const surface = computation.value;
  const euler =
    2 * surface.points.length - 2 - surface.summary.hullPointCount;
  if (surface.triangles.length !== euler) {
    throw new Error(
      `Euler mismatch: ${surface.triangles.length} != ${euler}`,
    );
  }
  const buildMedian = median(buildTimes);
  console.log(
    `surface build 50k: median ${buildMedian.toFixed(1)} ms ` +
      `(runs ${buildTimes.map((t) => t.toFixed(0)).join(", ")}) ` +
      `triangles ${surface.triangles.length} — bar 2000 ms: ` +
      (buildMedian < 2000 ? "PASS" : "FAIL"),
  );

  const contourTimes: number[] = [];
  let polylineCount = 0;
  for (let run = 0; run < RUNS; run += 1) {
    const { value, ms } = await timed(async () =>
      generateContours(surface.points, surface.triangles, 1),
    );
    if (!value.ok) throw new Error("contour generation refused");
    polylineCount = value.polylines.length;
    contourTimes.push(ms);
  }
  if (polylineCount === 0) throw new Error("no contour polylines");
  const contourMedian = median(contourTimes);
  console.log(
    `surface contours 50k @1m: median ${contourMedian.toFixed(1)} ms ` +
      `(runs ${contourTimes.map((t) => t.toFixed(0)).join(", ")}) ` +
      `polylines ${polylineCount} — bar 2000 ms: ` +
      (contourMedian < 2000 ? "PASS" : "FAIL"),
  );

  const { value: index, ms: indexMs } = await timed(async () =>
    buildSurfaceIndex(surface.points, surface.triangles),
  );
  console.log(
    `surface query index build 50k: ${indexMs.toFixed(1)} ms (declared, once per surface)`,
  );
  const queryTimes: number[] = [];
  for (let run = 0; run < RUNS; run += 1) {
    const { value, ms } = await timed(async () => {
      let hits = 0;
      for (let q = 0; q < 1000; q += 1) {
        const result = querySurfaceIndex(
          index,
          500_500 + q,
          3_300_500 + q,
        );
        if (result.inside) hits += 1;
      }
      return hits;
    });
    if (value === 0) throw new Error("queries missed the hull");
    queryTimes.push(ms / 1000);
  }
  const queryMedian = median(queryTimes);
  console.log(
    `surface query (indexed, per query): median ${queryMedian.toFixed(3)} ms ` +
      `— bar 16 ms: ` + (queryMedian < 16 ? "PASS" : "FAIL"),
  );

  if (buildMedian >= 2000 || contourMedian >= 2000 || queryMedian >= 16) {
    process.exitCode = 1;
  }
}

void main();
