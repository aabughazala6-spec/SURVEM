/**
 * Shared benchmark harness — SURVEM-PS-03 P-07 (500-line rule).
 *
 * `scripts/benchmark.ts` (PS-01/PS-02) crossed 500 lines when the
 * PS-03 import section landed, so the shared constants and timing
 * helpers live here and both benchmark scripts import them. The
 * split changes no numbers: same harness, same medians.
 */
import { LOCAL_USER_ID } from "../lib/local-user";
import type { CrsDescriptor } from "../lib/types";

// The CRS the seeded point dataset declares: Egypt 1907 / Red Belt
// (EPSG:22992), the Baseline's Egypt datum. The towgs84 string is the
// documented Baseline value, recorded only — never used for
// conversion in PS-02.
export const POINT_CRS: CrsDescriptor = {
  id: "EPSG:22992",
  name: "Egypt 1907 / Red Belt",
  family: "egypt-1907",
  towgs84: "+towgs84=-130.5,-105.3,145.6,0,0,0,0",
};

// The store always acts as the local user, so the benchmark seeds
// memberships for that same id — otherwise every store call would
// fail fast as a non-member and the timings would measure nothing.
export const ACTOR = LOCAL_USER_ID;
export const SIZES = [1000, 5000, 10000, 50000];
export const RUNS = 3;

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

export async function timed<T>(
  fn: () => Promise<T>,
): Promise<{ value: T; ms: number }> {
  const start = performance.now();
  const value = await fn();
  return { value, ms: performance.now() - start };
}
