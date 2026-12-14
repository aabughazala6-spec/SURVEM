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
 * and deterministic tie-breaking hold. The P-07 m1 fix keeps
 * only the best 21 candidates in a bounded heap (winner + the
 * capped alternatives) instead of sorting every candidate, so
 * the coincident worst case stays inside the 16 ms bar; every
 * candidate is still counted for the overlap declaration.
 * Archived points hidden by their layer are never in the index,
 * so they can never be captured (§5.4) — the caller builds the
 * index from displayed points only.
 *
 * Extreme coordinates (P-07 M1): cell indices are relative to
 * the extent minimum and computed from halved values, and the
 * query range is clamped to the populated cell bounds, so a
 * point at 1e308 cannot produce an infinite cell loop.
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
  /** Populated cell-index bounds (relative to extent minimum). */
  minCellX: number;
  maxCellX: number;
  minCellY: number;
  maxCellY: number;
}

function cellKey(ix: number, iy: number): string {
  return `${ix},${iy}`;
}

/**
 * Cell index of a coordinate relative to the extent minimum,
 * from halved values so ±1e308 extents stay finite (M1).
 * Scaling numerator and denominator by 1/2 is exact for
 * normal doubles, so ordinary indices are unchanged.
 */
function relativeCell(
  value: number,
  extentMin: number,
  cellSize: number,
): number {
  return Math.floor((value / 2 - extentMin / 2) / (cellSize / 2));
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
    // Half-span arithmetic: the full span of ±1e308 overflows.
    const halfSpan = Math.max(
      extent.maxEasting / 2 - extent.minEasting / 2,
      extent.maxNorthing / 2 - extent.minNorthing / 2,
    );
    if (halfSpan > 0) {
      cellSize =
        (halfSpan / Math.ceil(Math.sqrt(points.length))) * 2;
      if (!(cellSize > 0) || !Number.isFinite(cellSize)) {
        cellSize = Number.MIN_VALUE;
      }
    }
  }
  const cells = new Map<string, MapPoint[]>();
  let minCellX = 0;
  let maxCellX = -1;
  let minCellY = 0;
  let maxCellY = -1;
  if (extent !== null) {
    minCellX = Number.POSITIVE_INFINITY;
    minCellY = Number.POSITIVE_INFINITY;
    maxCellX = Number.NEGATIVE_INFINITY;
    maxCellY = Number.NEGATIVE_INFINITY;
    for (const point of points) {
      const ix = relativeCell(point.easting, extent.minEasting, cellSize);
      const iy = relativeCell(point.northing, extent.minNorthing, cellSize);
      if (ix < minCellX) minCellX = ix;
      if (ix > maxCellX) maxCellX = ix;
      if (iy < minCellY) minCellY = iy;
      if (iy > maxCellY) maxCellY = iy;
      const key = cellKey(ix, iy);
      const bucket = cells.get(key);
      if (bucket) bucket.push(point);
      else cells.set(key, [point]);
    }
  }
  return {
    points,
    cellSize,
    extent,
    cells,
    minCellX: extent === null ? 0 : minCellX,
    maxCellX: extent === null ? -1 : maxCellX,
    minCellY: extent === null ? 0 : minCellY,
    maxCellY: extent === null ? -1 : maxCellY,
  };
}

interface Candidate {
  point: MapPoint;
  /** Squared screen distance — ordering-identical, no hypot. */
  distanceSq: number;
}

/** Deterministic candidate order: distance, then code, then id. */
function compareCandidates(a: Candidate, b: Candidate): number {
  if (a.distanceSq !== b.distanceSq) return a.distanceSq - b.distanceSq;
  return compareMapPoints(a.point, b.point);
}

/**
 * Bounded top-K selection (P-07 m1): a max-heap of at most
 * `capacity` candidates, worst at the root. Rejected
 * candidates allocate nothing — the comparison against the
 * current worst happens on primitives first.
 */
class TopCandidates {
  private heap: Candidate[] = [];

  constructor(private readonly capacity: number) {}

  get size(): number {
    return this.heap.length;
  }

  consider(point: MapPoint, distanceSq: number): void {
    if (this.heap.length < this.capacity) {
      this.heap.push({ point, distanceSq });
      this.siftUp(this.heap.length - 1);
      return;
    }
    const worst = this.heap[0];
    const better =
      distanceSq < worst.distanceSq ||
      (distanceSq === worst.distanceSq &&
        compareMapPoints(point, worst.point) < 0);
    if (!better) return;
    this.heap[0] = { point, distanceSq };
    this.siftDown(0);
  }

  /** Retained candidates in deterministic best-first order. */
  sorted(): Candidate[] {
    return [...this.heap].sort(compareCandidates);
  }

  private siftUp(start: number): void {
    let index = start;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (compareCandidates(this.heap[index], this.heap[parent]) <= 0) break;
      [this.heap[index], this.heap[parent]] = [
        this.heap[parent],
        this.heap[index],
      ];
      index = parent;
    }
  }

  private siftDown(start: number): void {
    let index = start;
    for (;;) {
      const left = index * 2 + 1;
      const right = left + 1;
      let largest = index;
      if (
        left < this.heap.length &&
        compareCandidates(this.heap[left], this.heap[largest]) > 0
      ) {
        largest = left;
      }
      if (
        right < this.heap.length &&
        compareCandidates(this.heap[right], this.heap[largest]) > 0
      ) {
        largest = right;
      }
      if (largest === index) break;
      [this.heap[index], this.heap[largest]] = [
        this.heap[largest],
        this.heap[index],
      ];
      index = largest;
    }
  }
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
  if (
    size.width === 0 ||
    size.height === 0 ||
    index.points.length === 0 ||
    index.extent === null
  ) {
    return null;
  }
  const center = screenToWorld(view, size, screen);
  const radiusWorld = radiusPx / view.scale;
  const cell = index.cellSize;
  const extent = index.extent;
  // Query cell range, clamped to populated bounds before any
  // loop runs (M1: no magnitude-derived iteration).
  const clampRange = (
    lo: number,
    hi: number,
    boundLo: number,
    boundHi: number,
  ): [number, number] => [
    Math.max(boundLo, Math.min(lo, boundHi + 1)),
    Math.min(boundHi, Math.max(hi, boundLo - 1)),
  ];
  const [minIx, maxIx] = clampRange(
    relativeCell(center.easting - radiusWorld, extent.minEasting, cell),
    relativeCell(center.easting + radiusWorld, extent.minEasting, cell),
    index.minCellX,
    index.maxCellX,
  );
  const [minIy, maxIy] = clampRange(
    relativeCell(center.northing - radiusWorld, extent.minNorthing, cell),
    relativeCell(center.northing + radiusWorld, extent.minNorthing, cell),
    index.minCellY,
    index.maxCellY,
  );
  if (minIx > maxIx || minIy > maxIy) return null;

  const top = new TopCandidates(MAX_HIT_ALTERNATIVES + 1);
  let candidateCount = 0;
  const radiusSq = (radiusPx + 1e-9) * (radiusPx + 1e-9);
  const consider = (point: MapPoint): void => {
    const dx = (point.easting - center.easting) * view.scale;
    const dy = (point.northing - center.northing) * view.scale;
    const distanceSq = dx * dx + dy * dy;
    if (distanceSq <= radiusSq) {
      candidateCount += 1;
      top.consider(point, distanceSq);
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

  if (candidateCount === 0) return null;
  const [nearest, ...rest] = top.sorted();
  return {
    point: nearest.point,
    distancePx: Math.sqrt(nearest.distanceSq),
    candidateCount,
    alternatives: rest.map((c) => c.point),
  };
}
