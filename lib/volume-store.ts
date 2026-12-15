/**
 * Volume store slice — SURVEM-PS-17 P-06 (D-212–D-228).
 *
 * Transient volume state for the active (base) dataset:
 * chosen method/purpose, base + comparison surface ids,
 * datum level text, the last compute preview, saved-volume
 * history, selectable project surfaces, and the loaded
 * role. Cleared on dataset/project switch including the
 * loaded role. Display gating only — data-layer guards
 * are real. Numbers only, no map (D-228).
 */
import type { StoreApi } from "zustand";
import type { SurvemDb } from "./db";
import { getMembershipRole } from "./memberships";
import { canPerform } from "./permissions";
import type { SurvemState } from "./store";
import type { ProjectRole } from "./types";
import {
  computeVolumePreview,
  listVolumeSurfaceOptions,
  listVolumes,
  saveVolume,
  type VolumePreview,
  type VolumeRequest,
  type VolumeSurfaceOption,
  type VolumeView,
} from "./volume-records";
import type {
  VolumeMethod,
  VolumePurpose,
} from "./volume-types";

export interface VolumeStateData {
  volumeMethod: VolumeMethod;
  volumePurpose: VolumePurpose;
  volumeBaseSurfaceId: string;
  volumeComparisonSurfaceId: string;
  volumeDatumLevelText: string;
  volumePreview: VolumePreview | null;
  volumeHistory: VolumeView[];
  volumeHistoryLoaded: boolean;
  volumeHistoryHasMore: boolean;
  volumeHistoryError: string | null;
  volumeSurfaceOptions: VolumeSurfaceOption[];
  volumeSurfaceOptionsTruncated: boolean;
  volumeWorking: boolean;
  volumeError: string | null;
  volumeRole: ProjectRole | null;
  volumeRoleLoaded: boolean;
}

export interface VolumeStateActions {
  setVolumeMethod: (method: VolumeMethod) => void;
  setVolumePurpose: (purpose: VolumePurpose) => void;
  setVolumeBaseSurfaceId: (id: string) => void;
  setVolumeComparisonSurfaceId: (id: string) => void;
  setVolumeDatumLevelText: (value: string) => void;
  loadVolume: () => Promise<void>;
  loadMoreVolumeHistory: () => Promise<void>;
  computeVolumeAction: () => Promise<boolean>;
  saveVolumeAction: () => Promise<boolean>;
  clearVolume: () => void;
}

export type VolumeSliceState = VolumeStateData & VolumeStateActions;

export const VOLUME_HISTORY_PAGE_SIZE = 100;

/**
 * Parse the datum-level text (PS-17 review M1): an explicit
 * finite DECIMAL or nothing. `Number("")` is 0 and
 * `Number("0x10")` is 16 — both silently invented a datum
 * the user never typed, so empty/hex/exponent-junk text is
 * the named `volume-datum-invalid` refusal, never a level.
 * Accepted: optional sign, digits with an optional
 * fractional part (or a leading-dot fraction), optional
 * decimal exponent. Returns null when invalid.
 */
