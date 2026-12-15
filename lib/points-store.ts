/**
 * Points & Observations store slice — SURVEM-PS-02 P-05 (§6.4, §7).
 *
 * The points slice lives here instead of lib/store.ts so neither file
 * exceeds the 500-line Baseline rule (store.ts was already 407 lines).
 * It is merged into the SURVEM store by createSurvemStore: the slice
 * creator receives the full store's set/get, so the actions below read
 * the active project/dataset and the acting user from the same state
 * the PS-01 actions use — there is no second store and no second
 * source of truth for "which dataset is active".
 *
 * Rules (spec §6.4, FR-02, FR-12, AC-04):
 *
 * - `points` is the active dataset's current page only (100 rows/page,
 *   FR-02). Pages are loaded from the data layer with limit/offset, so
 *   a 50k-point dataset never renders 50k rows at once.
 * - `selectedPointId` is the shared table/map selection. It is NOT
 *   persisted (only activeProjectId/activeDatasetId are, PS-01) — a
 *   fresh store starts with no selection, and `restore()` reloads the
 *   points but leaves the selection empty (AC-04: no residue after
 *   reload). Switching datasets clears the selection and loads the new
 *   dataset's points.
 * - `observations` is the active dataset's first page, or the selected
 *   point's observations when `observationsPointId` is set — the UI
 *   switches the scope when the selection changes.
 * - Failures are visible, never silent (PS-01 P-04 pattern): a failed
 *   load/write sets `error` and leaves the previous list and selection
 *   untouched. A point of another dataset, or an archived point, cannot
 *   be selected (FR-12).
 * - Every mutation reloads the current page and refreshes the dataset
 *   list, so the dataset version shown in the UI reflects the +1 the
 *   data layer applied in the same transaction (D-03/D-12).
 * - The store enforces no roles itself (P-06's job): it passes the
 *   acting user explicitly and surfaces data-layer errors inline.
 */

import type { StoreApi } from "zustand";
import type { SurvemDb } from "./db";
import {
  archiveObservation as archiveObservationData,
  createObservation as createObservationData,
  listObservations as listObservationsData,
  listObservationsByPoint as listObservationsByPointData,
  unarchiveObservation as unarchiveObservationData,
  type CreateObservationInput,
} from "./observations";
import {
  archivePoint as archivePointData,
  unarchivePoint as unarchivePointData,
} from "./points-status";
import {
  createPoint as createPointData,
  getPoint as getPointData,
  listPoints as listPointsData,
  updatePoint as updatePointData,
  type CreatePointInput,
  type PointUpdate,
} from "./points";
import {
  DEFAULT_POINTS_QUERY,
  isPointsQueryActive,
  queryPointsPage,
  type PointsQuery,
} from "./points-query";
import type { SurvemState } from "./store";
import type { Observation, SurveyPoint } from "./types";

/** One page of points in the workspace table (FR-02: 100 rows/page). */
export const POINTS_PAGE_SIZE = 100;

/** Records requested per page load: the page plus one probe record, so a next page is detected exactly. */
const PAGE_PROBE = POINTS_PAGE_SIZE + 1;

export interface PointsStateData {
  /** Current page of the active dataset's points, creation order. */
  points: SurveyPoint[];
  /** The selected point (shared table/map selection) — never persisted. */
  selectedPointId: string | null;
  /** Current page index, 0-based. */
  pointsPage: number;
  /** True when a next page exists (the probe record was returned). */
  hasMorePoints: boolean;
  /** True when the table shows archived points too (active only by default). */
  pointsIncludeArchived: boolean;
  /** First page of observations for the current scope (dataset or point). */
  observations: Observation[];
  /** Point the observations list is scoped to, or null for the whole dataset. */
  observationsPointId: string | null;
  /** True when more than the first page of observations exists. */
  hasMoreObservations: boolean;
  /** Batch6 search/sort view state (default = creation paging). */
  pointsQuery: PointsQuery;
  /** Matching total while search/sort is active, else null. */
  pointsTotal: number | null;
}

