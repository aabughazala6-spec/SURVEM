/**
 * Task export rows — SURVEM-PS-18 D-243: kind `tasks`,
 * tabular CSV/TXT only, one row per task linked to the
 * dataset with derived status/assignee/checklist progress.
 * Deterministic bytes, byte-identical across languages:
 * raw enums, ids, canonical numbers/timestamps.
 */
import {
  formatExportNumber,
  formatExportTimestamp,
  sanitizeTabularText,
} from "./export-format";
import type { ExportProblem, ExportTaskRow } from "./export-types";

const txt = sanitizeTabularText;

export const TASK_COLUMNS = [
  "taskId",
  "title",
  "status",
  "assigneeId",
  "linkedDatasets",
  "checklistDone",
  "checklistTotal",
  "dueAt",
  "createdBy",
  "createdAt",
] as const;

export function taskRows(tasks: ExportTaskRow[]): string[][] {
  // Explicit deterministic sort (review minor): createdAt, id.
  const sorted = [...tasks].sort(
    (a, b) =>
      a.task.createdAt - b.task.createdAt ||
      (a.task.id < b.task.id ? -1 : a.task.id > b.task.id ? 1 : 0),
  );
  return sorted.map((row) => [
    txt(row.task.id),
    txt(row.task.title),
    txt(row.status),
    row.assigneeId === null ? "" : txt(row.assigneeId),
    txt(
      row.task.linkedDatasets
        .map((link) => `${link.datasetId}:${link.role}`)
        .join(";"),
    ),
    formatExportNumber(row.checkedCount),
    formatExportNumber(row.task.checklist.length),
    row.task.dueAt === undefined
      ? ""
      : formatExportTimestamp(row.task.dueAt),
    txt(row.task.createdBy),
    formatExportTimestamp(row.task.createdAt),
  ]);
}

export function taskRepresentabilityProblems(
  tasks: ExportTaskRow[],
): ExportProblem[] {
  const bad = tasks
    .filter(
      (row) =>
        !Number.isFinite(row.task.createdAt) ||
        (row.task.dueAt !== undefined &&
          !Number.isFinite(row.task.dueAt)),
    )
    .map((row) => row.task.id);
  if (bad.length === 0) return [];
  return [
    {
      code: "export-unrepresentable",
      message: "tasks with non-finite timestamps cannot be exported",
      count: bad.length,
      examples: bad.slice(0, 5),
    },
  ];
}

export function taskTextCells(tasks: ExportTaskRow[]): string[] {
  const cells: string[] = [];
  for (const row of tasks) {
    cells.push(
      row.task.id,
      row.task.title,
      row.task.description ?? "",
      row.status,
      row.assigneeId ?? "",
      row.task.createdBy,
    );
    for (const link of row.task.linkedDatasets) {
      cells.push(link.datasetId, link.role);
    }
    for (const item of row.task.checklist) cells.push(item.label);
  }
  return cells;
}
