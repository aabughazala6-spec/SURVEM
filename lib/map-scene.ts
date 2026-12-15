/**
 * Map scene building — SURVEM-PS-08 P-02 (§5.3/§5.4/§5.6, D-80–D-89).
 *
 * Pure: snapshot + view + layers + panel size + selection in,
 * deterministic scene-command list out (D-80). The P-04 canvas
 * renderer executes commands; it makes no display decisions of
 * its own. Same inputs = identical scene, and snapshot point
 * order never affects the output (AC-02) — every list here is
 * sorted by code, then id, by codepoint.
 *
 * Display honesty rules enforced here:
 * - Active points always draw; archived only with their layer on,
 *   distinguished by shape and tone, counted either way (D-81).
 * - Every displayed point draws at any size — no clustering, no
 *   sampling, no silent drop (D-84, invariant 6). Labels alone
 *   are capped, deterministically, with the hidden count declared.
 * - Non-finite points never draw and never poison the extent;
 *   they are counted with their first codes (FR-10, D-89).
 * - A far outlier stays in the honest extent — no clipping.
 * - Zero-size panel: empty command list, counts still declared,
 *   no crash (§5.6).
 */
import {
  assertValidSize,
  assertValidView,
  compareMapPoints,
  extentOfPoints,
} from "./map-geometry";
import { gridLines, scaleBarFor } from "./map-grid";
import { buildMapLabels } from "./map-labels";
import {
  buildSurfaceOverlayCommands,
  type SurfaceMapOverlay,
} from "./map-surface-overlay";
import {
  MAX_UNDRAWABLE_CODES,
  isDrawablePoint,
  mapUnitsForCrs,
  type MapAssessment,
  type MapCounts,
  type MapDegenerateKind,
  type MapLayers,
  type MapPanelSize,
  type MapPoint,
  type MapScene,
  type MapSceneCommand,
  type MapSnapshot,
  type MapViewState,
  type PointsCommand,
  type ScenePoint,
} from "./map-types";

export { LABEL_CAP } from "./map-labels";
/** Point symbol radius bounds, CSS pixels (§5.4). */
export const MIN_POINT_RADIUS_PX = 2;
export const MAX_POINT_RADIUS_PX = 4;
/**
 * Declared drawing clamp for screen coordinates (P-07 M1):
 * a point farther than this from the panel origin is drawn at
 * the clamp — still far outside any panel, so nothing visible
 * changes — instead of emitting Infinity coordinates into the
 * scene when extreme stored values overflow the transform.
 * In-frame determination uses the unclamped position.
 */
export const SCREEN_COORD_CLAMP_PX = 10_000_000;
/**
 * Displayed-coordinate magnitude at or above which the
 * assessment declares extreme coordinates (P-07 M1).
 */
export const EXTREME_COORDINATE_MAGNITUDE = 1e15;

/**
 * Point symbol radius by in-frame density (§5.4): dense frames
 * shrink toward the declared minimum so distribution stays
 * readable; sparse frames use the maximum. A location symbol,
 * never a ground-area disc.
 */
export function pointRadiusPx(inFrameCount: number): number {
  if (inFrameCount >= 20_000) return MIN_POINT_RADIUS_PX;
  if (inFrameCount >= 5_000) return 2.5;
  if (inFrameCount >= 1_000) return 3;
  if (inFrameCount >= 200) return 3.5;
  return MAX_POINT_RADIUS_PX;
}

/**
 * Points the current layers display: drawable, active always,
 * archived only with the layer on (D-81). Deterministic order.
 * The hit-test index is built from exactly this set (§5.4).
 */
export function selectDisplayedPoints(
  points: readonly MapPoint[],
  layers: MapLayers,
): MapPoint[] {
  const displayed = points.filter(
    (point) =>
      isDrawablePoint(point) &&
      (point.status === "active" || layers.showArchived),
  );
  // Adaptive exact-output shortcut (P-07 M4): snapshot order is
  // often already code order; one adjacent pass then replaces
  // the sort. Unsorted input pays that pass plus the sort.
  let sorted = true;
  for (let i = 1; i < displayed.length; i += 1) {
    if (compareMapPoints(displayed[i - 1], displayed[i]) > 0) {
      sorted = false;
      break;
    }
  }
  if (!sorted) displayed.sort(compareMapPoints);
  return displayed;
}

