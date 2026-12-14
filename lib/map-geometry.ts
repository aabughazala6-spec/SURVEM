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
  type GridLineCommand,
  type MapExtent,
  type MapPanelSize,
  type MapPoint,
  type MapUnits,
  type MapViewState,
  type ScaleBarCommand,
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
/** Grid spacing target (§5.5: 80–160px; geometric mean ≈ 113). */
export const GRID_TARGET_PX = 113;
/** Scale bar never exceeds this pixel length (§5.5). */
export const SCALE_BAR_MAX_PX = 160;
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
  const spanE = box.maxEasting - box.minEasting;
  const spanN = box.maxNorthing - box.minNorthing;
  const padE =
    spanE > 0 ? spanE * FIT_MARGIN_RATIO : spanN > 0 ? spanN * FIT_MARGIN_RATIO : UNIT_MARGIN;
  const padN =
    spanN > 0 ? spanN * FIT_MARGIN_RATIO : spanE > 0 ? spanE * FIT_MARGIN_RATIO : UNIT_MARGIN;
  const scale = Math.min(
    size.width / (spanE + 2 * padE),
    size.height / (spanN + 2 * padN),
    MAX_SCALE[units],
  );
  return {
    centerEasting: (box.minEasting + box.maxEasting) / 2,
    centerNorthing: (box.minNorthing + box.maxNorthing) / 2,
    scale,
  };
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
  return {
    centerEasting: view.centerEasting - dxPx / view.scale,
    centerNorthing: view.centerNorthing + dyPx / view.scale,
    scale: view.scale,
  };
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
  const scale = Math.min(
    Math.max(view.scale * factor, limits.minScale),
    limits.maxScale,
  );
  const anchorWorld = screenToWorld(view, size, anchor);
  return {
    centerEasting: anchorWorld.easting - (anchor.x - size.width / 2) / scale,
    centerNorthing: anchorWorld.northing + (anchor.y - size.height / 2) / scale,
    scale,
  };
}

// ---------------------------------------------------------------------------
// 1-2-5 grid and scale bar — §5.5
// ---------------------------------------------------------------------------

/**
 * Rounded grid step from the 1-2-5 × 10^k series whose screen
 * spacing is closest (multiplicatively) to the 113px target.
 * The series' largest ratio is 2.5 (2→5), so spacing lands in
 * roughly 71–179px — the §5.5 80–160px band is a target the
 * series cannot guarantee at every scale, and this choice is the
 * declared interpretation.
 */
export function gridStepForScale(scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new MapError("invalid-view", "grid step needs a positive finite scale");
  }
  const targetStep = GRID_TARGET_PX / scale;
  const magnitude = 10 ** Math.floor(Math.log10(targetStep));
  let best = magnitude;
  let bestRatio = Number.POSITIVE_INFINITY;
  for (const candidate of [magnitude, 2 * magnitude, 5 * magnitude, 10 * magnitude]) {
    const ratio = Math.max(candidate / targetStep, targetStep / candidate);
    if (ratio < bestRatio) {
      bestRatio = ratio;
      best = candidate;
    }
  }
  return best;
}

/** Decimals a 1-2-5 step needs: 5→0, 0.5→1, 0.05→2, 0.005→3. */
function stepDecimals(step: number): number {
  return Math.max(0, -Math.floor(Math.log10(step)));
}

/** Grid axis label for a value at a step; -0 reads as 0. */
export function formatGridValue(value: number, step: number): string {
  const text = value.toFixed(stepDecimals(step));
  return Number(text) === 0 ? text.replace("-", "") : text;
}

/**
 * Grid lines covering the visible panel (§5.5), vertical
 * (easting) lines first in ascending value, then horizontal
 * (northing) ascending — deterministic command order (AC-02).
 * Zero-size panel yields no lines.
 */
export function gridLines(
  view: MapViewState,
  size: MapPanelSize,
): GridLineCommand[] {
  assertValidView(view);
  assertValidSize(size);
  if (size.width === 0 || size.height === 0) return [];
  const step = gridStepForScale(view.scale);
  const minE = view.centerEasting - size.width / (2 * view.scale);
  const maxE = view.centerEasting + size.width / (2 * view.scale);
  const minN = view.centerNorthing - size.height / (2 * view.scale);
  const maxN = view.centerNorthing + size.height / (2 * view.scale);
  const commands: GridLineCommand[] = [];
  const firstE = Math.ceil(minE / step - 1e-9);
  const lastE = Math.floor(maxE / step + 1e-9);
  for (let k = firstE; k <= lastE; k += 1) {
    const value = k * step === 0 ? 0 : k * step;
    commands.push({
      type: "grid-line",
      axis: "easting",
      value,
      screen: (value - view.centerEasting) * view.scale + size.width / 2,
      label: formatGridValue(value, step),
    });
  }
  const firstN = Math.ceil(minN / step - 1e-9);
  const lastN = Math.floor(maxN / step + 1e-9);
  for (let k = firstN; k <= lastN; k += 1) {
    const value = k * step === 0 ? 0 : k * step;
    commands.push({
      type: "grid-line",
      axis: "northing",
      value,
      screen: size.height / 2 - (value - view.centerNorthing) * view.scale,
      label: formatGridValue(value, step),
    });
  }
  return commands;
}

/** Trimmed decimal for a 1-2-5 value: 100→"100", 0.50→"0.5". */
function formatSeriesValue(value: number): string {
  const text = value.toFixed(stepDecimals(value));
  return text.includes(".") ? text.replace(/0+$/, "").replace(/\.$/, "") : text;
}

/**
 * Scale bar (§5.5): the largest 1-2-5 length whose pixel size
 * fits the declared maximum, computed from the current scale
 * directly — no ground distance is claimed beyond grid
 * coordinates (D-88). Metres only for projected; degrees carry
 * the degree mark; unknown units claim no unit at all.
 */
export function scaleBarFor(view: MapViewState, units: MapUnits): ScaleBarCommand {
  assertValidView(view);
  const target = SCALE_BAR_MAX_PX / view.scale;
  const magnitude = 10 ** Math.floor(Math.log10(target));
  let value = magnitude;
  for (const candidate of [10 * magnitude, 5 * magnitude, 2 * magnitude, magnitude]) {
    if (candidate <= target) {
      value = candidate;
      break;
    }
  }
  const suffix = units === "metres" ? " m" : units === "degrees" ? "°" : "";
  return {
    type: "scale-bar",
    value,
    lengthPx: value * view.scale,
    label: `${formatSeriesValue(value)}${suffix}`,
  };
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
