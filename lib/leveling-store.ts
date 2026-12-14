/**
 * Leveling store slice — SURVEM-PS-12 P-04 (§6.1).
 *
 * Transient leveling state for the ACTIVE dataset only; NOT
 * persisted (`partialize` keeps only the two active ids) —
 * only run records are stored, in `levelingRuns`. Switching
 * datasets clears it (AC-03), and every async action
 * re-checks the active dataset after its await before
 * writing state (P-07 m7), so a result for dataset A never
 * lands in dataset B's panel after a mid-flight switch.
 * Every data call goes through the P-03 data layer; failures
 * set `levelingError` and clear "working". Roles are display
 * gating only (D-146), enforced by the data layer.
 */

import type { StoreApi } from "zustand";
import type { SurvemDb } from "./db";
import { applyLeveling, listLevelingRuns } from "./leveling-apply";
import {
  buildLevelingDefinition, initialLevelingSetupDraft,
  type LevelingFormInputs,
} from "./leveling-request";
import {
  applicableLevelingStations, suggestLevelingApplyCode,
  suggestLevelingDescription,
} from "./leveling-result";
import { computeLeveling, saveLevelingRun } from "./leveling-runs";
import {
  initialLevelingData, LEVELING_RUNS_PAGE_SIZE,
  type LevelingState, type LevelingStateData,
} from "./leveling-state";
import { getMembershipRole } from "./memberships";
import type { SurvemState } from "./store";

export {
  canWriteLeveling, initialLevelingData, type LevelingState,
} from "./leveling-state";

