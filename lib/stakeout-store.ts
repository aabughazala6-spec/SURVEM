/**
 * Stakeout store slice — SURVEM-PS-15 P-04 (D-179–D-192).
 *
 * Transient comparison state for the active project: the
 * chosen design/as-built pair (defaults from the active
 * dataset's type), tolerance inputs as text, the last
 * preview, and the saved-run history of the chosen as-built
 * dataset. Cleared on dataset/project switch including the
 * loaded role (export P-07 m4 pattern). The slice never
 * calls Dexie directly and enforces no roles itself (display
 * gating only — the data layer guards are the real gate,
 * D-187).
 */
import type { StoreApi } from "zustand";
import type { SurvemDb } from "./db";
import { getMembershipRole } from "./memberships";
import { canPerform } from "./permissions";
import {
  computeStakeoutPreview,
  listStakeoutRuns,
  saveStakeoutRun,
  type StakeoutPreview,
  type StakeoutRunView,
} from "./stakeout-runs";
import { STAKEOUT_DEFAULT_TOLERANCES } from "./stakeout-types";
import type { SurvemState } from "./store";
import type { ProjectRole } from "./types";

export interface StakeoutStateData {
  stakeoutDesignDatasetId: string;
  stakeoutAsBuiltDatasetId: string;
  stakeoutToleranceHorizontal: string;
  stakeoutToleranceVertical: string;
  stakeoutPreview: StakeoutPreview | null;
  stakeoutRuns: StakeoutRunView[];
  stakeoutRunsLoaded: boolean;
  stakeoutRunsHasMore: boolean;
  stakeoutRunsError: string | null;
  stakeoutWorking: boolean;
  stakeoutError: string | null;
  stakeoutRole: ProjectRole | null;
  stakeoutRoleLoaded: boolean;
}

export interface StakeoutStateActions {
  setStakeoutDesignDatasetId: (id: string) => void;
  setStakeoutAsBuiltDatasetId: (id: string) => void;
  setStakeoutToleranceHorizontal: (value: string) => void;
  setStakeoutToleranceVertical: (value: string) => void;
  loadStakeout: () => Promise<void>;
  loadMoreStakeoutRuns: () => Promise<void>;
  computeStakeoutAction: () => Promise<boolean>;
  saveStakeoutAction: () => Promise<boolean>;
  clearStakeout: () => void;
}

export type StakeoutSliceState = StakeoutStateData &
  StakeoutStateActions;

export const STAKEOUT_RUNS_PAGE_SIZE = 100;

export function initialStakeoutData(): StakeoutStateData {
  return {
    stakeoutDesignDatasetId: "",
    stakeoutAsBuiltDatasetId: "",
    stakeoutToleranceHorizontal: String(
      STAKEOUT_DEFAULT_TOLERANCES.horizontalM,
    ),
    stakeoutToleranceVertical: String(
      STAKEOUT_DEFAULT_TOLERANCES.verticalM,
    ),
    stakeoutPreview: null,
    stakeoutRuns: [],
    stakeoutRunsLoaded: false,
    stakeoutRunsHasMore: false,
    stakeoutRunsError: null,
    stakeoutWorking: false,
    stakeoutError: null,
    stakeoutRole: null,
    stakeoutRoleLoaded: false,
  };
}

/** Display gating only (D-187) — the data layer is the guard. */
export function canSaveStakeout(role: ProjectRole | null): boolean {
  if (role === null) return false;
  return canPerform("saveStakeoutRun", role);
}

