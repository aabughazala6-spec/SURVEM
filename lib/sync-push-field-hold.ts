/**
 * Field restricted-push + task-prerequisite holds —
 * SURVEM-PS-18 D-230/D-241.
 *
 * Extracted from lib/sync-push-batch.ts (pre-existing
 * over-500 file; PS-18 must not grow it materially).
 * `fieldBatchHoldReason` judges one planned item the generic
 * batch would actually send (identical existing rows are
 * confirmed before this is asked): Field role -> the D-230
 * own-work predicate; task events/notes/checks -> the task
 * must have landed cloud-side first (own-work-first).
 */
import { fieldPushHoldReason } from "./sync-field-push";
import type { LocalProjectData } from "./sync-local";
import type { LocalSyncRecord, SyncEntity } from "./sync-types";
import type { CloudRow } from "./sync-convert";
import type { ProjectRole } from "./types";

export function fieldBatchHoldReason(input: {
  role: ProjectRole;
  actorId: string;
  local: LocalProjectData;
  entity: SyncEntity;
  record: LocalSyncRecord;
  recordId: string;
  existing: CloudRow | undefined;
  cloudByEntity: Map<SyncEntity, Map<string, CloudRow>>;
  confirmed: ReadonlySet<string>;
}): string | null {
  const { entity, record } = input;
  if (input.role === "field") {
    const cloudRecordKeys = new Set<string>();
    for (const [name, rows] of input.cloudByEntity) {
      for (const id of rows.keys()) cloudRecordKeys.add(`${name}:${id}`);
    }
    const reason = fieldPushHoldReason(
      {
        actorId: input.actorId,
        local: input.local,
        cloudDatasets: input.cloudByEntity.get("datasets") ?? new Map(),
        cloudRecordKeys,
      },
      entity,
      record,
    );
    if (reason !== null) return reason;
  }
  if (
    (entity === "taskEvents" ||
      entity === "fieldNotes" ||
      entity === "fieldChecks") &&
    input.existing === undefined
  ) {
    const taskId = (record as { taskId?: string }).taskId;
    if (
      taskId !== undefined &&
      input.cloudByEntity.get("tasks")?.has(taskId) !== true &&
      !input.confirmed.has(`tasks:${taskId}`)
    ) {
      return `${entity} record ${input.recordId} held: its task ${taskId} has not landed in the cloud yet — the task creator must sync first; the record stays pending, nothing else is blocked`;
    }
  }
  return null;
}
