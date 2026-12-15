/**
 * Dexie schema v15 — SURVEM-PS-17 P-03 (§4, D-220).
 *
 * Split from lib/db.ts by the 500-line rule (the v14
 * declaration filled it). Additive only: the new `volumes`
 * table (immutable volume records, SurfaceRecord pattern);
 * every v14 table and index stays exactly as declared. No
 * upgrade function: a new empty table moves no data.
 * `datasetId` is the base surface's dataset (primary
 * scope); `comparisonDatasetId` is indexed for
 * comparison-side history and QA reads.
 */
import type { SurvemDb } from "./db";

export function applySchemaV15(db: SurvemDb): void {
    db.version(15).stores({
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
      syncOutbox:
        "id, projectId, datasetId, entity, createdAt, [projectId+createdAt], [projectId+entity]",
      auditLog:
        "id, projectId, datasetId, actorId, action, at, [projectId+at], [entity+recordId]",
      syncState: "id, projectId, updatedAt",
    });
}
