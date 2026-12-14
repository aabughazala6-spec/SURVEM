/**
 * Leveling result helpers — SURVEM-PS-12 P-04 (§5.4, §6.1).
 *
 * Display-only formatting and UI suggestions for leveling
 * results, the same split as `lib/traverse-result.ts` (PS-05
 * P-04): the store and the panel import these, never the data
 * layer. All values stay full precision in the run record;
 * rounding happens only here, at the point of display
 * (elevations 3 decimals, §5.4).
 */

import { roundForDisplay } from "./cogo-angles";
import type { LevelingRun } from "./leveling-types";

/**
 * The non-benchmark stations of a run — the stations that may be
 * applied as adjusted points: every adjusted elevation except
 * the first (start benchmark) and the last (closing benchmark)
 * entry. In a closed run the last entry repeats the start code —
 * that repeat is the closure, not a station to apply. Benchmarks
 * are never applied (D-143). Same rule as the private
 * `applicableStations` in `lib/leveling-apply.ts` (P-03); the
 * panel needs it to prefill the apply form, and the data layer
 * re-checks it in-transaction. A station without an existing
 * point is listed here but declared not-applied by the data
 * layer (FR-05) — the panel says so before confirming.
 */
export function applicableLevelingStations(run: LevelingRun): string[] {
  return run.adjustedElevations
    .slice(1, -1)
    .map((station) => station.code);
}

/** Default code suggestion for an adjusted point: `<station>-ADJ`. */
export function suggestLevelingApplyCode(stationCode: string): string {
  return `${stationCode}-ADJ`;
}

/** Default description for applied points (UI suggestion). */
export function suggestLevelingDescription(runName: string): string {
  return `Adjusted from leveling ${runName}`;
}

/** An elevation / correction for display: 3 decimals (§5.4). */
export function formatLevelingElevation(value: number): number {
  return roundForDisplay(value, 3);
}
