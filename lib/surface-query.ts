/**
 * Surface height / slope / aspect query — SURVEM-PS-16 P-02
 * (D-202).
 *
 * Barycentric (linear) interpolation inside the containing
 * triangle of the STORED snapshot; slope and aspect are the
 * containing triangle's plane values. Outside the hull (or
 * inside a max-edge-filtered hole) the answer is declared
 * no-data — never extrapolated.
 *
 * Declared rules (§10.4):
 * - On an edge/vertex several triangles contain the point;
 *   the lowest triangle index wins, deterministically, and
 *   the elevation is identical from any of them (shared edge
 *   interpolation), only slope/aspect follow the winner.
 * - Aspect is the azimuth the slope faces (downhill),
 *   degrees clockwise from north, 0–360; a flat triangle has
 *   slope 0 and aspect null (declared, never a fake 0).
 * - Queries run against a spatial grid index built once per
 *   opened surface (`buildSurfaceIndex`), so a single query
 *   is far under the D-210 16 ms bar at 50k points; the
 *   one-shot helper builds the index per call and says so.
 */
import type {
  SurfacePoint,
  SurfaceTriangle,
} from "./surface-types";

export interface SurfaceQueryHit {
  inside: true;
  elevation: number;
  /** Plane slope angle, degrees from horizontal. */
  slopeDegrees: number;
  /** Plane slope, percent (rise/run × 100). */
  slopePercent: number;
  /** Downhill azimuth, degrees clockwise from north;
   *  null when the triangle is flat. */
  aspectDegrees: number | null;
  triangleIndex: number;
}

export type SurfaceQueryResult =
  | SurfaceQueryHit
  | { inside: false };

export interface SurfaceIndex {
  points: readonly SurfacePoint[];
  triangles: readonly SurfaceTriangle[];
  minE: number;
  minN: number;
  cellW: number;
  cellH: number;
  gridSide: number;
  cells: number[][];
  /** Triangles whose bbox spans too many cells; always scanned. */
  big: number[];
}

const BIG_CELL_LIMIT = 64;

export function buildSurfaceIndex(
  points: readonly SurfacePoint[],
  triangles: readonly SurfaceTriangle[],
): SurfaceIndex {
  let minE = Infinity;
  let minN = Infinity;
  let maxE = -Infinity;
  let maxN = -Infinity;
  for (const p of points) {
    if (p.easting < minE) minE = p.easting;
    if (p.northing < minN) minN = p.northing;
    if (p.easting > maxE) maxE = p.easting;
    if (p.northing > maxN) maxN = p.northing;
  }
  if (points.length === 0) {
    minE = 0;
    minN = 0;
    maxE = 0;
    maxN = 0;
  }
  const gridSide = Math.max(1, Math.ceil(Math.sqrt(triangles.length)));
  const cellW = Math.max((maxE - minE) / gridSide, Number.EPSILON);
  const cellH = Math.max((maxN - minN) / gridSide, Number.EPSILON);
  const cells: number[][] = Array.from(
    { length: gridSide * gridSide },
    () => [],
  );
  const big: number[] = [];
  triangles.forEach((tri, index) => {
    let loE = Infinity;
    let loN = Infinity;
    let hiE = -Infinity;
    let hiN = -Infinity;
    for (const vertex of tri) {
      const p = points[vertex];
      if (p.easting < loE) loE = p.easting;
      if (p.northing < loN) loN = p.northing;
      if (p.easting > hiE) hiE = p.easting;
      if (p.northing > hiN) hiN = p.northing;
    }
    const gx0 = Math.max(0, Math.floor((loE - minE) / cellW));
    const gx1 = Math.min(gridSide - 1, Math.floor((hiE - minE) / cellW));
    const gy0 = Math.max(0, Math.floor((loN - minN) / cellH));
    const gy1 = Math.min(gridSide - 1, Math.floor((hiN - minN) / cellH));
    if ((gx1 - gx0 + 1) * (gy1 - gy0 + 1) > BIG_CELL_LIMIT) {
      big.push(index);
      return;
    }
    for (let gy = gy0; gy <= gy1; gy += 1) {
      for (let gx = gx0; gx <= gx1; gx += 1) {
        cells[gy * gridSide + gx].push(index);
      }
    }
  });
  return {
    points, triangles, minE, minN, cellW, cellH, gridSide, cells, big,
  };
}

/** Barycentric weights, or null when outside (with a small
 *  relative tolerance so exact edge/vertex queries hit). */
