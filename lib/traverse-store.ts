/**
 * Traverse store slice — SURVEM-PS-05 P-04 (§6.4, §7).
 *
 * Transient traverse state for the ACTIVE dataset only (the
 * in-progress definition, the last evaluation, the saved-run list,
 * the apply form). It is NOT persisted — `partialize` in lib/store.ts
 * persists only the two active ids, so a reload starts with no
 * traverse state (§6.4: the running definition is transient and
 * clears on reload; only the run records themselves are stored, in
 * the `traverses` table). Switching datasets clears the traverse
 * state (AC-03).
 *
 * Every data call goes through the P-03 data layer
 * (`computeTraverse` / `saveTraverseRun` / `applyTraverse` /
 * `listTraverseRuns`); the slice never calls Dexie directly.
 * Failures set `traverseError` and leave the panel out of its
 * "working" state (PS-01 P-07 lesson). The slice enforces no roles
 * itself (P-05's job): it passes the acting user explicitly, loads
 * the role for display gating only (`canWriteTraverse`, on the
 * named `saveTraverseRun` / `applyTraverse` rows, P-05), and
 * surfaces data-layer errors inline.
 */

import type { StoreApi } from "zustand";
import type { SurvemDb } from "./db";
import { getMembershipRole } from "./memberships";
import type { SurvemState } from "./store";
import { rawCircleReadingToInteriorAngle } from "./traverse";
import { applyTraverse, listTraverseRuns } from "./traverse-apply";
import {
  buildTraverseDefinition,
  initialTraverseInputs,
  initialTraverseLegDraft,
  type TraverseFormInputs,
  type TraverseStartMode,
} from "./traverse-request";
import {
  intermediateStations,
  suggestTraverseApplyCode,
  suggestTraverseDescription,
} from "./traverse-result";
import { computeTraverse, saveTraverseRun } from "./traverse-runs";
import type { TraverseRun } from "./traverse-types";
import {
  initialTraverseData,
  TRAVERSE_RUNS_PAGE_SIZE,
  type TraverseStateData,
  type TraverseState,
} from "./traverse-state";

export { canWriteTraverse, initialTraverseData, type TraverseState } from "./traverse-state";