export interface PointsStateActions {
  /** Load one page of the active dataset's points (page 0 = first page). */
  loadPoints: (page?: number, includeArchived?: boolean) => Promise<void>;
  /** Select a point of the active dataset, or clear the selection with null. */
  selectPoint: (pointId: string | null) => Promise<void>;
  /** Clear points, selection and observations (dataset/project switch, reset). */
  clearPoints: () => void;
  /** Toggle the archived-points filter and reload page 0. */
  setShowArchivedPoints: (show: boolean) => Promise<void>;
  /** Batch6: set search/sort and reload page 0. */
  setPointsQuery: (query: Partial<PointsQuery>) => Promise<void>;
  /**
   * Create a point in the active dataset. The `crs` is taken from the
   * active dataset (D-06: it must equal the dataset's CRS) — the
   * caller never supplies it. Fails with a clear error when the
   * dataset has no declared CRS (FR-09).
   */
  createPoint: (input: Omit<CreatePointInput, "crs">) => Promise<void>;
  /** Edit a point of the active dataset (FR-03). */
  updatePoint: (pointId: string, update: PointUpdate) => Promise<void>;
  /** Archive / unarchive a point of the active dataset (§4.5). */
  archivePoint: (pointId: string) => Promise<void>;
  unarchivePoint: (pointId: string) => Promise<void>;
  /** Load observations: the point's when given, the dataset's when null. */
  loadObservations: (pointId?: string | null) => Promise<void>;
  /** Create an observation in the active dataset (D-05: no edit exists). */
  createObservation: (input: CreateObservationInput) => Promise<void>;
  /** Archive / unarchive an observation of the active dataset (§4.5). */
  archiveObservation: (observationId: string) => Promise<void>;
  unarchiveObservation: (observationId: string) => Promise<void>;
}

export type PointsState = PointsStateData & PointsStateActions;

export function initialPointsData(): PointsStateData {
  return {
    points: [],
    selectedPointId: null,
    pointsPage: 0,
    hasMorePoints: false,
    pointsIncludeArchived: false,
    observations: [],
    observationsPointId: null,
    hasMoreObservations: false,
    pointsQuery: { ...DEFAULT_POINTS_QUERY },
    pointsTotal: null,
  };
}

/**
 * Build the points/observations slice bound to one Dexie instance.
 * `set`/`get` are the full SURVEM store's — the slice reads the active
 * project/dataset and the acting user from them, and calls the store's
 * own `refreshDatasets` after mutations.
 */