function barycentric(
  points: readonly SurfacePoint[],
  tri: SurfaceTriangle,
  easting: number,
  northing: number,
): [number, number, number] | null {
  const [a, b, c] = tri;
  const pa = points[a];
  const pb = points[b];
  const pc = points[c];
  const denom =
    (pb.northing - pc.northing) * (pa.easting - pc.easting) +
    (pc.easting - pb.easting) * (pa.northing - pc.northing);
  if (denom === 0) return null;
  const wa =
    ((pb.northing - pc.northing) * (easting - pc.easting) +
      (pc.easting - pb.easting) * (northing - pc.northing)) /
    denom;
  const wb =
    ((pc.northing - pa.northing) * (easting - pc.easting) +
      (pa.easting - pc.easting) * (northing - pc.northing)) /
    denom;
  const wc = 1 - wa - wb;
  const tol = -1e-12;
  if (wa < tol || wb < tol || wc < tol) return null;
  return [wa, wb, wc];
}

function hitFor(
  index: SurfaceIndex,
  triangleIndex: number,
  weights: [number, number, number],
): SurfaceQueryHit {
  const { points, triangles } = index;
  const [a, b, c] = triangles[triangleIndex];
  const pa = points[a];
  const pb = points[b];
  const pc = points[c];
  const elevation =
    weights[0] * pa.elevation +
    weights[1] * pb.elevation +
    weights[2] * pc.elevation;
  // Plane gradient: solve z = alpha*E + beta*N + gamma on
  // the triangle (differences only — large coordinates safe).
  const ux = pb.easting - pa.easting;
  const uy = pb.northing - pa.northing;
  const uz = pb.elevation - pa.elevation;
  const vx = pc.easting - pa.easting;
  const vy = pc.northing - pa.northing;
  const vz = pc.elevation - pa.elevation;
  const det = ux * vy - uy * vx;
  const alpha = det === 0 ? 0 : (uz * vy - vz * uy) / det;
  const beta = det === 0 ? 0 : (ux * vz - vx * uz) / det;
  const grad = Math.hypot(alpha, beta);
  const slopeDegrees = (Math.atan(grad) * 180) / Math.PI;
  const aspectDegrees =
    grad === 0
      ? null
      : ((Math.atan2(-alpha, -beta) * 180) / Math.PI + 360) % 360;
  return {
    inside: true,
    elevation,
    slopeDegrees,
    slopePercent: grad * 100,
    aspectDegrees,
    triangleIndex,
  };
}

export function querySurfaceIndex(
  index: SurfaceIndex,
  easting: number,
  northing: number,
): SurfaceQueryResult {
  if (!Number.isFinite(easting) || !Number.isFinite(northing)) {
    return { inside: false };
  }
  // Clamp into the grid (review M1): a query exactly on the
  // east/north hull boundary floors to gridSide, one past the
  // last cell; clamping scans the boundary cell and the
  // barycentric test still rejects truly-outside points.
  const gx = Math.min(
    index.gridSide - 1,
    Math.max(0, Math.floor((easting - index.minE) / index.cellW)),
  );
  const gy = Math.min(
    index.gridSide - 1,
    Math.max(0, Math.floor((northing - index.minN) / index.cellH)),
  );
  const candidates: number[] = [];
  candidates.push(...index.cells[gy * index.gridSide + gx]);
  candidates.push(...index.big);
  // Lowest triangle index wins on edge/vertex (declared).
  candidates.sort((x, y) => x - y);
  for (const triangleIndex of candidates) {
    const weights = barycentric(
      index.points,
      index.triangles[triangleIndex],
      easting,
      northing,
    );
    if (weights !== null) return hitFor(index, triangleIndex, weights);
  }
  return { inside: false };
}

/**
 * Memoized index (review M5): one cached index keyed by the
 * identity of the points+triangles arrays, so the panel query
 * path builds the grid once per selected/preview surface and
 * reuses it per click (D-210 <16 ms interactive bar); a new
 * surface (new arrays) invalidates by identity. WeakMap keys
 * let retired surfaces be collected.
 */
const indexCache = new WeakMap<
  readonly SurfacePoint[],
  { triangles: readonly SurfaceTriangle[]; index: SurfaceIndex }
>();

export function getSurfaceIndexCached(
  points: readonly SurfacePoint[],
  triangles: readonly SurfaceTriangle[],
): SurfaceIndex {
  const hit = indexCache.get(points);
  if (hit !== undefined && hit.triangles === triangles) return hit.index;
  const index = buildSurfaceIndex(points, triangles);
  indexCache.set(points, { triangles, index });
  return index;
}

/** One-shot query (builds the index per call — declared;
 *  interactive use should hold a `SurfaceIndex`). */
export function querySurface(
  points: readonly SurfacePoint[],
  triangles: readonly SurfaceTriangle[],
  easting: number,
  northing: number,
): SurfaceQueryResult {
  return querySurfaceIndex(
    buildSurfaceIndex(points, triangles),
    easting,
    northing,
  );
}
