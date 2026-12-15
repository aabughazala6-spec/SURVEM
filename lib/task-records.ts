/**
 * Task data layer — SURVEM-PS-18 (D-233/D-234/D-247).
 *
 * Create / assign / transition / checklist, all append-only:
 * the task record never edits, every change is a
 * `TaskEventRecord` written in the SAME Dexie transaction as
 * its outbox intent + audit row (D-109 pattern). Guards run
 * before AND inside the transaction (membership/role/task
 * state re-read), so a concurrent archive/reassign cannot
 * slip past the pre-check.
 *
 * Permission split (D-234): create/assign and the office-only
 * kinds (assigned/returned/done/cancelled) are admin/engineer;
 * started/ready/checklist are the current assignee or the
 * office. A Field member who is not the assignee is refused
 * by name (field-not-assigned) — locally here, in RLS in
 * migration 0011.
 */
import { db, type SurvemDb } from "./db";
import { getMembershipRole, requireProjectRole } from "./memberships";
import {
  canPerform,
  permissionDeniedError,
  projectNotFoundError,
  resolveActingUserId,
  PERMISSION_MATRIX,
} from "./permissions";
import { withStorageErrors } from "./storage-errors";
import { writeSyncHook } from "./sync-hooks";
import {
  TASK_ASSIGNEE_KINDS,
  TASK_OFFICE_ONLY_KINDS,
  allowedTaskTransitions,
  deriveTaskView,
  validateTaskEventShape,
  validateTaskShape,
} from "./task-state";
import type {
  TaskChecklistItem,
  TaskDatasetLink,
  TaskEventKind,
  TaskEventRecord,
  TaskRecord,
  TaskView,
} from "./task-types";
import { now } from "./time";
import type { ProjectRole } from "./types";
import type { ValidationResult } from "./validation";

export interface CreateTaskInput {
  title: string;
  description?: string;
  assigneeId?: string | null;
  linkedDatasets?: TaskDatasetLink[];
  /** Checklist labels; ids are minted here. */
  checklistLabels?: string[];
  dueAt?: number;
}

function fail<T>(errors: string[]): ValidationResult<T> {
  return { ok: false, errors };
}

async function loadTaskView(
  dbInstance: SurvemDb,
  taskId: string,
): Promise<TaskView | undefined> {
  const task = await dbInstance.tasks.get(taskId);
  if (task === undefined) return undefined;
  const events = await dbInstance.taskEvents
    .where("taskId")
    .equals(taskId)
    .toArray();
  return deriveTaskView(task, events);
}

