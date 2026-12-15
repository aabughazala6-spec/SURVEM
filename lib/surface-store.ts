/**
 * Surface store slice — SURVEM-PS-16 P-06 (D-195–D-211).
 *
 * Transient terrain state for the active dataset: chosen
 * height kind (default unknown, D-197), optional max edge
 * length text, the last compute preview, saved-surface
 * history (summary views), the selected full surface,
 * contour interval text (default 1 m, D-201), height-query
 * inputs/result (D-202), and map-overlay toggles (D-211).
 * Cleared on dataset/project switch including the loaded
 * role. Display gating only — data-layer guards are real.
 */
import type { StoreApi } from "zustand";
import type { SurvemDb } from "./db";
import { getMembershipRole } from "./memberships";
import { canPerform } from "./permissions";
import { generateContours, type ContourPolyline } from "./surface-contour";
import {
  getSurfaceIndexCached,
  querySurfaceIndex,
  type SurfaceQueryResult,
} from "./surface-query";
import {
  computeSurfacePreview,
  getSurface,
  listSurfaces,
  saveSurface,
  type SurfaceDetailView,
  type SurfacePreview,
  type SurfaceView,
} from "./surface-records";
import type { SurvemState } from "./store";
import type { HeightKind, ProjectRole } from "./types";

export interface SurfaceStateData {
  surfaceHeightKind: HeightKind;
  surfaceMaxEdgeText: string;
  surfacePreview: SurfacePreview | null;
  surfaceHistory: SurfaceView[];
  surfaceHistoryLoaded: boolean;
  surfaceHistoryHasMore: boolean;
  surfaceHistoryError: string | null;
  surfaceSelected: SurfaceDetailView | null;
  surfaceContourIntervalText: string;
  surfaceQueryEastingText: string;
  surfaceQueryNorthingText: string;
  surfaceQueryResult: SurfaceQueryResult | null;
  surfaceShowContoursOnMap: boolean;
  surfaceShowTrianglesOnMap: boolean;
  surfaceWorking: boolean;
  surfaceError: string | null;
  surfaceRole: ProjectRole | null;
  surfaceRoleLoaded: boolean;
}

export interface SurfaceStateActions {
  setSurfaceHeightKind: (kind: HeightKind) => void;
  setSurfaceMaxEdgeText: (value: string) => void;
  setSurfaceContourIntervalText: (value: string) => void;
  setSurfaceQueryEastingText: (value: string) => void;
  setSurfaceQueryNorthingText: (value: string) => void;
  setSurfaceShowContoursOnMap: (show: boolean) => void;
  setSurfaceShowTrianglesOnMap: (show: boolean) => void;
  loadSurface: () => Promise<void>;
  loadMoreSurfaceHistory: () => Promise<void>;
  computeSurfaceAction: () => Promise<boolean>;
  saveSurfaceAction: () => Promise<boolean>;
  selectSurfaceAction: (surfaceId: string) => Promise<boolean>;
  querySurfaceAction: () => void;
  /** Map-click query (§3.2 journey): query at world coords. */
  querySurfaceAtAction: (easting: number, northing: number) => void;
  clearSurface: () => void;
}

export type SurfaceSliceState = SurfaceStateData & SurfaceStateActions;

export const SURFACE_HISTORY_PAGE_SIZE = 100;

export function initialSurfaceData(): SurfaceStateData {
  return {
    surfaceHeightKind: "unknown",
    surfaceMaxEdgeText: "",
    surfacePreview: null,
    surfaceHistory: [],
    surfaceHistoryLoaded: false,
    surfaceHistoryHasMore: false,
    surfaceHistoryError: null,
    surfaceSelected: null,
    surfaceContourIntervalText: "1",
    surfaceQueryEastingText: "",
    surfaceQueryNorthingText: "",
    surfaceQueryResult: null,
    surfaceShowContoursOnMap: true,
    surfaceShowTrianglesOnMap: false,
    surfaceWorking: false,
    surfaceError: null,
    surfaceRole: null,
    surfaceRoleLoaded: false,
  };
}

