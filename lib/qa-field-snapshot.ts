/**
 * Field-handoff QA snapshot reader — SURVEM-PS-18 D-242.
 * Reads inside the caller's snapshot transaction: tasks
 * linked to the dataset, their events (derived status),
 * field checks in the dataset, field notes touching the
 * dataset or its tasks, and whether each note's links
 * resolve in the project.
 */
import type { SurvemDb } from "./db";
import type { QaFieldHandoffSnapshot } from "./qa-types";
import { deriveTaskView } from "./task-state";

export async function readFieldHandoffSnapshot(
  dbInstance: SurvemDb,
  projectId: string,
  datasetId: string,
): Promise<QaFieldHandoffSnapshot> {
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
    dbInstance.points.where("datasetId").equals(datasetId).toArray(),
  ]);
  const linked = tasks.filter(
    (task) =>
      task.linkedDatasets.some((link) => link.datasetId === datasetId),
  );
  const taskViews = [];
  for (const task of linked) {
    const events = await dbInstance.taskEvents
      .where("taskId")
      .equals(task.id)
      .toArray();
    const view = deriveTaskView(task, events);
    taskViews.push({
      taskId: task.id,
      title: task.title,
      status: view.status,
      assigneeId: view.assigneeId,
      checkCount: checks.filter((check) => check.taskId === task.id)
        .length,
      capturedPointCount: points.filter(
        (point) =>
          point.origin === "field" &&
          point.sourceRecordId === task.id &&
          point.status === "active",
      ).length,
    });
  }
  const linkedIds = new Set(linked.map((task) => task.id));
  const relevantNotes = notes.filter(
    (note) =>
      note.datasetId === datasetId ||
      (note.taskId !== undefined && linkedIds.has(note.taskId)),
  );
  const taskIds = new Set(tasks.map((task) => task.id));
  const pointIds = new Set(points.map((point) => point.id));
  const noteEntries = [];
  for (const note of relevantNotes) {
    let resolves = true;
    if (note.taskId !== undefined && !taskIds.has(note.taskId)) {
      resolves = false;
    }
    if (note.datasetId !== undefined) {
      const dataset = await dbInstance.datasets.get(note.datasetId);
      if (dataset === undefined || dataset.projectId !== projectId) {
        resolves = false;
      }
    }
    if (note.pointId !== undefined && !pointIds.has(note.pointId)) {
      const point = await dbInstance.points.get(note.pointId);
      if (point === undefined) {
        resolves = false;
      } else {
        // Review minor: orphan = not in THIS project, not
        // merely existing somewhere.
        const dataset = await dbInstance.datasets.get(point.datasetId);
        if (dataset === undefined || dataset.projectId !== projectId) {
          resolves = false;
        }
      }
    }
    noteEntries.push({ note, resolves });
  }
  return { tasks: taskViews, checks, notes: noteEntries };
}