function snapshotCounts(snapshot: MapSnapshot): MapCounts {
  const units = mapUnitsForCrs(snapshot.crs);
  let activeLoaded = 0;
  let archivedLoaded = 0;
  let activeDrawable = 0;
  let archivedDrawable = 0;
  let outOfRangeGeographic = 0;
  const undrawable: MapPoint[] = [];
  for (const point of snapshot.points) {
    if (point.status === "active") activeLoaded += 1;
    else archivedLoaded += 1;
    if (!isDrawablePoint(point)) {
      undrawable.push(point);
      continue;
    }
    if (point.status === "active") activeDrawable += 1;
    else archivedDrawable += 1;
    if (
      units === "degrees" &&
      (point.easting < -180 ||
        point.easting > 180 ||
        point.northing < -90 ||
        point.northing > 90)
    ) {
      outOfRangeGeographic += 1;
    }
  }
  undrawable.sort(compareMapPoints);
  return {
    activeLoaded,
    archivedLoaded,
    activeDrawable,
    archivedDrawable,
    undrawable: undrawable.length,
    undrawableCodes: undrawable
      .slice(0, MAX_UNDRAWABLE_CODES)
      .map((point) => point.code),
    outOfRangeGeographic,
  };
}

/**
 * Classify a snapshot under the current layers (D-89): degenerate
 * kind, units, declared CRS warnings, counts, displayed extent.
 * Geographic distortion, undeclared CRS and extreme coordinates
 * are flags alongside the kind, since they combine with every
 * kind (§4.4, P-07 M1).
 */
export function assessMapSnapshot(
  snapshot: MapSnapshot,
  layers: MapLayers,
): MapAssessment {
  return assessWithDisplayed(
    snapshot,
    layers,
    selectDisplayedPoints(snapshot.points, layers),
  );
}

/**
 * Assessment from an already-selected displayed set, so the
 * scene builder sorts displayed points once, not twice
 * (P-07 M4 — output identical, one sort removed).
 */
function assessWithDisplayed(
  snapshot: MapSnapshot,
  layers: MapLayers,
  displayed: readonly MapPoint[],
): MapAssessment {
  const units = mapUnitsForCrs(snapshot.crs);
  const counts = snapshotCounts(snapshot);
  const displayedExtent = extentOfPoints(displayed);

  let kind: MapDegenerateKind;
  if (snapshot.points.length === 0) {
    kind = "empty";
  } else if (displayed.length === 0) {
    // Honest emptiness (P-07 m9): drawable archived points
    // hidden by their layer are named as such — never folded
    // into "none drawable" — and all-non-finite data is
    // none-drawable even when it is all archived.
    if (!layers.showArchived && counts.archivedDrawable > 0) {
      kind =
        counts.activeLoaded === 0
          ? "all-archived-hidden"
          : "archived-drawable-hidden";
    } else {
      kind = "none-drawable";
    }
  } else if (displayed.length === 1) {
    kind = "single-displayed";
  } else if (
    displayedExtent !== null &&
    displayedExtent.maxEasting === displayedExtent.minEasting &&
    displayedExtent.maxNorthing === displayedExtent.minNorthing
  ) {
    kind = "zero-extent";
  } else {
    kind = "normal";
  }

  const extremeCoordinates =
    displayedExtent !== null &&
    (Math.abs(displayedExtent.minEasting) >= EXTREME_COORDINATE_MAGNITUDE ||
      Math.abs(displayedExtent.maxEasting) >= EXTREME_COORDINATE_MAGNITUDE ||
      Math.abs(displayedExtent.minNorthing) >= EXTREME_COORDINATE_MAGNITUDE ||
      Math.abs(displayedExtent.maxNorthing) >= EXTREME_COORDINATE_MAGNITUDE ||
      !Number.isFinite(
        displayedExtent.maxEasting - displayedExtent.minEasting,
      ) ||
      !Number.isFinite(
        displayedExtent.maxNorthing - displayedExtent.minNorthing,
      ));

  return {
    kind,
    units,
    crsDeclared: snapshot.crs !== null,
    geographicDistortion: units === "degrees",
    extremeCoordinates,
    counts,
    displayedCount: displayed.length,
    displayedExtent,
  };
}

export interface BuildMapSceneInput {
  snapshot: MapSnapshot;
  view: MapViewState;
  layers: MapLayers;
  size: MapPanelSize;
  /** Shared table/map selection (D-83); null when none. */
  selectedPointId: string | null;
  /** Surface contours/triangles overlay (PS-16 D-211). */
  surfaceOverlay?: SurfaceMapOverlay | null;
}

function clampScreen(value: number): number {
  if (value > SCREEN_COORD_CLAMP_PX) return SCREEN_COORD_CLAMP_PX;
  if (value < -SCREEN_COORD_CLAMP_PX) return -SCREEN_COORD_CLAMP_PX;
  return value;
}

/**
 * Build the deterministic scene (D-80). Command order: grid,
 * archived batch, active batch, labels, selection ring, scale
 * bar, north arrow. Invalid view/size throw named `MapError`s;
 * zero size returns an empty declared scene (§5.6) whose
 * labelsHidden counts every displayed point (P-07 m9).
 * Extreme finite coordinates produce a finite scene: screen
 * positions are clamped for drawing only (M1), counts and
 * in-frame determination stay honest.
 */
