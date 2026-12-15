/**
 * Report snapshot read — SURVEM-PS-13 P-03 (§5.3). One consistent
 * readonly snapshot for preview + generate (the export-snapshot
 * pattern): scope/role gate, project + dataset header context, and
 * only the chosen type's records, inside a single Dexie readonly
 * transaction — the dataset version the report is labelled with is
 * exactly the version of the data rendered. Reads write nothing,
 * so no sync hook lives here.
 *
 * Archived datasets stay reportable (D-161) — no freeze gate, by
 * design, like export (D-71).
 */

import Dexie from "dexie";
import type { SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import { orderQaIssues } from "./qa-issues";
import { countLocalPhotosForTasks } from "./field-photos";
import { readApprovalMark } from "./review-records";
import { deriveTaskView } from "./task-state";
import type { ReportParameters, ReportSnapshot } from "./report-types";
import type { Dataset } from "./types";
import type { ValidationResult } from "./validation";

export async function readReportSnapshot(
  projectId: string,
  datasetId: string,
  parameters: ReportParameters,
  actor: string,
  dbInstance: SurvemDb,
): Promise<ValidationResult<{ dataset: Dataset; snapshot: ReportSnapshot }>> {
  return dbInstance.transaction(
    "r",
    [
      dbInstance.projects,
      dbInstance.datasets,
      dbInstance.memberships,
      dbInstance.points,
      dbInstance.traverses,
      dbInstance.levelingRuns,
      dbInstance.qaRuns,
      dbInstance.qaIssues,
      dbInstance.reviewRecords,
      dbInstance.stakeoutRuns,
      dbInstance.surfaces,
      dbInstance.volumes,
      dbInstance.tasks,
      dbInstance.taskEvents,
      dbInstance.fieldNotes,
      dbInstance.fieldChecks,
      dbInstance.fieldPhotos,
      dbInstance.pointClouds,
      dbInstance.cloudProducts,
    ],
    async () =>
      readReportSnapshotInTransaction(
        projectId,
        datasetId,
        parameters,
        actor,
        dbInstance,
      ),
  );
}

/**
 * The snapshot read itself, for callers already inside a Dexie
 * transaction covering projects/datasets/memberships/points/
 * traverses/levelingRuns/qaRuns/qaIssues. Generation re-runs
 * this INSIDE its write transaction and re-verifies the rebuilt
 * model before writing the register record (PS-13 P-07 M6):
 * changes that do not bump the dataset version (QA issue
 * resolution, renames) are caught there, not just version drift.
 */
export async function readReportSnapshotInTransaction(
  projectId: string,
  datasetId: string,
  parameters: ReportParameters,
  actor: string,
  dbInstance: SurvemDb,
): Promise<ValidationResult<{ dataset: Dataset; snapshot: ReportSnapshot }>> {
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "generateReport",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const dataset = scope.value;
  const project = await dbInstance.projects.get(projectId);
  const snapshot: ReportSnapshot = {
    projectName: project?.name ?? "",
    datasetName: dataset.name,
    datasetType: dataset.type,
    datasetStatus: dataset.status,
    datasetVersion: dataset.version,
    crs: dataset.crs?.id ?? null,
    points: [],
    qaRun: null,
    qaIssues: [],
    traverseRun: null,
    levelingRun: null,
    // PS-14 D-171: approval mark from the same snapshot.
    approval: await readApprovalMark(dbInstance, datasetId, dataset.version),
  };
  switch (parameters.reportType) {
    case "coordinate-table":
      snapshot.points = parameters.includeArchived
        ? await dbInstance.points
            .where("[datasetId+createdAt]")
            .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
            .toArray()
        : await dbInstance.points
            .where("[datasetId+status+createdAt]")
            .between(
              [datasetId, "active", Dexie.minKey],
              [datasetId, "active", Dexie.maxKey],
            )
            .toArray();
      break;
    case "qa": {
      const run =
        parameters.sourceRecordId === null
          ? undefined
          : await dbInstance.qaRuns.get(parameters.sourceRecordId);
      if (run !== undefined && run.datasetId === datasetId) {
        snapshot.qaRun = run;
        snapshot.qaIssues = orderQaIssues(
          await dbInstance.qaIssues
            .where("runId")
            .equals(run.id)
            .toArray(),
        );
      }
      break;
    }
    case "traverse": {
      const run =
        parameters.sourceRecordId === null
          ? undefined
          : await dbInstance.traverses.get(parameters.sourceRecordId);
      if (run !== undefined && run.datasetId === datasetId) {
        snapshot.traverseRun = run;
      }
      break;
    }
    case "leveling": {
      const run =
        parameters.sourceRecordId === null
          ? undefined
          : await dbInstance.levelingRuns.get(parameters.sourceRecordId);
      if (run !== undefined && run.datasetId === datasetId) {
        snapshot.levelingRun = run;
      }
      break;
    }
    case "surface": {
      const surface =
        parameters.sourceRecordId === null
          ? undefined
          : await dbInstance.surfaces.get(parameters.sourceRecordId);
      if (
        surface !== undefined &&
        surface.datasetId === datasetId &&
        surface.projectId === projectId
      ) {
        snapshot.surface = surface;
      }
      break;
    }
    case "volume": {
      const volume =
        parameters.sourceRecordId === null
          ? undefined
          : await dbInstance.volumes.get(parameters.sourceRecordId);
      if (
        volume !== undefined &&
        volume.datasetId === datasetId &&
        volume.projectId === projectId
      ) {
        snapshot.volume = volume;
        // Review m2: staleness judged here, where both
        // datasets are readable in the snapshot.
        const comparisonDataset =
          volume.comparisonDatasetId === null
            ? undefined
            : await dbInstance.datasets.get(
                volume.comparisonDatasetId,
              );
        snapshot.volumeStale =
          dataset.version !== volume.baseDatasetVersion ||
          (volume.comparisonDatasetVersion !== null &&
            comparisonDataset !== undefined &&
            comparisonDataset.projectId === projectId &&
            comparisonDataset.version !==
              volume.comparisonDatasetVersion);
        // D-219/D-224: the header approval mark is the BASE
        // approval stored on the volume, not the dataset's
        // current mark (stakeout D-184 pattern); the
        // comparison mark rides in the summary.
        snapshot.approval = volume.baseApproval;
      }
      break;
    }
    case "field-day": {
      const [tasks, checks, notes, points] = await Promise.all([
        dbInstance.tasks.where("projectId").equals(projectId).toArray(),
        dbInstance.fieldChecks
          .where("datasetId")
          .equals(datasetId)
          .toArray(),
        dbInstance.fieldNotes
          .where("projectId")
          .equals(projectId)
          .toArray(),
        dbInstance.points
          .where("datasetId")
          .equals(datasetId)
          .toArray(),
      ]);
      const linked = tasks
        .filter((task) =>
          task.linkedDatasets.some(
            (link) => link.datasetId === datasetId,
          ),
        )
        .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
      const taskRows = [];
      for (const task of linked) {
        const events = await dbInstance.taskEvents
          .where("taskId")
          .equals(task.id)
          .toArray();
        const view = deriveTaskView(task, events);
        taskRows.push({
          id: task.id,
          title: task.title,
          status: view.status,
          assigneeId: view.assigneeId,
          checkedCount: view.checkedItemIds.length,
          checklistCount: task.checklist.length,
          dueAt: task.dueAt ?? null,
          createdAt: task.createdAt,
        });
      }
      const linkedIds = new Set(linked.map((task) => task.id));
      snapshot.field = {
        tasks: taskRows,
        checks: [...checks].sort(
          (a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1),
        ),
        notes: notes
          .filter(
            (note) =>
              note.datasetId === datasetId ||
              (note.taskId !== undefined && linkedIds.has(note.taskId)),
          )
          .sort(
            (a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1),
          ),
        localPhotoCount: await countLocalPhotosForTasks(
          dbInstance,
          linked.map((task) => task.id),
        ),
        phoneGpsPointCount: points.filter(
          (point) => point.gps !== undefined && point.status === "active",
        ).length,
      };
      break;
    }
    case "point-cloud": {
      // PS-20 M9: chosen cloud + its bound products only,
      // scoped to this project/dataset; foreign/missing
      // source stays null and the builder refuses by name.
      const cloud =
        parameters.sourceRecordId === null
          ? undefined
          : await dbInstance.pointClouds.get(
              parameters.sourceRecordId,
            );
      if (
        cloud !== undefined &&
        cloud.datasetId === datasetId &&
        cloud.projectId === projectId
      ) {
        const products = (
          await dbInstance.cloudProducts
            .where("cloudId")
            .equals(cloud.id)
            .toArray()
        ).filter(
          (product) =>
            product.datasetId === datasetId &&
            product.projectId === projectId &&
            product.originalHash === cloud.originalHash,
        );
        snapshot.cloud = { record: cloud, products };
      }
      break;
    }
    case "stakeout": {
      const run =
        parameters.sourceRecordId === null
          ? undefined
          : await dbInstance.stakeoutRuns.get(parameters.sourceRecordId);
      if (
        run !== undefined &&
        run.datasetId === datasetId &&
        run.projectId === projectId
      ) {
        snapshot.stakeoutRun = run;
        // D-184/D-188: the header approval mark is the DESIGN
        // approval stored on the run, not the as-built
        // dataset's current mark — the register record proves
        // the mark the run was judged under.
        snapshot.approval = run.designApproval;
      }
      break;
    }
  }
  return { ok: true, value: { dataset, snapshot } };
}
