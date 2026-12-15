/**
 * Task/field record converters — SURVEM-PS-18 (D-241,
 * migration 0011).
 *
 * The volume pattern: camelCase<->snake_case,
 * epoch-ms<->timestamptz, plus full shape validation in both
 * directions (lib/task-state.ts, lib/field-validate.ts) and
 * timestamp sanity bounds. A poisoned cloud row is refused by
 * name here and never reaches a panel; a poisoned local row
 * is refused before it can push.
 */
import type {
  FieldCheckRecord,
  FieldNoteRecord,
} from "./field-types";
import {
  isSaneFieldTimestamp,
  validateFieldCheckShape,
  validateFieldNoteShape,
} from "./field-validate";
import {
  asCloudRow,
  cloneJson,
  epochToIso,
  isoToEpoch,
  optString,
  reqString,
  type CloudRow,
} from "./sync-convert-shared";
import { SyncError, type SyncEntity } from "./sync-types";
import {
  isSaneTaskEventRecordTimestamp,
  isSaneTaskRecordTimestamp,
  validateTaskEventShape,
  validateTaskShape,
} from "./task-state";
import type { TaskEventRecord, TaskRecord } from "./task-types";

function fail(
  entity: SyncEntity,
  direction: "local" | "cloud",
  recordId: string | undefined,
  problem: string,
): never {
  throw new SyncError(
    direction === "local" ? "invalid-local-record" : "invalid-cloud-record",
    `${entity} record${recordId !== undefined ? ` ${recordId}` : ""} cannot sync: ${problem}`,
    { entity, ...(recordId !== undefined ? { recordId } : {}) },
  );
}

function validated<T extends { id: string; createdAt: number }>(
  entity: SyncEntity,
  direction: "local" | "cloud",
  record: T,
  problems: string[],
): T {
  if (problems.length > 0) fail(entity, direction, record.id, problems.join("; "));
  // Review B2: task events get the tight 5-minute future
  // allowance; other records keep 48h.
  const sane =
    entity === "taskEvents"
      ? isSaneTaskEventRecordTimestamp(record.createdAt, Date.now())
      : isSaneTaskRecordTimestamp(record.createdAt, Date.now());
  if (!sane) {
    fail(
      entity,
      direction,
      record.id,
      entity === "taskEvents"
        ? "createdAt is outside the declared task-event timestamp sanity bounds (before 2020, or future beyond the 5-minute clock-skew allowance) — refused by name, never derived from"
        : "createdAt is outside the declared timestamp sanity bounds (before 2020, or future beyond the 48h clock-skew allowance) — refused by name, never derived from",
    );
  }
  return record;
}

export function taskRecordToCloud(record: TaskRecord): CloudRow {
  const id = reqString("local", "tasks", undefined, "id", record.id);
  const task = validated("tasks", "local", record, validateTaskShape(record));
  return {
    id,
    project_id: task.projectId,
    title: task.title,
    description: task.description ?? null,
    assignee_id: task.assigneeId,
    linked_datasets: cloneJson("local", "tasks", id, "linkedDatasets", task.linkedDatasets),
    checklist: cloneJson("local", "tasks", id, "checklist", task.checklist),
    due_at:
      task.dueAt === undefined
        ? null
        : epochToIso("tasks", id, "dueAt", task.dueAt),
    created_by: task.createdBy,
    created_at: epochToIso("tasks", id, "createdAt", task.createdAt),
  };
}

export function taskRecordFromCloud(value: unknown): TaskRecord {
  const row = asCloudRow("tasks", value);
  const id = reqString("cloud", "tasks", undefined, "id", row.id);
  const description = optString("cloud", "tasks", id, "description", row.description);
  const task: TaskRecord = {
    id,
    projectId: reqString("cloud", "tasks", id, "project_id", row.project_id),
    title: reqString("cloud", "tasks", id, "title", row.title),
    ...(description !== undefined ? { description } : {}),
    assigneeId:
      row.assignee_id === null || row.assignee_id === undefined
        ? null
        : reqString("cloud", "tasks", id, "assignee_id", row.assignee_id),
    linkedDatasets: cloneJson(
      "cloud", "tasks", id, "linked_datasets",
      row.linked_datasets as TaskRecord["linkedDatasets"],
    ),
    checklist: cloneJson(
      "cloud", "tasks", id, "checklist",
      row.checklist as TaskRecord["checklist"],
    ),
    ...(row.due_at !== null && row.due_at !== undefined
      ? { dueAt: isoToEpoch("tasks", id, "due_at", row.due_at) }
      : {}),
    createdBy: reqString("cloud", "tasks", id, "created_by", row.created_by),
    createdAt: isoToEpoch("tasks", id, "created_at", row.created_at),
  };
  return validated("tasks", "cloud", task, validateTaskShape(task));
}

