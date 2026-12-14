/**
 * Map spatial index + hit-testing — SURVEM-PS-08 P-02 (§5.4, D-84).
 *
 * Hand-written uniform grid index over displayed points (PS-04
 * polygon-grid / PS-06 hand-index precedent — rbush does not come
 * back, D-92). Built once per snapshot/layers (§6.3); a click is
 * converted to Dataset coordinates and the nearest displayed
 * point within the declared pixel radius is captured. No linear
 * scan per click at 50k (AC-09 hit-test bar is measured in P-06;
 * this design is what makes it reachable): cell size targets
 * roughly one point per cell over the displayed extent, and a
 * query only visits cells intersecting the capture circle's
 * bounding square.
 *
 * Honest worst case: points clustered into one cell (e.g. 50k
 * coincident points) are scanned within that cell — correctness
 * and deterministic tie-breaking hold; the realistic-shape bar
 * is P-06's to measure. Archived points hidden by their layer
 * are never in the index, so they can never be captured (§5.4) —
 * the caller builds the index from displayed points only.
 */
import {
  HIT_RADIUS_PX,
  assertValidSize,
  assertValidView,
  compareMapPoints,
  extentOfPoints,
  screenToWorld,
} from "./map-geometry";
import {
  MapError,
  MAX_HIT_ALTERNATIVES,
  isDrawablePoint,
  type MapExtent,
  type MapHitResult,
  type MapPanelSize,
  type MapPoint,
  type MapViewState,
  type ScreenPoint,
} from "./map-types";

/** Uniform grid index over displayed drawable points. */
export interface MapPointIndex {
  /** Indexed points (drawable only), deterministic order. */
  points: readonly MapPoint[];
  /** Grid cell size in Dataset units. */
  cellSize: number;
  /** Extent of indexed points; null when empty. */
  extent: MapExtent | null;
  cells: ReadonlyMap<string, readonly MapPoint[]>;
}

function cellKey(ix: number, iy: number): string {
  return `${ix},${iy}`;
}

/**
 * Build the index from displayed points. Non-finite points are
 * excluded (they are counted as undrawable by the assessment,
 * FR-10 — never captured). Input order does not affect the index
 * contents or any hit result (AC-02).
 */
export function buildMapPointIndex(
  displayedPoints: readonly MapPoint[],
): MapPointIndex {
  const points = displayedPoints.filter(isDrawablePoint).sort(compareMapPoints);
  const extent = extentOfPoints(points);
  let cellSize = 1;
  if (extent !== null && points.length > 1) {
    const span = Math.max(
      extent.maxEasting - extent.minEasting,
      extent.maxNorthing - extent.minNorthing,
    );
    if (span > 0) {
      cellSize = span / Math.ceil(Math.sqrt(points.length));
    }
  }
  const cells = new Map<string, MapPoint[]>();
  for (const point of points) {
    const key = cellKey(
      Math.floor(point.easting / cellSize),
      Math.floor(point.northing / cellSize),
    );
    const bucket = cells.get(key);
    if (bucket) bucket.push(point);
    else cells.set(key, [point]);
  }
  return { points, cellSize, extent, cells };
}

interface Candidate {
  point: MapPoint;
  distancePx: number;
}

/**
 * Capture the nearest displayed point within `radiusPx` screen
 * pixels of a click (§5.4). Distance ties break deterministically
 * by smaller code, then id. Every point within the radius is
 * counted and the alternatives listed (capped) so coincident
 * overlap is declared, never silently resolved (§5.6). Returns
 * null for a click on empty space and for a zero-size panel.
 */
export function hitTestMap(
  index: MapPointIndex,
  view: MapViewState,
  size: MapPanelSize,
  screen: ScreenPoint,
  radiusPx: number = HIT_RADIUS_PX,
): MapHitResult | null {
  assertValidView(view);
  assertValidSize(size);
  if (!Number.isFinite(radiusPx) || radiusPx < 0) {
    throw new MapError(
      "invalid-view",
      "hit-test radius must be finite non-negative pixels",
    );
  }
  if (size.width === 0 || size.height === 0 || index.points.length === 0) {
    return null;
  }
  const center = screenToWorld(view, size, screen);
  const radiusWorld = radiusPx / view.scale;
  const cell = index.cellSize;
  const minIx = Math.floor((center.easting - radiusWorld) / cell);
  const maxIx = Math.floor((center.easting + radiusWorld) / cell);
  const minIy = Math.floor((center.northing - radiusWorld) / cell);
  const maxIy = Math.floor((center.northing + radiusWorld) / cell);

  const candidates: Candidate[] = [];
  const consider = (point: MapPoint): void => {
    const dx = (point.easting - center.easting) * view.scale;
    const dy = (point.northing - center.northing) * view.scale;
    const distancePx = Math.hypot(dx, dy);
    if (distancePx <= radiusPx + 1e-9) {
      candidates.push({ point, distancePx });
    }
  };

  const rangeCells = (maxIx - minIx + 1) * (maxIy - minIy + 1);
  if (rangeCells <= Math.max(1024, index.cells.size * 4)) {
    for (let ix = minIx; ix <= maxIx; ix += 1) {
      for (let iy = minIy; iy <= maxIy; iy += 1) {
        const bucket = index.cells.get(cellKey(ix, iy));
        if (bucket) for (const point of bucket) consider(point);
      }
    }
  } else {
    // Zoomed far out / tiny panel: walking the populated cells is
    // cheaper than walking an enormous empty cell range.
    for (const [key, bucket] of index.cells) {
      const comma = key.indexOf(",");
      const ix = Number(key.slice(0, comma));
      const iy = Number(key.slice(comma + 1));
      if (ix >= minIx && ix <= maxIx && iy >= minIy && iy <= maxIy) {
        for (const point of bucket) consider(point);
      }
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    if (a.distancePx !== b.distancePx) return a.distancePx - b.distancePx;
    return compareMapPoints(a.point, b.point);
  });
  const [nearest, ...rest] = candidates;
  return {
    point: nearest.point,
    distancePx: nearest.distancePx,
    candidateCount: candidates.length,
    alternatives: rest.slice(0, MAX_HIT_ALTERNATIVES).map((c) => c.point),
  };
}