/** Display gating only (D-205) — the data layer is the guard. */
export function canSaveSurface(role: ProjectRole | null): boolean {
  if (role === null) return false;
  return canPerform("saveSurface", role);
}

/**
 * Contours for the selected surface (or the preview when
 * nothing is selected) at the typed interval. Pure derivation
 * from the stored snapshot (D-201); an invalid interval or a
 * level-cap refusal yields the named message, never a guess.
 */
type ContourMemo = {
  points: SurfaceDetailView["surface"]["points"];
  triangles: SurfaceDetailView["surface"]["triangles"];
  intervalText: string;
  value: { polylines: ContourPolyline[]; error: string | null };
};
let contourMemo: ContourMemo | null = null;

export function surfaceContoursForState(state: {
  surfaceSelected: SurfaceDetailView | null;
  surfacePreview: SurfacePreview | null;
  surfaceContourIntervalText: string;
}): { polylines: ContourPolyline[]; error: string | null } {
  const source =
    state.surfaceSelected?.surface ??
    (state.surfacePreview === null
      ? null
      : {
          points: state.surfacePreview.computation.points,
          triangles: state.surfacePreview.computation.triangles,
        });
  if (source === null) return { polylines: [], error: null };
  // Memoized by surface identity + interval text (review M5):
  // panel and map overlay share one generation per keystroke
  // state instead of regenerating in both.
  if (
    contourMemo !== null &&
    contourMemo.points === source.points &&
    contourMemo.triangles === source.triangles &&
    contourMemo.intervalText === state.surfaceContourIntervalText
  ) {
    return contourMemo.value;
  }
  const interval = Number(state.surfaceContourIntervalText.trim());
  const result = generateContours(source.points, source.triangles, interval);
  const value = result.ok
    ? { polylines: result.polylines, error: null }
    : { polylines: [], error: result.refusal.message };
  contourMemo = {
    points: source.points,
    triangles: source.triangles,
    intervalText: state.surfaceContourIntervalText,
    value,
  };
  return value;
}

