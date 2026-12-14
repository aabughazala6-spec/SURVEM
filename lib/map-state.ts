/**
 * Map store state — SURVEM-PS-08 P-04 (§6.4).
 *
 * Split out of `lib/map-store.ts` by the 500-line rule (the
 * export-state pattern): the state shape and initial data live
 * here; the actions live in `lib/map-store.ts`. The store slice
 * re-exports these, so `lib/store.ts` imports from one place.
 *
 * Everything here is transient session state (D-87): the loaded
 * snapshot image, the view lens, the layers, the staleness
 * announcement and the inspector card. Nothing is persisted —
 * dataset/project switch clears it all (`clearMap`), reload
 * returns to fit-extent. The map never writes data (FR-09):
 * selection lands in the shared `selectedPointId` (D-83) and
 * the inspector reads the full record via `getPoint` (§4.2).
 */

import type {
  LoadedMapSnapshot,
  MapSnapshotContext,
  MapSnapshotFreshness,
} from "./map-data";
import {
  DEFAULT_MAP_LAYERS,
  type MapLayers,
  type MapPanelSize,
  type MapPoint,
  type MapSnapshot,
  type MapViewState,
} from "./map-types";
import type { SurveyPoint } from "./types";

export interface MapStateData {
  /** The loaded snapshot image (§4.1), or null before load. */
  mapSnapshot: MapSnapshot | null;
  /** §4.1 context of the loaded snapshot, or null before load. */
  mapContext: MapSnapshotContext | null;
  /** True once a snapshot load has completed for this dataset. */
  mapLoaded: boolean;
  /** True while a snapshot load / freshness check is in flight. */
  mapLoading: boolean;
  /** Last map failure (named data-layer error), or null. */
  mapError: string | null;
  /**
   * View lens (center + scale, §4.3), or null until the panel
   * has real pixels and fits the extent. Transient (D-87).
   */
  mapView: MapViewState | null;
  /** Declared layers (D-81); toggling never re-reads data. */
  mapLayers: MapLayers;
  /**
   * Staleness announcement (D-91): non-null only when the data
   * moved since the snapshot — the drawing stays as-is until
   * the user explicitly reloads; never a silent live update.
   */
  mapStale: MapSnapshotFreshness | null;
  /**
   * Explicit search answer (§5.6): not-found / archived-hidden /
   * undrawable messages. Null when the last search jumped or no
   * search ran — a failed search is never silent.
   */
  mapSearchMessage: string | null;
  /**
   * Full record shown in the inspector card (§4.2), read via
   * `getPoint` on selection. For an active point this mirrors
   * the shared `selectedPointId`; for an archived point it is
   * the panel-local inspection (see `mapInspectedArchivedId`).
   */
  mapInspectorPoint: SurveyPoint | null;
  /**
   * Coincident alternatives from the last hit-test (§5.6):
   * other displayed points within the capture radius, declared
   * in the inspector instead of silently resolved.
   */
  mapInspectorAlternatives: MapPoint[];
  /**
   * Total displayed points within the pick radius that produced
   * the inspector card, including the inspected point (P-07 M3).
   * The alternatives list is capped; this count is not, so the
   * card can declare "showing 20 of 29 others" honestly.
   * 0 when no card, 1 when the card came from search/table.
   */
  mapInspectorCandidateCount: number;
  /**
   * Panel-local archived inspection (D-83 route chosen in
   * P-04): `selectPoint` rejects archived points (PS-02 FR-12)
   * and that behavior is unchanged — inspecting an archived
   * point from the map shows its full inspector card here
   * without entering the shared selection, and clears the
   * shared selection so table and card never disagree about
   * which point is being inspected.
   */
  mapInspectedArchivedId: string | null;
}

export interface MapStateActions {
  /**
   * Load (or explicitly reload) the active dataset's snapshot
   * (D-91). First load leaves the view null for the panel to
   * fit; an explicit reload keeps the user's lens and clears
   * the staleness announcement, search answer and inspector
   * (the inspected record may have moved or vanished).
   */
  loadMapSnapshotAction: () => Promise<void>;
  /**
   * Check whether the held snapshot went stale (D-91): sets or
   * clears the announcement; never reloads or redraws silently.
   */
  checkMapFreshnessAction: () => Promise<void>;
  /** Toggle declared layers (FR-04 — no data re-read). */
  setMapLayers: (layers: Partial<MapLayers>) => void;
  /**
   * Replace the view lens (pan/zoom from the panel, computed
   * by the pure geometry). An invalid view is ignored and the
   * previous view stays (§4.3 — never draw a corrupt view).
   */
  setMapView: (view: MapViewState) => void;
  /** Fit the displayed extent at the given panel size (§5.2). */
  fitMapView: (size: MapPanelSize) => void;
  /**
   * Search by point code (D-83): case-insensitive match in the
   * held snapshot; found → jump (center + declared zoom) and
   * select/inspect; archived with its layer off, undrawable,
   * or absent → explicit message, view and selection unmoved.
   */
  searchMapCode: (code: string, size: MapPanelSize) => Promise<void>;
  /**
   * Inspect a point from the map (click hit or search): an
   * active point enters the shared `selectedPointId` (D-83 —
   * table and observations follow); an archived point is
   * inspected panel-locally (see `mapInspectedArchivedId`).
   * The full record is read via `getPoint` (§4.2).
   * `alternatives`/`candidateCount` carry a hit-test's overlap
   * declaration (M3); omitting `alternatives` while inspecting
   * a listed alternative derives the way back to the previous
   * inspected point and preserves the total count.
   */
  inspectMapPoint: (
    pointId: string,
    alternatives?: MapPoint[],
    candidateCount?: number,
  ) => Promise<void>;
  /**
   * Load the inspector card for the shared selection when it
   * changed outside the map (table click, D-83 sync): mirrors
   * `selectedPointId` into the card, or clears the card when
   * the selection cleared. A shared-selection change retires a
   * panel-local archived inspection (P-07 M2) so card, ring
   * and table never name different points; the archived card
   * survives only while the shared selection stays cleared.
   */
  syncMapInspectorToSelection: () => Promise<void>;
  /**
   * Clear the inspector card and the shared selection (click
   * on empty space, §5.6 — not an error).
   */
  clearMapSelection: () => Promise<void>;
  /** Clear all transient map state (dataset/project switch). */
  clearMap: () => void;
}

export type MapState = MapStateData & MapStateActions;

export function initialMapData(): MapStateData {
  return {
    mapSnapshot: null,
    mapContext: null,
    mapLoaded: false,
    mapLoading: false,
    mapError: null,
    mapView: null,
    mapLayers: { ...DEFAULT_MAP_LAYERS },
    mapStale: null,
    mapSearchMessage: null,
    mapInspectorPoint: null,
    mapInspectorAlternatives: [],
    mapInspectorCandidateCount: 0,
    mapInspectedArchivedId: null,
  };
}

/** Re-exported for the panel: what a load returns (§4.1). */
export type { LoadedMapSnapshot };
