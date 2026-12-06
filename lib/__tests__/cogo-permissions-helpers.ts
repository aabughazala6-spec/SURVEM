/**
 * Shared exact strings for the PS-04 P-05 COGO-permission tests.
 *
 * Follows the `import-permissions-helpers.ts` pattern: the proof
 * files assert EXACT error strings, so the strings live here once.
 * Every helper takes the test Dexie instance explicitly — the
 * helpers never hold module state.
 */

/** The exact safe error a non-member gets from every COGO call. */
export function datasetNotFound(projectId: string, datasetId: string): string {
  return `dataset ${datasetId} not found in project ${projectId}`;
}

/** The exact denial a Field member gets from saveCogoPoint (§6.5). */
export const SAVE_DENIED =
  "permission denied: saveCogoPoint requires admin or engineer";

/**
 * The exact denial the `runCogo` row would produce. It is
 * unreachable through `runCogo` itself — every assigned member may
 * run (§6.5, D-31), and a non-member is answered with the dataset
 * not-found error by the scope gate first (AC-07) — so it is
 * asserted against the pure matrix helpers, not the API. Same
 * shape as `viewPoint`: a read row whose denial has no wrong-role
 * member to fire it.
 */
export const RUN_DENIED =
  "permission denied: runCogo requires admin or engineer or field";

/** The exact freeze error for a save into an archived dataset (F-08). */
export const ARCHIVED_DATASET =
  "dataset is archived — unarchive it before changing its points (F-08)";

/** The exact freeze error for a save into an archived project (FR-03). */
export const ARCHIVED_PROJECT =
  "project is archived — unarchive the project before changing its datasets (FR-03)";
