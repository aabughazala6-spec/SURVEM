/**
 * Map geometry — SURVEM-PS-08 P-02 (§5.2/§5.5, D-79–D-92).
 *
 * Pure transforms and view math: no Dexie, no DOM, no React. The
 * transform is declared and exact (§5.2):
 *   screenX = (easting  − centerEasting)  × scale + width/2
 *   screenY = height/2 − (northing − centerNorthing) × scale
 * One scale for both axes (1:1), north up by the screen sign flip
 * only — no rotation, no projection, no CRS conversion (D-79).
 * The inverse uses the same two formulas, so cursor readout and
 * hit-testing read back exactly what was drawn (AC-01).
 *
 * Numeric constants the spec proposed or left open are declared
 * here, in one place, so P-04/P-06 measure against named values:
 * fit margin 5% (§5.2), unit margin at zero extent (§5.6), grid
 * spacing target 80–160px (§5.5), hit radius 10px (§5.4), zoom
 * limits (D-82). Invalid views/sizes are named `MapError`s (§4.3).
 */
import {
  MapError,
  isDrawablePoint,
  type MapExtent,
  type MapPanelSize,
  type MapPoint,
  type MapUnits,
  type MapViewState,
  type ScreenPoint,
} from "./map-types";

/** Fit margin: 5% of the extent span on each side (§5.2). */
export const FIT_MARGIN_RATIO = 0.05;
/** Margin around a zero-extent (single/coincident) fit (§5.6). */
export const UNIT_MARGIN = 1;
/**
 * Declared default half-extent for an empty Dataset (§5.6): the
 * panel opens on a grid around the origin instead of a black
 * screen. PS-08 interpretation — the spec requires a declared
 * default extent without naming its size.
 */
export const DEFAULT_EMPTY_HALF_EXTENT: Record<MapUnits, number> = {
  metres: 100,
  degrees: 1,
  unknown: 100,
};
/**
 * Maximum zoom (D-82): 1px = 1mm on projected metres; the degree
 * equivalent (1px ≈ 1.1mm of latitude) for geographic. Beyond
 * this a coordinate readout stops being meaningful.
 */
export const MAX_SCALE: Record<MapUnits, number> = {
  metres: 1000,
  degrees: 100_000_000,
  unknown: 1000,
};
/** Zoom-out limit: 8× wider than the fit extent (D-82). */
export const MIN_ZOOM_OUT_FACTOR = 8;
/** Hit-test capture radius in CSS pixels (§5.4 proposal). */
export const HIT_RADIUS_PX = 10;

// ---------------------------------------------------------------------------
// Validation — §4.3 named errors, never a corrupt view drawn
// ---------------------------------------------------------------------------

export function assertValidView(view: MapViewState): void {
  if (
    !Number.isFinite(view.centerEasting) ||
    !Number.isFinite(view.centerNorthing) ||
    !Number.isFinite(view.scale) ||
    view.scale <= 0
  ) {
    throw new MapError(
      "invalid-view",
      "map view needs finite center coordinates and a positive finite scale",
    );
  }
}

/**
 * Panel size must be finite and non-negative. Zero is valid input
 * (hidden panel — no draw, no crash, §5.6); negative or
 * non-finite is a named error.
 */
export function assertValidSize(size: MapPanelSize): void {
  if (
    !Number.isFinite(size.width) ||
    !Number.isFinite(size.height) ||
    size.width < 0 ||
    size.height < 0
  ) {
    throw new MapError(
      "invalid-size",
      "map panel size needs finite non-negative width and height",
    );
  }
}

// ---------------------------------------------------------------------------
// Deterministic ordering — AC-02 (codepoint, never localeCompare)
// ---------------------------------------------------------------------------

/**
 * Deterministic point order: code, then id, by codepoint. Locale
 * collation would make scene order machine-dependent (PS-07 §5.5
 * precedent), so it is never used here.
 */
