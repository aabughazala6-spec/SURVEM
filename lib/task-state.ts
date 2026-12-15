/**
 * Task state derivation + shape validation — SURVEM-PS-18
 * (D-233/D-234/D-245).
 *
 * PURE: no Dexie, no network. Current status / assignee /
 * checklist progress derive from the append-only events in
 * (createdAt, id) order — the same order on every device, so
 * derivation is deterministic (D-240: concurrent offline
 * transitions both survive as events; the latest state event
 * is the declared current state, history shows both).
 *
 * Shape validators are shared by the data layer (write side)
 * and the sync converters (both directions): a poisoned local
 * or cloud row is refused by name, never derived from.
 */
import {
  TASK_CHECKLIST_LABEL_MAX,
  TASK_CHECKLIST_MAX,
  TASK_COMMENT_MAX,
  TASK_DESCRIPTION_MAX,
  TASK_EVENT_KINDS,
  TASK_LINK_ROLES,
  TASK_LINKS_MAX,
  TASK_STATE_KINDS,
  TASK_TERMINAL_STATUSES,
  TASK_TITLE_MAX,
  isSaneTaskEventTimestamp,
  isSaneTaskTimestamp,
  type TaskEventKind,
  type TaskEventRecord,
  type TaskRecord,
  type TaskStatus,
  type TaskView,
} from "./task-types";

const ID_MAX = 256;

function isBoundedId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= ID_MAX &&
    value.trim() === value &&
    !/[\u0000-\u001f\u007f]/.test(value)
  );
}

function isBoundedText(
  value: unknown,
  max: number,
  required: boolean,
): boolean {
  if (value === undefined) return !required;
  return (
    typeof value === "string" &&
    value.length <= max &&
    (!required || value.trim().length > 0)
  );
}

/** Unknown keys are poison, never silently carried (review m). */
function extraKeyProblems(
  label: string,
  value: unknown,
  allowed: readonly string[],
): string[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return [`${label} must be an object`];
  }
  return Object.keys(value as Record<string, unknown>)
    .filter((key) => !allowed.includes(key))
    .map((key) => `${label} has unknown key "${key}"`);
}

const TASK_KEYS = [
  "id", "projectId", "title", "description", "assigneeId",
  "linkedDatasets", "checklist", "dueAt", "createdBy", "createdAt",
] as const;
const TASK_EVENT_KEYS = [
  "id", "projectId", "taskId", "kind", "assigneeId",
  "checkedItemIds", "comment", "createdBy", "createdAt",
] as const;
/** Checklist item ids are minted UUIDs; 128 is a generous cap. */
export const TASK_CHECKLIST_ITEM_ID_MAX = 128;

/** Shape problems of a task record; empty = valid. */
export function validateTaskShape(task: TaskRecord): string[] {
  const problems: string[] = extraKeyProblems("task", task, TASK_KEYS);
  if (!isBoundedId(task.id)) problems.push("task id is invalid");
  if (!isBoundedId(task.projectId)) problems.push("task projectId is invalid");
  if (!isBoundedText(task.title, TASK_TITLE_MAX, true)) {
    problems.push(`task title must be 1..${TASK_TITLE_MAX} chars`);
  }
  if (!isBoundedText(task.description, TASK_DESCRIPTION_MAX, false)) {
    problems.push(`task description exceeds ${TASK_DESCRIPTION_MAX} chars`);
  }
  if (task.assigneeId !== null && !isBoundedId(task.assigneeId)) {
    problems.push("task assigneeId is invalid");
  }
  if (!Array.isArray(task.linkedDatasets)) {
    problems.push("task linkedDatasets must be an array");
  } else {
    if (task.linkedDatasets.length > TASK_LINKS_MAX) {
      problems.push(`task links exceed the cap of ${TASK_LINKS_MAX}`);
    }
    const seen = new Set<string>();
    for (const link of task.linkedDatasets) {
      problems.push(
        ...extraKeyProblems("task link", link, ["datasetId", "role"]),
      );
      if (!isBoundedId(link?.datasetId)) {
        problems.push("task link datasetId is invalid");
      } else if (seen.has(link.datasetId)) {
        problems.push(`task links dataset ${link.datasetId} twice`);
      }
      seen.add(link?.datasetId);
      if (!TASK_LINK_ROLES.includes(link?.role)) {
        problems.push(`task link role "${String(link?.role)}" is invalid`);
      }
    }
  }
  if (!Array.isArray(task.checklist)) {
    problems.push("task checklist must be an array");
  } else {
    if (task.checklist.length > TASK_CHECKLIST_MAX) {
      problems.push(
        `task-checklist-cap-exceeded: checklist exceeds ${TASK_CHECKLIST_MAX} items (D-245)`,
      );
    }
    const seen = new Set<string>();
    for (const item of task.checklist) {
      problems.push(
        ...extraKeyProblems("checklist item", item, ["id", "label"]),
      );
      if (
        !isBoundedId(item?.id) ||
        item.id.length > TASK_CHECKLIST_ITEM_ID_MAX
      ) {
        problems.push("checklist item id is invalid");
      }
      else if (seen.has(item.id)) problems.push("checklist item id repeats");
      seen.add(item?.id);
      if (!isBoundedText(item?.label, TASK_CHECKLIST_LABEL_MAX, true)) {
        problems.push("checklist item label is invalid");
      }
    }
  }
  if (
    task.dueAt !== undefined &&
    (!Number.isFinite(task.dueAt) ||
      task.dueAt < 0 ||
      task.dueAt > Date.UTC(2100, 0, 1))
  ) {
    problems.push("task dueAt is invalid");
  }
  if (!isBoundedId(task.createdBy)) problems.push("task createdBy is invalid");
  if (!Number.isFinite(task.createdAt)) {
    problems.push("task createdAt is invalid");
  }
  return problems;
}

