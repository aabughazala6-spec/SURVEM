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
  gridLines,
  scaleBarFor,
  worldToScreen,
} from "./map-geometry";
import {
  MAX_UNDRAWABLE_CODES,
  isDrawablePoint,
  mapUnitsForCrs,
  type LabelCommand,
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

/** Label cap per frame (§5.4 proposal, deterministic). */
export const LABEL_CAP = 300;
/** Approximate label character width at the panel font, px. */
export const LABEL_CHAR_WIDTH_PX = 7;
/** Approximate label height, px, for overlap estimation. */
export const LABEL_HEIGHT_PX = 12;
/** Point symbol radius bounds, CSS pixels (§5.4). */
export const MIN_POINT_RADIUS_PX = 2;
export const MAX_POINT_RADIUS_PX = 4;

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
  return points
    .filter(
      (point) =>
        isDrawablePoint(point) &&
        (point.status === "active" || layers.showArchived),
    )
    .sort(compareMapPoints);
}

function snapshotCounts(snapshot: MapSnapshot): MapCounts {
  const units = mapUnitsForCrs(snapshot.crs);
  let activeLoaded = 0;
  let archivedLoaded = 0;
  let outOfRangeGeographic = 0;
  const undrawable: MapPoint[] = [];
  for (const point of snapshot.points) {
    if (point.status === "active") activeLoaded += 1;
    else archivedLoaded += 1;
    if (!isDrawablePoint(point)) {
      undrawable.push(point);
    } else if (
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
 * Geographic distortion and undeclared CRS are flags alongside
 * the kind, since they combine with every kind (§4.4).
 */
export function assessMapSnapshot(
  snapshot: MapSnapshot,
  layers: MapLayers,
): MapAssessment {
  const units = mapUnitsForCrs(snapshot.crs);
  const counts = snapshotCounts(snapshot);
  const displayed = selectDisplayedPoints(snapshot.points, layers);
  const displayedExtent = extentOfPoints(displayed);

  let kind: MapDegenerateKind;
  if (snapshot.points.length === 0) {
    kind = "empty";
  } else if (displayed.length === 0) {
    kind =
      counts.activeLoaded === 0 && !layers.showArchived
        ? "all-archived-hidden"
        : "none-drawable";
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

  return {
    kind,
    units,
    crsDeclared: snapshot.crs !== null,
    geographicDistortion: units === "degrees",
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
}

interface PlacedPoint {
  point: MapPoint;
  x: number;
  y: number;
  inFrame: boolean;
}

interface LabelRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function labelRect(placed: PlacedPoint, radiusPx: number): LabelRect {
  const left = placed.x + radiusPx + 3;
  return {
    left,
    right: left + placed.point.code.length * LABEL_CHAR_WIDTH_PX + 4,
    top: placed.y - LABEL_HEIGHT_PX / 2,
    bottom: placed.y + LABEL_HEIGHT_PX / 2,
  };
}

function rectsOverlap(a: LabelRect, b: LabelRect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/**
 * Deterministic label selection (§5.4): the selected point is
 * always labeled when displayed; the rest are taken nearest to
 * the panel center first, ties by code then id, skipping any
 * whose approximate label rectangle overlaps an accepted one,
 * until the declared cap. Overlap checks use a coarse spatial
 * hash so 50k in-frame candidates stay linear-ish, never
 * pairwise. Returns label commands in acceptance order (selected
 * first, then nearest-center order) — fully input-order free.
 */
function buildLabels(
  placed: readonly PlacedPoint[],
  size: MapPanelSize,
  radiusPx: number,
  selectedPointId: string | null,
): { labels: LabelCommand[]; shownInFrame: number } {
  const centerX = size.width / 2;
  const centerY = size.height / 2;
  const selected =
    selectedPointId === null
      ? undefined
      : placed.find((entry) => entry.point.id === selectedPointId);
  const candidates = placed
    .filter((entry) => entry.inFrame && entry.point.id !== selectedPointId)
    .map((entry) => ({
      entry,
      distance: Math.hypot(entry.x - centerX, entry.y - centerY),
    }))
    .sort((a, b) => {
      if (a.distance !== b.distance) return a.distance - b.distance;
      return compareMapPoints(a.entry.point, b.entry.point);
    });

  const labels: LabelCommand[] = [];
  const buckets = new Map<string, LabelRect[]>();
  const CELL = 64;
  const tryAccept = (entry: PlacedPoint): boolean => {
    if (labels.length >= LABEL_CAP) return false;
    const rect = labelRect(entry, radiusPx);
    const minIx = Math.floor(rect.left / CELL);
    const maxIx = Math.floor(rect.right / CELL);
    const minIy = Math.floor(rect.top / CELL);
    const maxIy = Math.floor(rect.bottom / CELL);
    for (let ix = minIx; ix <= maxIx; ix += 1) {
      for (let iy = minIy; iy <= maxIy; iy += 1) {
        const bucket = buckets.get(`${ix},${iy}`);
        if (bucket && bucket.some((other) => rectsOverlap(rect, other))) {
          return false;
        }
      }
    }
    for (let ix = minIx; ix <= maxIx; ix += 1) {
      for (let iy = minIy; iy <= maxIy; iy += 1) {
        const key = `${ix},${iy}`;
        const bucket = buckets.get(key);
        if (bucket) bucket.push(rect);
        else buckets.set(key, [rect]);
      }
    }
    labels.push({
      type: "label",
      id: entry.point.id,
      code: entry.point.code,
      x: entry.x,
      y: entry.y,
    });
    return true;
  };

  let shownInFrame = 0;
  if (selected) {
    // The selected label is unconditional (§5.4): it bypasses the
    // overlap rule but still registers its rectangle and counts
    // toward the cap.
    const rect = labelRect(selected, radiusPx);
    const minIx = Math.floor(rect.left / CELL);
    const maxIx = Math.floor(rect.right / CELL);
    const minIy = Math.floor(rect.top / CELL);
    const maxIy = Math.floor(rect.bottom / CELL);
    for (let ix = minIx; ix <= maxIx; ix += 1) {
      for (let iy = minIy; iy <= maxIy; iy += 1) {
        const key = `${ix},${iy}`;
        const bucket = buckets.get(key);
        if (bucket) bucket.push(rect);
        else buckets.set(key, [rect]);
      }
    }
    labels.push({
      type: "label",
      id: selected.point.id,
      code: selected.point.code,
      x: selected.x,
      y: selected.y,
    });
    if (selected.inFrame) shownInFrame += 1;
  }
  for (const { entry } of candidates) {
    if (labels.length >= LABEL_CAP) break;
    if (tryAccept(entry)) shownInFrame += 1;
  }
  return { labels, shownInFrame };
}

/**
 * Build the deterministic scene (D-80). Command order: grid,
 * archived batch, active batch, labels, selection ring, scale
 * bar, north arrow. Invalid view/size throw named `MapError`s;
 * zero size returns an empty declared scene (§5.6).
 */
export function buildMapScene(input: BuildMapSceneInput): MapScene {
  const { snapshot, view, layers, size, selectedPointId } = input;
  assertValidView(view);
  assertValidSize(size);
  const assessment = assessMapSnapshot(snapshot, layers);
  const displayed = selectDisplayedPoints(snapshot.points, layers);
  const displayedActive = displayed.filter((p) => p.status === "active").length;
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
        labelsShown: 0,
        labelsHidden: 0,
      },
      zeroSize: true,
    };
  }

  const placed: PlacedPoint[] = displayed.map((point) => {
    const screen = worldToScreen(view, size, point.easting, point.northing);
    return {
      point,
      x: screen.x,
      y: screen.y,
      inFrame:
        screen.x >= 0 && screen.x <= size.width && screen.y >= 0 && screen.y <= size.height,
    };
  });
  const inFrame = placed.filter((entry) => entry.inFrame).length;
  const radiusPx = pointRadiusPx(inFrame);

  const commands: MapSceneCommand[] = [];
  if (layers.showGrid) {
    commands.push(...gridLines(view, size));
  }
  const batch = (status: "active" | "archived"): PointsCommand | null => {
    const points: ScenePoint[] = placed
      .filter((entry) => entry.point.status === status)
      .map((entry) => ({
        id: entry.point.id,
        code: entry.point.code,
        x: entry.x,
        y: entry.y,
      }));
    if (points.length === 0) return null;
    return {
      type: "points",
      status,
      shape: status === "active" ? "circle" : "hollow-square",
      radiusPx,
      points,
    };
  };
  const archivedBatch = batch("archived");
  if (archivedBatch) commands.push(archivedBatch);
  const activeBatch = batch("active");
  if (activeBatch) commands.push(activeBatch);

  let labelsShown = 0;
  let labelsHidden = 0;
  if (layers.showLabels) {
    const built = buildLabels(placed, size, radiusPx, selectedPointId);
    commands.push(...built.labels);
    labelsShown = built.labels.length;
    labelsHidden = inFrame - built.shownInFrame;
  }

  const selected =
    selectedPointId === null
      ? undefined
      : placed.find((entry) => entry.point.id === selectedPointId);
  if (selected) {
    commands.push({
      type: "selected",
      id: selected.point.id,
      code: selected.point.code,
      x: selected.x,
      y: selected.y,
      radiusPx: radiusPx + 4,
    });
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
      labelsShown,
      labelsHidden,
    },
    zeroSize: false,
  };
}
