/**
 * Map canvas renderer — SURVEM-PS-08 P-04 (§5.2, §6.4, D-80).
 * Executes the P-02 pure scene-command list on one `<canvas>`:
 * grid, batched points (active circles, archived hollow squares),
 * labels, selection ring, scale bar, north arrow. Drawing respects
 * devicePixelRatio and container size, redrawing from the held
 * snapshot — no data re-read, no network (D-79). Gestures: drag
 * pans, wheel/pinch zoom, short click picks; keyboard arrows pan,
 * +/- zoom, F/0 fit, Escape clears (D-82/D-90).
 */

"use client";
import { useEffect, useRef, useState } from "react";
import {
  formatCoordinateReadout,
  panView,
  screenToWorld,
  zoomView,
  type MapScaleLimits,
} from "../lib/map-geometry";
import { drawMapScene } from "./map-draw";
import BasemapControls from "./BasemapControls";
import { useBasemap, type BasemapTileImage } from "./use-basemap";
import { useT } from "../lib/i18n/provider";
import { THEME_EVENT, currentTheme, type Theme } from "../lib/theme";
import type {
  MapPanelSize,
  MapScene,
  MapUnits,
  MapViewState,
  ScreenPoint,
} from "../lib/map-types";

/** Declared click-vs-drag movement threshold (§6.4), CSS px. */
export const MAP_CLICK_THRESHOLD_PX = 4;
/** Declared keyboard pan step (D-90), CSS px. */
const KEYBOARD_PAN_PX = 50;
/** Wheel line height px (P-07 m8): Firefox lines vs Chrome pixels. */
export const WHEEL_LINE_HEIGHT_PX = 16;

export function normalizeWheelDeltaPx(
  deltaY: number,
  deltaMode: number,
  pageHeightPx: number,
): number {
  if (deltaMode === 1) return deltaY * WHEEL_LINE_HEIGHT_PX;
  if (deltaMode === 2) return deltaY * pageHeightPx;
  return deltaY;
}

export interface MapCanvasProps {
  scene: MapScene;
  view: MapViewState;
  size: MapPanelSize;
  limits: MapScaleLimits;
  /** Accessible name describing what the canvas shows. */
  ariaLabel: string;
  /** Announcements + context text (PS-11). Required: dictionary
   * text always, no English fallback leak (P-07 m1/m5). */
  announcements: {
    centre: (coords: string) => string;
    fitted: string;
    cleared: string;
    roleDescription: string;
    contextUnavailable: string;
  };
  /** Axis units for the keyboard centre announcement (m8). */
  units: MapUnits;
  onViewChange: (view: MapViewState) => void;
  onPick: (screen: ScreenPoint) => void;
  onCursor: (world: { easting: number; northing: number } | null) => void;
  onSizeChange: (size: MapPanelSize) => void;
  onFit: () => void;
  onClearSelection: () => void;
  /** Dataset CRS id for the PS-19 basemap (null = undeclared);
   * absent in tests that do not exercise the basemap. */
  basemapCrsId?: string | null;
  /** Dataset identity: an enabled basemap never carries
   * across datasets (D-255). */
  basemapDatasetId?: string | null;
}

/** Draw loaded basemap tiles under the scene (PS-19 D-257):
 * each tile image maps onto its screen quad by affine
 * transform, honouring meridian convergence. */
function drawBasemapTiles(
  ctx: CanvasRenderingContext2D,
  tiles: readonly BasemapTileImage[],
  dpr: number,
): void {
  for (const { placement, image, sourceRect } of tiles) {
    const { topLeft: tl, topRight: tr, bottomLeft: bl } = placement;
    ctx.save();
    // Absolute transform (replaces the scene dpr scale), so
    // dpr is composed in explicitly.
    ctx.setTransform(
      dpr * (tr.x - tl.x), dpr * (tr.y - tl.y),
      dpr * (bl.x - tl.x), dpr * (bl.y - tl.y),
      dpr * tl.x, dpr * tl.y,
    );
    if (sourceRect === undefined) {
      // Slight overlap hides hairline seams between tiles.
      ctx.drawImage(image, -0.002, -0.002, 1.004, 1.004);
    } else {
      // Lower-zoom fallback (review M3): draw only this
      // quad's quadrant of the parent tile, no overlap bleed
      // into neighbouring quadrants.
      const width = image.naturalWidth || 256;
      const height = image.naturalHeight || 256;
      ctx.drawImage(
        image,
        sourceRect.x * width,
        sourceRect.y * height,
        sourceRect.width * width,
        sourceRect.height * height,
        0,
        0,
        1,
        1,
      );
    }
    ctx.restore();
  }
}

