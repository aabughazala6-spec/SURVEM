/**
 * SurveyPoint read paths — SURVEM-PS-02 P-04 (§7), split out of
 * lib/points.ts in PS-10 P-03 (500-line rule: the outbox/audit
 * hooks pushed points.ts past it). Pure move — behaviour is
 * unchanged. Reads write nothing, so no sync hook lives here
 * (PS-10 §5.5: audit is for writes).
 */

import { listDatasetRecords, type ListOptions } from "./dataset-write";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import { resolveActingUserId } from "./permissions";
import { withStorageErrors } from "./storage-errors";
import type { SurveyPoint } from "./types";
import { isUuid, type ValidationResult } from "./validation";

export interface ListPointsOptions extends ListOptions {}

function pointNotFoundError(
  datasetId: string,
  pointId: string,
): { ok: false; errors: string[] } {
  return {
    ok: false,
    errors: [`point ${pointId} not found in dataset ${datasetId}`],
  };
}

/**
 * List a dataset's points in creation order. Active only by default;
 * `includeArchived` lists everything. Paginated (100/page by
 * default). Dataset-scoped query (PS-02 §6.3, P-08 F-01, v4):
 * `listDatasetRecords` — a bounded range on the
 * `[datasetId+status+createdAt]` compound index (active-only) or
 * `[datasetId+createdAt]` (includeArchived), no JS filter, +
 * offset/limit on the index cursor — so one page is O(page) in
 * both the single-dataset and multi-dataset cases. `createdAt` is
 * monotonic (lib/time.ts), so index order is creation order. Reads
 * work on archived datasets (AC-06).
 */
async function listPointsImpl(
  projectId: string,
  datasetId: string,
  options: ListPointsOptions = {},
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<SurveyPoint[]>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(projectId, datasetId, actor, "viewPoint", dbInstance);
  if (!scope.ok) {
    return scope;
  }
  return listDatasetRecords(dbInstance.points, datasetId, options);
}

export const listPoints = withStorageErrors("listPoints", listPointsImpl);

/**
 * Scoped read: the point is returned only when it belongs to the given
 * dataset of the given project. A point of another dataset fails exactly
 * like a missing one (AC-03); a non-member fails with the dataset
 * not-found error (AC-07).
 */
async function getPointImpl(
  projectId: string,
  datasetId: string,
  pointId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<SurveyPoint>> {
  if (!isUuid(projectId) || !isUuid(datasetId) || !isUuid(pointId)) {
    return {
      ok: false,
      errors: ["projectId, datasetId and pointId must be valid UUIDs"],
    };
  }
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(projectId, datasetId, actor, "viewPoint", dbInstance);
  if (!scope.ok) {
    return scope;
  }
  const point = await dbInstance.points.get(pointId);
  if (point === undefined || point.datasetId !== datasetId) {
    return pointNotFoundError(datasetId, pointId);
  }
  return { ok: true, value: point };
}

export const getPoint = withStorageErrors("getPoint", getPointImpl);
