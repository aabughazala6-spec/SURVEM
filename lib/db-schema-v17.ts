/**
 * Dexie schema v17 — SURVEM-PS-20 (D-269–D-288).
 *
 * Additive only: the new `pointClouds` / `cloudPoints` /
 * `cloudProducts` tables; every v16 table and index stays
 * exactly as declared (applySchemaV16 runs first). No
 * upgrade function: three new empty tables move no data.
 *
 * Scope: cloud metadata records and derived products are
 * dataset-scoped (`datasetId` = the point-cloud dataset,
 * D-270) and sync (D-279, migration 0012). Decimated
 * points (`cloudPoints`, typed arrays, one row per cloud)
 * are LOCAL ONLY — deliberately not a sync entity, like
 * field photos (D-239); the original file never leaves
 * the device (D-273a).
 */
import type { SurvemDb } from "./db";
import { applySchemaV16 } from "./db-schema-v16";

export function applySchemaV17(db: SurvemDb): void {
  applySchemaV16(db);
  db.version(17).stores({
    projects: "id, status, createdAt",
    datasets: "id, projectId, status, [projectId+name], createdAt",
    memberships:
      "id, projectId, userId, [projectId+userId], [userId+projectId], createdAt",
    points:
      "id, datasetId, code, status, createdAt, [datasetId+code], [datasetId+status], [datasetId+createdAt], [datasetId+status+createdAt]",
    observations:
      "id, datasetId, pointId, targetCode, status, createdAt, [datasetId+pointId], [datasetId+targetCode], [datasetId+createdAt], [datasetId+status+createdAt]",
    imports: "id, datasetId, status, createdAt, [datasetId+createdAt]",
    traverses: "id, datasetId, status, createdAt, [datasetId+createdAt]",
    levelingRuns: "id, datasetId, status, createdAt, [datasetId+createdAt]",
    qaRuns: "id, datasetId, createdAt, [datasetId+createdAt]",
    qaIssues:
      "id, runId, datasetId, [runId+severity], [datasetId+status]",
    exports: "id, datasetId, createdAt, [datasetId+createdAt]",
    reports: "id, datasetId, createdAt, [datasetId+createdAt]",
    reviewRecords: "id, datasetId, createdAt, [datasetId+createdAt]",
    stakeoutRuns:
      "id, projectId, datasetId, designDatasetId, createdAt, [datasetId+createdAt], [designDatasetId+createdAt]",
    surfaces:
      "id, projectId, datasetId, createdAt, [datasetId+createdAt]",
    volumes:
      "id, projectId, datasetId, comparisonDatasetId, createdAt, [datasetId+createdAt], [comparisonDatasetId+createdAt]",
    tasks: "id, projectId, createdAt, [projectId+createdAt]",
    taskEvents:
      "id, projectId, taskId, createdAt, [taskId+createdAt], [projectId+createdAt]",
    fieldNotes:
      "id, projectId, taskId, datasetId, pointId, createdAt, [projectId+createdAt]",
    fieldChecks:
      "id, projectId, taskId, datasetId, createdAt, [datasetId+createdAt], [taskId+createdAt]",
    fieldPhotos: "id, projectId, taskId, pointId, createdAt",
    // PS-20: dataset-scoped cloud metadata + products (sync).
    pointClouds:
      "id, projectId, datasetId, createdAt, [datasetId+createdAt]",
    // Local-only decimated points (D-279): never synced.
    cloudPoints: "id, datasetId",
    cloudProducts:
      "id, projectId, datasetId, cloudId, createdAt, [datasetId+createdAt], [cloudId+createdAt]",
    syncOutbox:
      "id, projectId, datasetId, entity, createdAt, [projectId+createdAt], [projectId+entity]",
    auditLog:
      "id, projectId, datasetId, actorId, action, at, [projectId+at], [entity+recordId]",
    syncState: "id, projectId, updatedAt",
  });
}
