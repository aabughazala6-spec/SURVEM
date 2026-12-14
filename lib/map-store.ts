/**
 * Map store slice — SURVEM-PS-08 P-04 (§6.4, §7).
 *
 * Transient map state for the ACTIVE dataset only (snapshot
 * image, view lens, layers, staleness announcement, inspector);
 * not persisted (D-87), cleared on dataset/project switch
 * (AC-03). Every data call goes through the P-03 data layer
 * (`loadMapSnapshot` / `checkMapSnapshotFreshness`) and the
 * existing `getPoint` / `selectPoint` paths — the slice never
 * calls Dexie directly, enforces no roles itself (the data
 * layer is the guard, D-85: every member incl. Field reads),
 * and never writes data or moves the dataset version (FR-09).
 *
 * Archived inspection route (D-83, chosen in P-04): panel-local.
 * `selectPoint` still rejects archived points (PS-02 FR-12,
 * unchanged); inspecting an archived point shows its full card
 * here and clears the shared selection, so the table highlight
 * and the card never name different points. A later shared-
 * selection change (table click) retires the archived card
 * (P-07 M2). An active point always enters the shared
 * `selectedPointId` — one selection for map, table and
 * observations (invariant 5).
 *
 * Staleness (D-91): the held snapshot is a declared image at a
 * dataset version; when the data moves, the announcement is
 * set and the drawing stays until explicit reload — no silent
 * live update under the user's hand. Every async action
 * re-checks its (project, dataset) context after each await
 * (PS-06 P-07 m6), so a switch mid-load never repopulates the
 * old dataset's map into the new context.
 */

import type { StoreApi } from "zustand";
import type { SurvemDb } from "./db";
import {
  checkMapSnapshotFreshness,
  loadMapSnapshot,
} from "./map-data";
import {
  assertValidView,
  fitView,
  scaleLimits,
} from "./map-geometry";
import { assessMapSnapshot } from "./map-scene";
import {
  initialMapData,
  type MapState,
  type MapStateData,
} from "./map-state";
import {
  isDrawablePoint,
  mapUnitsForCrs,
  type MapPanelSize,
  type MapPoint,
  type MapUnits,
  type MapViewState,
} from "./map-types";
import {
  datasetNotFoundError,
  projectNotFoundError,
} from "./permissions";
import { getPoint } from "./points";
import type { SurvemState } from "./store";

export { initialMapData, type MapState } from "./map-state";

type Context = { projectId: string; datasetId: string };

/**
 * Declared search-jump framing (D-83 interpretation): the jump
 * centers the point and zooms so this half-extent of Dataset
 * units fits the panel's smaller side — close enough to see
 * the point in context, never past the declared zoom limits.
 * An already-closer view keeps its scale.
 */
const SEARCH_HALF_EXTENT: Record<MapUnits, number> = {
  metres: 50,
  degrees: 0.001,
  unknown: 50,
};

