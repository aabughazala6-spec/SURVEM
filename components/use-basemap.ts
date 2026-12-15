/**
 * Basemap state + tile loading — SURVEM-PS-19 (D-251–D-268).
 *
 * Application layer over the pure lib/basemap.ts mathematics.
 * Ground rules enforced here:
 * - Default OFF every session and every dataset switch
 *   (D-255): `enabled` is derived from state keyed by
 *   datasetId (review B1) — a render for a different dataset
 *   derives OFF immediately, in the same commit, so no tile
 *   for the new job can be requested before an effect runs.
 *   Only the privacy acknowledgement and the chosen layer
 *   persist (device-local, D-265).
 * - First enable requires the privacy disclosure confirm
 *   (FR-02); zero tile requests happen before it (FR-01).
 *   The disclosure stays reachable from the UI afterwards
 *   and the acknowledgement can be withdrawn (review M1).
 * - Absent NEXT_PUBLIC_ESRI_API_KEY = named unavailable,
 *   never a keyless request (D-254/P-02). The key is
 *   declared non-secret, referrer-restricted configuration.
 * - Egypt 1907 blocked by name (D-260); undeclared CRS
 *   unavailable. Tile/network failure = declared error and
 *   the PS-08 grid keeps drawing (D-262). A tile that 404s
 *   (no imagery at that zoom, review M3) falls back to its
 *   parent tile at a lower zoom, cropped to the quadrant;
 *   a hung tile times out into the same path (review M4).
 * - Online only (D-258): images live in a capped in-memory
 *   cache (D-263); SURVEM writes nothing to the
 *   service-worker cache or any persistent store. Honest
 *   limit (review m4): the browser HTTP cache may hold tile
 *   responses per Esri's headers — declared in the UI text.
 */
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BASEMAP_FALLBACK_MIN_ZOOM,
  BASEMAP_LAYERS,
  BASEMAP_LAYER_IDS,
  BASEMAP_MAX_ZOOM,
  BASEMAP_TILE_CACHE_MAX,
  BASEMAP_TILE_TIMEOUT_MS,
  basemapApiKey,
  basemapEligibility,
  basemapTileUrl,
  basemapTilesForView,
  type BasemapLayerId,
  type BasemapTilePlacement,
} from "../lib/basemap";
import type { MapPanelSize, MapViewState } from "../lib/map-types";

const ACK_KEY = "survem.basemap.privacyAck";
const LAYER_KEY = "survem.basemap.layer";

export type BasemapStatus =
  | "off"
  | "confirming"
  | "unavailable-no-key"
  | "blocked-egypt-1907"
  | "crs-undeclared"
  | "loading"
  | "ready"
  | "partial-error"
  | "error";

/** Source crop (fractions of the image) for a lower-zoom
 * fallback tile drawn into a higher-zoom quad (review M3). */
export interface BasemapSourceRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BasemapTileImage {
  placement: BasemapTilePlacement;
  image: HTMLImageElement;
  sourceRect?: BasemapSourceRect;
}

export interface UseBasemap {
  status: BasemapStatus;
  enabled: boolean;
  layer: BasemapLayerId;
  attribution: string;
  /** Loaded tiles to draw under the scene (empty unless on). */
  tiles: BasemapTileImage[];
  /** Bumps when a tile image arrives; redraw trigger. */
  tilesVersion: number;
  /** Current tile zoom, null while off/unavailable. */
  zoom: number | null;
  /** Declared zoom limit reached (D-257, review M3). */
  atMaxZoom: boolean;
  /** Privacy acknowledgement on this device (review M1). */
  privacyAcked: boolean;
  setLayer: (layer: BasemapLayerId) => void;
  requestToggle: (on: boolean) => void;
  confirmPrivacy: () => void;
  cancelPrivacy: () => void;
  revokePrivacy: () => void;
  retry: () => void;
}

interface CachedTile {
  image: HTMLImageElement;
  sourceRect?: BasemapSourceRect;
}

function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private mode etc.: preference simply does not persist.
  }
}

function removeStored(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Private mode etc.: nothing persisted to remove.
  }
}