export function createLevelingState(
  dbInstance: SurvemDb,
  set: StoreApi<SurvemState>["setState"],
  get: StoreApi<SurvemState>["getState"],
): LevelingState {
  function activeContext(): { projectId: string; datasetId: string } | null {
    const { activeProjectId, activeDatasetId } = get();
    if (activeProjectId === null || activeDatasetId === null) {
      return null;
    }
    return { projectId: activeProjectId, datasetId: activeDatasetId };
  }

  /** True while the captured context is still the active one. */
  function isStillActive(context: { projectId: string; datasetId: string }): boolean {
    const current = activeContext();
    return (
      current !== null &&
      current.projectId === context.projectId &&
      current.datasetId === context.datasetId
    );
  }

  /**
   * Clear the leveling flow while KEEPING the loaded role: the
   * role belongs to the (project, actor) context, not to one
   * run — same reason as the traverse slice's reset.
   */
  function resetLevelingState(
    overrides: Partial<LevelingStateData> = {},
  ): void {
    const { levelingRole, levelingRoleLoaded } = get();
    set({
      ...initialLevelingData(),
      levelingRole,
      levelingRoleLoaded,
      ...overrides,
    });
  }

  /** The inputs changed: the shown result no longer matches them. */
  function staleResultPatch(): Partial<LevelingStateData> {
    return {
      levelingResult: null,
      levelingSavedRun: null,
      levelingAppliedResult: null,
      levelingError: null,
    };
  }

  return {
    ...initialLevelingData(),

    setLevelingType: (type) => {
      const { levelingInputs } = get();
      // A closed run closes on its start benchmark (§4.2): the
      // closing code and elevation follow the start.
      const next: LevelingFormInputs =
        type === "closed"
          ? {
              ...levelingInputs,
              type,
              closingCode: levelingInputs.startCode,
              closingElevation: levelingInputs.startElevation,
            }
          : { ...levelingInputs, type };
      set({ levelingInputs: next, ...staleResultPatch() });
    },

    setLevelingInput: (field, value) => {
      const { levelingInputs } = get();
      const next = { ...levelingInputs, [field]: value };
      // Renaming/revaluing the start benchmark of a closed run
      // moves the closing benchmark with it (§4.2: same point).
      if (next.type === "closed") {
        if (field === "startCode") next.closingCode = value;
        if (field === "startElevation") next.closingElevation = value;
      }
      set({ levelingInputs: next, ...staleResultPatch() });
    },

    setLevelingHeightKind: (heightKind) => {
      set({
        levelingInputs: { ...get().levelingInputs, heightKind },
        ...staleResultPatch(),
      });
    },

    setLevelingSetup: (index, field, value) => {
      const { levelingInputs } = get();
      if (index < 0 || index >= levelingInputs.setups.length) return;
      const setups = levelingInputs.setups.map((setup, i) =>
        i === index ? { ...setup, [field]: value } : setup,
      );
      set({
        levelingInputs: { ...levelingInputs, setups },
        ...staleResultPatch(),
      });
    },

    addLevelingSetup: () => {
      const { levelingInputs } = get();
      const last = levelingInputs.setups[levelingInputs.setups.length - 1];
      const fromCode =
        last !== undefined && last.toCode.trim().length > 0
          ? last.toCode
          : levelingInputs.startCode;
      set({
        levelingInputs: {
          ...levelingInputs,
          setups: [
            ...levelingInputs.setups,
            initialLevelingSetupDraft(fromCode),
          ],
        },
        ...staleResultPatch(),
      });
    },

    removeLevelingSetup: (index) => {
      const { levelingInputs } = get();
      if (levelingInputs.setups.length <= 1) return;
      const setups = levelingInputs.setups.filter((_, i) => i !== index);
      set({
        levelingInputs: { ...levelingInputs, setups },
        ...staleResultPatch(),
      });
    },

    addLevelingIntermediate: (setupIndex) => {
      const { levelingInputs } = get();
      if (setupIndex < 0 || setupIndex >= levelingInputs.setups.length) {
        return;
      }
      const setups = levelingInputs.setups.map((setup, i) =>
        i === setupIndex
          ? {
              ...setup,
              intermediates: [
                ...setup.intermediates,
                { code: "", reading: "" },
              ],
            }
          : setup,
      );
      set({
        levelingInputs: { ...levelingInputs, setups },
        ...staleResultPatch(),
      });
    },

    setLevelingIntermediate: (setupIndex, index, field, value) => {
      const { levelingInputs } = get();
      const setup = levelingInputs.setups[setupIndex];
      if (setup === undefined || index < 0 || index >= setup.intermediates.length) {
        return;
      }
      const setups = levelingInputs.setups.map((s, i) =>
        i === setupIndex
          ? {
              ...s,
              intermediates: s.intermediates.map((intermediate, j) =>
                j === index
                  ? { ...intermediate, [field]: value }
                  : intermediate,
              ),
            }
          : s,
      );
      set({
        levelingInputs: { ...levelingInputs, setups },
        ...staleResultPatch(),
      });
    },

    removeLevelingIntermediate: (setupIndex, index) => {
      const { levelingInputs } = get();
      const setup = levelingInputs.setups[setupIndex];
      if (setup === undefined) return;
      const setups = levelingInputs.setups.map((s, i) =>
        i === setupIndex
          ? {
              ...s,
              intermediates: s.intermediates.filter((_, j) => j !== index),
            }
          : s,
      );
      set({
        levelingInputs: { ...levelingInputs, setups },
        ...staleResultPatch(),
      });
    },

    loadLevelingRole: async () => {
      const { activeProjectId, actingUserId } = get();
      if (activeProjectId === null) {
        set({ levelingRole: null, levelingRoleLoaded: true });
        return;
      }
      const role = await getMembershipRole(activeProjectId, actingUserId, dbInstance);
      if (get().activeProjectId !== activeProjectId) return;
      set({ levelingRole: role, levelingRoleLoaded: true });
    },

    loadLevelingRuns: async () => {
      const context = activeContext();
      if (context === null) {
        set({
          levelingRuns: [],
          levelingRunsLoaded: true,
          levelingRunsHasMore: false,
        });
        return;
      }
      const result = await listLevelingRuns(
        context.projectId,
        context.datasetId,
        { limit: LEVELING_RUNS_PAGE_SIZE, offset: 0 },
        dbInstance, get().actingUserId,
      );
      if (!isStillActive(context)) return;
      if (!result.ok) {
        set({
          levelingRuns: [],
          levelingRunsLoaded: true,
          levelingRunsHasMore: false,
          levelingError: result.errors.join("; "),
        });
        return;
      }
      set({
        levelingRuns: result.value,
        levelingRunsLoaded: true,
        // A full page means an older page may exist.
        levelingRunsHasMore: result.value.length === LEVELING_RUNS_PAGE_SIZE,
      });
    },

    loadMoreLevelingRuns: async () => {
      const context = activeContext();
      if (context === null || !get().levelingRunsHasMore) return;
      const result = await listLevelingRuns(
        context.projectId,
        context.datasetId,
        {
          limit: LEVELING_RUNS_PAGE_SIZE,
          offset: get().levelingRuns.length,
        },
        dbInstance, get().actingUserId,
      );
      if (!isStillActive(context)) return;
      if (!result.ok) {
        set({ levelingError: result.errors.join("; ") });
        return;
      }
      set({
        levelingRuns: [...get().levelingRuns, ...result.value],
        levelingRunsHasMore: result.value.length === LEVELING_RUNS_PAGE_SIZE,
      });
    },

    computeLevelingOperation: async () => {
      const context = activeContext();
      if (context === null) {
        set({
          levelingError:
            "no active dataset — select a dataset before evaluating leveling",
        });
        return;
      }
      const definition = buildLevelingDefinition(get().levelingInputs);
      if (!definition.ok) {
        set({ levelingError: definition.errors.join("; ") });
        return;
      }
      set({ levelingWorking: true, levelingError: null });
      const result = await computeLeveling(
        context.projectId,
        context.datasetId,
        definition.value,
        dbInstance, get().actingUserId,
      );
      if (!isStillActive(context)) return;
      if (!result.ok) {
        // Named data-layer error (FR-08/FR-06, AC-07), surfaced
        // verbatim — no internal details to leak.
        set({
          levelingWorking: false,
          levelingError: result.errors.join("; "),
        });
        return;
      }
      set({
        levelingResult: result.value,
        levelingWorking: false,
        levelingError: null,
        levelingSavedRun: null,
        levelingAppliedResult: null,
        levelingApplyRunId: null,
        levelingSelectedRun: null,
      });
    },

    setLevelingSaveName: (name) => {
      set({ levelingSaveName: name, levelingSavedRun: null });
    },

    saveLevelingRunAction: async () => {
      const context = activeContext();
      if (context === null) {
        set({
          levelingError: "no active dataset — select a dataset before saving",
        });
        return;
      }
      const { levelingResult, levelingSaveName } = get();
      if (levelingResult === null) {
        set({
          levelingError: "no leveling result to save — evaluate first",
        });
        return;
      }
      if (levelingSaveName.trim().length === 0) {
        set({ levelingError: "enter a name for the run" });
        return;
      }
      set({ levelingWorking: true, levelingError: null });
      const result = await saveLevelingRun(
        context.projectId,
        context.datasetId,
        { run: levelingResult, name: levelingSaveName.trim() },
        dbInstance, get().actingUserId,
      );
      if (!isStillActive(context)) return;
      if (!result.ok) {
        set({
          levelingWorking: false,
          levelingError: result.errors.join("; "),
        });
        return;
      }
      set({
        levelingSavedRun: result.value,
        levelingWorking: false,
        levelingError: null,
      });
      await get().loadLevelingRuns();
    },

    selectLevelingRun: (run) => {
      set({ levelingSelectedRun: run });
    },

    openLevelingApply: (run, description) => {
      const stations = applicableLevelingStations(run);
      // Object.fromEntries creates OWN properties even for a
      // station literally coded "__proto__", where plain
      // assignment `codes[station] = …` would silently set
      // (or ignore) the prototype and lose the code (P-07 m7).
      const codes: Record<string, string> = Object.fromEntries(
        stations.map((station) => [
          station,
          suggestLevelingApplyCode(station),
        ]),
      );
      set({
        levelingApplyRunId: run.id,
        levelingApplyCodes: codes,
        // Localized by the panel (P-07 m8); the English
        // suggestion remains the declared default for callers
        // without a translator.
        levelingApplyDescription:
          description ?? suggestLevelingDescription(run.name),
        levelingAppliedResult: null,
        levelingError: null,
      });
    },

    closeLevelingApply: () => {
      set({
        levelingApplyRunId: null,
        levelingApplyCodes: {},
        levelingApplyDescription: "",
      });
    },

    setLevelingApplyCode: (stationCode, code) => {
      const { levelingApplyCodes } = get();
      set({
        levelingApplyCodes: { ...levelingApplyCodes, [stationCode]: code },
        levelingAppliedResult: null,
        levelingError: null,
      });
    },

    setLevelingApplyDescription: (description) => {
      set({ levelingApplyDescription: description });
    },

    applyLevelingRun: async () => {
      const context = activeContext();
      if (context === null) {
        set({
          levelingError: "no active dataset — select a dataset before applying",
        });
        return;
      }
      const {
        levelingApplyRunId,
        levelingApplyCodes,
        levelingApplyDescription,
      } = get();
      if (levelingApplyRunId === null) {
        set({ levelingError: "no leveling run selected to apply" });
        return;
      }
      set({ levelingWorking: true, levelingError: null });
      const result = await applyLeveling(
        context.projectId,
        context.datasetId,
        {
          runId: levelingApplyRunId,
          codes: levelingApplyCodes,
          ...(levelingApplyDescription.trim().length > 0
            ? { description: levelingApplyDescription.trim() }
            : {}),
        },
        dbInstance, get().actingUserId,
      );
      if (!isStillActive(context)) return;
      if (!result.ok) {
        set({
          levelingWorking: false,
          levelingError: result.errors.join("; "),
        });
        return;
      }
      set({
        levelingAppliedResult: result.value,
        levelingWorking: false,
        levelingError: null,
      });
      // The apply bumped the version and flipped the run to
      // `applied`: reload the runs, the points and the datasets.
      await get().loadLevelingRuns();
      await get().loadPoints(0, false);
      await get().refreshDatasets();
      const selected = get().levelingSelectedRun;
      if (selected !== null && selected.id === levelingApplyRunId) {
        const fresh = get().levelingRuns.find(
          (run) => run.id === levelingApplyRunId,
        );
        if (fresh !== undefined) set({ levelingSelectedRun: fresh });
      }
    },

    clearLeveling: () => {
      resetLevelingState();
    },
  };
}
