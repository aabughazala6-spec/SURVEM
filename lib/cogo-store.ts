/**
 * COGO store slice — SURVEM-PS-04 P-04 (§6.4, §7).
 *
 * Transient COGO state for the ACTIVE dataset only (selected
 * function, inputs, last result, save form). It is NOT persisted —
 * `partialize` in lib/store.ts persists only the two active ids, so
 * a reload starts with no COGO state (D-27: the result itself is
 * never stored; the state is transient caller state, like the PS-03
 * preview). Switching datasets clears the COGO state (AC-03).
 *
 * Every data call goes through the P-03 data layer (`runCogo` /
 * `saveCogoPoint`); the slice never calls Dexie directly. Failures
 * set `cogoError` and leave the panel out of its "working" state
 * (PS-01 P-07 lesson). The slice enforces no roles itself (P-05's
 * job): it passes the acting user explicitly, loads the role for
 * display gating only (`canSaveCogo`), and surfaces data-layer
 * errors inline. The save gate reuses the `createPoint` matrix row
 * (identical role set to §6.5; P-05 adds the named `runCogo` /
 * `saveCogoPoint` rows).
 */

import type { StoreApi } from "zustand";
import { runCogo } from "./cogo-points";
import {
  buildCogoRequest,
  initialCogoInputs,
  type CogoInputField,
  type CogoInputs,
} from "./cogo-request";
import { saveCogoPoint } from "./cogo-save";
import type { CogoFunction, CogoResult } from "./cogo-types";
import type { SurvemDb } from "./db";
import { getMembershipRole } from "./memberships";
import { canPerform } from "./permissions";
import type { SurvemState } from "./store";
import type { ProjectRole, SurveyPoint } from "./types";

export interface CogoStateData {
  /** Selected COGO function (D-25). */
  cogoFunction: CogoFunction;
  /** Current form inputs for the selected function. */
  cogoInputs: CogoInputs;
  /** The last run result with its full context (§4.1), or null. */
  cogoResult: CogoResult | null;
  /** True while a run or save is in flight. */
  cogoWorking: boolean;
  /** Last COGO failure (named data-layer error), or null. */
  cogoError: string | null;
  /** The acting user's role in the active project (null = not a member). */
  cogoRole: ProjectRole | null;
  /** True once the role has been loaded for the active project. */
  cogoRoleLoaded: boolean;
  /** Code for the derived point (user-determined, D-28). */
  cogoSaveCode: string;
  /** Description for the derived point (UI-suggested, user-editable, §4.4). */
  cogoSaveDescription: string;
  /** Selected distance–distance solution to save (0-based). */
  cogoSolutionIndex: number;
  /** The point saved from the last result, or null. */
  cogoSavedPoint: SurveyPoint | null;
}

export interface CogoStateActions {
  /** Select a function (clears the last result and save state). */
  setCogoFunction: (fn: CogoFunction) => void;
  /** Edit one text input (clears the last result — inputs changed). */
  setCogoInput: (field: CogoInputField, value: string) => void;
  /** Edit one polygon vertex code. */
  setCogoVertex: (index: number, value: string) => void;
  /** Append an empty polygon vertex field. */
  addCogoVertex: () => void;
  /** Remove one polygon vertex field (at least 3 remain). */
  removeCogoVertex: (index: number) => void;
  /** Load the acting user's role in the active project. */
  loadCogoRole: () => Promise<void>;
  /** Pick a distance–distance solution to save (0-based). */
  setCogoSolutionIndex: (index: number) => void;
  /** Edit the derived point code (clears the saved confirmation). */
  setCogoSaveCode: (code: string) => void;
  /** Edit the derived point description. */
  setCogoSaveDescription: (description: string) => void;
  /** Run the selected function on the active dataset. */
  runCogoOperation: () => Promise<void>;
  /** Save the last result as a derived point. */
  saveCogoResult: () => Promise<void>;
  /** Clear all transient COGO state (dataset/project switch, reset). */
  clearCogo: () => void;
}

export type CogoState = CogoStateData & CogoStateActions;