export function createStakeoutState(
  dbInstance: SurvemDb,
  set: StoreApi<SurvemState>["setState"],
  get: StoreApi<SurvemState>["getState"],
): StakeoutSliceState {
  function isCurrent(projectId: string, actor: string): boolean {
    return (
      get().activeProjectId === projectId &&
      get().actingUserId === actor
    );
  }

  // P-07 m6: the chosen pair is part of currency — a pair
  // change mid-flight must not install the old pair's
  // preview/history under the new selection.
  function isPairCurrent(designId: string, asBuiltId: string): boolean {
    return (
      get().stakeoutDesignDatasetId === designId &&
      get().stakeoutAsBuiltDatasetId === asBuiltId
    );
  }

  function tolerances(): { horizontalM: number; verticalM: number } {
    return {
      horizontalM: Number(get().stakeoutToleranceHorizontal),
      verticalM: Number(get().stakeoutToleranceVertical),
    };
  }

  async function loadHistory(
    projectId: string,
    asBuiltDatasetId: string,
    actor: string,
    offset: number,
    append: boolean,
  ): Promise<void> {
    if (asBuiltDatasetId === "") {
      set({
        stakeoutRuns: [],
        stakeoutRunsLoaded: true,
        stakeoutRunsHasMore: false,
        stakeoutRunsError: null,
      });
      return;
    }
    const result = await listStakeoutRuns(
      projectId,
      asBuiltDatasetId,
      { limit: STAKEOUT_RUNS_PAGE_SIZE, offset },
      dbInstance,
      actor,
    );
    if (!isCurrent(projectId, actor)) return;
    if (get().stakeoutAsBuiltDatasetId !== asBuiltDatasetId) return;
    set({
      stakeoutRuns: result.ok
        ? append
          ? [...get().stakeoutRuns, ...result.value]
          : result.value
        : [],
      stakeoutRunsLoaded: true,
      stakeoutRunsHasMore:
        result.ok &&
        result.value.length === STAKEOUT_RUNS_PAGE_SIZE,
      stakeoutRunsError: result.ok
        ? null
        : (result.errors[0] ?? null),
    });
  }

  async function runAction(
    save: boolean,
  ): Promise<boolean> {
    const projectId = get().activeProjectId;
    const designId = get().stakeoutDesignDatasetId;
    const asBuiltId = get().stakeoutAsBuiltDatasetId;
    if (
      projectId === null ||
      designId === "" ||
      asBuiltId === "" ||
      get().stakeoutWorking
    ) {
      return false;
    }
    const actor = get().actingUserId;
    set({ stakeoutWorking: true, stakeoutError: null });
    try {
      const result = save
        ? await saveStakeoutRun(
            projectId, designId, asBuiltId, tolerances(),
            dbInstance, actor,
          )
        : await computeStakeoutPreview(
            projectId, designId, asBuiltId, tolerances(),
            dbInstance, actor,
          );
      if (!isCurrent(projectId, actor)) return false;
      if (!isPairCurrent(designId, asBuiltId)) return false;
      if (!result.ok) {
        set({ stakeoutError: result.errors[0] ?? null });
        return false;
      }
      if (save) {
        // Refresh the preview from the saved picture and the
        // history so the new run shows immediately.
        const preview = await computeStakeoutPreview(
          projectId, designId, asBuiltId, tolerances(),
          dbInstance, actor,
        );
        if (!isCurrent(projectId, actor)) return false;
        if (!isPairCurrent(designId, asBuiltId)) return false;
        set({
          stakeoutPreview: preview.ok ? preview.value : null,
        });
        await loadHistory(projectId, asBuiltId, actor, 0, false);
      } else {
        set({ stakeoutPreview: result.value as StakeoutPreview });
      }
      return true;
    } finally {
      if (isCurrent(projectId, actor)) {
        set({ stakeoutWorking: false });
      }
    }
  }

  return {
    ...initialStakeoutData(),

    setStakeoutDesignDatasetId: (id) =>
      set({ stakeoutDesignDatasetId: id, stakeoutPreview: null }),
    setStakeoutAsBuiltDatasetId: (id) => {
      set({
        stakeoutAsBuiltDatasetId: id,
        stakeoutPreview: null,
        stakeoutRunsLoaded: false,
      });
      const projectId = get().activeProjectId;
      if (projectId !== null) {
        void loadHistory(
          projectId, id, get().actingUserId, 0, false,
        );
      }
    },
    setStakeoutToleranceHorizontal: (value) =>
      set({ stakeoutToleranceHorizontal: value, stakeoutPreview: null }),
    setStakeoutToleranceVertical: (value) =>
      set({ stakeoutToleranceVertical: value, stakeoutPreview: null }),

    loadStakeout: async () => {
      const projectId = get().activeProjectId;
      if (projectId === null) return;
      const actor = get().actingUserId;
      // Default the pair from the active dataset's type and
      // the project's datasets (first of each missing type).
      const datasets = get().datasets;
      const active = datasets.find(
        (dataset) => dataset.id === get().activeDatasetId,
      );
      let designId = get().stakeoutDesignDatasetId;
      let asBuiltId = get().stakeoutAsBuiltDatasetId;
      if (
        designId === "" ||
        !datasets.some((d) => d.id === designId && d.type === "design")
      ) {
        designId =
          active?.type === "design"
            ? active.id
            : (datasets.find((d) => d.type === "design")?.id ?? "");
      }
      if (
        asBuiltId === "" ||
        !datasets.some(
          (d) => d.id === asBuiltId && d.type === "as-built",
        )
      ) {
        asBuiltId =
          active?.type === "as-built"
            ? active.id
            : (datasets.find((d) => d.type === "as-built")?.id ?? "");
      }
      set({
        stakeoutDesignDatasetId: designId,
        stakeoutAsBuiltDatasetId: asBuiltId,
      });
      const role = await getMembershipRole(
        projectId, actor, dbInstance,
      );
      if (!isCurrent(projectId, actor)) return;
      set({ stakeoutRole: role, stakeoutRoleLoaded: true });
      // P-07 m6: load history for the pair still chosen.
      await loadHistory(
        projectId,
        get().stakeoutAsBuiltDatasetId,
        actor,
        0,
        false,
      );
    },

    loadMoreStakeoutRuns: async () => {
      const projectId = get().activeProjectId;
      if (projectId === null) return;
      await loadHistory(
        projectId,
        get().stakeoutAsBuiltDatasetId,
        get().actingUserId,
        get().stakeoutRuns.length,
        true,
      );
    },

    computeStakeoutAction: () => runAction(false),
    saveStakeoutAction: () => runAction(true),

    clearStakeout: () => {
      set(initialStakeoutData());
    },
  };
}
