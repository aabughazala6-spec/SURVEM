/**
 * COGO pure functions — SURVEM-PS-04 P-02 (§5.2).
 *
 * Seven deterministic plane-geometry functions, written by hand — no
 * geodetic library, no Dexie, no data layer (§6.3). They take numbers
 * and return numbers; scope, permissions and freezing are checked by
 * the application layer that calls them (P-03).
 *
 * Conventions (D-26, D-29, D-32): azimuths are decimal degrees
 * clockwise from grid north, normalized to [0, 360); distances are
 * horizontal metres unless explicitly labelled 3D; all computation is
 * full IEEE-754 double precision — rounding is display-only (§5.4).
 * Degenerate inputs throw a named `CogoError` (D-33, §5.3).
 */
import {
  CogoError,
  MAX_POLYGON_VERTICES,
  type AngleOutput,
  type BearingBearingOutput,
  type CogoPoint,
  type CogoPointInput,
  type DistanceDistanceOutput,
  type ForwardOutput,
  type InverseOutput,
  type OffsetOutput,
  type PolygonOutput,
} from "./cogo-types";
import { assertFinite, normalizeAzimuth } from "./cogo-angles";

const DEG_TO_RAD = Math.PI / 180;
/**
 * Floating-point slack for "is this value effectively zero" checks
 * (parallel bearings, tangent circles, degenerate polygons). 1e-9 in
 * the function's own units — far below the 1 mm / 0.0003° test
 * tolerance (§5.4), so it can never mask a real geometric difference.
 */
const EPS = 1e-9;

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function assertPoint(p: CogoPointInput, name: string): void {
  assertFinite(p.easting, `${name}.easting`);
  assertFinite(p.northing, `${name}.northing`);
  if (p.elevation !== undefined && p.elevation !== null) {
    assertFinite(p.elevation, `${name}.elevation`);
  }
}

// inverse — distance + azimuth (§5.2)
// ---------------------------------------------------------------------------

/**
 * Distance and azimuth from `from` to `to`. Always returns the
 * horizontal distance; when both points carry elevations it also
 * returns the vertical difference and the 3D distance as separately
 * labelled outputs (D-32). Coincident points throw — the azimuth is
 * undefined (§5.3).
 */
export function inverse(from: CogoPointInput, to: CogoPointInput): InverseOutput {
  assertPoint(from, "from");
  assertPoint(to, "to");
  const dE = to.easting - from.easting;
  const dN = to.northing - from.northing;
  const distance = Math.hypot(dE, dN);
  if (distance === 0) {
    throw new CogoError(
      "coincident-points",
      "coincident points — azimuth undefined",
    );
  }
  const azimuth = normalizeAzimuth((Math.atan2(dE, dN) / DEG_TO_RAD) % 360);
  const output: InverseOutput = { distance, azimuth };
  if (typeof from.elevation === "number" && typeof to.elevation === "number") {
    const deltaH = to.elevation - from.elevation;
    output.deltaH = deltaH;
    output.distance3d = Math.hypot(distance, deltaH);
  }
  return output;
}

// ---------------------------------------------------------------------------
// forward — point from point + azimuth + distance (§5.2)
// ---------------------------------------------------------------------------

/**
 * New coordinate `distance` metres from `from` along `azimuth`.
 * The distance is horizontal only (D-32); zero or negative throws.
 */
export function forward(
  from: CogoPointInput,
  azimuthDeg: number,
  distance: number,
): ForwardOutput {
  assertPoint(from, "from");
  assertFinite(azimuthDeg, "azimuth");
  assertFinite(distance, "distance");
  if (distance <= 0) {
    throw new CogoError("distance-not-positive", "distance must be positive");
  }
  const rad = normalizeAzimuth(azimuthDeg) * DEG_TO_RAD;
  return {
    easting: from.easting + distance * Math.sin(rad),
    northing: from.northing + distance * Math.cos(rad),
  };
}

// ---------------------------------------------------------------------------
// angle — clockwise angle at a vertex (§5.2)
// ---------------------------------------------------------------------------

/**
 * Clockwise angle at `at`, from the direction `at → from` to the
 * direction `at → to`, in [0, 360). The vertex coinciding with either
 * arm throws (azimuth undefined).
 */
export function angle(
  at: CogoPointInput,
  from: CogoPointInput,
  to: CogoPointInput,
): AngleOutput {
  // `inverse` throws `coincident-points` when an arm has zero length.
  const a1 = inverse(at, from).azimuth;
  const a2 = inverse(at, to).azimuth;
  return { angle: normalizeAzimuth(a2 - a1) };
}

// ---------------------------------------------------------------------------
// bearing–bearing intersection (§5.2)
// ---------------------------------------------------------------------------