export function taskEventToCloud(record: TaskEventRecord): CloudRow {
  const id = reqString("local", "taskEvents", undefined, "id", record.id);
  const event = validated(
    "taskEvents", "local", record, validateTaskEventShape(record),
  );
  return {
    id,
    project_id: event.projectId,
    task_id: event.taskId,
    kind: event.kind,
    assignee_id: event.kind === "assigned" ? event.assigneeId ?? null : null,
    checked_item_ids:
      event.kind === "checklist"
        ? cloneJson("local", "taskEvents", id, "checkedItemIds", event.checkedItemIds ?? [])
        : null,
    comment: event.comment ?? null,
    created_by: event.createdBy,
    created_at: epochToIso("taskEvents", id, "createdAt", event.createdAt),
  };
}

export function taskEventFromCloud(value: unknown): TaskEventRecord {
  const row = asCloudRow("taskEvents", value);
  const id = reqString("cloud", "taskEvents", undefined, "id", row.id);
  const kind = reqString("cloud", "taskEvents", id, "kind", row.kind) as TaskEventRecord["kind"];
  const comment = optString("cloud", "taskEvents", id, "comment", row.comment);
  const event: TaskEventRecord = {
    id,
    projectId: reqString("cloud", "taskEvents", id, "project_id", row.project_id),
    taskId: reqString("cloud", "taskEvents", id, "task_id", row.task_id),
    kind,
    ...(kind === "assigned"
      ? {
          assigneeId:
            row.assignee_id === null || row.assignee_id === undefined
              ? null
              : reqString("cloud", "taskEvents", id, "assignee_id", row.assignee_id),
        }
      : {}),
    ...(kind === "checklist"
      ? {
          checkedItemIds: cloneJson(
            "cloud", "taskEvents", id, "checked_item_ids",
            row.checked_item_ids as string[],
          ),
        }
      : {}),
    ...(comment !== undefined ? { comment } : {}),
    createdBy: reqString("cloud", "taskEvents", id, "created_by", row.created_by),
    createdAt: isoToEpoch("taskEvents", id, "created_at", row.created_at),
  };
  return validated("taskEvents", "cloud", event, validateTaskEventShape(event));
}

export function fieldNoteToCloud(record: FieldNoteRecord): CloudRow {
  const id = reqString("local", "fieldNotes", undefined, "id", record.id);
  const note = validated(
    "fieldNotes", "local", record, validateFieldNoteShape(record),
  );
  return {
    id,
    project_id: note.projectId,
    task_id: note.taskId ?? null,
    dataset_id: note.datasetId ?? null,
    point_id: note.pointId ?? null,
    text: note.text,
    created_by: note.createdBy,
    created_at: epochToIso("fieldNotes", id, "createdAt", note.createdAt),
  };
}

export function fieldNoteFromCloud(value: unknown): FieldNoteRecord {
  const row = asCloudRow("fieldNotes", value);
  const id = reqString("cloud", "fieldNotes", undefined, "id", row.id);
  const taskId = optString("cloud", "fieldNotes", id, "task_id", row.task_id);
  const datasetId = optString("cloud", "fieldNotes", id, "dataset_id", row.dataset_id);
  const pointId = optString("cloud", "fieldNotes", id, "point_id", row.point_id);
  const note: FieldNoteRecord = {
    id,
    projectId: reqString("cloud", "fieldNotes", id, "project_id", row.project_id),
    ...(taskId !== undefined ? { taskId } : {}),
    ...(datasetId !== undefined ? { datasetId } : {}),
    ...(pointId !== undefined ? { pointId } : {}),
    text: reqString("cloud", "fieldNotes", id, "text", row.text),
    createdBy: reqString("cloud", "fieldNotes", id, "created_by", row.created_by),
    createdAt: isoToEpoch("fieldNotes", id, "created_at", row.created_at),
  };
  const problems = validateFieldNoteShape(note);
  if (problems.length > 0) fail("fieldNotes", "cloud", id, problems.join("; "));
  if (!isSaneFieldTimestamp(note.createdAt, Date.now())) {
    fail("fieldNotes", "cloud", id, "createdAt is outside the declared timestamp sanity bounds");
  }
  return note;
}