/** Shape problems of a task event; empty = valid. */
export function validateTaskEventShape(event: TaskEventRecord): string[] {
  const problems: string[] = extraKeyProblems(
    "task event",
    event,
    TASK_EVENT_KEYS,
  );
  if (!isBoundedId(event.id)) problems.push("task event id is invalid");
  if (!isBoundedId(event.projectId)) {
    problems.push("task event projectId is invalid");
  }
  if (!isBoundedId(event.taskId)) problems.push("task event taskId is invalid");
  if (!TASK_EVENT_KINDS.includes(event.kind)) {
    problems.push(`task event kind "${String(event.kind)}" is invalid`);
  }
  if (event.kind === "assigned") {
    if (event.assigneeId !== null && !isBoundedId(event.assigneeId)) {
      problems.push("assigned event must carry an assigneeId or null");
    }
    if (event.checkedItemIds !== undefined) {
      problems.push("assigned event must not carry checkedItemIds");
    }
  } else if (event.assigneeId !== undefined) {
    problems.push("only an assigned event carries assigneeId");
  }
  if (event.kind === "checklist") {
    if (!Array.isArray(event.checkedItemIds)) {
      problems.push("checklist event must carry checkedItemIds");
    } else {
      if (event.checkedItemIds.length > TASK_CHECKLIST_MAX) {
        problems.push("checklist event exceeds the item cap (D-245)");
      }
      const seen = new Set<string>();
      for (const id of event.checkedItemIds) {
        if (!isBoundedId(id) || id.length > TASK_CHECKLIST_ITEM_ID_MAX) {
          problems.push("checked item id is invalid");
        }
        else if (seen.has(id)) problems.push("checked item id repeats");
        seen.add(id);
      }
    }
  } else if (event.checkedItemIds !== undefined) {
    problems.push("only a checklist event carries checkedItemIds");
  }
  if (!isBoundedText(event.comment, TASK_COMMENT_MAX, false)) {
    problems.push(`task event comment exceeds ${TASK_COMMENT_MAX} chars`);
  }
  if (
    (event.kind === "returned" || event.kind === "cancelled") &&
    (event.comment === undefined || event.comment.trim().length === 0)
  ) {
    problems.push(
      `task-comment-required: a ${event.kind} event requires a comment (D-234)`,
    );
  }
  if (!isBoundedId(event.createdBy)) {
    problems.push("task event createdBy is invalid");
  }
  if (!Number.isFinite(event.createdAt)) {
    problems.push("task event createdAt is invalid");
  }
  return problems;
}

export function isSaneTaskRecordTimestamp(
  createdAt: number,
  nowMs: number,
): boolean {
  return isSaneTaskTimestamp(createdAt, nowMs);
}

