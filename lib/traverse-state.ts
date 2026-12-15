/**
 * Traverse store state — SURVEM-PS-05 P-04 (§6.4).
 *
 * Split out of `lib/traverse-store.ts` by the 500-line rule: the
 * state shape, the initial data and the display-gating helper live
 * here; the actions live in `lib/traverse-store.ts`. The store slice
 * re-exports these, so `lib/store.ts` imports from one place.
 */

import { canPerform } from "./permissions";
import {
  initialTraverseInputs,
  type TraverseFormInputs,
  type TraverseStartMode,
} from "./traverse-request";
import type {
  ApplyTraverseResult,
  ComputedTraverseRun,
} from "./traverse-runs";
import type {
  TraverseAdjustmentMethod,
  TraverseRun,
  TraverseType,
} from "./traverse-types";
import type { ProjectRole } from "./types";

export interface TraverseStateData {
  /** The in-progress definition (strings as typed). */
  traverseInputs: TraverseFormInputs;
  /** The last evaluation, or null. */
  traverseResult: ComputedTraverseRun | null;
  /** True while a compute, save or apply is in flight. */
  traverseWorking: boolean;
  /** Last traverse failure (named data-layer error), or null. */
  traverseError: string | null;
  /** The acting user's role in the active project (null = not a member). */
  traverseRole: ProjectRole | null;
  /** True once the role has been loaded for the active project. */
  traverseRoleLoaded: boolean;
  /** Saved runs of the active dataset, newest first (P-07 m5). */
  traverseRuns: TraverseRun[];
  /** True once the runs list has been loaded for the active dataset. */
  traverseRunsLoaded: boolean;
  /** True when an older page of runs exists beyond the loaded ones. */
  traverseRunsHasMore: boolean;
  /** Name for the run being saved (1–64 chars, §4.2). */
  traverseSaveName: string;
  /** The run saved from the last result, or null. */
  traverseSavedRun: TraverseRun | null;
  /** Saved run whose details are shown, or null. */
  traverseSelectedRun: TraverseRun | null;
  /** Id of the run whose apply form is open, or null. */
  traverseApplyRunId: string | null;
  /** New point code per intermediate station code (apply form). */
  traverseApplyCodes: Record<string, string>;
  /** Description for the applied points (UI-suggested, user-editable, §4.4). */
  traverseApplyDescription: string;
  /** The points created by the last apply, or null. */
  traverseAppliedResult: ApplyTraverseResult | null;
}

export interface TraverseStateActions {
  /** Select the traverse type (closed/link, D-37). */
  setTraverseType: (type: TraverseType) => void;
  /** Edit one scalar input (clears the last result — inputs changed). */
  setTraverseInput: (
    field:
      | "startPointCode"
      | "backsightPointCode"
      | "startAzimuth"
      | "closingPointCode"
      | "closingAzimuth"
      | "closingStationAngle"
      | "lsqAngleSigmaArcsec"
      | "lsqDistanceSigmaMm"
      | "lsqDistanceSigmaPpm",
    value: string,
  ) => void;
  /** Choose the adjustment method (batch7; clears the last result). */
  setTraverseAdjustmentMethod: (method: TraverseAdjustmentMethod) => void;
  /** Choose how the start direction is given (D-42). */
  setTraverseStartMode: (mode: TraverseStartMode) => void;
  /** Edit one leg field (clears the last result — inputs changed). */
  setTraverseLeg: (
    index: number,
    field:
      | "fromCode"
      | "toCode"
      | "angleDeg"
      | "horizontalDistance"
      | "observationId",
    value: string,
  ) => void;
  /** Type a raw circle reading for one leg (converted on blur, D-40). */
  setTraverseLegRawReading: (index: number, value: string) => void;
  /** Convert the leg's raw reading into its interior angle (blur). */
  convertTraverseLegRawReading: (index: number) => void;
  /** Append an empty leg row (chained from the previous leg). */
  addTraverseLeg: () => void;
  /** Remove one leg row (at least 2 remain). */
  removeTraverseLeg: (index: number) => void;
  /** Load the acting user's role in the active project. */
  loadTraverseRole: () => Promise<void>;
  /** Load the saved runs of the active dataset (newest page first). */
  loadTraverseRuns: () => Promise<void>;
  /** Append the next older page of saved runs (P-07 review m5). */
  loadMoreTraverseRuns: () => Promise<void>;
  /** Evaluate the closure of the in-progress definition. */
  computeTraverseOperation: () => Promise<void>;
  /** Edit the name for the run being saved. */
  setTraverseSaveName: (name: string) => void;
  /** Save the last evaluation as a run record. */
  saveTraverseRunAction: () => Promise<void>;
  /** Show a saved run's details. */
  selectTraverseRun: (run: TraverseRun | null) => void;
  /** Open the apply form for a saved run (prefills codes + description). */
  openTraverseApply: (run: TraverseRun) => void;
  /** Close the apply form. */
  closeTraverseApply: () => void;
  /** Edit one apply-form code. */
  setTraverseApplyCode: (stationCode: string, code: string) => void;
  /** Edit the apply-form description. */
  setTraverseApplyDescription: (description: string) => void;
  /** Apply the open run as adjusted points. */
  applyTraverseRun: () => Promise<void>;
  /** Clear all transient traverse state (dataset/project switch, reset). */
  clearTraverse: () => void;
}

export type TraverseState = TraverseStateData & TraverseStateActions;

/**
 * Saved-runs page size (P-07 review m5): the list loads newest
 * first, one page at a time — the same 100/page default as the
 * data layer's `validateListOptions`.
 */
export const TRAVERSE_RUNS_PAGE_SIZE = 100;

export function initialTraverseData(): TraverseStateData {
  return {
    traverseInputs: initialTraverseInputs(),
    traverseResult: null,
    traverseWorking: false,
    traverseError: null,
    traverseRole: null,
    traverseRoleLoaded: false,
    traverseRuns: [],
    traverseRunsLoaded: false,
    traverseRunsHasMore: false,
    traverseSaveName: "",
    traverseSavedRun: null,
    traverseSelectedRun: null,
    traverseApplyRunId: null,
    traverseApplyCodes: {},
    traverseApplyDescription: "",
    traverseAppliedResult: null,
  };
}

/**
 * True when the acting user may save a run or apply adjusted points
 * (Admin/Engineer, §6.5). Display gating only — the data layer is
 * the real guard. Both named write rows (`saveTraverseRun`,
 * `applyTraverse`, P-05) must allow the role: the two rows carry
 * the same role set today, and checking both keeps the gate honest
 * if a later spec ever splits them.
 */
export function canWriteTraverse(role: ProjectRole | null): boolean {
  if (role === null) return false;
  return (
    canPerform("saveTraverseRun", role) && canPerform("applyTraverse", role)
  );
}
