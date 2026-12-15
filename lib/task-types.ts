/**
 * Task / handoff types — SURVEM-PS-18 (D-233/D-234, approved
 * 2026-12-15).
 *
 * Pure types only. A task is an IMMUTABLE creation record
 * (title, description, initial assignee, linked datasets with
 * roles, checklist definitions, optional due date) plus
 * append-only `TaskEventRecord`s: every state transition,
 * reassignment and checklist-progress snapshot is an event with
 * actor + time + optional comment (the ReviewRecord D-174
 * pattern). Current state / assignee / checklist progress are
 * DERIVED from the events (lib/task-state.ts), never stored as
 * a mutable field — so two devices can append events offline
 * and sync is a union, never a merge (D-240).
 *
 * Declared interpretation (§10.4): the six D-234 state kinds
 * are the state machine; `checklist` is a non-state progress
 * event carrying the checked-item-id snapshot, because
 * checklist progress must sync without making the task record
 * mutable. `assigned` doubles as the (re)assignment event and
 * carries the new assignee (null = back to the team queue,
 * D-233).
 */

export const TASK_LINK_ROLES = ["design", "as-built", "other"] as const;
export type TaskLinkRole = (typeof TASK_LINK_ROLES)[number];

export interface TaskDatasetLink {
  datasetId: string;
  role: TaskLinkRole;
}

export interface TaskChecklistItem {
  /** Stable item id (UUID), referenced by checklist events. */
  id: string;
  label: string;
}

/** Declared caps (D-245): excess is a named refusal. */
export const TASK_TITLE_MAX = 200;
export const TASK_DESCRIPTION_MAX = 2000;
export const TASK_CHECKLIST_MAX = 100;
export const TASK_CHECKLIST_LABEL_MAX = 200;
export const TASK_LINKS_MAX = 20;
export const TASK_COMMENT_MAX = 2000;

/** Timestamp sanity (PS-14 B1 pattern, same bounds). */
export const TASK_TIMESTAMP_FLOOR_MS = Date.UTC(2020, 0, 1);
export const TASK_TIMESTAMP_SKEW_MS = 48 * 60 * 60 * 1000;
/**
 * PS-18 review B2: task EVENTS get a much tighter future
 * allowance (5 minutes of clock skew). A state/checklist
 * event dated hours ahead could otherwise sit in the log
 * and resurrect a terminal task / unfreeze its checklist
 * when derivation reached it; with 5 minutes the window is
 * declared and derivation additionally replays the state
 * machine (lib/task-state.ts), so an event after a terminal
 * event never applies whatever its date.
 */
export const TASK_EVENT_FUTURE_SKEW_MS = 5 * 60 * 1000;

export function isSaneTaskTimestamp(epochMs: number, nowMs: number): boolean {
  return (
    Number.isFinite(epochMs) &&
    epochMs >= TASK_TIMESTAMP_FLOOR_MS &&
    epochMs <= nowMs + TASK_TIMESTAMP_SKEW_MS
  );
}

export function isSaneTaskEventTimestamp(
  epochMs: number,
  nowMs: number,
): boolean {
  return (
    Number.isFinite(epochMs) &&
    epochMs >= TASK_TIMESTAMP_FLOOR_MS &&
    epochMs <= nowMs + TASK_EVENT_FUTURE_SKEW_MS
  );
}

/** Immutable task creation record (Dexie `tasks`, v16). */
export interface TaskRecord {
  id: string;
  projectId: string;
  title: string;
  description?: string;
  /** Initial assignee; later `assigned` events override. Null
   *  = unassigned team queue (D-233). */
  assigneeId: string | null;
  linkedDatasets: TaskDatasetLink[];
  checklist: TaskChecklistItem[];
  /** Optional target date, epoch ms. */
  dueAt?: number;
  createdBy: string;
  createdAt: number;
}

export const TASK_EVENT_KINDS = [
  "assigned",
  "started",
  "ready",
  "returned",
  "done",
  "cancelled",
  "checklist",
] as const;
export type TaskEventKind = (typeof TASK_EVENT_KINDS)[number];

/** The six D-234 state kinds (checklist is progress only). */
export const TASK_STATE_KINDS = [
  "assigned",
  "started",
  "ready",
  "returned",
  "done",
  "cancelled",
] as const;
export type TaskStatus = (typeof TASK_STATE_KINDS)[number];

export const TASK_TERMINAL_STATUSES: readonly TaskStatus[] = [
  "done",
  "cancelled",
];

/** Immutable task event (Dexie `taskEvents`, v16). */
export interface TaskEventRecord {
  id: string;
  projectId: string;
  taskId: string;
  kind: TaskEventKind;
  /** `assigned` only: the new assignee (null = team queue). */
  assigneeId?: string | null;
  /** `checklist` only: snapshot of checked item ids. */
  checkedItemIds?: string[];
  /** Required for returned/cancelled (D-234), optional else. */
  comment?: string;
  createdBy: string;
  createdAt: number;
}

/** Derived current view of one task (never stored). */
export interface TaskView {
  task: TaskRecord;
  status: TaskStatus;
  assigneeId: string | null;
  checkedItemIds: string[];
  events: TaskEventRecord[];
  /** Epoch ms of the latest event (or task creation). */
  lastEventAt: number;
}

export const TASK_ERROR_CODES = [
  "task-invalid",
  "task-not-found",
  "task-archived",
  "task-terminal",
  "task-transition-invalid",
  "task-comment-required",
  "task-not-assigned",
  "task-dataset-link-invalid",
  "task-checklist-cap-exceeded",
] as const;
export type TaskErrorCode = (typeof TASK_ERROR_CODES)[number];
