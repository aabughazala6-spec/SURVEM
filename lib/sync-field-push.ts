/**
 * Field restricted push predicate — SURVEM-PS-18 D-230.
 *
 * PURE. The local half of the restricted D-121 flip: when the
 * syncing role is Field, EVERY planned push item must pass
 * this predicate or it is held by name and never sent. The
 * cloud half is migration 0011's RLS policies + triggers,
 * which mirror these rules policy-by-policy; neither half
 * trusts the other.
 *
 * Field may push ONLY:
 * - own points/observations (createdBy = actor) in a
 *   field/as-built dataset linked (role as-built/other) to a
 *   task currently assigned to the actor, task not terminal;
 * - the version-only dataset bump those captures caused
 *   (metadata byte-identical to cloud except version);
 * - own task events of assignee kinds (started/ready/
 *   checklist) on a task assigned to the actor;
 * - own field notes (task assigned when linked; dataset
 *   field/as-built when linked);
 * - own field checks (task assigned, dataset field/as-built);
 * - own audit rows for field/task/point/observation/sync
 *   actions naming own records.
 * Everything else — design data, approvals, calculation runs,
 * other people's records, memberships, project rows, force —
 * is held by name. Updates to existing cloud points/
 * observations are NOT field work: capture is insert-only,
 * so a differing existing row holds (the office resolves it).
 */
import type { FieldCheckRecord, FieldNoteRecord } from "./field-types";
import type { LocalProjectData } from "./sync-local";
import type { AuditEntry, LocalSyncRecord, SyncEntity } from "./sync-types";
import { deriveTaskView, TASK_ASSIGNEE_KINDS } from "./task-state";
import type { TaskEventRecord, TaskRecord, TaskView } from "./task-types";
import type { Dataset, Observation, SurveyPoint } from "./types";

export interface FieldPushContext {
  actorId: string;
  local: LocalProjectData;
  /** Cloud dataset rows by id (version-only judgement). */
  cloudDatasets: ReadonlyMap<string, Record<string, unknown>>;
  /** Record ids already present cloud-side, `entity:id`. */
  cloudRecordKeys: ReadonlySet<string>;
}

function taskViews(local: LocalProjectData): Map<string, TaskView> {
  const events = (local.projectScoped?.taskEvents ?? []) as TaskEventRecord[];
  const byTask = new Map<string, TaskEventRecord[]>();
  for (const event of events) {
    const list = byTask.get(event.taskId) ?? [];
    list.push(event);
    byTask.set(event.taskId, list);
  }
  const views = new Map<string, TaskView>();
  for (const task of (local.projectScoped?.tasks ?? []) as TaskRecord[]) {
    views.set(task.id, deriveTaskView(task, byTask.get(task.id) ?? []));
  }
  return views;
}

function assignedTaskForDataset(
  views: Map<string, TaskView>,
  actorId: string,
  datasetId: string,
): TaskView | undefined {
  for (const view of views.values()) {
    if (view.assigneeId !== actorId) continue;
    if (view.status === "done" || view.status === "cancelled") continue;
    const link = view.task.linkedDatasets.find(
      (entry) => entry.datasetId === datasetId,
    );
    if (link !== undefined && link.role !== "design") return view;
  }
  return undefined;
}

function datasetOf(
  local: LocalProjectData,
  datasetId: string,
): Dataset | undefined {
  return local.datasets.find((dataset) => dataset.id === datasetId);
}

const FIELD_DATASET_TYPES = ["field", "as-built"] as const;

function captureDatasetProblem(
  ctx: FieldPushContext,
  views: Map<string, TaskView>,
  datasetId: string,
): string | null {
  const dataset = datasetOf(ctx.local, datasetId);
  if (dataset === undefined) {
    return `dataset ${datasetId} is not in the local project — held, nothing sent`;
  }
  if (!(FIELD_DATASET_TYPES as readonly string[]).includes(dataset.type)) {
    return `field push refused: dataset ${datasetId} is type "${dataset.type}" — Field pushes only field/as-built work, never design/imported data (D-230)`;
  }
  if (dataset.status === "archived") {
    return `field push refused: dataset ${datasetId} is archived — child writes are frozen (D-247)`;
  }
  if (assignedTaskForDataset(views, ctx.actorId, datasetId) === undefined) {
    return `field push refused: no task assigned to ${ctx.actorId} links dataset ${datasetId} for capture — assigned tasks only (D-230)`;
  }
  return null;
}

/**
 * Null = this item may push as Field. A string = the named
 * hold reason shown in the sync report.
 */