async function createTaskImpl(
  projectId: string,
  input: CreateTaskInput,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<TaskView>> {
  const actor = resolveActingUserId(actingUserId);
  const role = await requireProjectRole(
    projectId, actor, "createTask", dbInstance,
  );
  if (!role.ok) return role;
  const stamp = now();
  const checklist: TaskChecklistItem[] = (input.checklistLabels ?? []).map(
    (label) => ({ id: crypto.randomUUID(), label: label.trim() }),
  );
  const task: TaskRecord = {
    id: crypto.randomUUID(),
    projectId,
    title: input.title.trim(),
    ...(input.description !== undefined && input.description.trim().length > 0
      ? { description: input.description }
      : {}),
    assigneeId: input.assigneeId ?? null,
    linkedDatasets: input.linkedDatasets ?? [],
    checklist,
    ...(input.dueAt !== undefined ? { dueAt: input.dueAt } : {}),
    createdBy: actor,
    createdAt: stamp,
  };
  const problems = validateTaskShape(task);
  if (problems.length > 0) {
    return fail(problems.map((p) => `task-invalid: ${p}`));
  }
  return dbInstance.transaction(
    "rw",
    [
      dbInstance.tasks,
      dbInstance.datasets,
      dbInstance.memberships,
      dbInstance.projects,
      dbInstance.syncOutbox,
      dbInstance.auditLog,
    ],
    async () => {
      const project = await dbInstance.projects.get(projectId);
      if (project === undefined) {
        return fail([projectNotFoundError(projectId)]);
      }
      if (project.status === "archived") {
        return fail([
          "task-archived: project is archived — no new task is allowed, the history stays readable (D-247)",
        ]);
      }
      const memberRole = await getMembershipRole(projectId, actor, dbInstance);
      if (memberRole === null) return fail([projectNotFoundError(projectId)]);
      if (!canPerform("createTask", memberRole)) {
        return fail([
          permissionDeniedError("createTask", PERMISSION_MATRIX.createTask),
        ]);
      }
      for (const link of task.linkedDatasets) {
        const dataset = await dbInstance.datasets.get(link.datasetId);
        if (dataset === undefined || dataset.projectId !== projectId) {
          return fail([
            `task-dataset-link-invalid: linked dataset ${link.datasetId} does not exist in project ${projectId}`,
          ]);
        }
      }
      if (task.assigneeId !== null) {
        const assigneeRole = await getMembershipRole(
          projectId, task.assigneeId, dbInstance,
        );
        if (assigneeRole === null) {
          return fail([
            `task-not-assigned: assignee ${task.assigneeId} is not a member of project ${projectId}`,
          ]);
        }
      }
      await dbInstance.tasks.add(task);
      await writeSyncHook(dbInstance, {
        projectId,
        actorId: actor,
        action: "task.create",
        entity: "tasks",
        recordId: task.id,
        intents: [{ entity: "tasks", recordId: task.id }],
        details: {
          title: task.title,
          assigneeId: task.assigneeId,
          linkedDatasets: task.linkedDatasets,
        },
        at: stamp,
      });
      return { ok: true, value: deriveTaskView(task, []) };
    },
  );
}
export const createTask = withStorageErrors("createTask", createTaskImpl);

async function listTasksImpl(
  projectId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<TaskView[]>> {
  const actor = resolveActingUserId(actingUserId);
  const role = await requireProjectRole(
    projectId, actor, "viewProject", dbInstance,
  );
  if (!role.ok) return role;
  const [tasks, events] = await Promise.all([
    dbInstance.tasks.where("projectId").equals(projectId).toArray(),
    dbInstance.taskEvents.where("projectId").equals(projectId).toArray(),
  ]);
  const byTask = new Map<string, TaskEventRecord[]>();
  for (const event of events) {
    const list = byTask.get(event.taskId) ?? [];
    list.push(event);
    byTask.set(event.taskId, list);
  }
  const views = tasks
    .map((task) => deriveTaskView(task, byTask.get(task.id) ?? []))
    .sort(
      (a, b) =>
        b.lastEventAt - a.lastEventAt ||
        (a.task.id < b.task.id ? -1 : 1),
    );
  return { ok: true, value: views };
}
export const listTasks = withStorageErrors("listTasks", listTasksImpl);

async function getTaskImpl(
  projectId: string,
  taskId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<TaskView>> {
  const actor = resolveActingUserId(actingUserId);
  const role = await requireProjectRole(
    projectId, actor, "viewProject", dbInstance,
  );
  if (!role.ok) return role;
  const view = await loadTaskView(dbInstance, taskId);
  if (view === undefined || view.task.projectId !== projectId) {
    return fail([`task-not-found: task ${taskId} not found in project ${projectId}`]);
  }
  return { ok: true, value: view };
}
export const getTask = withStorageErrors("getTask", getTaskImpl);

export interface TransitionTaskInput {
  kind: TaskEventKind;
  /** assigned only. */
  assigneeId?: string | null;
  /** checklist only. */
  checkedItemIds?: string[];
  comment?: string;
}

/**
 * Append one task event (assign / transition / checklist).
 * The state machine, office-only kinds, assignee rule,
 * archived freeze and terminal freeze are all enforced here
 * and re-checked inside the transaction.
 */
async function transitionTaskImpl(
  projectId: string,
  taskId: string,
  input: TransitionTaskInput,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<TaskView>> {
  const actor = resolveActingUserId(actingUserId);
  const operation =
    input.kind === "assigned" ? "assignTask" : "transitionTask";
  const role = await requireProjectRole(
    projectId, actor, operation, dbInstance,
  );
  if (!role.ok) return role;
  const stamp = now();
  const event: TaskEventRecord = {
    id: crypto.randomUUID(),
    projectId,
    taskId,
    kind: input.kind,
    ...(input.kind === "assigned"
      ? { assigneeId: input.assigneeId ?? null }
      : {}),
    ...(input.kind === "checklist"
      ? { checkedItemIds: input.checkedItemIds ?? [] }
      : {}),
    ...(input.comment !== undefined && input.comment.trim().length > 0
      ? { comment: input.comment }
      : {}),
    createdBy: actor,
    createdAt: stamp,
  };
  const problems = validateTaskEventShape(event);
  if (problems.length > 0) return fail(problems);
  return dbInstance.transaction(
    "rw",
    [
      dbInstance.tasks,
      dbInstance.taskEvents,
      dbInstance.memberships,
      dbInstance.projects,
      dbInstance.syncOutbox,
      dbInstance.auditLog,
    ],
    async () => {
      const project = await dbInstance.projects.get(projectId);
      if (project === undefined) return fail([projectNotFoundError(projectId)]);
      if (project.status === "archived") {
        return fail([
          "task-archived: project is archived — no task transition is allowed, the history stays readable (D-247)",
        ]);
      }
      const memberRole: ProjectRole | null = await getMembershipRole(
        projectId, actor, dbInstance,
      );
      if (memberRole === null) return fail([projectNotFoundError(projectId)]);
      if (!canPerform(operation, memberRole)) {
        return fail([
          permissionDeniedError(operation, PERMISSION_MATRIX[operation]),
        ]);
      }
      const view = await loadTaskView(dbInstance, taskId);
      if (view === undefined || view.task.projectId !== projectId) {
        return fail([
          `task-not-found: task ${taskId} not found in project ${projectId}`,
        ]);
      }
      const office = memberRole === "admin" || memberRole === "engineer";
      if (TASK_OFFICE_ONLY_KINDS.includes(input.kind) && !office) {
        return fail([
          `permission denied: task ${input.kind} is Admin/Engineer only (D-234)`,
        ]);
      }
      if (
        TASK_ASSIGNEE_KINDS.includes(input.kind) &&
        !office &&
        view.assigneeId !== actor
      ) {
        return fail([
          `field-not-assigned: task ${taskId} is not assigned to ${actor} — only the assignee or Admin/Engineer may ${input.kind} it (D-230/D-234)`,
        ]);
      }
      if (!allowedTaskTransitions(view.status).includes(input.kind)) {
        return fail([
          view.status === "done" || view.status === "cancelled"
            ? `task-terminal: task ${taskId} is ${view.status} — no further transition is allowed (D-234/D-247)`
            : `task-transition-invalid: task ${taskId} is ${view.status}; ${input.kind} is not an allowed next transition (D-234)`,
        ]);
      }
      if (input.kind === "assigned" && event.assigneeId != null) {
        const assigneeRole = await getMembershipRole(
          projectId, event.assigneeId, dbInstance,
        );
        if (assigneeRole === null) {
          return fail([
            `task-not-assigned: assignee ${event.assigneeId} is not a member of project ${projectId}`,
          ]);
        }
      }
      if (input.kind === "checklist") {
        const valid = new Set(view.task.checklist.map((item) => item.id));
        const unknown = (event.checkedItemIds ?? []).filter(
          (id) => !valid.has(id),
        );
        if (unknown.length > 0) {
          return fail([
            `task-invalid: checklist item ${unknown[0]} does not belong to task ${taskId}`,
          ]);
        }
      }
      await dbInstance.taskEvents.add(event);
      await writeSyncHook(dbInstance, {
        projectId,
        actorId: actor,
        action: "task.transition",
        entity: "taskEvents",
        recordId: event.id,
        intents: [{ entity: "taskEvents", recordId: event.id }],
        details: {
          taskId,
          kind: input.kind,
          ...(input.kind === "assigned"
            ? { assigneeId: event.assigneeId ?? null }
            : {}),
        },
        at: stamp,
      });
      const updated = await loadTaskView(dbInstance, taskId);
      return { ok: true, value: updated as TaskView };
    },
  );
}
export const transitionTask = withStorageErrors(
  "transitionTask",
  transitionTaskImpl,
);