export function fieldCheckToCloud(record: FieldCheckRecord): CloudRow {
  const id = reqString("local", "fieldChecks", undefined, "id", record.id);
  const check = validated(
    "fieldChecks", "local", record, validateFieldCheckShape(record),
  );
  return {
    id,
    project_id: check.projectId,
    task_id: check.taskId,
    dataset_id: check.datasetId,
    design_dataset_id: check.designDatasetId,
    crs: check.crs,
    design: cloneJson("local", "fieldChecks", id, "design", check.design),
    as_built: cloneJson("local", "fieldChecks", id, "asBuilt", check.asBuilt),
    delta_e: check.deltaE,
    delta_n: check.deltaN,
    horizontal_m: check.horizontalM,
    delta_h: check.deltaH,
    delta_h_unavailable_reason: check.deltaHUnavailableReason,
    height_kind: check.heightKind,
    tolerances: cloneJson("local", "fieldChecks", id, "tolerances", check.tolerances),
    verdict: check.verdict,
    horizontal_only: check.horizontalOnly,
    comment: check.comment ?? null,
    created_by: check.createdBy,
    created_at: epochToIso("fieldChecks", id, "createdAt", check.createdAt),
  };
}

export function fieldCheckFromCloud(value: unknown): FieldCheckRecord {
  const row = asCloudRow("fieldChecks", value);
  const id = reqString("cloud", "fieldChecks", undefined, "id", row.id);
  const comment = optString("cloud", "fieldChecks", id, "comment", row.comment);
  const check: FieldCheckRecord = {
    id,
    projectId: reqString("cloud", "fieldChecks", id, "project_id", row.project_id),
    taskId: reqString("cloud", "fieldChecks", id, "task_id", row.task_id),
    datasetId: reqString("cloud", "fieldChecks", id, "dataset_id", row.dataset_id),
    designDatasetId: reqString(
      "cloud", "fieldChecks", id, "design_dataset_id", row.design_dataset_id,
    ),
    crs: reqString("cloud", "fieldChecks", id, "crs", row.crs),
    design: cloneJson(
      "cloud", "fieldChecks", id, "design",
      row.design as FieldCheckRecord["design"],
    ),
    asBuilt: cloneJson(
      "cloud", "fieldChecks", id, "as_built",
      row.as_built as FieldCheckRecord["asBuilt"],
    ),
    deltaE: row.delta_e as number,
    deltaN: row.delta_n as number,
    horizontalM: row.horizontal_m as number,
    deltaH: (row.delta_h as number | null) ?? null,
    deltaHUnavailableReason:
      (row.delta_h_unavailable_reason as FieldCheckRecord["deltaHUnavailableReason"]) ?? null,
    heightKind: (row.height_kind as FieldCheckRecord["heightKind"]) ?? null,
    tolerances: cloneJson(
      "cloud", "fieldChecks", id, "tolerances",
      row.tolerances as FieldCheckRecord["tolerances"],
    ),
    verdict: reqString("cloud", "fieldChecks", id, "verdict", row.verdict) as FieldCheckRecord["verdict"],
    horizontalOnly: row.horizontal_only as boolean,
    ...(comment !== undefined ? { comment } : {}),
    createdBy: reqString("cloud", "fieldChecks", id, "created_by", row.created_by),
    createdAt: isoToEpoch("fieldChecks", id, "created_at", row.created_at),
  };
  return validated("fieldChecks", "cloud", check, validateFieldCheckShape(check));
}

