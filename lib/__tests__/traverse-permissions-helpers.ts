/**
 * Shared exact strings for the PS-05 P-05 traverse-permission tests.
 *
 * Follows the `cogo-permissions-helpers.ts` pattern: the proof
 * files assert EXACT error strings, so the strings live here once.
 * Every helper takes the test Dexie instance explicitly — the
 * helpers never hold module state.
 */

/** The exact safe error a non-member gets from every traverse call. */
export function datasetNotFound(projectId: string, datasetId: string): string {
  return `dataset ${datasetId} not found in project ${projectId}`;
}

/** The exact denial a Field member gets from saveTraverseRun (§6.5). */
export const SAVE_DENIED =
  "permission denied: saveTraverseRun requires admin or engineer";

/** The exact denial a Field member gets from applyTraverse (§6.5). */
export const APPLY_DENIED =
  "permission denied: applyTraverse requires admin or engineer";

/**
 * The exact denial the `computeTraverse` row would produce. It is
 * unreachable through `computeTraverse` itself — every assigned
 * member may compute (§6.5, D-48), and a non-member is answered
 * with the dataset not-found error by the scope gate first (AC-07)
 * — so it is asserted against the pure matrix helpers, not the
 * API. Same shape as `runCogo`: a read row whose denial has no
 * wrong-role member to fire it.
 */
export const COMPUTE_DENIED =
  "permission denied: computeTraverse requires admin or engineer or field";

/**
 * The exact denial the `viewTraverseRun` row would produce. Also
 * unreachable through `listTraverseRuns` / `getTraverseRun` —
 * every assigned member may read a run record (§6.5) — so it is
 * asserted against the pure matrix helpers, not the API.
 */
export const VIEW_DENIED =
  "permission denied: viewTraverseRun requires admin or engineer or field";

/** The exact freeze error for a save/apply into an archived dataset (F-08). */
export const ARCHIVED_DATASET =
  "dataset is archived — unarchive it before changing its points (F-08)";

/** The exact freeze error for a save/apply into an archived project (FR-03). */
export const ARCHIVED_PROJECT =
  "project is archived — unarchive the project before changing its datasets (FR-03)";