export function initialCogoData(): CogoStateData {
  return {
    cogoFunction: "inverse",
    cogoInputs: initialCogoInputs(),
    cogoResult: null,
    cogoWorking: false,
    cogoError: null,
    cogoRole: null,
    cogoRoleLoaded: false,
    cogoSaveCode: "",
    cogoSaveDescription: "",
    cogoSolutionIndex: 0,
    cogoSavedPoint: null,
  };
}

/**
 * True when the acting user may save a derived point (Admin/Engineer,
 * §6.5). Display gating only — the data layer is the real guard.
 * Reuses the `createPoint` row: identical role set until P-05 adds
 * the named `saveCogoPoint` row.
 */
export function canSaveCogo(role: ProjectRole | null): boolean {
  if (role === null) return false;
  return canPerform("createPoint", role);
}

/** True when the function's result carries a coordinate to save (§4.4). */
export function cogoResultSavable(result: CogoResult): boolean {
  return (
    result.function === "forward" ||
    result.function === "bearingBearing" ||
    result.function === "distanceDistance" ||
    result.function === "offset"
  );
}

/**
 * The UI-suggested description for a derived point (§4.4): the
 * function and its source codes, in the UI's language. The user can
 * edit it; the data layer passes it through only when supplied.
 */
export function suggestCogoDescription(result: CogoResult): string {
  const inputs = result.inputs;
  switch (result.function) {
    case "forward":
      return `Derived from forward from ${String(inputs.from)}`;
    case "bearingBearing":
      return `Derived from bearingBearing from ${String(inputs.from)} and ${String(inputs.to)}`;
    case "distanceDistance":
      return `Derived from distanceDistance from ${String(inputs.from)} and ${String(inputs.to)}`;
    case "offset":
      return `Derived from offset from ${String(inputs.from)}`;
    default:
      return "";
  }
}

