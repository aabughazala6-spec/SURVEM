/**
 * Export snapshot read — SURVEM-PS-07 P-03 (§6.3), split out of
 * lib/export-runs.ts in PS-10 P-03 (500-line rule). Pure move:
 * one consistent readonly snapshot for preview + generate. Reads
 * write nothing, so no sync hook lives here (PS-10 §5.5).
 */

import Dexie, { type Table } from "dexie";
import type { SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import type { ExportParameters, ExportSnapshot } from "./export-types";
import { orderQaIssues } from "./qa-issues";
import { readApprovalMark } from "./review-records";
import { deriveTaskView } from "./task-state";
import type { Dataset, Observation, SurveyPoint } from "./types";
import type { ValidationResult } from "./validation";

// ---------------------------------------------------------------------------

// Consistent snapshot read (§6.3, PS-06 P-07 M5 pattern)
// ---------------------------------------------------------------------------

/**
 * Read one consistent export snapshot: the scope/role gate
 * (dataset + membership) and the chosen kind's tables inside a
 * single Dexie readonly transaction, so the dataset version the
 * export is labelled with is exactly the version of the data
 * serialized (§4.1; PS-06 P-07 M5 — a material change or a
 * membership revocation mid-read cannot produce a file labelled
 * with one version carrying another's data).
 *
 * Only the chosen kind's tables are queried (§6.3); the other
 * snapshot arrays stay empty — the writers select by kind, so
 * preview and file can never disagree. Points/observations read
 * through the status compound index when archived records are
 * excluded and the createdAt compound when they are included
 * (§6.3 performance, PS-06 m8 pattern); the writers still apply
 * the D-67 selection themselves over whatever was read.
 */
export async function readExportSnapshot(
  projectId: string,
  datasetId: string,
  parameters: ExportParameters,
  actor: string,
  dbInstance: SurvemDb,
): Promise<ValidationResult<{ dataset: Dataset; snapshot: ExportSnapshot }>> {
  return dbInstance.transaction(
    "r",
    [
      dbInstance.datasets,
      dbInstance.memberships,
      dbInstance.points,
      dbInstance.observations,
      dbInstance.traverses,
      dbInstance.qaRuns,
      dbInstance.qaIssues,
      dbInstance.levelingRuns,
      dbInstance.reviewRecords,
      dbInstance.stakeoutRuns,
      dbInstance.surfaces,
      dbInstance.volumes,
      dbInstance.tasks,
      dbInstance.taskEvents,
    ],
    async (): Promise<
      ValidationResult<{ dataset: Dataset; snapshot: ExportSnapshot }>
    > => {
      // Preview + generate: admin/engineer (D-72, the named
      // `exportDataset` row since P-05). Archived datasets stay
      // exportable (D-71) — no freeze gate here, by design.
      const scope = await requireDatasetRole(
        projectId,
        datasetId,
        actor,
        "exportDataset",
        dbInstance,
      );
      if (!scope.ok) return scope;
      const dataset = scope.value;

      const statusScoped = <T extends SurveyPoint | Observation>(
        table: Table<T, string>,
      ): Promise<T[]> =>
        parameters.includeArchived
          ? table
              .where("[datasetId+createdAt]")
              .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
              .toArray()
          : table
              .where("[datasetId+status+createdAt]")
              .between(
                [datasetId, "active", Dexie.minKey],
                [datasetId, "active", Dexie.maxKey],
              )
              .toArray();

      const snapshot: ExportSnapshot = {
        // PS-14 D-171: approval mark from the same snapshot.
        approval: await readApprovalMark(
          dbInstance,
          datasetId,
          dataset.version,
        ),
        datasetName: dataset.name,
        datasetVersion: dataset.version,
        crs: dataset.crs ?? null,
        points: [],
        observations: [],
        traverseRuns: [],
        qaRuns: [],
        qaIssues: [],
        levelingRuns: [],
        stakeoutRuns: [],
        surfaces: [],
        volumes: [],
        tasks: [],
      };
      switch (parameters.kind) {
        case "points":
          snapshot.points = await statusScoped(dbInstance.points);
          break;
        case "observations":
          snapshot.observations = await statusScoped(dbInstance.observations);
          break;
        case "traverse-runs":
          // One chosen run reads only that run (P-07 m6); a
          // missing/foreign run yields an empty pool and the
          // assessment's named source-run refusal.
          if (parameters.runId !== undefined) {
            const run = await dbInstance.traverses.get(parameters.runId);
            snapshot.traverseRuns =
              run !== undefined && run.datasetId === datasetId ? [run] : [];
          } else {
            snapshot.traverseRuns = await dbInstance.traverses
              .where("datasetId")
              .equals(datasetId)
              .toArray();
          }
          break;
        case "leveling-runs":
          if (parameters.runId !== undefined) {
            const run = await dbInstance.levelingRuns.get(parameters.runId);
            snapshot.levelingRuns =
              run !== undefined && run.datasetId === datasetId ? [run] : [];
          } else {
            snapshot.levelingRuns = await dbInstance.levelingRuns
              .where("datasetId")
              .equals(datasetId)
              .toArray();
          }
          break;
        case "stakeout-runs":
          if (parameters.runId !== undefined) {
            const run = await dbInstance.stakeoutRuns.get(parameters.runId);
            snapshot.stakeoutRuns =
              run !== undefined &&
              run.datasetId === datasetId &&
              run.projectId === projectId
                ? [run]
                : [];
          } else {
            snapshot.stakeoutRuns = (
              await dbInstance.stakeoutRuns
                .where("datasetId")
                .equals(datasetId)
                .toArray()
            ).filter((run) => run.projectId === projectId);
          }
          break;
        case "surface-triangles":
        case "surface-contours":
          if (parameters.runId !== undefined) {
            const surface = await dbInstance.surfaces.get(parameters.runId);
            snapshot.surfaces =
              surface !== undefined &&
              surface.datasetId === datasetId &&
              surface.projectId === projectId
                ? [surface]
                : [];
          } else {
            snapshot.surfaces = (
              await dbInstance.surfaces
                .where("datasetId")
                .equals(datasetId)
                .toArray()
            ).filter((surface) => surface.projectId === projectId);
          }
          break;
        case "volume-records":
          if (parameters.runId !== undefined) {
            const volume = await dbInstance.volumes.get(parameters.runId);
            snapshot.volumes =
              volume !== undefined &&
              volume.datasetId === datasetId &&
              volume.projectId === projectId
                ? [volume]
                : [];
          } else {
            snapshot.volumes = (
              await dbInstance.volumes
                .where("datasetId")
                .equals(datasetId)
                .toArray()
            ).filter((volume) => volume.projectId === projectId);
          }
          break;
        case "tasks": {
          const tasks = (
            await dbInstance.tasks
              .where("projectId")
              .equals(projectId)
              .toArray()
          ).filter((task) =>
            task.linkedDatasets.some(
              (link) => link.datasetId === datasetId,
            ),
          );
          const rows = [];
          for (const task of tasks) {
            const events = await dbInstance.taskEvents
              .where("taskId")
              .equals(task.id)
              .toArray();
            const view = deriveTaskView(task, events);
            rows.push({
              task,
              status: view.status,
              assigneeId: view.assigneeId,
              checkedCount: view.checkedItemIds.length,
            });
          }
          snapshot.tasks = rows;
          break;
        }
        case "qa-runs":
          if (parameters.runId !== undefined) {
            const run = await dbInstance.qaRuns.get(parameters.runId);
            snapshot.qaRuns =
              run !== undefined && run.datasetId === datasetId ? [run] : [];
          } else {
            snapshot.qaRuns = await dbInstance.qaRuns
              .where("datasetId")
              .equals(datasetId)
              .toArray();
          }
          break;
        case "qa-issues": {
          if (parameters.runId !== undefined) {
            // Scope the read to the chosen run (P-07 m6) instead
            // of every run + issue in the dataset.
            const run = await dbInstance.qaRuns.get(parameters.runId);
            if (run !== undefined && run.datasetId === datasetId) {
              snapshot.qaRuns = [run];
              snapshot.qaIssues = orderQaIssues(
                await dbInstance.qaIssues
                  .where("runId")
                  .equals(parameters.runId)
                  .toArray(),
              );
            }
          } else {
            const [qaRuns, qaIssues] = await Promise.all([
              dbInstance.qaRuns
                .where("datasetId")
                .equals(datasetId)
                .toArray(),
              dbInstance.qaIssues
                .where("datasetId")
                .equals(datasetId)
                .toArray(),
            ]);
            snapshot.qaRuns = qaRuns;
            snapshot.qaIssues = orderQaIssues(qaIssues);
          }
          break;
        }
      }
      return { ok: true, value: { dataset, snapshot } };
    },
  );
}
