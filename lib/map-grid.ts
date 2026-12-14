/**
 * Map grid + scale bar — SURVEM-PS-08 (§5.5), split from
 * `lib/map-geometry.ts` by the 500-line rule in the P-07 fix
 * round. Pure: view + panel size in, deterministic grid-line
 * and scale-bar commands out.
 *
 * Extreme-coordinate discipline (P-07 M1): iteration is bounded
 * by panel pixels, never by coordinate magnitude. A single
 * point at easting 1e308 used to make `ceil(center / step)`
 * infinite and hang the panel; here the line count derives
 * from the pixel spacing, and an axis whose rounded step is
 * below the representable spacing at the view centre (so
 * distinct rounded values do not exist as doubles) yields no
 * lines — a declared omission the panel announces via the
 * assessment's `extremeCoordinates` flag, never a hang.
 */
import { assertValidSize, assertValidView } from "./map-geometry";
import type {
  GridLineCommand,
  MapPanelSize,
  MapUnits,
  MapViewState,
  ScaleBarCommand,
} from "./map-types";
import { MapError } from "./map-types";

/** Grid spacing target (§5.5: 80–160px; geometric mean ≈ 113). */
export const GRID_TARGET_PX = 113;
/** Scale bar never exceeds this pixel length (§5.5). */
export const SCALE_BAR_MAX_PX = 160;
/**
 * Smallest grid spacing the line generator will emit. The 1-2-5
 * step selection lands at ~71–179px at every representable
 * scale; below this floor the step could not be represented
 * (extreme scale) and the axis is omitted instead of emitting
 * an unbounded number of lines.
 */
const GRID_MIN_SPACING_PX = 40;
/** Largest finite 1-2-5 value (2×10^308 overflows a double). */
const MAX_SERIES_VALUE = 1e308;

/**
 * Rounded grid step from the 1-2-5 × 10^k series whose screen
 * spacing is closest (multiplicatively) to the 113px target.
 * The series' largest ratio is 2.5 (2→5), so spacing lands in
 * roughly 71–179px — the §5.5 80–160px band is a target the
 * series cannot guarantee at every scale, and this choice is
 * the declared interpretation. At a scale so small the target
 * step overflows a double, the largest representable series
 * value is returned; the spacing floor in `gridLines` then
 * omits the axis rather than looping.
 */
export function gridStepForScale(scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new MapError(
      "invalid-view",
      "grid step needs a positive finite scale",
    );
  }
  const targetStep = GRID_TARGET_PX / scale;
  if (!Number.isFinite(targetStep) || targetStep > MAX_SERIES_VALUE) {
    return MAX_SERIES_VALUE;
  }
  const magnitude = 10 ** Math.floor(Math.log10(targetStep));
  let best = magnitude;
  let bestRatio = Number.POSITIVE_INFINITY;
  for (const candidate of [
    magnitude,
    2 * magnitude,
    5 * magnitude,
    10 * magnitude,
  ]) {
    if (!Number.isFinite(candidate)) continue;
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
 * Lines for one axis, bounded by panel pixels (P-07 M1): the
 * integer line indices are derived from the centre ratio only
 * when that ratio is a safe integer range and the step is
 * representable at the centre magnitude; the emitted count is
 * capped by `dimension / GRID_MIN_SPACING_PX`, so no finite
 * view can make this loop run away.
 */
function axisLines(
  axis: "easting" | "northing",
  center: number,
  dimension: number,
  scale: number,
  step: number,
): GridLineCommand[] {
  const spacingPx = step * scale;
  if (!Number.isFinite(spacingPx) || spacingPx < GRID_MIN_SPACING_PX) {
    return [];
  }
  // Distinct rounded values must exist as doubles at this
  // magnitude: at |center| = 1e308 the representable spacing is
  // ~1e292, so a 0.5 step names no distinct lines (M1 repro).
  if (step <= Math.abs(center) * Number.EPSILON) return [];
  const ratio = center / step;
  if (!Number.isFinite(ratio) || Math.abs(ratio) > 9e15) return [];
  const kCenter = Math.floor(ratio);
  const fraction = ratio - kCenter;
  // Screen position of the kCenter line; easting grows right,
  // northing grows up (screen position shrinks as value grows).
  const baseScreen =
    axis === "easting"
      ? dimension / 2 - fraction * spacingPx
      : dimension / 2 + fraction * spacingPx;
  const direction = axis === "easting" ? 1 : -1;
  // Offset range whose screens land inside [0, dimension].
  const lo =
    direction > 0
      ? Math.ceil((0 - baseScreen) / spacingPx - 1e-9)
      : Math.ceil((baseScreen - dimension) / spacingPx - 1e-9);
  const hi =
    direction > 0
      ? Math.floor((dimension - baseScreen) / spacingPx + 1e-9)
      : Math.floor(baseScreen / spacingPx + 1e-9);
  const maxLines = Math.floor(dimension / GRID_MIN_SPACING_PX) + 3;
  const commands: GridLineCommand[] = [];
  for (let offset = lo; offset <= hi && commands.length < maxLines; offset += 1) {
    const k = kCenter + offset;
    const rawValue = k * step;
    if (!Number.isFinite(rawValue)) continue;
    const value = rawValue === 0 ? 0 : rawValue;
    // Screen from the declared transform (§5.2); the offset
    // arithmetic above only bounds the iteration.
    const screen =
      axis === "easting"
        ? (value - center) * scale + dimension / 2
        : dimension / 2 - (value - center) * scale;
    if (!Number.isFinite(screen)) continue;
    commands.push({
      type: "grid-line",
      axis,
      value,
      screen,
      label: formatGridValue(value, step),
    });
  }
  return commands;
}

/**
 * Grid lines covering the visible panel (§5.5), vertical
 * (easting) lines first in ascending value, then horizontal
 * (northing) ascending — deterministic command order (AC-02).
 * Zero-size panel yields no lines; an axis at extreme
 * magnitude yields no lines (declared, see header).
 */
export function gridLines(
  view: MapViewState,
  size: MapPanelSize,
): GridLineCommand[] {
  assertValidView(view);
  assertValidSize(size);
  if (size.width === 0 || size.height === 0) return [];
  const step = gridStepForScale(view.scale);
  return [
    ...axisLines("easting", view.centerEasting, size.width, view.scale, step),
    ...axisLines(
      "northing",
      view.centerNorthing,
      size.height,
      view.scale,
      step,
    ),
  ];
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
 * the degree mark; unknown units claim no unit at all. At an
 * extreme tiny scale the bar caps at the largest representable
 * series value instead of overflowing to Infinity (P-07 M1).
 */
export function scaleBarFor(
  view: MapViewState,
  units: MapUnits,
): ScaleBarCommand {
  assertValidView(view);
  const target = SCALE_BAR_MAX_PX / view.scale;
  let value = MAX_SERIES_VALUE;
  if (Number.isFinite(target) && target <= MAX_SERIES_VALUE) {
    const magnitude = 10 ** Math.floor(Math.log10(target));
    value = magnitude;
    for (const candidate of [
      10 * magnitude,
      5 * magnitude,
      2 * magnitude,
      magnitude,
    ]) {
      if (Number.isFinite(candidate) && candidate <= target) {
        value = candidate;
        break;
      }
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