export function createCogoState(
  dbInstance: SurvemDb,
  set: StoreApi<SurvemState>["setState"],
  get: StoreApi<SurvemState>["getState"],
): CogoState {
  function activeContext(): {
    projectId: string;
    datasetId: string;
  } | null {
    const { activeProjectId, activeDatasetId } = get();
    if (activeProjectId === null || activeDatasetId === null) {
      return null;
    }
    return { projectId: activeProjectId, datasetId: activeDatasetId };
  }

  /**
   * Clear the COGO flow while KEEPING the loaded role: the role
   * belongs to the (project, actor) context, not to one run — same
   * reason as the import slice's `resetImportState` (resetting it
   * would leave the panel stuck on "Loading COGO access…").
   */
  function resetCogoState(
    overrides: Partial<CogoStateData> = {},
  ): void {
    const { cogoRole, cogoRoleLoaded } = get();
    set({
      ...initialCogoData(),
      cogoRole,
      cogoRoleLoaded,
      ...overrides,
    });
  }

  /** Build the data-layer request from the current form. */
  function buildRequest() {
    const { cogoFunction: fn, cogoInputs: inputs } = get();
    return buildCogoRequest(fn, inputs);
  }

  return {
    ...initialCogoData(),

    setCogoFunction: (fn) => {
      resetCogoState({ cogoFunction: fn });
    },

    setCogoInput: (field, value) => {
      const { cogoInputs } = get();
      set({
        cogoInputs: { ...cogoInputs, [field]: value },
        // The inputs changed: the shown result no longer matches them.
        cogoResult: null,
        cogoSavedPoint: null,
        cogoError: null,
      });
    },

    setCogoVertex: (index, value) => {
      const { cogoInputs } = get();
      const vertices = [...cogoInputs.vertices];
      if (index < 0 || index >= vertices.length) return;
      vertices[index] = value;
      set({
        cogoInputs: { ...cogoInputs, vertices },
        cogoResult: null,
        cogoSavedPoint: null,
        cogoError: null,
      });
    },

    addCogoVertex: () => {
      const { cogoInputs } = get();
      set({
        cogoInputs: {
          ...cogoInputs,
          vertices: [...cogoInputs.vertices, ""],
        },
      });
    },

    removeCogoVertex: (index) => {
      const { cogoInputs } = get();
      if (cogoInputs.vertices.length <= 3) return;
      const vertices = cogoInputs.vertices.filter((_, i) => i !== index);
      set({
        cogoInputs: { ...cogoInputs, vertices },
        cogoResult: null,
        cogoSavedPoint: null,
        cogoError: null,
      });
    },

    loadCogoRole: async () => {
      const { activeProjectId, actingUserId } = get();
      if (activeProjectId === null) {
        set({ cogoRole: null, cogoRoleLoaded: true });
        return;
      }
      const role = await getMembershipRole(
        activeProjectId,
        actingUserId,
        dbInstance,
      );
      set({ cogoRole: role, cogoRoleLoaded: true });
    },

    setCogoSolutionIndex: (index) => {
      set({ cogoSolutionIndex: index, cogoError: null });
    },

    setCogoSaveCode: (code) => {
      set({ cogoSaveCode: code, cogoSavedPoint: null, cogoError: null });
    },

    setCogoSaveDescription: (description) => {
      set({ cogoSaveDescription: description });
    },

    runCogoOperation: async () => {
      const context = activeContext();
      if (context === null) {
        set({
          cogoError: "no active dataset — select a dataset before running COGO",
        });
        return;
      }
      const request = buildRequest();
      if (!request.ok) {
        set({ cogoError: request.errors.join("; ") });
        return;
      }
      set({ cogoWorking: true, cogoError: null });
      const result = await runCogo(
        context.projectId,
        context.datasetId,
        request.value,
        dbInstance,
        get().actingUserId,
      );
      if (!result.ok) {
        // Named data-layer error (D-33 / D-30 / AC-07), surfaced
        // verbatim — no internal details to leak.
        set({
          cogoWorking: false,
          cogoError: result.errors.join("; "),
        });
        return;
      }
      set({
        cogoResult: result.value,
        cogoWorking: false,
        cogoError: null,
        cogoSolutionIndex: 0,
        cogoSavedPoint: null,
        // Suggest the §4.4 description for savable results; the
        // user can edit it before saving.
        cogoSaveDescription: cogoResultSavable(result.value)
          ? suggestCogoDescription(result.value)
          : "",
        cogoSaveCode: "",
      });
    },

    saveCogoResult: async () => {
      const context = activeContext();
      if (context === null) {
        set({
          cogoError: "no active dataset — select a dataset before saving",
        });
        return;
      }
      const { cogoResult, cogoSaveCode, cogoSaveDescription } = get();
      if (cogoResult === null) {
        set({ cogoError: "no COGO result to save — run a function first" });
        return;
      }
      if (!cogoResultSavable(cogoResult)) {
        set({
          cogoError: `${cogoResult.function} produces no coordinate to save — only forward, bearingBearing, distanceDistance and offset results can be saved as points (§4.4)`,
        });
        return;
      }
      if (cogoSaveCode.trim().length === 0) {
        set({ cogoError: "enter a code for the derived point" });
        return;
      }
      set({ cogoWorking: true, cogoError: null });
      const result = await saveCogoPoint(
        context.projectId,
        context.datasetId,
        {
          result: cogoResult,
          ...(cogoResult.function === "distanceDistance"
            ? { solutionIndex: get().cogoSolutionIndex }
            : {}),
          code: cogoSaveCode.trim(),
          ...(cogoSaveDescription.trim().length > 0
            ? { description: cogoSaveDescription.trim() }
            : {}),
        },
        dbInstance,
        get().actingUserId,
      );
      if (!result.ok) {
        set({
          cogoWorking: false,
          cogoError: result.errors.join("; "),
        });
        return;
      }
      set({
        cogoSavedPoint: result.value.point,
        cogoWorking: false,
        cogoError: null,
      });
      // Reload the first page and the dataset list, so the saved
      // point shows in the table and the +1 version shows (D-35).
      await get().loadPoints(0, false);
      await get().refreshDatasets();
    },

    clearCogo: () => {
      resetCogoState();
    },
  };
}
