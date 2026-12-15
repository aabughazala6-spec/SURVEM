/**
 * Dexie schema v16 — SURVEM-PS-18 (D-233–D-239/D-241).
 *
 * Additive only: the new `tasks` / `taskEvents` / `fieldNotes`
 * / `fieldChecks` / `fieldPhotos` tables; every v15 table and
 * index stays exactly as declared (applySchemaV15 runs first).
 * No upgrade function: five new empty tables move no data.
 *
 * Scope: tasks, task events and field notes are PROJECT-scoped
 * append-only records (a task links several datasets; a note
 * may link a task and/or dataset and/or point). Field checks
 * are dataset-scoped (`datasetId` = as-built/field dataset,
 * stakeout pattern) so fingerprint/QA/report scoping works
 * unchanged. Field photos are LOCAL ONLY (D-239) — this table
 * is deliberately not a sync entity.
 */
import type { SurvemDb } from "./db";
import { applySchemaV15 } from "./db-schema-v15";

export function applySchemaV16(db: SurvemDb): void {
  applySchemaV15(db);
  db.version(16).stores({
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
    // PS-18: project-scoped append-only task/handoff records.
    tasks: "id, projectId, createdAt, [projectId+createdAt]",
    taskEvents:
      "id, projectId, taskId, createdAt, [taskId+createdAt], [projectId+createdAt]",
    fieldNotes:
      "id, projectId, taskId, datasetId, pointId, createdAt, [projectId+createdAt]",
    // Dataset-scoped (as-built primary scope, D-237).
    fieldChecks:
      "id, projectId, taskId, datasetId, createdAt, [datasetId+createdAt], [taskId+createdAt]",
    // Local-only photos (D-239): never synced.
    fieldPhotos: "id, projectId, taskId, pointId, createdAt",
    syncOutbox:
      "id, projectId, datasetId, entity, createdAt, [projectId+createdAt], [projectId+entity]",
    auditLog:
      "id, projectId, datasetId, actorId, action, at, [projectId+at], [entity+recordId]",
    syncState: "id, projectId, updatedAt",
  });
}