/**
 * Intersection of the ray from `p1` along `az1` and the ray from `p2`
 * along `az2`. Parallel bearings throw; an intersection that lies
 * behind either station (`t < 0` or `s < 0`) throws — the intersection
 * must be in front of both stations (§5.2).
 */
export function bearingBearing(
  p1: CogoPointInput,
  az1: number,
  p2: CogoPointInput,
  az2: number,
): BearingBearingOutput {
  assertPoint(p1, "p1");
  assertPoint(p2, "p2");
  assertFinite(az1, "az1");
  assertFinite(az2, "az2");
  const a1 = normalizeAzimuth(az1) * DEG_TO_RAD;
  const a2 = normalizeAzimuth(az2) * DEG_TO_RAD;
  const dE = p2.easting - p1.easting;
  const dN = p2.northing - p1.northing;
  // Solve P1 + t·u1 = P2 + s·u2; determinant is sin(a2 − a1).
  const denom = Math.sin(a2 - a1);
  if (Math.abs(denom) < EPS) {
    throw new CogoError(
      "parallel-bearings",
      "bearings are parallel — no intersection",
    );
  }
  const t = (-dE * Math.cos(a2) + dN * Math.sin(a2)) / denom;
  const s = (Math.sin(a1) * dN - dE * Math.cos(a1)) / denom;
  if (t < -EPS || s < -EPS) {
    throw new CogoError(
      "intersection-behind-station",
      "intersection lies behind a station",
    );
  }
  // Clamp a hair-negative t/s (floating-point noise) to the station.
  const tClamped = Math.max(0, t);
  return {
    easting: p1.easting + tClamped * Math.sin(a1),
    northing: p1.northing + tClamped * Math.cos(a1),
  };
}

// ---------------------------------------------------------------------------
// distance–distance intersection (§5.2)
// ---------------------------------------------------------------------------

/**
 * Intersection of two circles (radii `r1`, `r2` around `p1`, `p2`).
 * Returns both solutions, or one when the circles are tangent.
 * Non-intersecting circles (including coincident centres) throw.
 */
export function distanceDistance(
  p1: CogoPointInput,
  r1: number,
  p2: CogoPointInput,
  r2: number,
): DistanceDistanceOutput {
  assertPoint(p1, "p1");
  assertPoint(p2, "p2");
  assertFinite(r1, "r1");
  assertFinite(r2, "r2");
  if (r1 <= 0 || r2 <= 0) {
    throw new CogoError("distance-not-positive", "distance must be positive");
  }
  const dE = p2.easting - p1.easting;
  const dN = p2.northing - p1.northing;
  const d = Math.hypot(dE, dN);
  if (d === 0 || d > r1 + r2 + EPS || d < Math.abs(r1 - r2) - EPS) {
    throw new CogoError(
      "circles-do-not-intersect",
      "circles do not intersect",
    );
  }
  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, r1 * r1 - a * a));
  const ux = dE / d;
  const uy = dN / d;
  const pm: CogoPoint = {
    easting: p1.easting + a * ux,
    northing: p1.northing + a * uy,
  };
  // Tangent (h ≈ 0): a single solution.
  if (h < EPS) {
    return { solutions: [pm] };
  }
  // Unit perpendicular to P1→P2.
  const nx = -uy;
  const ny = ux;
  return {
    solutions: [
      { easting: pm.easting + h * nx, northing: pm.northing + h * ny },
      { easting: pm.easting - h * nx, northing: pm.northing - h * ny },
    ],
  };
}

// ---------------------------------------------------------------------------
// offset — signed perpendicular offset (§5.2)
// ---------------------------------------------------------------------------

/**
 * Point at signed perpendicular distance `signedDistance` from `from`,
 * relative to `azimuth`: positive is to the right of the azimuth
 * (clockwise side), negative to the left (D-25). Zero is degenerate —
 * it displaces nothing — and throws; negative is meaningful, not an
 * error (see the report note on §5.3).
 */
export function offset(
  from: CogoPointInput,
  azimuthDeg: number,
  signedDistance: number,
): OffsetOutput {
  assertPoint(from, "from");
  assertFinite(azimuthDeg, "azimuth");
  assertFinite(signedDistance, "signedDistance");
  if (signedDistance === 0) {
    throw new CogoError("distance-not-positive", "distance must be positive");
  }
  const rad = normalizeAzimuth(azimuthDeg) * DEG_TO_RAD;
  // Unit normal to the right of the azimuth: (cos α, −sin α).
  const nx = Math.cos(rad);
  const ny = -Math.sin(rad);
  return {
    easting: from.easting + signedDistance * nx,
    northing: from.northing + signedDistance * ny,
  };
}

// ---------------------------------------------------------------------------
// polygon — area / perimeter / centroid (§5.2)
// ---------------------------------------------------------------------------

