/**
 * Shared exact strings for the PS-08 P-05 map-permission tests.
 *
 * Follows the `export-permissions-helpers.ts` pattern: the proof
 * files assert EXACT error strings, so the strings live here
 * once. The not-found string is re-exported from
 * `map-data-helpers.ts` (where the P-03 tests already assert
 * it) so the two can never drift apart.
 */

export { datasetNotFound } from "./map-data-helpers";

/**
 * The exact denial the `viewMap` row would produce. It is
 * unreachable through `loadMapSnapshot` /
 * `checkMapSnapshotFreshness` — every assigned member may view
 * the map (§6.5, D-85), and a non-member is answered with the
 * dataset not-found error by the scope gate first (AC-07) — so
 * it is asserted against the pure matrix helpers, not the API.
 * Same shape as `viewExport` / `viewQaRun`: a read row whose
 * denial has no wrong-role member to fire it.
 */
export const VIEW_DENIED =
  "permission denied: viewMap requires admin or engineer or field";