export function createMapState(
  dbInstance: SurvemDb,
  set: StoreApi<SurvemState>["setState"],
  get: StoreApi<SurvemState>["getState"],
): MapState {
  function activeContext(): Context | null {
    const { activeProjectId, activeDatasetId } = get();
    if (activeProjectId === null || activeDatasetId === null) return null;
    return { projectId: activeProjectId, datasetId: activeDatasetId };
  }

  /** True while the captured context is still the active one (m6). */
  function isCurrent(context: Context): boolean {
    const current = activeContext();
    return (
      current !== null &&
      current.projectId === context.projectId &&
      current.datasetId === context.datasetId
    );
  }

  function resetMapState(overrides: Partial<MapStateData> = {}): void {
    set({ ...initialMapData(), ...overrides });
  }

  /** Inspector-clearing patch shared by reload/clear paths. */
  function inspectorCleared(): Partial<MapStateData> {
    return {
      mapInspectorPoint: null,
      mapInspectorAlternatives: [],
      mapInspectorCandidateCount: 0,
      mapInspectedArchivedId: null,
    };
  }

  /**
   * True when a data-layer failure is the exact not-found
   * answer (missing dataset/project or membership revoked —
   * indistinguishable by design, AC-07).
   */
  function isNotFound(context: Context, errors: string[]): boolean {
    return (
      errors.includes(
        datasetNotFoundError(context.projectId, context.datasetId),
      ) || errors.includes(projectNotFoundError(context.projectId))
    );
  }

  /**
   * Revocation discipline (P-07 m2): a not-found reload or
   * freshness check clears the held drawing and snapshot —
   * a revoked member does not keep looking at the last image —
   * while the declared error stays visible. Layers survive;
   * other failures (storage) keep the previous snapshot.
   */
  function clearHeldMap(error: string): void {
    resetMapState({ mapError: error, mapLayers: get().mapLayers });
  }

  /**
   * Read the full record for the inspector card (§4.2) under
   * the captured context; a context switch mid-read drops the
   * result (m6) and a refusal surfaces as the map error with
   * the previous card untouched.
   */
  async function loadInspectorRecord(
    context: Context,
    pointId: string,
    alternatives: MapPoint[],
    archivedId: string | null,
    candidateCount: number = alternatives.length + 1,
  ): Promise<boolean> {
    const record = await getPoint(
      context.projectId,
      context.datasetId,
      pointId,
      dbInstance,
      get().actingUserId,
    );
    if (!isCurrent(context)) return false;
    if (!record.ok) {
      set({ mapError: record.errors.join("; ") });
      return false;
    }
    // A plain table-sync load for the point already inspected
    // with an overlap declaration must not erase it if the two
    // reads race (P-07 M3): the richer declaration wins.
    const preserveOverlap =
      get().mapInspectorPoint?.id === pointId &&
      candidateCount <= 1 &&
      get().mapInspectorCandidateCount > 1;
    set({
      mapInspectorPoint: record.value,
      mapInspectorAlternatives: preserveOverlap
        ? get().mapInspectorAlternatives
        : alternatives,
      mapInspectorCandidateCount: preserveOverlap
        ? get().mapInspectorCandidateCount
        : Math.max(candidateCount, alternatives.length + 1),
      mapInspectedArchivedId: preserveOverlap
        ? get().mapInspectedArchivedId
        : archivedId,
      mapError: null,
    });
    return true;
  }

  return {
    ...initialMapData(),

    loadMapSnapshotAction: async () => {
      const context = activeContext();
      if (context === null) return;
      const isReload = get().mapLoaded;
      set({ mapLoading: true, mapError: null });
      const result = await loadMapSnapshot(
        context.projectId,
        context.datasetId,
        dbInstance,
        get().actingUserId,
      );
      if (!isCurrent(context)) return;
      if (!result.ok) {
        // Failure is visible and the panel exits its loading
        // state (§6.4). A not-found answer (revoked/missing)
        // clears the held drawing (m2); any other failure
        // keeps the previous snapshot drawn.
        const error = result.errors.join("; ");
        if (isNotFound(context, result.errors)) {
          clearHeldMap(error);
        } else {
          set({ mapLoading: false, mapError: error });
        }
        return;
      }
      set({
        mapSnapshot: result.value.snapshot,
        mapContext: result.value.context,
        mapLoaded: true,
        mapLoading: false,
        mapError: null,
        mapStale: null,
        mapSearchMessage: null,
        // Explicit reload keeps the user's lens (D-91); the
        // inspector clears because its record may have moved.
        ...(isReload ? inspectorCleared() : {}),
      });
    },

    checkMapFreshnessAction: async () => {
      const context = activeContext();
      const snapshot = get().mapSnapshot;
      if (context === null || snapshot === null) return;
      const result = await checkMapSnapshotFreshness(
        context.projectId,
        context.datasetId,
        snapshot,
        dbInstance,
        get().actingUserId,
      );
      if (!isCurrent(context)) return;
      // The held snapshot may have been replaced by a reload
      // while the check ran — its verdict describes the old
      // image, so it is dropped rather than announced.
      if (get().mapSnapshot !== snapshot) return;
      if (!result.ok) {
        const error = result.errors.join("; ");
        if (isNotFound(context, result.errors)) {
          clearHeldMap(error);
        } else {
          set({ mapError: error });
        }
        return;
      }
      set({ mapStale: result.value.stale ? result.value : null });
    },

    setMapLayers: (layers) => {
      // Layer toggles redraw from the held snapshot — no data
      // re-read, no view move (§5.3: opening the archived
      // layer never shifts the extent silently).
      set({ mapLayers: { ...get().mapLayers, ...layers } });
    },

    setMapView: (view) => {
      try {
        assertValidView(view);
      } catch {
        // Invalid view parameters keep the previous view (§4.3).
        return;
      }
      set({ mapView: view });
    },

    fitMapView: (size) => {
      const snapshot = get().mapSnapshot;
      if (snapshot === null) return;
      if (size.width === 0 || size.height === 0) return;
      const assessment = assessMapSnapshot(snapshot, get().mapLayers);
      try {
        const view = fitView(
          assessment.displayedExtent,
          size,
          assessment.units,
        );
        set({ mapView: view });
      } catch (error) {
        // Declared failure, never a render crash (P-07 M1).
        set({
          mapError:
            error instanceof Error ? error.message : "map fit failed",
        });
      }
    },

    searchMapCode: async (code, size) => {
      const context = activeContext();
      const snapshot = get().mapSnapshot;
      if (context === null || snapshot === null) return;
      const wanted = code.trim().toLowerCase();
      if (wanted.length === 0) {
        set({ mapSearchMessage: "Enter a point code to search the map." });
        return;
      }
      const point = snapshot.points.find(
        (candidate) => candidate.code.trim().toLowerCase() === wanted,
      );
      if (point === undefined) {
        set({
          mapSearchMessage: `No point with code "${code.trim()}" in this dataset.`,
        });
        return;
      }
      if (point.status === "archived" && !get().mapLayers.showArchived) {
        set({
          mapSearchMessage: `Point ${point.code} is archived and its layer is off — turn on "Show archived points on map" to jump to it.`,
        });
        return;
      }
      if (!isDrawablePoint(point)) {
        set({
          mapSearchMessage: `Point ${point.code} has non-finite stored coordinates and cannot be drawn (counted as undrawable).`,
        });
        return;
      }
      // Jump: center the point, zoom to the declared framing
      // (keeping an already-closer scale), then select/inspect
      // through the same path as a click.
      if (size.width > 0 && size.height > 0) {
        const units = mapUnitsForCrs(snapshot.crs);
        const assessment = assessMapSnapshot(snapshot, get().mapLayers);
        const limits = scaleLimits(
          assessment.displayedExtent,
          size,
          units,
        );
        const framingScale =
          Math.min(size.width, size.height) /
          (2 * SEARCH_HALF_EXTENT[units]);
        const currentScale = get().mapView?.scale ?? 0;
        const scale = Math.min(
          Math.max(currentScale, framingScale, limits.minScale),
          limits.maxScale,
        );
        const view: MapViewState = {
          centerEasting: point.easting,
          centerNorthing: point.northing,
          scale,
        };
        set({ mapView: view, mapSearchMessage: null });
      } else {
        set({ mapSearchMessage: null });
      }
      await get().inspectMapPoint(point.id, [], 1);
    },

    inspectMapPoint: async (pointId, alternatives, candidateCount) => {
      const context = activeContext();
      const snapshot = get().mapSnapshot;
      if (context === null || snapshot === null) return;
      const point = snapshot.points.find(
        (candidate) => candidate.id === pointId,
      );
      if (point === undefined) {
        set({
          mapError: "that point is not in the loaded map snapshot",
        });
        return;
      }
      // Overlap context (P-07 M3): an explicit alternatives list
      // is a fresh hit/search declaration. Omitting it while
      // inspecting a listed alternative keeps a way back to the
      // previously inspected point and preserves the honest
      // total, instead of silently dropping the winner.
      let nextAlternatives: MapPoint[];
      let nextCandidateCount: number;
      if (alternatives !== undefined) {
        nextAlternatives = alternatives;
        nextCandidateCount = candidateCount ?? alternatives.length + 1;
      } else if (
        get().mapInspectorAlternatives.some(
          (alternative) => alternative.id === pointId,
        ) &&
        get().mapInspectorPoint !== null
      ) {
        const previousId = get().mapInspectorPoint?.id;
        const previous = snapshot.points.find(
          (candidate) => candidate.id === previousId,
        );
        nextAlternatives = [
          ...(previous !== undefined && previous.id !== pointId
            ? [previous]
            : []),
          ...get().mapInspectorAlternatives.filter(
            (alternative) => alternative.id !== pointId,
          ),
        ];
        nextCandidateCount = Math.max(
          get().mapInspectorCandidateCount,
          nextAlternatives.length + 1,
        );
      } else {
        nextAlternatives = [];
        nextCandidateCount = 1;
      }
      if (point.status === "archived") {
        // Panel-local inspection (D-83 route): the shared
        // selection clears so table and card agree, and
        // selectPoint's archived refusal (FR-12) is untouched.
        await get().selectPoint(null);
        if (!isCurrent(context)) return;
        await loadInspectorRecord(
          context,
          pointId,
          nextAlternatives,
          pointId,
          nextCandidateCount,
        );
        return;
      }
      // Active: the shared selection is the one selection
      // (D-83) — table highlight and observations follow.
      await get().selectPoint(pointId);
      if (!isCurrent(context)) return;
      if (get().selectedPointId !== pointId) {
        // selectPoint refused (its error is already visible in
        // the workspace); the card does not pretend otherwise.
        return;
      }
      await loadInspectorRecord(
        context,
        pointId,
        nextAlternatives,
        null,
        nextCandidateCount,
      );
    },

    syncMapInspectorToSelection: async () => {
      const context = activeContext();
      if (context === null) return;
      const selectedId = get().selectedPointId;
      if (selectedId === null) {
        // A panel-local archived inspection owns the card while
        // the shared selection stays cleared (inspecting it is
        // what cleared the selection). Any other card clears
        // with the selection.
        if (
          get().mapInspectedArchivedId === null &&
          get().mapInspectorPoint !== null
        ) {
          set(inspectorCleared());
        }
        return;
      }
      if (
        get().mapInspectedArchivedId === null &&
        get().mapInspectorPoint?.id === selectedId
      ) {
        return;
      }
      // Shared-selection change retires an archived inspection
      // immediately (P-07 M2) — card and ring follow the table
      // even if the record read then fails with a declared
      // error.
      if (get().mapInspectedArchivedId !== null) {
        set(inspectorCleared());
      }
      await loadInspectorRecord(context, selectedId, [], null, 1);
    },

    clearMapSelection: async () => {
      set(inspectorCleared());
      await get().selectPoint(null);
    },

    clearMap: () => {
      resetMapState();
    },
  };
}