export function createSurfaceState(
  dbInstance: SurvemDb,
  set: StoreApi<SurvemState>["setState"],
  get: StoreApi<SurvemState>["getState"],
): SurfaceSliceState {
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

  function parameters(): { maxEdgeLengthM: number | null } {
    const text = get().surfaceMaxEdgeText.trim();
    return { maxEdgeLengthM: text === "" ? null : Number(text) };
  }

  async function loadHistory(
    projectId: string,
    datasetId: string,
    actor: string,
    offset: number,
    append: boolean,
  ): Promise<void> {
    const result = await listSurfaces(
      projectId,
      datasetId,
      { limit: SURFACE_HISTORY_PAGE_SIZE, offset },
      dbInstance,
      actor,
    );
    if (!isCurrent(projectId, datasetId, actor)) return;
    set({
      surfaceHistory: result.ok
        ? append
          ? [...get().surfaceHistory, ...result.value]
          : result.value
        : [],
      surfaceHistoryLoaded: true,
      surfaceHistoryHasMore:
        result.ok && result.value.length === SURFACE_HISTORY_PAGE_SIZE,
      surfaceHistoryError: result.ok ? null : (result.errors[0] ?? null),
    });
  }

  async function runAction(save: boolean): Promise<boolean> {
    const projectId = get().activeProjectId;
    const datasetId = get().activeDatasetId;
    if (projectId === null || datasetId === null || get().surfaceWorking) {
      return false;
    }
    const actor = get().actingUserId;
    const heightKind = get().surfaceHeightKind;
    set({ surfaceWorking: true, surfaceError: null });
    try {
      const result = save
        ? await saveSurface(
            projectId, datasetId, heightKind, parameters(), dbInstance, actor,
          )
        : await computeSurfacePreview(
            projectId, datasetId, heightKind, parameters(), dbInstance, actor,
          );
      if (!isCurrent(projectId, datasetId, actor)) return false;
      if (!result.ok) {
        set({ surfaceError: result.errors[0] ?? null });
        return false;
      }
      if (save) {
        const saved = result.value as { id: string };
        await loadHistory(projectId, datasetId, actor, 0, false);
        await selectSurface(saved.id);
      } else {
        set({
          surfacePreview: result.value as SurfacePreview,
          surfaceQueryResult: null,
        });
      }
      return true;
    } finally {
      if (isCurrent(projectId, datasetId, actor)) {
        set({ surfaceWorking: false });
      }
    }
  }

  async function selectSurface(surfaceId: string): Promise<boolean> {
    const projectId = get().activeProjectId;
    const datasetId = get().activeDatasetId;
    if (projectId === null || datasetId === null) return false;
    const actor = get().actingUserId;
    const result = await getSurface(
      projectId, datasetId, surfaceId, dbInstance, actor,
    );
    if (!isCurrent(projectId, datasetId, actor)) return false;
    if (!result.ok) {
      set({ surfaceError: result.errors[0] ?? null });
      return false;
    }
    set({ surfaceSelected: result.value, surfaceQueryResult: null });
    return true;
  }

  return {
    ...initialSurfaceData(),

    setSurfaceHeightKind: (kind) =>
      set({ surfaceHeightKind: kind, surfacePreview: null }),
    setSurfaceMaxEdgeText: (value) =>
      set({ surfaceMaxEdgeText: value, surfacePreview: null }),
    setSurfaceContourIntervalText: (value) =>
      set({ surfaceContourIntervalText: value }),
    setSurfaceQueryEastingText: (value) =>
      set({ surfaceQueryEastingText: value, surfaceQueryResult: null }),
    setSurfaceQueryNorthingText: (value) =>
      set({ surfaceQueryNorthingText: value, surfaceQueryResult: null }),
    setSurfaceShowContoursOnMap: (show) =>
      set({ surfaceShowContoursOnMap: show }),
    setSurfaceShowTrianglesOnMap: (show) =>
      set({ surfaceShowTrianglesOnMap: show }),

    loadSurface: async () => {
      const projectId = get().activeProjectId;
      const datasetId = get().activeDatasetId;
      if (projectId === null || datasetId === null) return;
      const actor = get().actingUserId;
      const role = await getMembershipRole(projectId, actor, dbInstance);
      if (!isCurrent(projectId, datasetId, actor)) return;
      set({ surfaceRole: role, surfaceRoleLoaded: true });
      await loadHistory(projectId, datasetId, actor, 0, false);
    },

    loadMoreSurfaceHistory: async () => {
      const projectId = get().activeProjectId;
      const datasetId = get().activeDatasetId;
      if (projectId === null || datasetId === null) return;
      await loadHistory(
        projectId,
        datasetId,
        get().actingUserId,
        get().surfaceHistory.length,
        true,
      );
    },

    computeSurfaceAction: () => runAction(false),
    saveSurfaceAction: () => runAction(true),
    selectSurfaceAction: (surfaceId) => selectSurface(surfaceId),

    querySurfaceAction: () => {
      const state = get();
      const easting = Number(state.surfaceQueryEastingText.trim());
      const northing = Number(state.surfaceQueryNorthingText.trim());
      if (!Number.isFinite(easting) || !Number.isFinite(northing)) {
        set({ surfaceQueryResult: { inside: false } });
        return;
      }
      get().querySurfaceAtAction(easting, northing);
    },

    querySurfaceAtAction: (easting, northing) => {
      const state = get();
      const source =
        state.surfaceSelected?.surface ??
        (state.surfacePreview === null
          ? null
          : {
              points: state.surfacePreview.computation.points,
              triangles: state.surfacePreview.computation.triangles,
            });
      if (source === null) {
        set({ surfaceQueryResult: null });
        return;
      }
      // Memoized grid index per surface (review M5, D-210):
      // built once, reused per click; new surface arrays
      // invalidate by identity.
      set({
        surfaceQueryEastingText: String(easting),
        surfaceQueryNorthingText: String(northing),
        surfaceQueryResult: querySurfaceIndex(
          getSurfaceIndexCached(source.points, source.triangles),
          easting,
          northing,
        ),
      });
    },

    clearSurface: () => {
      set(initialSurfaceData());
    },
  };
}