export function fieldPushHoldReason(
  ctx: FieldPushContext,
  entity: SyncEntity,
  record: LocalSyncRecord | undefined,
): string | null {
  const actor = ctx.actorId;
  if (record === undefined) {
    return "local record is missing — intent kept, nothing sent";
  }
  const views = taskViews(ctx.local);
  switch (entity) {
    case "points":
    case "observations": {
      const rec = record as SurveyPoint | Observation;
      if (rec.createdBy !== actor) {
        return `field push refused: ${entity} record ${rec.id} was created by ${rec.createdBy} — Field pushes only its own work (D-230)`;
      }
      const problem = captureDatasetProblem(ctx, views, rec.datasetId);
      if (problem !== null) return problem;
      if (ctx.cloudRecordKeys.has(`${entity}:${rec.id}`)) {
        // Existing cloud row: identical re-push confirms in
        // the generic path without a rewrite; a DIFFERING row
        // is an update, which Field never pushes. The generic
        // path cannot tell here, so the batch layer compares
        // content first and only asks us for inserts/updates
        // it would actually send (see sync-push-batch).
        return `field push refused: ${entity} record ${rec.id} already exists in the cloud and differs — Field capture is insert-only, updates are office work (D-230)`;
      }
      return null;
    }
    case "datasets": {
      const dataset = record as Dataset;
      const problem = captureDatasetProblem(ctx, views, dataset.id);
      if (problem !== null) return problem;
      const cloud = ctx.cloudDatasets.get(dataset.id);
      if (cloud === undefined) {
        return "field push refused: Field never creates a dataset in the cloud (D-230)";
      }
      // Version-only: every metadata field must match cloud.
      const same = (a: unknown, b: unknown) =>
        JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
      if (
        dataset.name !== cloud.name ||
        dataset.type !== cloud.type ||
        dataset.status !== cloud.status ||
        dataset.ownerId !== cloud.owner_id ||
        !same(dataset.source, cloud.source) ||
        !same(dataset.crs ?? null, cloud.crs ?? null) ||
        dataset.version < (cloud.version as number)
      ) {
        return `field push refused: dataset ${dataset.id} change is not version-only — Field may push only the version bump its own captures caused, never metadata (D-230)`;
      }
      return null;
    }
    case "tasks": {
      return "field push refused: tasks are created by Admin/Engineer — the creator must sync first (D-230/D-233)";
    }
    case "taskEvents": {
      const event = record as TaskEventRecord;
      if (event.createdBy !== actor) {
        return `field push refused: task event ${event.id} was created by ${event.createdBy} — own work only (D-230)`;
      }
      if (!TASK_ASSIGNEE_KINDS.includes(event.kind)) {
        return `field push refused: task event kind "${event.kind}" is Admin/Engineer only (D-234)`;
      }
      const view = views.get(event.taskId);
      if (view === undefined || view.assigneeId !== actor) {
        return `field push refused: task ${event.taskId} is not assigned to ${actor} — assigned tasks only (D-230)`;
      }
      return null;
    }
    case "fieldNotes": {
      const note = record as FieldNoteRecord;
      if (note.createdBy !== actor) {
        return `field push refused: field note ${note.id} was created by ${note.createdBy} — own work only (D-230)`;
      }
      if (note.taskId !== undefined) {
        const view = views.get(note.taskId);
        if (view === undefined || view.assigneeId !== actor) {
          return `field push refused: note task ${note.taskId} is not assigned to ${actor} (D-230)`;
        }
      }
      if (note.datasetId !== undefined) {
        const problem = captureDatasetProblem(ctx, views, note.datasetId);
        if (problem !== null) return problem;
      }
      return null;
    }
    case "fieldChecks": {
      const check = record as FieldCheckRecord;
      if (check.createdBy !== actor) {
        return `field push refused: field check ${check.id} was created by ${check.createdBy} — own work only (D-230)`;
      }
      const view = views.get(check.taskId);
      if (view === undefined || view.assigneeId !== actor) {
        return `field push refused: check task ${check.taskId} is not assigned to ${actor} (D-230)`;
      }
      return captureDatasetProblem(ctx, views, check.datasetId);
    }
    case "auditLog": {
      const entry = record as AuditEntry;
      if (entry.actorId !== actor) {
        return `field push refused: audit row actor is ${entry.actorId} — own work only (D-230)`;
      }
      const allowed = [
        "field.capture",
        "field.note",
        "task.transition",
        "point.create",
        "observation.create",
        "sync.push",
        "sync.pull",
      ];
      if (!allowed.includes(entry.action)) {
        return `field push refused: audit action "${entry.action}" is not field work (D-230)`;
      }
      return null;
    }
    default:
      return `field push refused: ${entity} is not field work — Field pushes only its own captures, task transitions, notes and checks (D-230)`;
  }
}