export function createTraverseState(
  dbInstance: SurvemDb,
  set: StoreApi<SurvemState>["setState"],
  get: StoreApi<SurvemState>["getState"],
): TraverseState {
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
   * Clear the traverse flow while KEEPING the loaded role: the role
   * belongs to the (project, actor) context, not to one run — same
   * reason as the COGO slice's `resetCogoState`.
   */
  function resetTraverseState(
    overrides: Partial<TraverseStateData> = {},
  ): void {
    const { traverseRole, traverseRoleLoaded } = get();
    set({
      ...initialTraverseData(),
      traverseRole,
      traverseRoleLoaded,
      ...overrides,
    });
  }

  /** The inputs changed: the shown result no longer matches them. */
  function staleResultPatch(): Partial<TraverseStateData> {
    return {
      traverseResult: null,
      traverseSavedRun: null,
      traverseAppliedResult: null,
      traverseError: null,
    };
  }

  return {
    ...initialTraverseData(),

    setTraverseType: (type) => {
      const { traverseInputs } = get();
      // A closed traverse closes on its start point (§4.2); a
      // closing azimuth is link-only (§5.3), so it is cleared.
      const next: TraverseFormInputs =
        type === "closed"
          ? {
              ...traverseInputs,
              type,
              closingPointCode: traverseInputs.startPointCode,
              closingAzimuth: "",
              closingStationAngle: "",
            }
          : { ...traverseInputs, type };
      set({ traverseInputs: next, ...staleResultPatch() });
    },

    setTraverseInput: (field, value) => {
      const { traverseInputs } = get();
      const next = { ...traverseInputs, [field]: value };
      // Renaming the start point of a closed traverse moves the
      // closing point with it (§4.2: they are the same point).
      if (field === "startPointCode" && next.type === "closed") {
        next.closingPointCode = value;
      }
      set({ traverseInputs: next, ...staleResultPatch() });
    },

    setTraverseAdjustmentMethod: (method) => {
      const { traverseInputs } = get();
      set({
        traverseInputs: { ...traverseInputs, adjustmentMethod: method },
        ...staleResultPatch(),
      });
    },

    setTraverseStartMode: (mode) => {
      const { traverseInputs } = get();
      set({
        traverseInputs: { ...traverseInputs, startMode: mode },
        ...staleResultPatch(),
      });
    },

    setTraverseLeg: (index, field, value) => {
      const { traverseInputs } = get();
      if (index < 0 || index >= traverseInputs.legs.length) return;
      const legs = traverseInputs.legs.map((leg, i) =>
        i === index ? { ...leg, [field]: value } : leg,
      );
      set({
        traverseInputs: { ...traverseInputs, legs },
        ...staleResultPatch(),
      });
    },

    setTraverseLegRawReading: (index, value) => {
      const { traverseInputs } = get();
      if (index < 0 || index >= traverseInputs.legs.length) return;
      // The raw reading is transient: the definition has not
      // changed yet, so the shown result stays until the blur
      // converts it.
      const legs = traverseInputs.legs.map((leg, i) =>
        i === index ? { ...leg, rawReading: value } : leg,
      );
      set({ traverseInputs: { ...traverseInputs, legs } });
    },

    convertTraverseLegRawReading: (index) => {
      const { traverseInputs } = get();
      if (index < 0 || index >= traverseInputs.legs.length) return;
      const leg = traverseInputs.legs[index];
      const raw = leg.rawReading.trim();
      if (raw.length === 0) return;
      const value = Number(raw);
      if (!Number.isFinite(value)) {
        set({
          traverseError: `leg ${index + 1} raw circle reading must be a number`,
        });
        return;
      }
      // D-40: θ = (360° − φ) mod 360. Strip binary noise past 10
      // decimals so a reading of 270 shows as 90, not 89.9999999999.
      const converted = rawCircleReadingToInteriorAngle(value);
      const angleText = String(Number(converted.toFixed(10)));
      const legs = traverseInputs.legs.map((l, i) =>
        i === index ? { ...l, angleDeg: angleText, rawReading: "" } : l,
      );
      set({
        traverseInputs: { ...traverseInputs, legs },
        ...staleResultPatch(),
      });
    },

    addTraverseLeg: () => {
      const { traverseInputs } = get();
      const last = traverseInputs.legs[traverseInputs.legs.length - 1];
      const fromCode =
        last !== undefined && last.toCode.trim().length > 0
          ? last.toCode
          : traverseInputs.startPointCode;
      set({
        traverseInputs: {
          ...traverseInputs,
          legs: [...traverseInputs.legs, initialTraverseLegDraft(fromCode)],
        },
        // Inputs changed: the shown result no longer matches them
        // (P-07 review m4 — every other input edit already cleared
        // it; adding a leg now does too).
        ...staleResultPatch(),
      });
    },

    removeTraverseLeg: (index) => {
      const { traverseInputs } = get();
      if (traverseInputs.legs.length <= 2) return;
      const legs = traverseInputs.legs.filter((_, i) => i !== index);
      set({
        traverseInputs: { ...traverseInputs, legs },
        ...staleResultPatch(),
      });
    },

    loadTraverseRole: async () => {
      const { activeProjectId, actingUserId } = get();
      if (activeProjectId === null) {
        set({ traverseRole: null, traverseRoleLoaded: true });
        return;
      }
      const role = await getMembershipRole(
        activeProjectId,
        actingUserId,
        dbInstance,
      );
      set({ traverseRole: role, traverseRoleLoaded: true });
    },

    loadTraverseRuns: async () => {
      const context = activeContext();
      if (context === null) {
        set({
          traverseRuns: [],
          traverseRunsLoaded: true,
          traverseRunsHasMore: false,
        });
        return;
      }
      const result = await listTraverseRuns(
        context.projectId,
        context.datasetId,
        { limit: TRAVERSE_RUNS_PAGE_SIZE, offset: 0 },
        dbInstance,
        get().actingUserId,
      );
      if (!result.ok) {
        set({
          traverseRuns: [],
          traverseRunsLoaded: true,
          traverseRunsHasMore: false,
          traverseError: result.errors.join("; "),
        });
        return;
      }
      set({
        traverseRuns: result.value,
        traverseRunsLoaded: true,
        // A full page means an older page may exist (m5).
        traverseRunsHasMore: result.value.length === TRAVERSE_RUNS_PAGE_SIZE,
      });
    },

    loadMoreTraverseRuns: async () => {
      const context = activeContext();
      if (context === null || !get().traverseRunsHasMore) return;
      const result = await listTraverseRuns(
        context.projectId,
        context.datasetId,
        {
          limit: TRAVERSE_RUNS_PAGE_SIZE,
          offset: get().traverseRuns.length,
        },
        dbInstance,
        get().actingUserId,
      );
      if (!result.ok) {
        set({ traverseError: result.errors.join("; ") });
        return;
      }
      set({
        traverseRuns: [...get().traverseRuns, ...result.value],
        traverseRunsHasMore: result.value.length === TRAVERSE_RUNS_PAGE_SIZE,
      });
    },

    computeTraverseOperation: async () => {
      const context = activeContext();
      if (context === null) {
        set({
          traverseError:
            "no active dataset — select a dataset before evaluating a traverse",
        });
        return;
      }
      const definition = buildTraverseDefinition(get().traverseInputs);
      if (!definition.ok) {
        set({ traverseError: definition.errors.join("; ") });
        return;
      }
      set({ traverseWorking: true, traverseError: null });
      const result = await computeTraverse(
        context.projectId,
        context.datasetId,
        definition.value,
        dbInstance,
        get().actingUserId,
      );
      if (!result.ok) {
        // Named data-layer error (D-49 / D-30 / AC-07), surfaced
        // verbatim — no internal details to leak.
        set({
          traverseWorking: false,
          traverseError: result.errors.join("; "),
        });
        return;
      }
      set({
        traverseResult: result.value,
        traverseWorking: false,
        traverseError: null,
        traverseSavedRun: null,
        traverseAppliedResult: null,
        traverseApplyRunId: null,
        traverseSelectedRun: null,
      });
    },

    setTraverseSaveName: (name) => {
      set({ traverseSaveName: name, traverseSavedRun: null });
    },

    saveTraverseRunAction: async () => {
      const context = activeContext();
      if (context === null) {
        set({
          traverseError: "no active dataset — select a dataset before saving",
        });
        return;
      }
      const { traverseResult, traverseSaveName } = get();
      if (traverseResult === null) {
        set({
          traverseError: "no traverse result to save — evaluate first",
        });
        return;
      }
      if (traverseSaveName.trim().length === 0) {
        set({ traverseError: "enter a name for the run" });
        return;
      }
      set({ traverseWorking: true, traverseError: null });
      const result = await saveTraverseRun(
        context.projectId,
        context.datasetId,
        { run: traverseResult, name: traverseSaveName.trim() },
        dbInstance,
        get().actingUserId,
      );
      if (!result.ok) {
        set({
          traverseWorking: false,
          traverseError: result.errors.join("; "),
        });
        return;
      }
      set({
        traverseSavedRun: result.value,
        traverseWorking: false,
        traverseError: null,
      });
      await get().loadTraverseRuns();
    },

    selectTraverseRun: (run) => {
      set({ traverseSelectedRun: run });
    },

    openTraverseApply: (run) => {
      const stations = intermediateStations(run);
      const codes: Record<string, string> = {};
      for (const station of stations) {
        codes[station] = suggestTraverseApplyCode(station);
      }
      set({
        traverseApplyRunId: run.id,
        traverseApplyCodes: codes,
        traverseApplyDescription: suggestTraverseDescription(run.name),
        traverseAppliedResult: null,
        traverseError: null,
      });
    },

    closeTraverseApply: () => {
      set({
        traverseApplyRunId: null,
        traverseApplyCodes: {},
        traverseApplyDescription: "",
      });
    },

    setTraverseApplyCode: (stationCode, code) => {
      const { traverseApplyCodes } = get();
      set({
        traverseApplyCodes: { ...traverseApplyCodes, [stationCode]: code },
        traverseAppliedResult: null,
        traverseError: null,
      });
    },

    setTraverseApplyDescription: (description) => {
      set({ traverseApplyDescription: description });
    },

    applyTraverseRun: async () => {
      const context = activeContext();
      if (context === null) {
        set({
          traverseError: "no active dataset — select a dataset before applying",
        });
        return;
      }
      const {
        traverseApplyRunId,
        traverseApplyCodes,
        traverseApplyDescription,
      } = get();
      if (traverseApplyRunId === null) {
        set({ traverseError: "no traverse run selected to apply" });
        return;
      }
      set({ traverseWorking: true, traverseError: null });
      const result = await applyTraverse(
        context.projectId,
        context.datasetId,
        {
          runId: traverseApplyRunId,
          codes: traverseApplyCodes,
          ...(traverseApplyDescription.trim().length > 0
            ? { description: traverseApplyDescription.trim() }
            : {}),
        },
        dbInstance,
        get().actingUserId,
      );
      if (!result.ok) {
        set({
          traverseWorking: false,
          traverseError: result.errors.join("; "),
        });
        return;
      }
      set({
        traverseAppliedResult: result.value,
        traverseWorking: false,
        traverseError: null,
      });
      // The apply bumped the version and flipped the run to
      // `applied`: reload the runs, the points and the datasets.
      await get().loadTraverseRuns();
      await get().loadPoints(0, false);
      await get().refreshDatasets();
      const selected = get().traverseSelectedRun;
      if (selected !== null && selected.id === traverseApplyRunId) {
        const fresh = get().traverseRuns.find(
          (run) => run.id === traverseApplyRunId,
        );
        if (fresh !== undefined) set({ traverseSelectedRun: fresh });
      }
    },

    clearTraverse: () => {
      resetTraverseState();
    },
  };
}
