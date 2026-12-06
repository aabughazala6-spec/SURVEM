/**
 * Performance benchmark — SURVEM-PS-04 P-06 (AC-09 literal).
 *
 * Run with `npm run bench:cogo` (vite-node; NOT part of
 * `npm test`), or as the third half of `npm run bench`.
 *
 * What is measured, honestly:
 *
 * - inverse / forward / angle: one call each, timed as a loop of
 *   100,000 calls (median of 3 loop runs), reported per call. The
 *   AC-09 bar is < 5 ms per single call.
 * - polygon: area + perimeter + centroid on a convex ring of
 *   1k / 5k / 10k / 50k vertices (median of 3 runs), data-layer
 *   only (pure `polygon()` under Node, no Dexie, no browser).
 *   The AC-09 bar is < 100 ms at 50k vertices.
 * - The self-intersection check, separately: the same ring run
 *   through a hand-rolled shoelace-only baseline in this script
 *   (same area/perimeter/centroid math, no O(n²) check), so the
 *   check cost is `polygon() − baseline`. The check is O(n²) per
 *   §5.3 and the spec itself flags it in §6.3/§10.2 as the likely
 *   dominant cost at 50k vertices — if the 50k run exceeds the
 *   literal bar because of the check, that is reported as a
 *   FINDING here and in docs/PS-04-COGO-BENCHMARK.md, not hidden
 *   by skipping the check or moving the bar.
 *
 * The ring is convex (points on a circle), so the check finds no
 * intersection and must examine every pair — the worst case for
 * the check, and the honest one for the bar. Ring geometry is
 * generated outside the timed sections; its build time is not
 * measured. Full results, environment and limits in
 * docs/PS-04-COGO-BENCHMARK.md.
 */
import { RUNS, SIZES, median, timed } from "./bench-common";
import { angle, forward, inverse, polygon } from "../lib/cogo";
import type { CogoPointInput } from "../lib/cogo-types";

const LOOP_CALLS = 100_000;
const RING_RADIUS_M = 1000;
const RING_EASTING = 500_000;
const RING_NORTHING = 1_000_000;

/** Convex ring: n points on a circle — no self-intersection. */
function ring(n: number): CogoPointInput[] {
  const points: CogoPointInput[] = [];
  for (let i = 0; i < n; i += 1) {
    const a = (2 * Math.PI * i) / n;
    points.push({
      easting: RING_EASTING + RING_RADIUS_M * Math.cos(a),
      northing: RING_NORTHING + RING_RADIUS_M * Math.sin(a),
    });
  }
  return points;
}

/**
 * Shoelace-only baseline: the same area/perimeter/centroid math
 * `polygon()` does, without the O(n²) self-intersection check.
 * The difference to the full call is the check cost.
 */
function shoelaceOnly(vertices: CogoPointInput[]): {
  area: number;
  perimeter: number;
  centroid: { easting: number; northing: number };
} {
  const n = vertices.length;
  let signedArea2 = 0;
  let perimeter = 0;
  let cxNum = 0;
  let cyNum = 0;
  for (let i = 0; i < n; i += 1) {
    const p = vertices[i];
    const q = vertices[(i + 1) % n];
    const cross = p.easting * q.northing - q.easting * p.northing;
    signedArea2 += cross;
    perimeter += Math.hypot(q.easting - p.easting, q.northing - p.northing);
    cxNum += (p.easting + q.easting) * cross;
    cyNum += (p.northing + q.northing) * cross;
  }
  const signedArea = signedArea2 / 2;
  return {
    area: Math.abs(signedArea),
    perimeter,
    centroid: {
      easting: cxNum / (6 * signedArea),
      northing: cyNum / (6 * signedArea),
    },
  };
}

async function benchSingleCalls(): Promise<void> {
  const from = { easting: 500_000, northing: 1_000_000 };
  const to = { easting: 500_003, northing: 1_000_004 };
  const cases: { name: string; call: () => unknown }[] = [
    { name: "inverse", call: () => inverse(from, to) },
    {
      name: "forward",
      call: () => forward(from, 45, 100),
    },
    {
      name: "angle",
      call: () =>
        angle(from, to, { easting: 500_100, northing: 1_000_000 }),
    },
  ];
  console.log("single calls (loop of 100,000, median of 3, per call):");
  for (const { name, call } of cases) {
    const perCallUs: number[] = [];
    for (let run = 0; run < RUNS; run += 1) {
      const { ms } = await timed(async () => {
        for (let i = 0; i < LOOP_CALLS; i += 1) call();
      });
      perCallUs.push((ms / LOOP_CALLS) * 1000);
      console.log(
        `  run ${run}: ${name} ${((ms / LOOP_CALLS) * 1000).toFixed(4)} µs/call`,
      );
    }
    const perCall = median(perCallUs);
    console.log(
      `  ${name.padEnd(8)} median ${perCall.toFixed(4)} µs/call (${(perCall / 1000).toFixed(4)} ms) — bar < 5 ms`,
    );
  }
}

async function benchPolygonSize(totalVertices: number): Promise<void> {
  const vertices = ring(totalVertices);
  const expectedArea = Math.PI * RING_RADIUS_M * RING_RADIUS_M;
  const fullMs: number[] = [];
  const baselineMs: number[] = [];
  for (let run = 0; run < RUNS; run += 1) {
    const full = await timed(async () => polygon(vertices));
    if (Math.abs(full.value.area - expectedArea) / expectedArea > 0.001) {
      throw new Error(
        `bench polygon area ${full.value.area}, expected ~${expectedArea}`,
      );
    }
    if (
      Math.abs(full.value.centroid.easting - RING_EASTING) > 0.001 ||
      Math.abs(full.value.centroid.northing - RING_NORTHING) > 0.001
    ) {
      throw new Error(`bench polygon centroid off-centre: ${JSON.stringify(full.value.centroid)}`);
    }
    fullMs.push(full.ms);
    const baseline = await timed(async () => shoelaceOnly(vertices));
    if (Math.abs(baseline.value.area - full.value.area) > 0.001) {
      throw new Error("bench baseline disagrees with polygon() area");
    }
    baselineMs.push(baseline.ms);
    console.log(
      `  run ${run}: polygon=${full.ms.toFixed(1)}ms shoelace-only=${baseline.ms.toFixed(1)}ms`,
    );
  }
  const full = median(fullMs);
  const baseline = median(baselineMs);
  console.log(
    [
      `${totalVertices}`.padStart(6),
      `polygon ${full.toFixed(1).padStart(10)} ms`,
      `shoelace-only ${baseline.toFixed(1).padStart(10)} ms`,
      `check ${(full - baseline).toFixed(1).padStart(10)} ms`,
      full < 100 ? "BAR <100ms: PASS" : "BAR <100ms: FAIL",
    ].join(" | "),
  );
}

async function main(): Promise<void> {
  console.log("SURVEM-PS-04 benchmark (AC-09 literal) — COGO single calls + polygon");
  console.log("Median of 3 runs. Pure functions under Node (no Dexie, no");
  console.log("browser). Polygon rings are convex (worst case for the");
  console.log("O(n²) self-intersection check — it must examine every");
  console.log("pair). Ring geometry is built outside the timed sections.");
  console.log("");
  await benchSingleCalls();
  console.log("");
  console.log(
    "  size | polygon (full) | shoelace-only | check cost | bar",
  );
  for (const size of SIZES) {
    await benchPolygonSize(size);
  }
  console.log("done");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
