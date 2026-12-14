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

const PALETTE = {
  background: "#0a0a0a",
  grid: "#262626",
  gridLabel: "#737373",
  active: "#38bdf8",
  archived: "#a3a3a3",
  label: "#d4d4d4",
  selected: "#fbbf24",
  scaleBar: "#d4d4d4",
  north: "#d4d4d4",
} as const;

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
}

/** Draw one scene onto a 2D context at CSS-pixel coordinates. */
function drawScene(
  ctx: CanvasRenderingContext2D,
  scene: MapScene,
  size: MapPanelSize,
): void {
  ctx.fillStyle = PALETTE.background;
  ctx.fillRect(0, 0, size.width, size.height);
  ctx.font = "11px system-ui, sans-serif";
  ctx.textBaseline = "middle";

  for (const command of scene.commands) {
    switch (command.type) {
      case "grid-line": {
        ctx.strokeStyle = PALETTE.grid;
        ctx.lineWidth = 1;
        ctx.beginPath();
        if (command.axis === "easting") {
          ctx.moveTo(command.screen, 0);
          ctx.lineTo(command.screen, size.height);
        } else {
          ctx.moveTo(0, command.screen);
          ctx.lineTo(size.width, command.screen);
        }
        ctx.stroke();
        ctx.fillStyle = PALETTE.gridLabel;
        if (command.axis === "easting") {
          ctx.fillText(command.label, command.screen + 3, size.height - 10);
        } else {
          ctx.fillText(command.label, 4, command.screen - 8);
        }
        break;
      }
      case "points": {
        // One path per batch (§5.2) — never a draw call per point.
        ctx.beginPath();
        for (const point of command.points) {
          if (command.shape === "circle") {
            ctx.moveTo(point.x + command.radiusPx, point.y);
            ctx.arc(point.x, point.y, command.radiusPx, 0, Math.PI * 2);
          } else {
            const r = command.radiusPx;
            ctx.rect(point.x - r, point.y - r, r * 2, r * 2);
          }
        }
        if (command.shape === "circle") {
          ctx.fillStyle = PALETTE.active;
          ctx.fill();
        } else {
          ctx.strokeStyle = PALETTE.archived;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        break;
      }
      case "label": {
        ctx.fillStyle = PALETTE.label;
        // `text` is ellipsis-truncated at the cap (P-07 m7);
        // no fillText max-width condensing.
        ctx.fillText(command.text, command.x + 7, command.y);
        break;
      }
      case "selected": {
        ctx.strokeStyle = PALETTE.selected;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(command.x, command.y, command.radiusPx, 0, Math.PI * 2);
        ctx.stroke();
        break;
      }
      case "scale-bar": {
        const x = 12;
        const y = size.height - 18;
        ctx.strokeStyle = PALETTE.scaleBar;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + command.lengthPx, y);
        ctx.moveTo(x, y - 4);
        ctx.lineTo(x, y + 4);
        ctx.moveTo(x + command.lengthPx, y - 4);
        ctx.lineTo(x + command.lengthPx, y + 4);
        ctx.stroke();
        ctx.fillStyle = PALETTE.scaleBar;
        ctx.fillText(command.label, x, y - 12);
        break;
      }
      case "north-arrow": {
        const x = size.width - 20;
        const y = 24;
        ctx.strokeStyle = PALETTE.north;
        ctx.fillStyle = PALETTE.north;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x, y + 10);
        ctx.lineTo(x, y - 10);
        ctx.moveTo(x - 4, y - 4);
        ctx.lineTo(x, y - 11);
        ctx.lineTo(x + 4, y - 4);
        ctx.stroke();
        ctx.fillText("N", x - 4, y + 20);
        break;
      }
    }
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
    drawScene(ctx, scene, size);
  }, [scene, size]);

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
