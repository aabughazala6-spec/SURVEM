/**
 * Shared exact strings for the PS-07 P-05 export-permission
 * tests.
 *
 * Follows the `qa-permissions-helpers.ts` pattern: the proof
 * files assert EXACT error strings, so the strings live here
 * once. The generate denial is re-exported from
 * `export-runs-helpers.ts` (where the P-03/P-04 tests already
 * assert it) so the two can never drift apart.
 */

export { GENERATE_DENIED as EXPORT_DENIED } from "./export-runs-helpers";

/** The exact safe error a non-member gets from every export call. */
export function datasetNotFound(projectId: string, datasetId: string): string {
  return `dataset ${datasetId} not found in project ${projectId}`;
}

/**
 * The exact denial the `viewExport` row would produce. It is
 * unreachable through the record reads — every assigned member
 * may read export records (§6.5, D-72), and a non-member is
 * answered with the dataset not-found error by the scope gate
 * first (AC-07) — so it is asserted against the pure matrix
 * helpers, not the API. Same shape as `viewQaRun`: a read row
 * whose denial has no wrong-role member to fire it.
 */
export const VIEW_DENIED =
  "permission denied: viewExport requires admin or engineer or field";
