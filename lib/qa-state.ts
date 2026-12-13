/**
 * QA/QC store state — SURVEM-PS-06 P-04 (§6.4).
 *
 * Split out of `lib/qa-store.ts` by the 500-line rule (the
 * traverse-state pattern): the state shape, the initial data and
 * the display-gating helper live here; the actions live in
 * `lib/qa-store.ts`. The store slice re-exports these, so
 * `lib/store.ts` imports from one place.
 */

import { canPerform } from "./permissions";
import {
  initialQaInputs,
  type QaFormInputs,
  type QaNumericParameterField,
} from "./qa-request";
import type { ComputedQaRun } from "./qa-runs";
import type {
  QaCheckId,
  QaIssue,
  QaIssueStatus,
  QaRun,
  QaSeverity,
} from "./qa-types";
import type { ProjectRole } from "./types";

/** Issue-list severity filter; `"all"` = no filter. */
export type QaSeverityFilter = QaSeverity | "all";
/** Issue-list status filter; `"all"` = no filter. */
export type QaStatusFilter = QaIssueStatus | "all";

export interface QaStateData {
  /** Parameters form (enabled checks + numeric text as typed). */
  qaInputs: QaFormInputs;
  /** The last evaluation (unsaved), or null. */
  qaResult: ComputedQaRun | null;
  /** True while an evaluate, save or resolve is in flight. */
  qaWorking: boolean;
  /** Last QA failure (named data-layer error), or null. */
  qaError: string | null;
  /** The acting user's role in the active project (null = not a member). */
  qaRole: ProjectRole | null;
  /** True once the role has been loaded for the active project. */
  qaRoleLoaded: boolean;
  /** Saved runs of the active dataset, newest first. */
  qaRuns: QaRun[];
  /** True once the runs list has been loaded for the active dataset. */
  qaRunsLoaded: boolean;
  /** True when an older page of runs exists beyond the loaded ones. */
  qaRunsHasMore: boolean;
  /** Name for the run being saved (1–64 chars, §4.2). */
  qaSaveName: string;
  /** The run saved from the last result, or null. */
  qaSavedRun: QaRun | null;
  /** Saved run whose issues are shown, or null. */
  qaSelectedRun: QaRun | null;
  /** Stored issues of the selected run (filtered page, §4.1 order). */
  qaIssues: QaIssue[];
  /** True once the selected run's issues have been loaded. */
  qaIssuesLoaded: boolean;
  /** True when another page of issues exists beyond the loaded ones. */
  qaIssuesHasMore: boolean;
  /** Issue-list severity filter. */
  qaIssueSeverityFilter: QaSeverityFilter;
  /** Issue-list status filter. */
  qaIssueStatusFilter: QaStatusFilter;
  /** Id of the issue whose resolve form is open, or null. */
  qaResolveIssueId: string | null;
  /** Status the open resolve form will move the issue to (D-59). */
  qaResolveStatus: QaIssueStatus;
  /** Note for the open resolve form (belongs to the last move). */
  qaResolveNote: string;
}

export interface QaStateActions {
  /** Enable/disable one check in the parameters form (clears result). */
  setQaCheckEnabled: (checkId: QaCheckId, enabled: boolean) => void;
  /** Edit one numeric parameter (clears the last result). */
  setQaParameter: (field: QaNumericParameterField, value: string) => void;
  /** Restore the §4.4 default parameters (clears the last result). */
  resetQaParameters: () => void;
  /** Load the acting user's role in the active project. */
  loadQaRole: () => Promise<void>;
  /** Load the saved runs of the active dataset (newest page first). */
  loadQaRuns: () => Promise<void>;
  /** Append the next older page of saved runs. */
  loadMoreQaRuns: () => Promise<void>;
  /** Evaluate the active dataset with the form parameters. */
  evaluateQa: () => Promise<void>;
  /** Edit the name for the run being saved. */
  setQaSaveName: (name: string) => void;
  /** Save the last evaluation as a run record + issues. */
  saveQaRunAction: () => Promise<void>;
  /** Select a saved run and load its issues (null = deselect). */
  selectQaRun: (run: QaRun | null) => Promise<void>;
  /** Filter the selected run's issues by severity (reloads page 1). */
  setQaIssueSeverityFilter: (filter: QaSeverityFilter) => Promise<void>;
  /** Filter the selected run's issues by status (reloads page 1). */
  setQaIssueStatusFilter: (filter: QaStatusFilter) => Promise<void>;
  /** Append the next page of the selected run's issues. */
  loadMoreQaIssues: () => Promise<void>;
  /** Open the resolve form for one stored issue. */
  openQaResolve: (issue: QaIssue) => void;
  /** Close the resolve form without writing. */
  closeQaResolve: () => void;
  /** Choose the status the open resolve form moves the issue to. */
  setQaResolveStatus: (status: QaIssueStatus) => void;
  /** Edit the open resolve form's note. */
  setQaResolveNote: (note: string) => void;
  /** Move the open issue's status (D-59). */
  resolveQaIssueAction: () => Promise<void>;
  /** Clear all transient QA state (dataset/project switch, reset). */
  clearQa: () => void;
}

export type QaState = QaStateData & QaStateActions;

/**
 * Saved-runs page size: newest first, one page at a time — the
 * same 100/page default as the data layer's `validateListOptions`
 * (PS-05 P-07 m5 pattern).
 */
export const QA_RUNS_PAGE_SIZE = 100;

/** Stored-issues page size for the selected run's issue list. */
export const QA_ISSUES_PAGE_SIZE = 100;

export function initialQaData(): QaStateData {
  return {
    qaInputs: initialQaInputs(),
    qaResult: null,
    qaWorking: false,
    qaError: null,
    qaRole: null,
    qaRoleLoaded: false,
    qaRuns: [],
    qaRunsLoaded: false,
    qaRunsHasMore: false,
    qaSaveName: "",
    qaSavedRun: null,
    qaSelectedRun: null,
    qaIssues: [],
    qaIssuesLoaded: false,
    qaIssuesHasMore: false,
    qaIssueSeverityFilter: "all",
    qaIssueStatusFilter: "all",
    qaResolveIssueId: null,
    qaResolveStatus: "resolved",
    qaResolveNote: "",
  };
}

/**
 * True when the acting user may save a run or resolve an issue
 * (Admin/Engineer, §6.5/D-60). Display gating only — the data
 * layer is the real guard. Both named write rows (`saveQaRun`,
 * `resolveQaIssue`, P-05) must allow the role: the two rows carry
 * the same role set today, and checking both keeps the gate honest
 * if a later spec ever splits them (traverse-state pattern).
 */
export function canWriteQa(role: ProjectRole | null): boolean {
  if (role === null) return false;
  return canPerform("saveQaRun", role) && canPerform("resolveQaIssue", role);
}