function pointsEqual(a: CogoPoint, b: CogoPoint): boolean {
  return a.easting === b.easting && a.northing === b.northing;
}

/** Orientation (cross product) of a→b vs a→c; 0 means collinear. */
function orient(a: CogoPoint, b: CogoPoint, c: CogoPoint): number {
  return (b.easting - a.easting) * (c.northing - a.northing) -
    (b.northing - a.northing) * (c.easting - a.easting);
}

function onSegment(a: CogoPoint, b: CogoPoint, c: CogoPoint): boolean {
  // b lies on segment a–c (collinear case), within EPS.
  return (
    b.easting >= Math.min(a.easting, c.easting) - EPS &&
    b.easting <= Math.max(a.easting, c.easting) + EPS &&
    b.northing >= Math.min(a.northing, c.northing) - EPS &&
    b.northing <= Math.max(a.northing, c.northing) + EPS
  );
}

/** True when closed segments p1–p2 and p3–p4 touch or cross. */
function segmentsIntersect(
  p1: CogoPoint,
  p2: CogoPoint,
  p3: CogoPoint,
  p4: CogoPoint,
): boolean {
  const o1 = orient(p1, p2, p3);
  const o2 = orient(p1, p2, p4);
  const o3 = orient(p3, p4, p1);
  const o4 = orient(p3, p4, p2);
  const s1 = Math.abs(o1) < EPS ? 0 : Math.sign(o1);
  const s2 = Math.abs(o2) < EPS ? 0 : Math.sign(o2);
  const s3 = Math.abs(o3) < EPS ? 0 : Math.sign(o3);
  const s4 = Math.abs(o4) < EPS ? 0 : Math.sign(o4);
  if (s1 !== s2 && s3 !== s4 && s1 !== 0 && s2 !== 0 && s3 !== 0 && s4 !== 0) {
    return true;
  }
  if (s1 === 0 && onSegment(p1, p3, p2)) return true;
  if (s2 === 0 && onSegment(p1, p4, p2)) return true;
  if (s3 === 0 && onSegment(p3, p1, p4)) return true;
  if (s4 === 0 && onSegment(p3, p2, p4)) return true;
  return false;
}

/**
 * Area (always positive), perimeter and centroid of a polygon.
 * Vertices are closed automatically (last = first). The reported area
 * is the absolute shoelace value and the centroid uses the signed
 * area, so CW and CCW input give identical results (D-34). Fewer
 * than 3 distinct vertices, collinear vertices (no centroid), and
 * self-intersecting rings all throw (§5.3).
 */
