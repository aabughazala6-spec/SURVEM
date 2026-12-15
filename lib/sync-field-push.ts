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
 * Review M1/M5: this predicate mirrors the cloud rules
 * exactly (origin, note task link, terminal/archived,
 * design link, version-bump cap + capture tie) so a refusal
 * is a NAMED local hold, never a whole-batch cloud failure.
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

/** Review M1: max version increase per Field bump push. */
export const FIELD_VERSION_BUMP_MAX = 500;

/**
 * Own captures in a dataset that are not yet cloud-side —
 * the legitimate reason a version bump exists (M1 tie).
 * Points/observations created by the actor, absent from the
 * cloud record keys. A bump larger than this count + 1 (the
 * bump itself may aggregate several captures; +1 slack for a
 * capture already confirmed this run) is not capture-caused.
 */
function pendingOwnCaptures(
  ctx: FieldPushContext,
  datasetId: string,
): number {
  let count = 0;
  const scoped = ctx.local.scoped;
  for (const entity of ["points", "observations"] as const) {
    for (const record of scoped?.[entity] ?? []) {
      const rec = record as SurveyPoint | Observation;
      if (
        rec.datasetId === datasetId &&
        rec.createdBy === ctx.actorId &&
        !ctx.cloudRecordKeys.has(`${entity}:${rec.id}`)
      ) {
        count += 1;
      }
    }
  }
  return count;
}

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
      if (entity === "points" && (rec as SurveyPoint).origin !== "field") {
        return `field push refused: point ${rec.id} origin is "${(rec as SurveyPoint).origin}" — Field pushes only origin "field" captures (D-230)`;
      }
      const problem = captureDatasetProblem(ctx, views, rec.datasetId);
      if (problem !== null) return problem;
      // Capture lineage: sourceRecordId names the task the
      // capture was made under; it must be a task currently
      // assigned to the actor linking this dataset (cloud
      // trigger mirror, review M5/M14).
      const taskId = rec.sourceRecordId;
      const taskView =
        taskId !== undefined ? views.get(taskId) : undefined;
      if (
        taskView === undefined ||
        taskView.assigneeId !== actor ||
        taskView.status === "done" ||
        taskView.status === "cancelled" ||
        !taskView.task.linkedDatasets.some(
          (link) =>
            link.datasetId === rec.datasetId && link.role !== "design",
        )
      ) {
        return `field push refused: ${entity} record ${rec.id} does not name a task assigned to ${actor} linking dataset ${rec.datasetId} for capture (sourceRecordId) — held by name (D-230)`;
      }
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
      // Review M1: small per-bump cap, tied to pending own
      // captures, updated_at bounded (cloud trigger mirror).
      const increase = dataset.version - (cloud.version as number);
      if (increase > FIELD_VERSION_BUMP_MAX) {
        return `field push refused: dataset ${dataset.id} version bump of ${increase} exceeds the Field cap of ${FIELD_VERSION_BUMP_MAX} per push — held by name (D-230)`;
      }
      if (increase > 0 && pendingOwnCaptures(ctx, dataset.id) === 0) {
        return `field push refused: dataset ${dataset.id} version bump has no pending own captures to account for it — held by name (D-230)`;
      }
      if (
        increase > pendingOwnCaptures(ctx, dataset.id) + 1 &&
        pendingOwnCaptures(ctx, dataset.id) > 0
      ) {
        return `field push refused: dataset ${dataset.id} version bump of ${increase} exceeds its pending own captures — held by name (D-230)`;
      }
      const cloudUpdated = Date.parse(String(cloud.updated_at ?? ""));
      if (
        Number.isFinite(cloudUpdated) &&
        (dataset.updatedAt < cloudUpdated ||
          dataset.updatedAt > Date.now() + 48 * 60 * 60 * 1000)
      ) {
        return `field push refused: dataset ${dataset.id} updatedAt is outside sanity bounds for a version bump — held by name (D-230)`;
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
      // Terminal freeze mirror — except the event that IS
      // already reflected in the derived view (its own push
      // after local derivation moved past it is judged by the
      // cloud sequence trigger; a NEW event on a terminal
      // task holds here by name).
      if (
        (view.status === "done" || view.status === "cancelled") &&
        !view.events.some((e) => e.id === event.id)
      ) {
        return `field push refused: task ${event.taskId} is ${view.status} — terminal tasks accept no events (D-247)`;
      }
      return null;
    }
    case "fieldNotes": {
      const note = record as FieldNoteRecord;
      if (note.createdBy !== actor) {
        return `field push refused: field note ${note.id} was created by ${note.createdBy} — own work only (D-230)`;
      }
      // Cloud policy requires a task link for Field notes
      // (review M5): a dataset/point-only note holds by name
      // here instead of failing the batch cloud-side.
      if (note.taskId === undefined) {
        return `field push refused: field note ${note.id} has no task link — Field notes must link an assigned task (D-230)`;
      }
      const view = views.get(note.taskId);
      if (view === undefined || view.assigneeId !== actor) {
        return `field push refused: note task ${note.taskId} is not assigned to ${actor} (D-230)`;
      }
      if (view.status === "done" || view.status === "cancelled") {
        return `field push refused: note task ${note.taskId} is ${view.status} — terminal tasks accept no notes (D-247)`;
      }
      if (note.datasetId !== undefined) {
        const problem = captureDatasetProblem(ctx, views, note.datasetId);
        if (problem !== null) return problem;
        if (
          !view.task.linkedDatasets.some(
            (link) => link.datasetId === note.datasetId,
          )
        ) {
          return `field push refused: note dataset ${note.datasetId} is not linked to task ${note.taskId} — held by name (D-230)`;
        }
      }
      if (note.pointId !== undefined) {
        const point = (ctx.local.scoped?.points ?? []).find(
          (candidate) => candidate.id === note.pointId,
        ) as SurveyPoint | undefined;
        if (point === undefined) {
          return `field push refused: note point ${note.pointId} is not in the local project — held by name (D-230)`;
        }
        if (
          note.datasetId !== undefined &&
          point.datasetId !== note.datasetId
        ) {
          return `field push refused: note point ${note.pointId} is not in note dataset ${note.datasetId} — held by name (D-230)`;
        }
        const problem = captureDatasetProblem(ctx, views, point.datasetId);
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
      if (view.status === "done" || view.status === "cancelled") {
        return `field push refused: check task ${check.taskId} is ${view.status} — terminal tasks accept no checks (D-247)`;
      }
      const problem = captureDatasetProblem(ctx, views, check.datasetId);
      if (problem !== null) return problem;
      const design = datasetOf(ctx.local, check.designDatasetId);
      if (design === undefined || design.type !== "design") {
        return `field push refused: check design dataset ${check.designDatasetId} is not a design dataset in the local project — held by name (D-230)`;
      }
      if (design.status === "archived") {
        return `field push refused: check design dataset ${check.designDatasetId} is archived — child writes are frozen (D-247)`;
      }
      if (
        !view.task.linkedDatasets.some(
          (link) =>
            link.datasetId === check.designDatasetId &&
            link.role === "design",
        ) ||
        !view.task.linkedDatasets.some(
          (link) =>
            link.datasetId === check.datasetId && link.role !== "design",
        )
      ) {
        return `field push refused: check datasets are not linked to task ${check.taskId} with design/as-built roles — held by name (D-230)`;
      }
      return null;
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