export function useBasemap(input: {
  crsId: string | null;
  datasetId: string | null;
  view: MapViewState;
  size: MapPanelSize;
}): UseBasemap {
  const { crsId, datasetId, view, size } = input;
  // B1: enable/confirm state is keyed by the dataset it was
  // granted for; derivation below turns a dataset switch OFF
  // during render, before any effect or tile request.
  const [enabledFor, setEnabledFor] = useState<{
    datasetId: string | null;
  } | null>(null);
  const [confirmingFor, setConfirmingFor] = useState<{
    datasetId: string | null;
  } | null>(null);
  const [privacyAcked, setPrivacyAcked] = useState(false);
  const [layer, setLayerState] = useState<BasemapLayerId>("imagery");
  const [tilesVersion, setTilesVersion] = useState(0);
  const [failedKeys, setFailedKeys] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const cache = useRef(new Map<string, CachedTile | "loading">());
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  const enabled = enabledFor !== null && enabledFor.datasetId === datasetId;
  const confirming =
    confirmingFor !== null && confirmingFor.datasetId === datasetId;

  // Device-local preferences load once (ack is also read at
  // toggle time so a fresh confirm is honoured immediately).
  useEffect(() => {
    const stored = readStored(LAYER_KEY);
    if (
      stored !== null &&
      (BASEMAP_LAYER_IDS as readonly string[]).includes(stored)
    ) {
      setLayerState(stored as BasemapLayerId);
    }
    setPrivacyAcked(readStored(ACK_KEY) === "1");
  }, []);

  // Clear hung-tile timers on unmount (review M4).
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending) clearTimeout(timer);
      pending.clear();
    };
  }, []);

  const apiKey = basemapApiKey(process.env.NEXT_PUBLIC_ESRI_API_KEY);
  // Memoised (review m3): a fresh eligibility object every
  // render would recompute placements on unrelated renders.
  const eligibility = useMemo(() => basemapEligibility(crsId), [crsId]);

  const viewTiles = useMemo((): {
    zoom: number;
    tiles: BasemapTilePlacement[];
  } | null => {
    if (!enabled || apiKey === null || !eligibility.ok) return null;
    if (size.width === 0 || size.height === 0) return null;
    try {
      return basemapTilesForView(layer, eligibility.crsId, view, size);
    } catch {
      // View off the earth etc.: declared error, grid
      // fallback (D-262) — never a crashed panel.
      return null;
    }
  }, [enabled, apiKey, eligibility, layer, view, size]);
  const placements = viewTiles?.tiles ?? null;
  const zoom = viewTiles?.zoom ?? null;

  const transformFailed =
    enabled && apiKey !== null && eligibility.ok && placements === null &&
    size.width > 0 && size.height > 0;

  // Prune failures for tiles no longer in view (review m6):
  // a stale failure must not keep the panel in error state
  // after panning away from the failed tile.
  useEffect(() => {
    if (placements === null) return;
    setFailedKeys((prev) => {
      if (prev.size === 0) return prev;
      const current = new Set(placements.map((p) => p.key));
      const next = new Set([...prev].filter((key) => current.has(key)));
      return next.size === prev.size ? prev : next;
    });
  }, [placements]);

  // Load missing tile images (only while enabled — FR-01).
  useEffect(() => {
    if (placements === null || apiKey === null) return;

    const storeLoaded = (
      placement: BasemapTilePlacement,
      z: number,
      x: number,
      y: number,
      image: HTMLImageElement,
    ) => {
      const drop = placement.z - z;
      const scale = 2 ** drop;
      const sourceRect: BasemapSourceRect | undefined =
        drop === 0
          ? undefined
          : {
              x: (placement.x % scale) / scale,
              y: (placement.y % scale) / scale,
              width: 1 / scale,
              height: 1 / scale,
            };
      cache.current.set(placement.key, { image, sourceRect });
      // Keep the ancestor under its own key too, so sibling
      // quadrants reuse it instead of re-requesting.
      if (drop > 0) {
        const ancestorKey = `${layer}/${z}/${y}/${x}`;
        if (!cache.current.has(ancestorKey)) {
          cache.current.set(ancestorKey, { image });
        }
      }
      // Cap memory (D-263): evict oldest insertions, never
      // the tile that just arrived.
      while (cache.current.size > BASEMAP_TILE_CACHE_MAX) {
        const oldest = cache.current.keys().next().value;
        if (oldest === undefined || oldest === placement.key) break;
        cache.current.delete(oldest);
      }
      setTilesVersion((v) => v + 1);
    };

    const loadTile = (
      placement: BasemapTilePlacement,
      z: number,
      x: number,
      y: number,
    ) => {
      const fail = () => {
        // Lower-zoom fallback (review M3): no imagery at
        // this zoom (404) or a hung request (M4) — draw the
        // parent tile cropped to this quadrant instead of a
        // hole, down to the declared floor.
        if (z > BASEMAP_FALLBACK_MIN_ZOOM) {
          const parentZ = z - 1;
          const parentX = Math.floor(x / 2);
          const parentY = Math.floor(y / 2);
          const parentKey = `${layer}/${parentZ}/${parentY}/${parentX}`;
          const cachedParent = cache.current.get(parentKey);
          if (cachedParent !== undefined && cachedParent !== "loading") {
            storeLoaded(placement, parentZ, parentX, parentY,
              cachedParent.image);
            return;
          }
          loadTile(placement, parentZ, parentX, parentY);
          return;
        }
        cache.current.delete(placement.key);
        setFailedKeys((prev) => new Set(prev).add(placement.key));
      };
      let settled = false;
      const image = new Image();
      const timer = setTimeout(() => {
        timers.current.delete(timer);
        if (settled) return;
        settled = true;
        // Stop the hung request where the platform allows;
        // a late onload is ignored via `settled` either way.
        image.onload = null;
        image.onerror = null;
        fail();
      }, BASEMAP_TILE_TIMEOUT_MS);
      timers.current.add(timer);
      image.onload = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        timers.current.delete(timer);
        storeLoaded(placement, z, x, y, image);
      };
      image.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        timers.current.delete(timer);
        fail();
      };
      image.src = basemapTileUrl(layer, z, x, y, apiKey);
    };

    for (const placement of placements) {
      if (cache.current.has(placement.key)) continue;
      if (failedKeys.has(placement.key)) continue;
      cache.current.set(placement.key, "loading");
      loadTile(placement, placement.z, placement.x, placement.y);
    }
    // tilesVersion in deps: retry() bumps it after clearing
    // hung "loading" entries so they are re-requested (M4).
  }, [placements, apiKey, layer, failedKeys, tilesVersion]);

  const tiles = useMemo((): BasemapTileImage[] => {
    if (placements === null) return [];
    const loaded: BasemapTileImage[] = [];
    for (const placement of placements) {
      const entry = cache.current.get(placement.key);
      if (entry !== undefined && entry !== "loading") {
        loaded.push({
          placement,
          image: entry.image,
          sourceRect: entry.sourceRect,
        });
      }
    }
    return loaded;
    // tilesVersion is the arrival signal for the ref cache.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placements, tilesVersion]);

  const failedCount =
    placements === null
      ? 0
      : placements.filter((p) => failedKeys.has(p.key)).length;
  // Partial failure is its own declared state (review m6):
  // some tiles over the grid beats an all-or-nothing error.
  const status: BasemapStatus = confirming
    ? "confirming"
    : !enabled
      ? "off"
      : !eligibility.ok
        ? eligibility.reason === "egypt-1907-blocked"
          ? "blocked-egypt-1907"
          : "crs-undeclared"
        : apiKey === null
          ? "unavailable-no-key"
          : transformFailed
            ? "error"
            : placements !== null && failedCount > 0 && tiles.length > 0
              ? "partial-error"
              : placements !== null &&
                  failedCount >= placements.length &&
                  placements.length > 0
                ? "error"
                : placements !== null && tiles.length < placements.length
                  ? "loading"
                  : "ready";

  const setLayer = useCallback((next: BasemapLayerId) => {
    setLayerState(next);
    writeStored(LAYER_KEY, next);
  }, []);

  const requestToggle = useCallback(
    (on: boolean) => {
      if (!on) {
        setEnabledFor(null);
        setConfirmingFor(null);
        return;
      }
      if (readStored(ACK_KEY) === "1") {
        setPrivacyAcked(true);
        setEnabledFor({ datasetId });
      } else {
        setConfirmingFor({ datasetId });
      }
    },
    [datasetId],
  );

  const confirmPrivacy = useCallback(() => {
    writeStored(ACK_KEY, "1");
    setPrivacyAcked(true);
    setConfirmingFor(null);
    setEnabledFor({ datasetId });
  }, [datasetId]);

  const cancelPrivacy = useCallback(() => setConfirmingFor(null), []);

  // Withdraw the acknowledgement (review M1): basemap turns
  // off and the next enable shows the disclosure again.
  const revokePrivacy = useCallback(() => {
    removeStored(ACK_KEY);
    setPrivacyAcked(false);
    setEnabledFor(null);
    setConfirmingFor(null);
  }, []);

  const retry = useCallback(() => {
    // Clear hung "loading" entries too (review M4), not just
    // recorded failures, or retry can never re-request them.
    for (const [key, entry] of cache.current) {
      if (entry === "loading") cache.current.delete(key);
    }
    setFailedKeys(new Set());
    setTilesVersion((v) => v + 1);
  }, []);

  return {
    status,
    enabled,
    layer,
    attribution: BASEMAP_LAYERS[layer].attribution,
    tiles,
    tilesVersion,
    zoom,
    atMaxZoom: zoom !== null && zoom >= BASEMAP_MAX_ZOOM,
    privacyAcked,
    setLayer,
    requestToggle,
    confirmPrivacy,
    cancelPrivacy,
    revokePrivacy,
    retry,
  };
}