interface PointerTrack {
  id: number;
  x: number;
  y: number;
}

export default function MapCanvas(props: MapCanvasProps) {
  const {
    scene,
    view,
    size,
    limits,
    ariaLabel,
    announcements,
    units,
    onViewChange,
    onPick,
    onCursor,
    onSizeChange,
    onFit,
    onClearSelection,
  } = props;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  // Latest props for non-React listeners/gesture handlers.
  const latest = useRef(props);
  latest.current = props;
  const { t } = useT();
  const basemap = useBasemap({
    crsId: props.basemapCrsId ?? null,
    datasetId: props.basemapDatasetId ?? null,
    view,
    size,
  });
  const basemapTiles = basemap.tiles;
  const pointers = useRef<Map<number, PointerTrack>>(new Map());
  const dragStart = useRef<{
    x: number;
    y: number;
    view: MapViewState;
    moved: boolean;
  } | null>(null);
  const pinchStart = useRef<{
    distance: number;
    view: MapViewState;
    center: ScreenPoint;
  } | null>(null);

  // Follow container size (§5.2); jsdom has no ResizeObserver.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (wrap === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect === undefined) return;
      const next = {
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
      const current = latest.current.size;
      if (next.width !== current.width || next.height !== current.height) {
        latest.current.onSizeChange(next);
      }
    });
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  // Draw the scene at device resolution (§5.2). A zero-size
  // panel draws nothing and does not crash (§5.6). A null 2D
  // context is a declared error state (P-07 m8), retried on
  // every scene/size change — never cached silently forever.
  const [contextUnavailable, setContextUnavailable] = useState(false);
  // Batch6: canvas palette follows the theme; redraw on toggle.
  const [theme, setTheme] = useState<Theme>(() => currentTheme());
  useEffect(() => {
    const onTheme = (event: Event) => {
      setTheme((event as CustomEvent<Theme>).detail);
    };
    window.addEventListener(THEME_EVENT, onTheme);
    return () => window.removeEventListener(THEME_EVENT, onTheme);
  }, []);
  // Structured announcement (m2): re-rendered via the current
  // announcements prop, so a locale switch re-translates it.
  const [announcement, setAnnouncement] = useState<
    | { kind: "centre"; coords: string }
    | { kind: "fitted" }
    | { kind: "cleared" }
    | null
  >(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    if (size.width === 0 || size.height === 0) return;
    const dpr =
      typeof window !== "undefined" && window.devicePixelRatio > 0
        ? window.devicePixelRatio
        : 1;
    canvas.width = Math.round(size.width * dpr);
    canvas.height = Math.round(size.height * dpr);
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext("2d");
    } catch {
      ctx = null;
    }
    if (ctx === null) {
      setContextUnavailable(true);
      return;
    }
    setContextUnavailable(false);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawMapScene(
      ctx,
      scene,
      size,
      (underCtx) => {
        drawBasemapTiles(underCtx, basemapTiles, dpr);
        underCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      },
      theme,
    );
  }, [scene, size, basemapTiles, theme]);

  // Wheel zoom around cursor; non-passive (no page scroll).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const anchor = {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      };
      const deltaPx = normalizeWheelDeltaPx(
        event.deltaY,
        event.deltaMode,
        latest.current.size.height,
      );
      const factor = Math.exp(-deltaPx * 0.0015);
      const { view: currentView, size: currentSize, limits: currentLimits } =
        latest.current;
      latest.current.onViewChange(
        zoomView(currentView, currentSize, factor, anchor, currentLimits),
      );
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, []);

  function localPoint(event: React.PointerEvent): ScreenPoint {
    const rect = canvasRef.current?.getBoundingClientRect();
    return {
      x: event.clientX - (rect?.left ?? 0),
      y: event.clientY - (rect?.top ?? 0),
    };
  }

  function onPointerDown(event: React.PointerEvent) {
    // Non-primary mouse buttons never pick/pan (P-07 m8);
    // touch/pen report button 0, so pinch still works.
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const point = localPoint(event);
    pointers.current.set(event.pointerId, {
      id: event.pointerId,
      x: point.x,
      y: point.y,
    });
    try {
      canvasRef.current?.setPointerCapture?.(event.pointerId);
    } catch {
      // Inactive/synthetic pointer (jsdom): capture is a
      // nicety for drags leaving the canvas, never required.
    }
    if (pointers.current.size === 1) {
      dragStart.current = { x: point.x, y: point.y, view, moved: false };
      pinchStart.current = null;
    } else if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinchStart.current = {
        distance: Math.hypot(a.x - b.x, a.y - b.y),
        view,
        center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      };
      dragStart.current = null;
    }
  }

  function onPointerMove(event: React.PointerEvent) {
    const point = localPoint(event);
    onCursor(screenToWorld(view, size, point));
    const track = pointers.current.get(event.pointerId);
    if (track === undefined) return;
    track.x = point.x;
    track.y = point.y;
    if (pointers.current.size === 2 && pinchStart.current !== null) {
      const [a, b] = [...pointers.current.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchStart.current.distance > 0) {
        const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const zoomed = zoomView(
          pinchStart.current.view,
          size,
          distance / pinchStart.current.distance,
          pinchStart.current.center,
          limits,
        );
        onViewChange(
          panView(
            zoomed,
            center.x - pinchStart.current.center.x,
            center.y - pinchStart.current.center.y,
          ),
        );
      }
      return;
    }
    const drag = dragStart.current;
    if (drag === null) return;
    const dx = point.x - drag.x;
    const dy = point.y - drag.y;
    if (Math.hypot(dx, dy) > MAP_CLICK_THRESHOLD_PX) {
      drag.moved = true;
    }
    if (drag.moved) {
      onViewChange(panView(drag.view, dx, dy));
    }
  }

  function endPointer(event: React.PointerEvent, cancelled: boolean) {
    const point = localPoint(event);
    const wasPinching = pointers.current.size >= 2;
    pointers.current.delete(event.pointerId);
    if (pointers.current.size < 2) pinchStart.current = null;
    const drag = dragStart.current;
    if (pointers.current.size === 0) {
      dragStart.current = null;
      // A short click/tap within the declared threshold picks;
      // a drag only ever pans (D-82).
      if (!cancelled && !wasPinching && drag !== null && !drag.moved) {
        onPick(point);
      }
    }
  }

  function announceView(next: MapViewState) {
    const coords = formatCoordinateReadout(next.centerEasting, next.centerNorthing, units);
    setAnnouncement({ kind: "centre", coords });
  }

  function onKeyDown(event: React.KeyboardEvent) {
    const center = { x: size.width / 2, y: size.height / 2 };
    const move = (next: MapViewState) => {
      announceView(next);
      onViewChange(next);
    };
    switch (event.key) {
      case "ArrowLeft":
        event.preventDefault();
        move(panView(view, KEYBOARD_PAN_PX, 0));
        break;
      case "ArrowRight":
        event.preventDefault();
        move(panView(view, -KEYBOARD_PAN_PX, 0));
        break;
      case "ArrowUp":
        event.preventDefault();
        move(panView(view, 0, KEYBOARD_PAN_PX));
        break;
      case "ArrowDown":
        event.preventDefault();
        move(panView(view, 0, -KEYBOARD_PAN_PX));
        break;
      case "+":
      case "=":
        event.preventDefault();
        move(zoomView(view, size, 1.25, center, limits));
        break;
      case "-":
      case "_":
        event.preventDefault();
        move(zoomView(view, size, 0.8, center, limits));
        break;
      case "f":
      case "F":
      case "0":
        event.preventDefault();
        setAnnouncement({ kind: "fitted" });
        onFit();
        break;
      case "Escape":
        event.preventDefault();
        setAnnouncement({ kind: "cleared" });
        onClearSelection();
        break;
      default:
        break;
    }
  }

  return (
    <div ref={wrapRef} className="w-full">
      <BasemapControls basemap={basemap} />
      <div className="relative">
      <canvas
        ref={canvasRef}
        role="application"
        aria-roledescription={announcements.roleDescription}
        aria-label={ariaLabel}
        tabIndex={0}
        className="block w-full touch-none rounded border border-neutral-800 bg-neutral-950 focus:outline-none focus:ring-2 focus:ring-sky-600"
        style={{ height: size.height }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => endPointer(event, false)}
        onPointerCancel={(event) => endPointer(event, true)}
        onPointerLeave={() => onCursor(null)}
        onKeyDown={onKeyDown}
      />
      {basemap.tiles.length > 0 && (
        <p
          aria-label={t("basemap.attributionLabel")}
          dir="ltr"
          className="pointer-events-none absolute bottom-1 start-1 rounded bg-black/60 px-1 text-[10px] text-neutral-200"
        >
          {basemap.attribution}
        </p>
      )}
      </div>
      {contextUnavailable && (
        <p className="mt-1 text-sm text-red-400">
          {announcements.contextUnavailable}
        </p>
      )}
      <p role="note" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement === null
          ? ""
          : announcement.kind === "centre"
            ? announcements.centre(announcement.coords)
            : announcement.kind === "fitted"
              ? announcements.fitted
              : announcements.cleared}
      </p>
    </div>
  );
}