export function parseVolumeDatumLevelText(
  text: string,
): number | null {
  const trimmed = text.trim();
  if (
    !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(
      trimmed,
    )
  ) {
    return null;
  }
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

export function initialVolumeData(): VolumeStateData {
  return {
    volumeMethod: "two-surface",
    volumePurpose: "cut-fill",
    volumeBaseSurfaceId: "",
    volumeComparisonSurfaceId: "",
    volumeDatumLevelText: "",
    volumePreview: null,
    volumeHistory: [],
    volumeHistoryLoaded: false,
    volumeHistoryHasMore: false,
    volumeHistoryError: null,
    volumeSurfaceOptions: [],
    volumeSurfaceOptionsTruncated: false,
    volumeWorking: false,
    volumeError: null,
    volumeRole: null,
    volumeRoleLoaded: false,
  };
}

/** Display gating only (D-222) — the data layer is the guard. */
export function canSaveVolume(role: ProjectRole | null): boolean {
  if (role === null) return false;
  return canPerform("saveVolume", role);
}

export function createVolumeState(
  dbInstance: SurvemDb,
  set: StoreApi<SurvemState>["setState"],
  get: StoreApi<SurvemState>["getState"],
): VolumeSliceState {
  function isCurrent(
    projectId: string,
    datasetId: string,
    actor: string,
  ): boolean {
    return (
      get().activeProjectId === projectId &&
      get().activeDatasetId === datasetId &&
      get().actingUserId === actor
    );
  }

  function request(): VolumeRequest | null {
    const state = get();
    const datumLevelM =
      state.volumeMethod === "datum-plane"
        ? parseVolumeDatumLevelText(state.volumeDatumLevelText)
        : null;
    if (state.volumeMethod === "datum-plane" && datumLevelM === null) {
      // M1: named refusal before any compute/save — an
      // empty field is a missing datum, never level 0.
      set({
        volumeError:
          "volume-datum-invalid: datum level must be an explicit finite decimal number of metres (empty or non-decimal text is not a level) (D-213)",
      });
      return null;
    }
    return {
      baseSurfaceId: state.volumeBaseSurfaceId,
      comparisonSurfaceId:
        state.volumeMethod === "two-surface"
          ? state.volumeComparisonSurfaceId || null
          : null,
      datumLevelM,
      purpose: state.volumePurpose,
    };
  }

  async function loadHistory(
    projectId: string,
    datasetId: string,
    actor: string,
    offset: number,
    append: boolean,
  ): Promise<void> {
    const result = await listVolumes(
      projectId,
      datasetId,
      { limit: VOLUME_HISTORY_PAGE_SIZE, offset },
      dbInstance,
      actor,
    );
    if (!isCurrent(projectId, datasetId, actor)) return;
    set({
      volumeHistory: result.ok
        ? append
          ? [...get().volumeHistory, ...result.value]
          : result.value
        : [],
      volumeHistoryLoaded: true,
      volumeHistoryHasMore:
        result.ok && result.value.length === VOLUME_HISTORY_PAGE_SIZE,
      volumeHistoryError: result.ok ? null : (result.errors[0] ?? null),
    });
  }

  async function runAction(save: boolean): Promise<boolean> {
    const projectId = get().activeProjectId;
    const datasetId = get().activeDatasetId;
    if (projectId === null || datasetId === null || get().volumeWorking) {
      return false;
    }
    const actor = get().actingUserId;
    const built = request();
    if (built === null) return false;
    set({ volumeWorking: true, volumeError: null });
    try {
      const result = save
        ? await saveVolume(
            projectId, datasetId, built, dbInstance, actor,
          )
        : await computeVolumePreview(
            projectId, datasetId, built, dbInstance, actor,
          );
      if (!isCurrent(projectId, datasetId, actor)) return false;
      if (!result.ok) {
        set({ volumeError: result.errors[0] ?? null });
        return false;
      }
      if (save) {
        set({ volumePreview: null });
        await loadHistory(projectId, datasetId, actor, 0, false);
      } else {
        set({ volumePreview: result.value as VolumePreview });
      }
      return true;
    } finally {
      if (isCurrent(projectId, datasetId, actor)) {
        set({ volumeWorking: false });
      }
    }
  }

  return {
    ...initialVolumeData(),

    setVolumeMethod: (method) =>
      set({ volumeMethod: method, volumePreview: null }),
    setVolumePurpose: (purpose) =>
      set({ volumePurpose: purpose, volumePreview: null }),
    setVolumeBaseSurfaceId: (id) =>
      set({ volumeBaseSurfaceId: id, volumePreview: null }),
    setVolumeComparisonSurfaceId: (id) =>
      set({ volumeComparisonSurfaceId: id, volumePreview: null }),
    setVolumeDatumLevelText: (value) =>
      set({ volumeDatumLevelText: value, volumePreview: null }),

    loadVolume: async () => {
      const projectId = get().activeProjectId;
      const datasetId = get().activeDatasetId;
      if (projectId === null || datasetId === null) return;
      const actor = get().actingUserId;
      const role = await getMembershipRole(projectId, actor, dbInstance);
      if (!isCurrent(projectId, datasetId, actor)) return;
      set({ volumeRole: role, volumeRoleLoaded: true });
      const options = await listVolumeSurfaceOptions(
        projectId, datasetId, dbInstance, actor,
      );
      if (!isCurrent(projectId, datasetId, actor)) return;
      if (options.ok) {
        set({
          volumeSurfaceOptions: options.value.options,
          volumeSurfaceOptionsTruncated: options.value.truncated,
        });
        // Default the base picker to the newest surface of
        // this dataset when nothing is chosen yet.
        if (get().volumeBaseSurfaceId === "") {
          const own = options.value.options.find(
            (option) => option.datasetId === datasetId,
          );
          if (own !== undefined) {
            set({ volumeBaseSurfaceId: own.surfaceId });
          }
        }
      }
      await loadHistory(projectId, datasetId, actor, 0, false);
    },

    loadMoreVolumeHistory: async () => {
      const projectId = get().activeProjectId;
      const datasetId = get().activeDatasetId;
      if (projectId === null || datasetId === null) return;
      await loadHistory(
        projectId,
        datasetId,
        get().actingUserId,
        get().volumeHistory.length,
        true,
      );
    },

    computeVolumeAction: () => runAction(false),
    saveVolumeAction: () => runAction(true),

    clearVolume: () => {
      set(initialVolumeData());
    },
  };
}
