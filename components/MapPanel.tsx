/**
 * Map panel — SURVEM-PS-08 P-04 (§6.4, D-79–D-92).
 *
 * Lives in the dataset workspace right after the points table
 * (map/table linking stays visually close, §6.1 proposed
 * placement). Context bar (CRS, units, snapshot version,
 * counts) → search by code → layer toggles and fit/zoom
 * buttons → canvas → cursor readout → inspector card. The map
 * plots the dataset's points in their stored coordinates: no
 * basemap, no CRS conversion, no network request from this
 * panel, ever (D-79).
 *
 * Read surface for every member incl. Field (D-85) and for an
 * archived dataset/project (invariant 4) — this panel takes
 * no freeze prop, like Export: archiving freezes changing the
 * data, not looking at it. Role gating is not display-hidden
 * here at all; the data layer is the guard (a non-member's
 * snapshot load fails with exactly the dataset not-found
 * error, AC-07).
 *
 * The snapshot is a declared image (D-91): when the dataset
 * version/CRS in the store moves past the snapshot, freshness
 * is checked and staleness announced with an explicit reload
 * button — the drawing never updates silently. Any failure
 * shows a clear message and the panel exits its loading state
 * (§6.4).
 */

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  formatCoordinateReadout,
  scaleLimits,
  zoomView,
} from "../lib/map-geometry";
import { buildMapPointIndex, hitTestMap } from "../lib/map-index";
import { buildMapScene, selectDisplayedPoints } from "../lib/map-scene";
import type {
  MapPanelSize,
  MapViewState,
  ScreenPoint,
} from "../lib/map-types";
import { selectActiveDataset, useSurvemStore } from "../lib/store";
import MapCanvas from "./MapCanvas";
import MapContextBar from "./MapContextBar";
import MapInspector from "./MapInspector";

/**
 * Declared panel height (D-90 responsive width, fixed height)
 * and the size assumed until the container is measured — in
 * the browser the ResizeObserver corrects it immediately.
 */
const MAP_PANEL_HEIGHT_PX = 420;
const DEFAULT_MAP_SIZE: MapPanelSize = {
  width: 800,
  height: MAP_PANEL_HEIGHT_PX,
};

