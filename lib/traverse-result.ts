/**
 * Traverse result helpers — SURVEM-PS-05 P-04 (§5.4, §6.4).
 *
 * Display-only formatting and UI suggestions for traverse results,
 * the same split as `lib/cogo-result.ts` (PS-04 P-04): the store and
 * the panel import these, never the data layer. All values stay full
 * precision in the run record; rounding happens only here, at the
 * point of display.
 */

import { roundForDisplay } from "./cogo-angles";
import type { TraverseRun } from "./traverse-types";

/**
 * The intermediate stations of a run — the stations that may be
 * applied as adjusted points: every adjusted coordinate except the
 * first (start) and the last (closing) entry. In a closed traverse
 * the last entry repeats the start code — that repeat is the closure,
 * not a station to apply. Control points are never applied (D-46).
 * Same rule as the private `intermediateStations` in
 * `lib/traverse-apply.ts` (P-03); the panel needs it to prefill the
 * apply form, and the data layer re-checks it in-transaction.
 */
export function intermediateStations(run: TraverseRun): string[] {
  return run.adjustedCoordinates
    .slice(1, -1)
    .map((coordinate) => coordinate.stationCode);
}

/** Default code suggestion for an adjusted point (§4.4): `<station>-ADJ`. */
export function suggestTraverseApplyCode(stationCode: string): string {
  return `${stationCode}-ADJ`;
}

/** Default description for applied points (§4.4, UI suggestion). */
export function suggestTraverseDescription(runName: string): string {
  return `Adjusted from traverse ${runName}`;
}

/**
 * Angular misclosure in arc-seconds, one decimal (§5.4) — the
 * display unit for a misclosure in degrees. Null stays null (not
 * measurable).
 */
export function formatAngularMisclosureArcsec(
  degrees: number | null,
): number | null {
  if (degrees === null) return null;
  return roundForDisplay(degrees * 3600, 1);
}

/**
 * Relative precision as a display string (§5.4): `1:8,500`, or
 * `1:∞` when the linear misclosure is effectively zero (null).
 */
export function formatRelativePrecision(value: number | null): string {
  if (value === null) return "1:∞";
  return `1:${Math.round(value).toLocaleString("en-US")}`;
}

/** A distance / coordinate for display: 3 decimals (§5.4). */
export function formatTraverseDistance(value: number): number {
  return roundForDisplay(value, 3);
}

/** An azimuth / angle for display: 4 decimals (§5.4). */
export function formatTraverseAzimuth(value: number): number {
  return roundForDisplay(value, 4);
}