export function createPointsState(
  dbInstance: SurvemDb,
  set: StoreApi<SurvemState>["setState"],
  get: StoreApi<SurvemState>["getState"],
): PointsState {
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

  function noActiveDatasetError(): string {
    return "no active dataset — select a dataset before working with points";
  }

  /**
   * Retire a converted readout that no longer describes the
   * selection/data (PS-09 §6.4, P-08 m1): selection change
   * clears it, and updating/archiving/unarchiving the readout
   * point clears it. Other mutations move the dataset
   * version, which the CRS panel marks stale by version.
   */
  function clearStaleReadout(pointId?: string): void {
    const readout = get().crsReadout;
    if (readout !== null && (pointId === undefined || readout.pointId === pointId)) {
      set({ crsReadout: null });
    }
  }

  /** Reload the current page and refresh the dataset list (version +1). */
  async function reloadAfterMutation(): Promise<void> {
    await get().loadPoints(get().pointsPage);
    await get().refreshDatasets();
  }

  return {
    ...initialPointsData(),

    loadPoints: async (page, includeArchived) => {
      const context = activeContext();
      if (context === null) {
        set({ error: noActiveDatasetError() });
        return;
      }
      const nextPage = page ?? get().pointsPage;
      const archived = includeArchived ?? get().pointsIncludeArchived;
      set({ loading: true, error: null });
      // Batch6: search/sort scans the dataset once and pages the
      // filtered order; the default view keeps O(page) paging.
      if (isPointsQueryActive(get().pointsQuery)) {
        const queried = await queryPointsPage(
          context.projectId,
          context.datasetId,
          get().pointsQuery,
          {
            limit: PAGE_PROBE,
            offset: nextPage * POINTS_PAGE_SIZE,
            includeArchived: archived,
          },
          dbInstance,
          get().actingUserId,
        );
        if (!queried.ok) {
          set({ loading: false, error: queried.errors.join("; ") });
          return;
        }
        const hasMoreQ = queried.value.points.length > POINTS_PAGE_SIZE;
        set({
          points: hasMoreQ
            ? queried.value.points.slice(0, POINTS_PAGE_SIZE)
            : queried.value.points,
          pointsPage: nextPage,
          hasMorePoints: hasMoreQ,
          pointsIncludeArchived: archived,
          pointsTotal: queried.value.total,
          loading: false,
          error: null,
        });
        return;
      }
      const result = await listPointsData(
        context.projectId,
        context.datasetId,
        {
          limit: PAGE_PROBE,
          offset: nextPage * POINTS_PAGE_SIZE,
          includeArchived: archived,
        },
        dbInstance,
        get().actingUserId,
      );
      if (!result.ok) {
        // The previous page stays visible: only loading/error change.
        set({ loading: false, error: result.errors.join("; ") });
        return;
      }
      const hasMore = result.value.length > POINTS_PAGE_SIZE;
      set({
        points: hasMore
          ? result.value.slice(0, POINTS_PAGE_SIZE)
          : result.value,
        pointsPage: nextPage,
        hasMorePoints: hasMore,
        pointsIncludeArchived: archived,
        pointsTotal: null,
        loading: false,
        error: null,
      });
    },

    selectPoint: async (pointId) => {
      if (pointId === null) {
        clearStaleReadout();
        set({ selectedPointId: null, error: null });
        return;
      }
      const context = activeContext();
      if (context === null) {
        set({ error: noActiveDatasetError() });
        return;
      }
      set({ loading: true, error: null });
      const point = await getPointData(
        context.projectId,
        context.datasetId,
        pointId,
        dbInstance,
        get().actingUserId,
      );
      if (!point.ok) {
        // A point of another dataset fails exactly like a missing one
        // (AC-03); the previous selection is untouched.
        set({ loading: false, error: point.errors.join("; ") });
        return;
      }
      if (point.value.status === "archived") {
        // An archived point cannot be selected (FR-12).
        set({
          loading: false,
          error: `point ${point.value.code} is archived — unarchive it before selecting it`,
        });
        return;
      }
      if (get().crsReadout?.pointId !== pointId) clearStaleReadout();
      set({ selectedPointId: pointId, loading: false, error: null });
    },

    clearPoints: () => {
      set({ ...initialPointsData() });
    },

    setShowArchivedPoints: async (show) => {
      set({ pointsIncludeArchived: show });
      await get().loadPoints(0, show);
    },

    setPointsQuery: async (query) => {
      set({ pointsQuery: { ...get().pointsQuery, ...query } });
      await get().loadPoints(0);
    },

    createPoint: async (input) => {
      const context = activeContext();
      if (context === null) {
        set({ error: noActiveDatasetError() });
        return;
      }
      const dataset =
        get().datasets.find((d) => d.id === context.datasetId) ?? null;
      if (dataset === null) {
        set({ error: noActiveDatasetError() });
        return;
      }
      if (dataset.crs === undefined) {
        set({
          error: `dataset ${dataset.name} has no declared CRS — declare it before adding points (FR-09)`,
        });
        return;
      }
      set({ loading: true, error: null });
      const result = await createPointData(
        context.projectId,
        context.datasetId,
        { ...input, crs: dataset.crs.id },
        dbInstance,
        get().actingUserId,
      );
      if (!result.ok) {
        set({ loading: false, error: result.errors.join("; ") });
        return;
      }
      await reloadAfterMutation();
    },

    updatePoint: async (pointId, update) => {
      const context = activeContext();
      if (context === null) {
        set({ error: noActiveDatasetError() });
        return;
      }
      set({ loading: true, error: null });
      const result = await updatePointData(
        context.projectId,
        context.datasetId,
        pointId,
        update,
        dbInstance,
        get().actingUserId,
      );
      if (!result.ok) {
        set({ loading: false, error: result.errors.join("; ") });
        return;
      }
      clearStaleReadout(pointId);
      await reloadAfterMutation();
    },

    archivePoint: async (pointId) => {
      const context = activeContext();
      if (context === null) {
        set({ error: noActiveDatasetError() });
        return;
      }
      set({ loading: true, error: null });
      const result = await archivePointData(
        context.projectId,
        context.datasetId,
        pointId,
        dbInstance,
        get().actingUserId,
      );
      if (!result.ok) {
        set({ loading: false, error: result.errors.join("; ") });
        return;
      }
      // An archived point leaves the active list — it cannot stay
      // selected (FR-12), and its readout retires with it (m1).
      clearStaleReadout(pointId);
      if (get().selectedPointId === pointId) {
        set({ selectedPointId: null });
      }
      await reloadAfterMutation();
    },

    unarchivePoint: async (pointId) => {
      const context = activeContext();
      if (context === null) {
        set({ error: noActiveDatasetError() });
        return;
      }
      set({ loading: true, error: null });
      const result = await unarchivePointData(
        context.projectId,
        context.datasetId,
        pointId,
        dbInstance,
        get().actingUserId,
      );
      if (!result.ok) {
        set({ loading: false, error: result.errors.join("; ") });
        return;
      }
      clearStaleReadout(pointId);
      await reloadAfterMutation();
    },

    loadObservations: async (pointId) => {
      const context = activeContext();
      if (context === null) {
        set({ error: noActiveDatasetError() });
        return;
      }
      const scopePointId = pointId ?? null;
      set({ loading: true, error: null });
      const result =
        scopePointId === null
          ? await listObservationsData(
              context.projectId,
              context.datasetId,
              { limit: PAGE_PROBE, offset: 0 },
              dbInstance,
              get().actingUserId,
            )
          : await listObservationsByPointData(
              context.projectId,
              context.datasetId,
              scopePointId,
              { limit: PAGE_PROBE, offset: 0 },
              dbInstance,
              get().actingUserId,
            );
      if (!result.ok) {
        // The previous list stays visible: only loading/error change.
        set({ loading: false, error: result.errors.join("; ") });
        return;
      }
      const hasMore = result.value.length > POINTS_PAGE_SIZE;
      set({
        observations: hasMore
          ? result.value.slice(0, POINTS_PAGE_SIZE)
          : result.value,
        observationsPointId: scopePointId,
        hasMoreObservations: hasMore,
        loading: false,
        error: null,
      });
    },

    createObservation: async (input) => {
      const context = activeContext();
      if (context === null) {
        set({ error: noActiveDatasetError() });
        return;
      }
      set({ loading: true, error: null });
      const result = await createObservationData(
        context.projectId,
        context.datasetId,
        input,
        dbInstance,
        get().actingUserId,
      );
      if (!result.ok) {
        set({ loading: false, error: result.errors.join("; ") });
        return;
      }
      await get().loadObservations(get().observationsPointId);
      await get().refreshDatasets();
    },

    archiveObservation: async (observationId) => {
      const context = activeContext();
      if (context === null) {
        set({ error: noActiveDatasetError() });
        return;
      }
      set({ loading: true, error: null });
      const result = await archiveObservationData(
        context.projectId,
        context.datasetId,
        observationId,
        dbInstance,
        get().actingUserId,
      );
      if (!result.ok) {
        set({ loading: false, error: result.errors.join("; ") });
        return;
      }
      await get().loadObservations(get().observationsPointId);
      await get().refreshDatasets();
    },

    unarchiveObservation: async (observationId) => {
      const context = activeContext();
      if (context === null) {
        set({ error: noActiveDatasetError() });
        return;
      }
      set({ loading: true, error: null });
      const result = await unarchiveObservationData(
        context.projectId,
        context.datasetId,
        observationId,
        dbInstance,
        get().actingUserId,
      );
      if (!result.ok) {
        set({ loading: false, error: result.errors.join("; ") });
        return;
      }
      await get().loadObservations(get().observationsPointId);
      await get().refreshDatasets();
    },
  };
}