export default function MapPanel() {
  const activeProjectId = useSurvemStore((s) => s.activeProjectId);
  const activeDatasetId = useSurvemStore((s) => s.activeDatasetId);
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const dataset = useSurvemStore((s) => selectActiveDataset(s));
  const selectedPointId = useSurvemStore((s) => s.selectedPointId);
  const mapSnapshot = useSurvemStore((s) => s.mapSnapshot);
  const mapContext = useSurvemStore((s) => s.mapContext);
  const mapLoaded = useSurvemStore((s) => s.mapLoaded);
  const mapLoading = useSurvemStore((s) => s.mapLoading);
  const mapError = useSurvemStore((s) => s.mapError);
  const mapView = useSurvemStore((s) => s.mapView);
  const mapLayers = useSurvemStore((s) => s.mapLayers);
  const mapStale = useSurvemStore((s) => s.mapStale);
  const mapSearchMessage = useSurvemStore((s) => s.mapSearchMessage);
  const mapInspectorPoint = useSurvemStore((s) => s.mapInspectorPoint);
  const mapInspectorAlternatives = useSurvemStore(
    (s) => s.mapInspectorAlternatives,
  );
  const mapInspectorCandidateCount = useSurvemStore(
    (s) => s.mapInspectorCandidateCount,
  );
  const mapInspectedArchivedId = useSurvemStore(
    (s) => s.mapInspectedArchivedId,
  );
  const loadMapSnapshotAction = useSurvemStore(
    (s) => s.loadMapSnapshotAction,
  );
  const checkMapFreshnessAction = useSurvemStore(
    (s) => s.checkMapFreshnessAction,
  );
  const setMapLayers = useSurvemStore((s) => s.setMapLayers);
  const setMapView = useSurvemStore((s) => s.setMapView);
  const fitMapView = useSurvemStore((s) => s.fitMapView);
  const searchMapCode = useSurvemStore((s) => s.searchMapCode);
  const inspectMapPoint = useSurvemStore((s) => s.inspectMapPoint);
  const syncMapInspectorToSelection = useSurvemStore(
    (s) => s.syncMapInspectorToSelection,
  );
  const clearMapSelection = useSurvemStore((s) => s.clearMapSelection);

  const [size, setSize] = useState<MapPanelSize>(DEFAULT_MAP_SIZE);
  const measureRef = useRef<HTMLDivElement | null>(null);
  const [searchText, setSearchText] = useState("");
  const [cursor, setCursor] = useState<{
    easting: number;
    northing: number;
  } | null>(null);

  // Load the snapshot for the active dataset (and reload the
  // gate when the acting user changes — membership is judged
  // per load, AC-07).
  useEffect(() => {
    if (activeProjectId === null || activeDatasetId === null) return;
    void loadMapSnapshotAction();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProjectId, activeDatasetId, actingUserId]);

  // Fit once the snapshot and real pixels exist (D-87: reload
  // and dataset switch return to fit-extent).
  useEffect(() => {
    if (mapSnapshot !== null && mapView === null && size.width > 0) {
      fitMapView(size);
    }
  }, [mapSnapshot, mapView, size, fitMapView]);

  // Staleness watch (D-91): the store's dataset record moving
  // past the snapshot (version or declared CRS) triggers the
  // data-layer freshness check; the announcement + explicit
  // reload follow from its verdict.
  const datasetVersion = dataset?.version ?? null;
  const datasetCrsId = dataset?.crs?.id ?? null;
  useEffect(() => {
    if (mapSnapshot === null || datasetVersion === null) return;
    if (
      datasetVersion !== mapSnapshot.datasetVersion ||
      datasetCrsId !== (mapSnapshot.crs?.id ?? null)
    ) {
      void checkMapFreshnessAction();
    }
  }, [
    mapSnapshot,
    datasetVersion,
    datasetCrsId,
    checkMapFreshnessAction,
  ]);

  // Freshness on return (P-07 m3): data changed in another
  // tab/workspace while this panel sat idle is checked when
  // the window regains focus or the tab becomes visible —
  // staleness is not limited to same-workspace edits. The
  // check only announces; reload stays explicit (D-91).
  useEffect(() => {
    if (mapSnapshot === null) return;
    const check = () => void checkMapFreshnessAction();
    const onVisibility = () => {
      if (document.visibilityState === "visible") check();
    };
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [mapSnapshot, checkMapFreshnessAction]);

  // Panel width follows its container even while the canvas is
  // unmounted at zero width, so a hidden panel recovers when
  // real pixels return (§5.6). jsdom has no ResizeObserver —
  // the declared default size stands there.
  useEffect(() => {
    const wrap = measureRef.current;
    if (wrap === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect === undefined) return;
      const width = Math.round(rect.width);
      setSize((current) =>
        current.width === width
          ? current
          : { width, height: MAP_PANEL_HEIGHT_PX },
      );
    });
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  // Table → map sync (D-83): a selection made in the table
  // mirrors into the inspector card.
  useEffect(() => {
    void syncMapInspectorToSelection();
  }, [selectedPointId, syncMapInspectorToSelection]);

  // Scene building never crashes the panel (P-07 M1): a named
  // pure-layer failure becomes a declared error state with the
  // controls still available.
  const sceneResult = useMemo(() => {
    if (mapSnapshot === null || mapView === null) {
      return { scene: null, error: null as string | null };
    }
    try {
      return {
        scene: buildMapScene({
          snapshot: mapSnapshot,
          view: mapView,
          layers: mapLayers,
          size,
          selectedPointId: mapInspectedArchivedId ?? selectedPointId,
        }),
        error: null as string | null,
      };
    } catch (error) {
      return {
        scene: null,
        error:
          error instanceof Error
            ? error.message
            : "map scene could not be built",
      };
    }
  }, [
    mapSnapshot,
    mapView,
    mapLayers,
    size,
    selectedPointId,
    mapInspectedArchivedId,
  ]);
  const scene = sceneResult.scene;

  const hitIndex = useMemo(() => {
    if (mapSnapshot === null) return null;
    return buildMapPointIndex(
      selectDisplayedPoints(mapSnapshot.points, mapLayers),
    );
  }, [mapSnapshot, mapLayers]);

  const limits = useMemo(() => {
    if (scene === null || size.width === 0 || size.height === 0) {
      return null;
    }
    try {
      return scaleLimits(
        scene.assessment.displayedExtent,
        size,
        scene.assessment.units,
      );
    } catch {
      return null;
    }
  }, [scene, size]);

  function onPick(screen: ScreenPoint) {
    if (hitIndex === null || mapView === null) return;
    const hit = hitTestMap(hitIndex, mapView, size, screen);
    if (hit === null) {
      void clearMapSelection();
      return;
    }
    void inspectMapPoint(hit.point.id, hit.alternatives, hit.candidateCount);
  }

  function zoomBy(factor: number) {
    if (mapView === null || limits === null) return;
    const center = { x: size.width / 2, y: size.height / 2 };
    setMapView(zoomView(mapView, size, factor, center, limits));
  }

  const assessment = scene?.assessment ?? mapContext?.assessment ?? null;
  const counts = scene?.counts ?? null;

  return (
    <section aria-label="Map">
      <h2 className="text-xl font-semibold">Map</h2>
      <p className="mt-1 text-sm text-neutral-400">
        Points plotted in their stored coordinates — no basemap, no
        CRS conversion.
      </p>

      {mapLoading && (
        <p role="status" className="mt-2 text-sm text-neutral-300">
          Loading map snapshot…
        </p>
      )}
      {mapError !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {mapError}{" "}
          <button
            type="button"
            className="rounded bg-red-900 px-2 py-0.5 text-xs text-white"
            onClick={() => void loadMapSnapshotAction()}
          >
            Retry loading map snapshot
          </button>
        </p>
      )}

      {mapContext !== null && assessment !== null && (
        <MapContextBar
          context={mapContext}
          assessment={assessment}
          counts={counts}
          showArchived={mapLayers.showArchived}
          showLabels={mapLayers.showLabels}
        />
      )}
      {sceneResult.error !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          Map cannot be drawn: {sceneResult.error}. Search, layers
          and fit remain available.
        </p>
      )}

      {mapStale !== null && (
        <p role="status" className="mt-2 text-sm text-amber-300">
          The data changed since this snapshot (dataset v
          {mapStale.snapshotVersion} → v{mapStale.currentVersion},{" "}
          {mapStale.snapshotPointCount} → {mapStale.currentPointCount}{" "}
          points). The drawing still shows the snapshot. A version
          move can also come from observations, not only points.{" "}
          <button
            type="button"
            className="rounded bg-amber-700 px-2 py-0.5 text-xs text-white"
            onClick={() => void loadMapSnapshotAction()}
          >
            Reload map snapshot
          </button>
        </p>
      )}

      <form
        className="mt-3 flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void searchMapCode(searchText, size);
        }}
      >
        <label className="text-sm">
          <span className="mb-1 block text-neutral-400">
            Search map by point code
          </span>
          <input
            className="rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
          />
        </label>
        <button
          type="submit"
          className="rounded bg-sky-600 px-3 py-1 text-sm text-white disabled:opacity-50"
          disabled={!mapLoaded}
        >
          Jump to point
        </button>
      </form>
      {mapSearchMessage !== null && (
        <p role="status" className="mt-1 text-sm text-amber-300">
          {mapSearchMessage}
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={mapLayers.showArchived}
            onChange={(event) =>
              setMapLayers({ showArchived: event.target.checked })
            }
          />
          Show archived points on map
        </label>
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={mapLayers.showLabels}
            onChange={(event) =>
              setMapLayers({ showLabels: event.target.checked })
            }
          />
          Show point labels on map
        </label>
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={mapLayers.showGrid}
            onChange={(event) =>
              setMapLayers({ showGrid: event.target.checked })
            }
          />
          Show coordinate grid on map
        </label>
        <button
          type="button"
          className="rounded bg-neutral-800 px-2 py-1 text-sm disabled:opacity-50"
          disabled={mapSnapshot === null}
          onClick={() => fitMapView(size)}
        >
          Fit map to extent
        </button>
        <button
          type="button"
          className="rounded bg-neutral-800 px-2 py-1 text-sm disabled:opacity-50"
          disabled={mapView === null}
          onClick={() => zoomBy(1.25)}
        >
          Zoom map in
        </button>
        <button
          type="button"
          className="rounded bg-neutral-800 px-2 py-1 text-sm disabled:opacity-50"
          disabled={mapView === null}
          onClick={() => zoomBy(0.8)}
        >
          Zoom map out
        </button>
      </div>

      <div ref={measureRef} className="mt-3">
        {scene !== null && mapView !== null && limits !== null ? (
          <MapCanvas
            scene={scene}
            view={mapView}
            size={size}
            limits={limits}
            ariaLabel={`Map of ${counts?.inFrameActive ?? 0} active points in view (${counts?.displayedActive ?? 0} in layer)${
              mapLayers.showArchived
                ? ` and ${counts?.inFrameArchived ?? 0} archived points in view (${counts?.displayedArchived ?? 0} in layer)`
                : ""
            } in stored coordinates. Drag to pan, scroll or pinch to zoom, click a point to inspect it. Keyboard: arrow keys pan, plus and minus zoom, F fits, Escape clears the selection.`}
            units={scene.assessment.units}
            onViewChange={setMapView}
            onPick={onPick}
            onCursor={setCursor}
            onSizeChange={(next: MapPanelSize) =>
              setSize({ width: next.width, height: MAP_PANEL_HEIGHT_PX })
            }
            onFit={() => fitMapView(size)}
            onClearSelection={() => void clearMapSelection()}
          />
        ) : (
          <p className="text-sm text-neutral-400">
            {sceneResult.error !== null
              ? "Map drawing unavailable — see the error above."
              : size.width === 0
                ? "Map panel has no width — drawing resumes when it is visible."
                : mapLoaded
                  ? "Preparing map view…"
                  : "Map snapshot not loaded yet."}
          </p>
        )}
      </div>

      <p className="mt-1 text-sm text-neutral-400" aria-live="off">
        {cursor !== null && assessment !== null
          ? `Cursor: ${formatCoordinateReadout(cursor.easting, cursor.northing, assessment.units)}`
          : "Cursor: —"}
      </p>

      {mapInspectorPoint !== null && (
        <MapInspector
          point={mapInspectorPoint}
          alternatives={mapInspectorAlternatives}
          candidateCount={mapInspectorCandidateCount}
          archivedInspection={mapInspectedArchivedId !== null}
          onInspectAlternative={(pointId) =>
            // No alternatives argument: the store derives the
            // way back to the current point (P-07 M3).
            void inspectMapPoint(pointId)
          }
          onClose={() => void clearMapSelection()}
        />
      )}
    </section>
  );
}