export function compareMapPoints(a: MapPoint, b: MapPoint): number {
  if (a.code < b.code) return -1;
  if (a.code > b.code) return 1;
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

// ---------------------------------------------------------------------------
// World ↔ screen transforms — §5.2, exact inverses
// ---------------------------------------------------------------------------

export function worldToScreen(
  view: MapViewState,
  size: MapPanelSize,
  easting: number,
  northing: number,
): ScreenPoint {
  return {
    x: (easting - view.centerEasting) * view.scale + size.width / 2,
    y: size.height / 2 - (northing - view.centerNorthing) * view.scale,
  };
}

export function screenToWorld(
  view: MapViewState,
  size: MapPanelSize,
  screen: ScreenPoint,
): { easting: number; northing: number } {
  return {
    easting: view.centerEasting + (screen.x - size.width / 2) / view.scale,
    northing: view.centerNorthing - (screen.y - size.height / 2) / view.scale,
  };
}

// ---------------------------------------------------------------------------
// Extent and fit — §5.2/§5.6
// ---------------------------------------------------------------------------

/** Extent of drawable points only; null when none are drawable. */
export function extentOfPoints(
  points: readonly MapPoint[],
): MapExtent | null {
  let extent: MapExtent | null = null;
  for (const point of points) {
    if (!isDrawablePoint(point)) continue;
    if (extent === null) {
      extent = {
        minEasting: point.easting,
        maxEasting: point.easting,
        minNorthing: point.northing,
        maxNorthing: point.northing,
      };
    } else {
      if (point.easting < extent.minEasting) extent.minEasting = point.easting;
      if (point.easting > extent.maxEasting) extent.maxEasting = point.easting;
      if (point.northing < extent.minNorthing) {
        extent.minNorthing = point.northing;
      }
      if (point.northing > extent.maxNorthing) {
        extent.maxNorthing = point.northing;
      }
    }
  }
  return extent;
}

/**
 * Fit view for an extent (§5.2): extent plus 5% margin per side,
 * scale is the smaller of the width/height scales so every point
 * enters. Zero extent (single point / all coincident) gets the
 * declared unit margin (§5.6); a one-axis-zero extent (a straight
 * vertical/horizontal line of points) pads that axis by 5% of the
 * other span so the line stays centered without a unit margin
 * swamping a small geographic span. Null extent fits the declared
 * default empty extent. Fit scale is clamped to the maximum zoom
 * so a microscopic extent cannot open past meaningful readout.
 * Zero panel size is a named error here — fit needs real pixels;
 * the scene builder handles the hidden panel separately (§5.6).
 *
 * Extreme finite coordinates (P-07 M1): centre and scale are
 * computed from halved endpoints, so a single point at 1e308
 * (centre `(min+max)/2` overflowed to Infinity) and points at
 * ±1e308 (span overflowed, scale collapsed to 0) both fit to a
 * finite declared view instead of hanging or crashing the
 * panel. The extent itself is never clipped — the fit is the
 * honest fit, computed without overflow.
 */
export function fitView(
  extent: MapExtent | null,
  size: MapPanelSize,
  units: MapUnits,
): MapViewState {
  assertValidSize(size);
  if (size.width === 0 || size.height === 0) {
    throw new MapError(
      "invalid-size",
      "fit needs a panel with non-zero width and height",
    );
  }
  const half = DEFAULT_EMPTY_HALF_EXTENT[units];
  const box: MapExtent = extent ?? {
    minEasting: -half,
    maxEasting: half,
    minNorthing: -half,
    maxNorthing: half,
  };
  if (
    !Number.isFinite(box.minEasting) ||
    !Number.isFinite(box.maxEasting) ||
    !Number.isFinite(box.minNorthing) ||
    !Number.isFinite(box.maxNorthing) ||
    box.maxEasting < box.minEasting ||
    box.maxNorthing < box.minNorthing
  ) {
    throw new MapError(
      "invalid-view",
      "fit extent needs finite ordered bounds",
    );
  }
  // Halved endpoints: centre and half-span stay finite for every
  // finite extent, including ±1e308 (M1).
  const centerEasting = box.minEasting / 2 + box.maxEasting / 2;
  const centerNorthing = box.minNorthing / 2 + box.maxNorthing / 2;
  const halfSpanE = box.maxEasting / 2 - box.minEasting / 2;
  const halfSpanN = box.maxNorthing / 2 - box.minNorthing / 2;
  // Scale for one axis. With span > 0 the padded denominator is
  // span × 1.1 = halfSpan × 2.2; with a zero span padded by 5%
  // of the other span it is otherHalfSpan × 0.2; with both zero
  // the unit margin makes the denominator 2. Dividing the pixel
  // size first keeps every intermediate finite.
  const axisScale = (
    dimension: number,
    halfSpan: number,
    otherHalfSpan: number,
  ): number => {
    if (halfSpan > 0) return dimension / 2.2 / halfSpan;
    if (otherHalfSpan > 0) return dimension / 0.2 / otherHalfSpan;
    return dimension / (2 * UNIT_MARGIN);
  };
  const rawScale = Math.min(
    axisScale(size.width, halfSpanE, halfSpanN),
    axisScale(size.height, halfSpanN, halfSpanE),
    MAX_SCALE[units],
  );
  // A subnormal panel dimension against a maximal extent could
  // underflow the scale to 0; the declared floor keeps the view
  // valid (a stop, not a corrupt view).
  const scale = rawScale > 0 && Number.isFinite(rawScale)
    ? rawScale
    : Number.MIN_VALUE;
  return { centerEasting, centerNorthing, scale };
}

// ---------------------------------------------------------------------------
// Pan and zoom — D-82 declared limits
// ---------------------------------------------------------------------------

/**
 * Pan by a screen drag delta: content follows the pointer, so
 * dragging right/down moves the center left/up in Dataset
 * coordinates. Dragging never edits a point (D-82) — it moves
 * the lens only.
 */
export function panView(
  view: MapViewState,
  dxPx: number,
  dyPx: number,
): MapViewState {
  assertValidView(view);
  if (!Number.isFinite(dxPx) || !Number.isFinite(dyPx)) {
    throw new MapError("invalid-view", "pan delta must be finite pixels");
  }
  const next: MapViewState = {
    centerEasting: view.centerEasting - dxPx / view.scale,
    centerNorthing: view.centerNorthing + dyPx / view.scale,
    scale: view.scale,
  };
  // Overflow at extreme magnitude is a stop, not a corrupt
  // view (P-07 M1): the previous lens stays.
  return Number.isFinite(next.centerEasting) &&
    Number.isFinite(next.centerNorthing)
    ? next
    : view;
}

export interface MapScaleLimits {
  minScale: number;
  maxScale: number;
}

/**
 * Declared zoom limits (D-82): maximum per units, minimum 8×
 * wider than the fit extent so the user cannot zoom out into
 * losing the data; the fit button always returns (§5.6).
 */
export function scaleLimits(
  extent: MapExtent | null,
  size: MapPanelSize,
  units: MapUnits,
): MapScaleLimits {
  const fit = fitView(extent, size, units);
  return {
    minScale: fit.scale / MIN_ZOOM_OUT_FACTOR,
    maxScale: MAX_SCALE[units],
  };
}

/**
 * Zoom by `factor` around a screen anchor (cursor/pinch center):
 * the Dataset coordinate under the anchor stays under it. Scale
 * clamps to the declared limits — hitting a limit is a stop, not
 * an error (§5.6); a non-positive or non-finite factor is a named
 * error.
 *
 * Direction honesty (P-07 m5): zooming never moves the scale
 * opposite the requested direction. When the current scale is
 * already outside the limits (panel resized, layer toggled, so
 * the fit-derived minimum moved), a zoom-out that would clamp
 * *up* to the new minimum instead stops at the current scale —
 * and symmetrically for zoom-in past the maximum.
 */
export function zoomView(
  view: MapViewState,
  size: MapPanelSize,
  factor: number,
  anchor: ScreenPoint,
  limits: MapScaleLimits,
): MapViewState {
  assertValidView(view);
  assertValidSize(size);
  if (!Number.isFinite(factor) || factor <= 0) {
    throw new MapError("invalid-zoom", "zoom factor must be finite and positive");
  }
  const requested = view.scale * factor;
  let scale: number;
  if (factor > 1) {
    scale = Math.max(view.scale, Math.min(requested, limits.maxScale));
  } else if (factor < 1) {
    scale = Math.min(view.scale, Math.max(requested, limits.minScale));
  } else {
    scale = view.scale;
  }
  if (!Number.isFinite(scale) || scale <= 0) scale = view.scale;
  const anchorWorld = screenToWorld(view, size, anchor);
  const next: MapViewState = {
    centerEasting: anchorWorld.easting - (anchor.x - size.width / 2) / scale,
    centerNorthing: anchorWorld.northing + (anchor.y - size.height / 2) / scale,
    scale,
  };
  // Overflow at extreme magnitude is a stop (P-07 M1).
  return Number.isFinite(next.centerEasting) &&
    Number.isFinite(next.centerNorthing)
    ? next
    : view;
}

// ---------------------------------------------------------------------------
// Cursor readout — §5.5, D-29 display rounding
// ---------------------------------------------------------------------------

function formatFixed(value: number, decimals: number): string {
  const text = value.toFixed(decimals);
  return Number(text) === 0 ? text.replace("-", "") : text;
}

/**
 * Cursor coordinate readout in Dataset units, axes named (§5.5):
 * metres/unknown at D-29 coordinate rounding (3 decimals),
 * degrees at 6 decimals (≈0.1 m of latitude — a display
 * precision, not an accuracy claim). A readout is a display
 * value, never a stored one.
 */
export function formatCoordinateReadout(
  easting: number,
  northing: number,
  units: MapUnits,
): string {
  if (units === "degrees") {
    return `Lon ${formatFixed(easting, 6)} · Lat ${formatFixed(northing, 6)}`;
  }
  return `E ${formatFixed(easting, 3)} · N ${formatFixed(northing, 3)}`;
}