/** Events: tight 5-minute future allowance (review B2). */
export function isSaneTaskEventRecordTimestamp(
  createdAt: number,
  nowMs: number,
): boolean {
  return isSaneTaskEventTimestamp(createdAt, nowMs);
}

/** Deterministic event order: (createdAt, id). */
export function sortTaskEvents(
  events: readonly TaskEventRecord[],
): TaskEventRecord[] {
  return [...events].sort(
    (a, b) =>
      a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/**
 * THE task transition table (review M15) — one definition,
 * mirrored verbatim in migration 0011's
 * enforce_task_event_rules. Declared semantics:
 * - `ready` only from `started` (work must be started first);
 * - `returned` from `ready` or `started` (office can bounce
 *   in-progress work, with the mandatory comment);
 * - `done` only from `ready`; `cancelled` from any
 *   non-terminal state (comment mandatory);
 * - `assigned` (reassignment, incl. unassign to the team
 *   queue) and `checklist` are allowed in every non-terminal
 *   state and do NOT change the status: reassigning a started
 *   task keeps it started under the new assignee;
 * - checklist completeness is NOT required for `ready`
 *   (declared: the checklist is progress evidence, QA
 *   field-handoff judges ready-without-evidence; gating ready
 *   on it would strand tasks whose checklist is advisory);
 * - terminal states accept nothing, ever.
 */
export const TASK_TRANSITION_TABLE: Record<
  TaskStatus,
  readonly TaskEventKind[]
> = {
  assigned: ["assigned", "checklist", "started", "cancelled"],
  started: ["assigned", "checklist", "ready", "returned", "cancelled"],
  ready: ["assigned", "checklist", "returned", "done", "cancelled"],
  returned: ["assigned", "checklist", "started", "cancelled"],
  done: [],
  cancelled: [],
};

/** Allowed next event kinds from a status (D-234, table above). */
export function allowedTaskTransitions(
  status: TaskStatus,
): readonly TaskEventKind[] {
  return TASK_TRANSITION_TABLE[status];
}

/**
 * Derive the current view of one task from its events.
 *
 * Review B2: derivation REPLAYS the transition table in
 * (createdAt, id) order instead of trusting the latest event.
 * An event that is not an allowed transition from the status
 * derived so far — including any event after a terminal
 * event, however future-dated, and a checklist event after
 * done/cancelled (checklist freeze) — stays in history but
 * never moves status/assignee/checklist. A future-dated
 * `ready` therefore cannot resurrect a `done` task, and a
 * forged/out-of-order log derives to the last LEGAL state.
 */
export function deriveTaskView(
  task: TaskRecord,
  events: readonly TaskEventRecord[],
): TaskView {
  const own = sortTaskEvents(events.filter((e) => e.taskId === task.id));
  let status: TaskStatus = "assigned";
  let assigneeId: string | null = task.assigneeId;
  let checkedItemIds: string[] = [];
  const validItemIds = new Set(task.checklist.map((item) => item.id));
  for (const event of own) {
    if (!TASK_TRANSITION_TABLE[status].includes(event.kind)) {
      continue; // illegal from here (incl. post-terminal): history only
    }
    if (event.kind === "checklist") {
      // Unknown item ids (poisoned/foreign) never display as
      // progress; duplicates collapse.
      checkedItemIds = [
        ...new Set(
          (event.checkedItemIds ?? []).filter((id) =>
            validItemIds.has(id),
          ),
        ),
      ];
      continue;
    }
    if (event.kind === "assigned") {
      // Reassignment changes the assignee only; status stands.
      assigneeId = event.assigneeId ?? null;
      continue;
    }
    if ((TASK_STATE_KINDS as readonly string[]).includes(event.kind)) {
      status = event.kind as TaskStatus;
    }
  }
  return {
    task,
    status,
    assigneeId,
    checkedItemIds,
    events: own,
    lastEventAt: own.length > 0 ? own[own.length - 1].createdAt : task.createdAt,
  };
}

/** Office-only event kinds (D-234 separation of duties). */
export const TASK_OFFICE_ONLY_KINDS: readonly TaskEventKind[] = [
  "assigned",
  "returned",
  "done",
  "cancelled",
];

/** Kinds the assignee (incl. Field) may append (D-230). */
export const TASK_ASSIGNEE_KINDS: readonly TaskEventKind[] = [
  "started",
  "ready",
  "checklist",
];