export function polygon(vertices: CogoPointInput[]): PolygonOutput {
  if (vertices.length > MAX_POLYGON_VERTICES) {
    throw new CogoError(
      "polygon-too-many-vertices",
      `polygon exceeds ${MAX_POLYGON_VERTICES} vertices`,
    );
  }
  for (let i = 0; i < vertices.length; i++) {
    assertPoint(vertices[i], `vertices[${i}]`);
  }
  // Normalize: drop consecutive duplicates and a closing duplicate.
  const ring: CogoPoint[] = [];
  for (const v of vertices) {
    const p = { easting: v.easting, northing: v.northing };
    if (ring.length === 0 || !pointsEqual(ring[ring.length - 1], p)) {
      ring.push(p);
    }
  }
  if (ring.length > 1 && pointsEqual(ring[0], ring[ring.length - 1])) {
    ring.pop();
  }
  // Fewer than 3 distinct vertices → throw (§5.3). Only the
  // verdict matters (≥ 3 distinct or not), so stop as soon as 3
  // distinct points are found — on a real ring that is O(1).
  // Numeric keys, not stringified coordinates: building 50k
  // `${easting},${northing}` strings cost more than the whole
  // self-intersection check (P-07 M1 bench work).
  const seenE = new Map<number, Set<number>>();
  let distinctCount = 0;
  for (const p of ring) {
    let northings = seenE.get(p.easting);
    if (northings === undefined) {
      northings = new Set<number>();
      seenE.set(p.easting, northings);
    }
    if (!northings.has(p.northing)) {
      northings.add(p.northing);
      distinctCount += 1;
      if (distinctCount >= 3) break;
    }
  }
  if (distinctCount < 3) {
    throw new CogoError(
      "polygon-too-few-vertices",
      "polygon needs at least 3 distinct vertices",
    );
  }
  const n = ring.length;
  // Self-intersection (§5.3, bounding-box pre-filter — P-07 M1 fix):
  // a plain pairwise loop is O(n²) just to ENUMERATE the pairs
  // (~1.25B iterations at 50k vertices), so the pre-filter is a
  // uniform grid indexed by edge bounding box: each edge is
  // bucketed into every cell its box overlaps (cell size = the
  // largest box extent, so each box spans at most 2×2 cells), and
  // only pairs sharing a cell reach the exact segment test. Two
  // segments that intersect share their intersection point, which
  // lies in both boxes and therefore in a shared cell — so the
  // verdict is identical to testing every non-adjacent pair.
  // A pair may be tested up to 4× (shared cells) — harmless, the
  // test is pure and the first hit throws. Worst case is still
  // O(n²) when all boxes overlap (e.g. a star-shaped ring), but a
  // convex ring is near-linear.
  const boxMinE: number[] = new Array(n);
  const boxMaxE: number[] = new Array(n);
  const boxMinN: number[] = new Array(n);
  const boxMaxN: number[] = new Array(n);
  let maxExtent = 0;
  for (let i = 0; i < n; i++) {
    const a1 = ring[i];
    const a2 = ring[(i + 1) % n];
    boxMinE[i] = Math.min(a1.easting, a2.easting) - EPS;
    boxMaxE[i] = Math.max(a1.easting, a2.easting) + EPS;
    boxMinN[i] = Math.min(a1.northing, a2.northing) - EPS;
    boxMaxN[i] = Math.max(a1.northing, a2.northing) + EPS;
    const w = boxMaxE[i] - boxMinE[i];
    const h = boxMaxN[i] - boxMinN[i];
    if (w > maxExtent) maxExtent = w;
    if (h > maxExtent) maxExtent = h;
  }
  const cell = maxExtent > 0 ? maxExtent : 1;
  // One flat Map with a numeric composite key (cx · 2³² + cy):
  // a nested Map or string keys cost ~10 ms more here, and the
  // pair tests are cheap. The key is a deterministic function of
  // the cell, so two edges in the same cell ALWAYS share a key —
  // no pair is ever missed. Distinct cells CAN collide into one
  // key (double precision beyond 2⁵³ rounds adjacent keys
  // together); that only adds extra pair tests — the verdict is
  // unchanged because the exact test is pure and adjacency is
  // skipped by index, not by key. One consequence of collisions:
  // one edge whose box spans two colliding cells is inserted
  // twice into the same bucket, so the pair loop must skip
  // i === j (an edge "intersects" itself). Worst case stays O(n²).
  const cells = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const cx0 = Math.floor(boxMinE[i] / cell);
    const cx1 = Math.floor(boxMaxE[i] / cell);
    const cy0 = Math.floor(boxMinN[i] / cell);
    const cy1 = Math.floor(boxMaxN[i] / cell);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        const key = cx * 4294967296 + cy;
        const bucket = cells.get(key);
        if (bucket === undefined) cells.set(key, [i]);
        else bucket.push(i);
      }
    }
  }
  // Array.from first: this codebase's tsconfig has no `target`
  // (so ES5) and no `downlevelIteration`, and tsc rejects
  // `for...of` — and spread — directly over a Map iterator
  // (TS2802). One array of bucket references — no per-edge cost.
  for (const bucket of Array.from(cells.values())) {
    // Edges are inserted in ascending order, so i < j here.
    for (let a = 0; a < bucket.length; a++) {
      for (let b = a + 1; b < bucket.length; b++) {
        const i = bucket[a];
        const j = bucket[b];
        // Same edge twice: its box spans two cells whose keys
        // collide into one bucket (see the key note above) — an
        // edge trivially "intersects" itself, so skip it.
        if (i === j) continue;
        // Adjacent edges share a vertex (and edge 0 shares the
        // closing vertex with edge n−1) — the exact test would
        // report them as touching, so they are never tested.
        if (j === i + 1) continue;
        if (i === 0 && j === n - 1) continue;
        if (
          segmentsIntersect(
            ring[i],
            ring[(i + 1) % n],
            ring[j],
            ring[(j + 1) % n],
          )
        ) {
          throw new CogoError(
            "self-intersecting-polygon",
            "self-intersecting polygon",
          );
        }
      }
    }
  }
  // Shoelace (signed) + perimeter + centroid.
  let signedArea2 = 0;
  let perimeter = 0;
  let cxNum = 0;
  let cyNum = 0;
  for (let i = 0; i < n; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % n];
    const cross = p.easting * q.northing - q.easting * p.northing;
    signedArea2 += cross;
    perimeter += Math.hypot(q.easting - p.easting, q.northing - p.northing);
    cxNum += (p.easting + q.easting) * cross;
    cyNum += (p.northing + q.northing) * cross;
  }
  const signedArea = signedArea2 / 2;
  if (Math.abs(signedArea) < EPS) {
    throw new CogoError(
      "degenerate-polygon",
      "degenerate polygon — no centroid",
    );
  }
  return {
    area: Math.abs(signedArea),
    perimeter,
    centroid: {
      easting: cxNum / (6 * signedArea),
      northing: cyNum / (6 * signedArea),
    },
  };
}
