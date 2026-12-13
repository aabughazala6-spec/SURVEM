/**
 * Shared exact strings for the PS-06 P-05 QA-permission tests.
 *
 * Follows the `traverse-permissions-helpers.ts` pattern: the proof
 * files assert EXACT error strings, so the strings live here once.
 */

/** The exact safe error a non-member gets from every QA call. */
export function datasetNotFound(projectId: string, datasetId: string): string {
  return `dataset ${datasetId} not found in project ${projectId}`;
}

/** The exact denial a Field member gets from saveQaRun (§6.5). */
export const SAVE_DENIED =
  "permission denied: saveQaRun requires admin or engineer";

/** The exact denial a Field member gets from resolveQaIssue (§6.5). */
export const RESOLVE_DENIED =
  "permission denied: resolveQaIssue requires admin or engineer";

/**
 * The exact denial the `runQaQc` row would produce. It is
 * unreachable through `runQaQc` itself — every assigned member may
 * evaluate (§6.5, D-60), and a non-member is answered with the
 * dataset not-found error by the scope gate first (AC-07) — so it
 * is asserted against the pure matrix helpers, not the API. Same
 * shape as `computeTraverse`: a read row whose denial has no
 * wrong-role member to fire it.
 */
export const RUN_DENIED =
  "permission denied: runQaQc requires admin or engineer or field";

/**
 * The exact denial the `viewQaRun` row would produce. Also
 * unreachable through the list/get reads — every assigned member
 * may read run/issue records (§6.5) — so it is asserted against
 * the pure matrix helpers, not the API.
 */
export const VIEW_DENIED =
  "permission denied: viewQaRun requires admin or engineer or field";

/** The exact freeze error for a write into an archived dataset (F-08). */
export const ARCHIVED_DATASET =
  "dataset is archived — unarchive it before changing its points (F-08)";

/** The exact freeze error for a write into an archived project (FR-03). */
export const ARCHIVED_PROJECT =
  "project is archived — unarchive the project before changing its datasets (FR-03)";
