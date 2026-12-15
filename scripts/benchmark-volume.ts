/**
 * Volume benchmark — SURVEM-PS-17 (D-227).
 *
 * Bars: exact TIN prism overlay of a 50,000-point surface
 * against a different 50,000-point surface < 2000 ms
 * median, and a 50,000-point surface against a datum level
 * < 2000 ms median. Surface builds are setup, not timed
 * (the PS-16 bench owns build timing); only the pure
 * computeVolume runs are timed. Deterministic mulberry32
 * data at UTM magnitudes with different point distributions
 * and elevations per surface, so the overlay is realistic
 * and a fast but wrong run cannot pass: intersection area
 * must be positive and near the full extent, net must equal
 * fill − cut, fragment count must be substantial.
 *
 * Run: npm run bench:volume
 */
import { computeSurface } from "../lib/surface-engine";
import type { SurfaceRecord } from "../lib/surface-types";
import type { SurveyPoint } from "../lib/types";
import { computeVolume } from "../lib/volume-engine";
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

function makeSurface(
  id: string,
  seed: number,
  lift: number,
): SurfaceRecord {
  const rand = mulberry32(seed);
  const points: SurveyPoint[] = [];
  for (let i = 0; i < N; i += 1) {
    const easting = 500_000 + rand() * 2000;
    const northing = 3_300_000 + rand() * 2000;
    points.push({
      id: `${id}-${i}`,
      datasetId: `${id}-dataset`,
      code: `P${String(i).padStart(6, "0")}`,
      easting,
      northing,
      elevation:
        100 +
        lift +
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
  const result = computeSurface({
    dataset: {
      id: `${id}-dataset`,
      projectId: "bench-project",
      type: "field",
      status: "active",
      version: 1,
      crsId: "EPSG:32636",
    },
    points,
    heightKind: "orthometric",
    parameters: { maxEdgeLengthM: null },
    projectArchived: false,
  });
  if (!result.ok) {
    throw new Error(`surface build failed: ${result.refusal.message}`);
  }
  return {
    id,
    projectId: "bench-project",
    datasetId: `${id}-dataset`,
    datasetVersion: 1,
    crs: result.value.crs,
    heightKind: result.value.heightKind,
    parameters: result.value.parameters,
    points: result.value.points,
    triangles: result.value.triangles,
    excluded: result.value.excluded,
    summary: result.value.summary,
    createdBy: "bench",
    createdAt: 1_700_000_000_000,
  };
}

function check(
  label: string,
  result: ReturnType<typeof computeVolume>,
): void {
  if (!result.ok) {
    throw new Error(`${label} refused: ${result.refusal.message}`);
  }
  const r = result.value.results;
  const tol = 1e-6 * Math.max(1, Math.abs(r.netM3));
  if (Math.abs(r.netM3 - (r.fillM3 - r.cutM3)) > tol) {
    throw new Error(`${label}: net != fill - cut`);
  }
  if (!(r.intersectionAreaM2 > 3_900_000)) {
    throw new Error(
      `${label}: intersection ${r.intersectionAreaM2} m2 too small`,
    );
  }
  if (!(r.fragmentCount > 50_000)) {
    throw new Error(
      `${label}: fragment count ${r.fragmentCount} too small`,
    );
  }
  console.log(
    `${label}: cut=${r.cutM3.toFixed(2)} fill=${r.fillM3.toFixed(2)} ` +
      `net=${r.netM3.toFixed(2)} intersection=${r.intersectionAreaM2.toFixed(2)} ` +
      `fragments=${r.fragmentCount}`,
  );
}

async function main(): Promise<void> {
  const base = makeSurface("bench-base", 20261215, 0);
  const comparison = makeSurface("bench-comparison", 20261216, 2);
  const twoSurface = {
    base,
    comparison,
    datumLevelM: null,
    purpose: "cut-fill" as const,
    projectArchived: false,
    baseDatasetArchived: false,
    comparisonDatasetArchived: false,
  };
  const datum = {
    base,
    comparison: null,
    datumLevelM: 100,
    purpose: "stockpile" as const,
    projectArchived: false,
    baseDatasetArchived: false,
    comparisonDatasetArchived: false,
  };
  check("two-surface sanity", computeVolume(twoSurface));
  check("datum sanity", computeVolume(datum));

  const twoTimes: number[] = [];
  for (let i = 0; i < RUNS; i += 1) {
    twoTimes.push((await timed(async () => computeVolume(twoSurface))).ms);
  }
  const datumTimes: number[] = [];
  for (let i = 0; i < RUNS; i += 1) {
    datumTimes.push((await timed(async () => computeVolume(datum))).ms);
  }
  const twoMedian = median(twoTimes);
  const datumMedian = median(datumTimes);
  console.log(
    `volume 50k x 50k two-surface: median ${twoMedian.toFixed(1)} ms ` +
      `(runs ${twoTimes.map((t) => t.toFixed(1)).join(", ")}) bar <2000`,
  );
  console.log(
    `volume 50k datum-plane: median ${datumMedian.toFixed(1)} ms ` +
      `(runs ${datumTimes.map((t) => t.toFixed(1)).join(", ")}) bar <2000`,
  );
  if (twoMedian >= 2000 || datumMedian >= 2000) {
    throw new Error("volume benchmark bar missed");
  }
}

void main();
