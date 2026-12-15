/**
 * Point-cloud benchmark — SURVEM-PS-20 (D-282 bars).
 *
 * A deterministic 1,000,000-point LAS 1.2 format-1 file is
 * generated in memory (2000 m x 2000 m at UTM magnitudes).
 * Bars: parse + dry-run < 10 s, decimate 1M -> 50k < 2 s
 * (seeded-sample and grid), DTM grid ~1M cells < 2 s.
 * Counts are asserted so a fast but wrong run cannot pass.
 *
 * Run: npm run bench:cloud
 */
import { decimateCloud, mulberry32 } from "../lib/cloud-decimate";
import { deriveDtm } from "../lib/cloud-derive";
import { dryRunCloudFile, parseCloudFile } from "../lib/cloud-parse";
import { median } from "./bench-common";

const N = 1_000_000;
const RUNS = 3;
const ORIGIN_E = 500_000;
const ORIGIN_N = 3_300_000;
const EXTENT = 2000;

function makeLasBytes(): Uint8Array {
  const headerSize = 227;
  const recordLength = 28; // format 1
  const bytes = new Uint8Array(headerSize + N * recordLength);
  const view = new DataView(bytes.buffer);
  bytes.set([0x4c, 0x41, 0x53, 0x46], 0); // LASF
  view.setUint8(24, 1);
  view.setUint8(25, 2);
  view.setUint16(94, headerSize, true);
  view.setUint32(96, headerSize, true);
  view.setUint32(100, 0, true);
  view.setUint8(104, 1);
  view.setUint16(105, recordLength, true);
  view.setUint32(107, N, true);
  view.setFloat64(131, 0.001, true);
  view.setFloat64(139, 0.001, true);
  view.setFloat64(147, 0.001, true);
  view.setFloat64(155, ORIGIN_E, true);
  view.setFloat64(163, ORIGIN_N, true);
  view.setFloat64(171, 0, true);
  const rand = mulberry32(20261215);
  for (let i = 0; i < N; i += 1) {
    const at = headerSize + i * recordLength;
    const dx = rand() * EXTENT;
    const dy = rand() * EXTENT;
    const z = 100 + 20 * Math.sin(dx / 300) * Math.cos(dy / 300) + rand();
    view.setInt32(at, Math.round(dx / 0.001), true);
    view.setInt32(at + 4, Math.round(dy / 0.001), true);
    view.setInt32(at + 8, Math.round(z / 0.001), true);
    view.setUint16(at + 12, Math.floor(rand() * 65535), true);
    view.setUint8(at + 15, i % 5 === 0 ? 6 : 2);
  }
  return bytes;
}

function timedSync<T>(fn: () => T): { value: T; ms: number } {
  const start = performance.now();
  const value = fn();
  return { value, ms: performance.now() - start };
}

function report(label: string, times: number[], barMs: number): boolean {
  const med = median(times);
  const pass = med < barMs;
  console.log(
    `${label}: median ${med.toFixed(1)} ms ` +
      `(runs ${times.map((t) => t.toFixed(1)).join(", ")}) ` +
      `vs bar ${barMs} ms — ${pass ? "PASS" : "OVER BAR"}`,
  );
  return pass;
}

function main(): void {
  const bytes = makeLasBytes();
  console.log(
    `cloud bench: ${N} points, LAS ${(bytes.length / 1024 / 1024).toFixed(1)} MiB in memory`,
  );
  let allPass = true;

  const parseTimes: number[] = [];
  let points = null as ReturnType<typeof parseCloudFile> | null;
  for (let r = 0; r < RUNS; r += 1) {
    const run = timedSync(() => {
      const parsed = parseCloudFile(bytes, "bench.las");
      const dry = dryRunCloudFile(bytes, "bench.las");
      if (!parsed.ok) throw new Error(parsed.refusal.message);
      if (!dry.ok) throw new Error(dry.refusal.message);
      if (dry.value.stats.rawCount !== N) throw new Error("dry-run count wrong");
      return parsed;
    });
    parseTimes.push(run.ms);
    points = run.value;
  }
  if (points === null || !points.ok) throw new Error("parse failed");
  const cloud = points.value.points;
  if (cloud.count !== N) throw new Error(`parsed ${cloud.count}, expected ${N}`);
  allPass = report("parse + dry-run 1M LAS", parseTimes, 10_000) && allPass;

  const seededTimes: number[] = [];
  for (let r = 0; r < RUNS; r += 1) {
    const run = timedSync(() =>
      decimateCloud(cloud, {
        method: "seeded-sample", cellSizeM: null, seed: 42, targetCount: 50_000,
      }),
    );
    if (!run.value.ok) throw new Error(run.value.refusal.message);
    if (run.value.value.count !== 50_000) throw new Error("seeded count wrong");
    seededTimes.push(run.ms);
  }
  allPass = report("decimate 1M -> 50k seeded", seededTimes, 2_000) && allPass;

  // Cell sized for ~50k occupied cells over 2000x2000 m.
  const gridCell = Math.sqrt((EXTENT * EXTENT) / 50_000);
  const gridTimes: number[] = [];
  let gridCount = 0;
  for (let r = 0; r < RUNS; r += 1) {
    const run = timedSync(() =>
      decimateCloud(cloud, {
        method: "grid-closest", cellSizeM: gridCell, seed: null, targetCount: 50_000,
      }),
    );
    if (!run.value.ok) throw new Error(run.value.refusal.message);
    gridCount = run.value.value.count;
    gridTimes.push(run.ms);
  }
  console.log(`grid decimation stored ${gridCount} points (target ~50000)`);
  allPass = report("decimate 1M -> ~50k grid", gridTimes, 2_000) && allPass;

  // 2 m cells over 2000x2000 m = ~1M DTM cells.
  const dtmTimes: number[] = [];
  let dtmCells = 0;
  let dtmEmpty = 0;
  for (let r = 0; r < RUNS; r += 1) {
    const run = timedSync(() =>
      deriveDtm(cloud, {
        cellSizeM: 2, cellRule: "mean",
        groundSelection: "ground-class", groundCellSizeM: null,
      }),
    );
    if (!run.value.ok) throw new Error(run.value.refusal.message);
    dtmCells = run.value.value.columns * run.value.value.rows;
    dtmEmpty = run.value.value.emptyCellCount;
    if (run.value.value.groundPointCount !== 800_000) {
      throw new Error(`ground count ${run.value.value.groundPointCount}, expected 800000`);
    }
    dtmTimes.push(run.ms);
  }
  console.log(`DTM grid ${dtmCells} cells, ${dtmEmpty} empty (declared)`);
  allPass = report("DTM ~1M cells from 1M points", dtmTimes, 2_000) && allPass;

  if (!allPass) {
    console.error("cloud bench: at least one D-282 bar exceeded");
    process.exit(1);
  }
  console.log("cloud bench: all D-282 bars met");
}

main();
