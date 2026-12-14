/**
 * Leveling store state — SURVEM-PS-12 P-04 (§6.1).
 *
 * Split from `lib/leveling-store.ts` by the 500-line rule (the
 * traverse-state pattern): the state shape, the initial data and
 * the display-gating helper live here; the actions live in
 * `lib/leveling-store.ts`. The store slice re-exports these, so
 * `lib/store.ts` imports from one place.
 */

import { canPerform } from "./permissions";
import type {
  ApplyLevelingResult,
  ComputedLevelingRun,
} from "./leveling-runs";
import {
  initialLevelingInputs,
  type LevelingFormInputs,
} from "./leveling-request";
import type { LevelingRun, LevelingType } from "./leveling-types";
import type { HeightKind, ProjectRole } from "./types";

export interface LevelingStateData {
  /** The in-progress definition (strings as typed). */
  levelingInputs: LevelingFormInputs;
  /** The last evaluation, or null. */
  levelingResult: ComputedLevelingRun | null;
  /** True while a compute, save or apply is in flight. */
  levelingWorking: boolean;
  /** Last leveling failure (named data-layer error), or null. */
  levelingError: string | null;
  /** The acting user's role in the active project (null = not a member). */
  levelingRole: ProjectRole | null;
  /** True once the role has been loaded for the active project. */
  levelingRoleLoaded: boolean;
  /** Saved runs of the active dataset, newest first. */
  levelingRuns: LevelingRun[];
  /** True once the runs list has been loaded for the active dataset. */
  levelingRunsLoaded: boolean;
  /** True when an older page of runs exists beyond the loaded ones. */
  levelingRunsHasMore: boolean;
  /** Name for the run being saved (1–64 chars, §4.2). */
  levelingSaveName: string;
  /** The run saved from the last result, or null. */
  levelingSavedRun: LevelingRun | null;
  /** Saved run whose details are shown, or null. */
  levelingSelectedRun: LevelingRun | null;
  /** Id of the run whose apply form is open, or null. */
  levelingApplyRunId: string | null;
  /** New point code per station code (apply form). */
  levelingApplyCodes: Record<string, string>;
  /** Description for the applied points (UI-suggested, user-editable). */
  levelingApplyDescription: string;
  /** The points created by the last apply, or null. */
  levelingAppliedResult: ApplyLevelingResult | null;
}

export interface LevelingStateActions {
  /** Select the run type (link/closed, D-137). */
  setLevelingType: (type: LevelingType) => void;
  /** Edit one scalar input (clears the last result — inputs changed). */
  setLevelingInput: (
    field:
      | "startCode"
      | "startElevation"
      | "closingCode"
      | "closingElevation",
    value: string,
  ) => void;
  /** Declare the run height kind ("" = undeclared, FR-06). */
  setLevelingHeightKind: (heightKind: HeightKind | "") => void;
  /** Edit one setup field (clears the last result). */
  setLevelingSetup: (
    index: number,
    field:
      | "fromCode"
      | "toCode"
      | "backsight"
      | "foresight"
      | "distance"
      | "observationId",
    value: string,
  ) => void;
  /** Append an empty setup row (chained from the previous setup). */
  addLevelingSetup: () => void;
  /** Remove one setup row (at least 1 remains). */
  removeLevelingSetup: (index: number) => void;
  /** Append an intermediate-sight row to one setup (D-139). */
  addLevelingIntermediate: (setupIndex: number) => void;
  /** Edit one intermediate-sight field (clears the last result). */
  setLevelingIntermediate: (
    setupIndex: number,
    index: number,
    field: "code" | "reading",
    value: string,
  ) => void;
  /** Remove one intermediate-sight row from a setup. */
  removeLevelingIntermediate: (setupIndex: number, index: number) => void;
  /** Load the acting user's role in the active project. */
  loadLevelingRole: () => Promise<void>;
  /** Load the saved runs of the active dataset (newest page first). */
  loadLevelingRuns: () => Promise<void>;
  /** Append the next older page of saved runs. */
  loadMoreLevelingRuns: () => Promise<void>;
  /** Evaluate the closure of the in-progress definition. */
  computeLevelingOperation: () => Promise<void>;
  /** Edit the name for the run being saved. */
  setLevelingSaveName: (name: string) => void;
  /** Save the last evaluation as a run record. */
  saveLevelingRunAction: () => Promise<void>;
  /** Show a saved run's details. */
  selectLevelingRun: (run: LevelingRun | null) => void;
  /**
   * Open the apply form for a saved run (prefills codes +
   * description). The panel passes a localized description
   * suggestion (P-07 m8); omitted = the English default.
   */
  openLevelingApply: (run: LevelingRun, description?: string) => void;
  /** Close the apply form. */
  closeLevelingApply: () => void;
  /** Edit one apply-form code. */
  setLevelingApplyCode: (stationCode: string, code: string) => void;
  /** Edit the apply-form description. */
  setLevelingApplyDescription: (description: string) => void;
  /** Apply the open run as adjusted points. */
  applyLevelingRun: () => Promise<void>;
  /** Clear all transient leveling state (dataset/project switch, reset). */
  clearLeveling: () => void;
}

export type LevelingState = LevelingStateData & LevelingStateActions;

/** Saved-runs page size: newest first, one page at a time. */
export const LEVELING_RUNS_PAGE_SIZE = 100;

export function initialLevelingData(): LevelingStateData {
  return {
    levelingInputs: initialLevelingInputs(),
    levelingResult: null,
    levelingWorking: false,
    levelingError: null,
    levelingRole: null,
    levelingRoleLoaded: false,
    levelingRuns: [],
    levelingRunsLoaded: false,
    levelingRunsHasMore: false,
    levelingSaveName: "",
    levelingSavedRun: null,
    levelingSelectedRun: null,
    levelingApplyRunId: null,
    levelingApplyCodes: {},
    levelingApplyDescription: "",
    levelingAppliedResult: null,
  };
}

/**
 * True when the acting user may save a run or apply adjusted
 * points (Admin/Engineer, D-146). Display gating only — the
 * data layer is the real guard. Both named write rows
 * (`saveLevelingRun`, `applyLeveling`) must allow the role:
 * they carry the same role set today, and checking both keeps
 * the gate honest if a later spec ever splits them. Field
 * members compute only.
 */
export function canWriteLeveling(role: ProjectRole | null): boolean {
  if (role === null) return false;
  return (
    canPerform("saveLevelingRun", role) && canPerform("applyLeveling", role)
  );
}