export function buildMapScene(input: BuildMapSceneInput): MapScene {
  const { snapshot, view, layers, size, selectedPointId } = input;
  assertValidView(view);
  assertValidSize(size);
  // One displayed sort for assessment + scene (P-07 M4).
  const displayed = selectDisplayedPoints(snapshot.points, layers);
  const assessment = assessWithDisplayed(snapshot, layers, displayed);
  let displayedActive = 0;
  for (const point of displayed) {
    if (point.status === "active") displayedActive += 1;
  }
  const displayedArchived = displayed.length - displayedActive;

  if (size.width === 0 || size.height === 0) {
    return {
      commands: [],
      assessment,
      counts: {
        ...assessment.counts,
        displayedActive,
        displayedArchived,
        inFrame: 0,
        inFrameActive: 0,
        inFrameArchived: 0,
        outsideView: displayed.length,
        labelsShown: 0,
        labelsHidden: displayed.length,
      },
      zeroSize: true,
    };
  }

  const placedXs = new Float64Array(displayed.length);
  const placedYs = new Float64Array(displayed.length);
  const placedInFrame = new Uint8Array(displayed.length);
  const activePoints: ScenePoint[] = [];
  const archivedPoints: ScenePoint[] = [];
  let inFrame = 0;
  let inFrameActive = 0;
  let inFrameArchived = 0;
  for (let i = 0; i < displayed.length; i += 1) {
    const point = displayed[i];
    // Declared transform (§5.2), inlined to avoid a wrapper
    // object per point on the redraw path (P-07 M4).
    const rawX =
      (point.easting - view.centerEasting) * view.scale + size.width / 2;
    const rawY =
      size.height / 2 - (point.northing - view.centerNorthing) * view.scale;
    const pointInFrame =
      rawX >= 0 && rawX <= size.width && rawY >= 0 && rawY <= size.height;
    const x = clampScreen(rawX);
    const y = clampScreen(rawY);
    placedXs[i] = x;
    placedYs[i] = y;
    placedInFrame[i] = pointInFrame ? 1 : 0;
    const scenePoint: ScenePoint = { id: point.id, code: point.code, x, y };
    if (point.status === "active") {
      activePoints.push(scenePoint);
      if (pointInFrame) inFrameActive += 1;
    } else {
      archivedPoints.push(scenePoint);
      if (pointInFrame) inFrameArchived += 1;
    }
    if (pointInFrame) inFrame += 1;
  }
  const radiusPx = pointRadiusPx(inFrame);

  const commands: MapSceneCommand[] = [];
  if (layers.showGrid) {
    commands.push(...gridLines(view, size));
  }
  const overlay =
    input.surfaceOverlay === undefined || input.surfaceOverlay === null
      ? null
      : buildSurfaceOverlayCommands(input.surfaceOverlay, view, size);
  if (overlay !== null) commands.push(...overlay.commands);
  const batch = (
    status: "active" | "archived",
    points: ScenePoint[],
  ): PointsCommand | null =>
    points.length === 0
      ? null
      : {
          type: "points",
          status,
          shape: status === "active" ? "circle" : "hollow-square",
          radiusPx,
          points,
        };
  const archivedBatch = batch("archived", archivedPoints);
  if (archivedBatch) commands.push(archivedBatch);
  const activeBatch = batch("active", activePoints);
  if (activeBatch) commands.push(activeBatch);

  let labelsShown = 0;
  if (layers.showLabels) {
    const labels = buildMapLabels(
      { points: displayed, xs: placedXs, ys: placedYs, inFrame: placedInFrame },
      size,
      radiusPx,
      selectedPointId,
    );
    commands.push(...labels);
    labelsShown = labels.length;
  }
  // Honest hidden count for every reason — cap, overlap, or
  // the label layer being off (P-07 m9).
  const labelsHidden = inFrame - labelsShown;

  if (selectedPointId !== null) {
    const selectedIndex = displayed.findIndex(
      (point) => point.id === selectedPointId,
    );
    if (selectedIndex >= 0) {
      const point = displayed[selectedIndex];
      commands.push({
        type: "selected",
        id: point.id,
        code: point.code,
        x: placedXs[selectedIndex],
        y: placedYs[selectedIndex],
        radiusPx: radiusPx + 4,
      });
    }
  }
  if (layers.showGrid) {
    commands.push(scaleBarFor(view, assessment.units));
  }
  commands.push({ type: "north-arrow" });

  return {
    commands,
    assessment,
    counts: {
      ...assessment.counts,
      displayedActive,
      displayedArchived,
      inFrame,
      inFrameActive,
      inFrameArchived,
      outsideView: displayed.length - inFrame,
      labelsShown,
      labelsHidden,
      ...(overlay === null
        ? {}
        : {
            surfaceSegmentsDrawn: overlay.segmentsDrawn,
            surfaceSegmentsHidden: overlay.segmentsHidden,
          }),
    },
    zeroSize: false,
  };
}
