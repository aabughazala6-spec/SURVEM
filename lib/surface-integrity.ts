/**
 * Triangulation self-integrity check — SURVEM-PS-16 P-02
 * (D-196). Split from lib/surface-triangulation.ts by the
 * 500-line rule. See that module's header for the design.
 */
import {
  doubledArea,
  incircleStrict,
  SURFACE_PREDICATE_EPS as EPS,
  type TriangulationPoint,
} from "./surface-predicates";
import type { SurfaceTriangle } from "./surface-types";

export type IntegrityResult =
  | { ok: true; hullPointCount: number; hullAreaM2: number }
  | { ok: false; reason: string };

/**
 * Full self-integrity check (D-196) over a finished triangle
 * set on `points`: positive CCW area, no duplicate triangles,
 * edge manifoldness (each undirected edge in 1 or 2 triangles,
 * each directed edge at most once), Euler characteristic
 * against the boundary vertex count, plan-area sum against
 * the ordered boundary polygon area, and the local Delaunay
 * property (opposite vertex never strictly inside the
 * neighbour's circumcircle) on every interior edge. Also
 * reused by the stored-shape validator, minus the Euler /
 * hull-area terms when a max-edge filter removed triangles
 * (declared there).
 */
export function checkTriangulationIntegrity(
  points: readonly TriangulationPoint[],
  triangles: readonly SurfaceTriangle[],
  options: { expectHullCoverage?: boolean } = {},
): IntegrityResult {
  const n = points.length;
  const expectHull = options.expectHullCoverage !== false;
  if (triangles.length === 0) {
    return { ok: false, reason: "no triangles" };
  }
  const seenTriangles = new Set<string>();
  const directed = new Map<number, number>();
  const undirected = new Map<number, number>();
  const opposite = new Map<number, number>();
  const keyOf = (u: number, v: number): number => u * n + v;
  let areaSum = 0;
  for (const [a, b, c] of triangles) {
    if (
      ![a, b, c].every(
        (i) => Number.isInteger(i) && i >= 0 && i < n,
      ) ||
      a === b || b === c || a === c
    ) {
      return { ok: false, reason: "triangle index out of range" };
    }
    const triKey = [a, b, c].sort((x, y) => x - y).join(",");
    if (seenTriangles.has(triKey)) {
      return { ok: false, reason: "duplicate triangle" };
    }
    seenTriangles.add(triKey);
    const pa = points[a];
    const pb = points[b];
    const pc = points[c];
    const area2 = doubledArea(
      pa.easting, pa.northing,
      pb.easting, pb.northing,
      pc.easting, pc.northing,
    );
    const scale =
      Math.max(
        Math.abs(pb.easting - pa.easting),
        Math.abs(pb.northing - pa.northing),
        Math.abs(pc.easting - pa.easting),
        Math.abs(pc.northing - pa.northing),
      ) ** 2;
    if (!(area2 > EPS * scale)) {
      return { ok: false, reason: "zero-area or clockwise triangle" };
    }
    areaSum += area2 / 2;
    for (const [u, v, w] of [
      [a, b, c],
      [b, c, a],
      [c, a, b],
    ] as const) {
      const dKey = keyOf(u, v);
      if (directed.has(dKey)) {
        return { ok: false, reason: "directed edge repeated" };
      }
      directed.set(dKey, w);
      const uKey = u < v ? keyOf(u, v) : keyOf(v, u);
      undirected.set(uKey, (undirected.get(uKey) ?? 0) + 1);
      opposite.set(dKey, w);
    }
  }
  const boundaryEdges: Array<[number, number]> = [];
  for (const [uKey, count] of undirected) {
    if (count > 2) {
      return { ok: false, reason: "edge shared by >2 triangles" };
    }
    if (count === 1) {
      const u = Math.floor(uKey / n);
      const v = uKey % n;
      // Boundary direction is the directed edge present.
      if (directed.has(keyOf(u, v))) boundaryEdges.push([u, v]);
      else boundaryEdges.push([v, u]);
    }
  }
  const hullVertices = new Set<number>();
  for (const [u, v] of boundaryEdges) {
    hullVertices.add(u);
    hullVertices.add(v);
  }
  // Local Delaunay property on every interior edge.
  for (const [uKey, count] of undirected) {
    if (count !== 2) continue;
    const u = Math.floor(uKey / n);
    const v = uKey % n;
    const w1 = opposite.get(keyOf(u, v));
    const w2 = opposite.get(keyOf(v, u));
    if (w1 === undefined || w2 === undefined) {
      return { ok: false, reason: "interior edge missing opposite" };
    }
    const pu = points[u];
    const pv = points[v];
    const pw1 = points[w1];
    const pw2 = points[w2];
    // Triangle (u, v, w1) is CCW as stored; the opposite
    // vertex must not lie strictly inside its circumcircle
    // (normalized incircle, same predicate as the build).
    if (
      incircleStrict(
        pu.easting, pu.northing,
        pv.easting, pv.northing,
        pw1.easting, pw1.northing,
        pw2.easting, pw2.northing,
      )
    ) {
      return { ok: false, reason: "local Delaunay property violated" };
    }
  }
  if (!expectHull) {
    return {
      ok: true,
      hullPointCount: hullVertices.size,
      hullAreaM2: areaSum,
    };
  }
  // Euler characteristic for a triangulated point set:
  // T = 2n − 2 − h, h = boundary vertices (collinear hull
  // points included — they are boundary vertices too).
  const h = hullVertices.size;
  if (triangles.length !== 2 * n - 2 - h) {
    return {
      ok: false,
      reason:
        `Euler characteristic failed: T=${triangles.length}, ` +
        `n=${n}, h=${h}`,
    };
  }
  // Ordered boundary loop area vs triangle plan-area sum.
  const nextOf = new Map<number, number>();
  for (const [u, v] of boundaryEdges) {
    if (nextOf.has(u)) {
      return { ok: false, reason: "boundary vertex has two successors" };
    }
    nextOf.set(u, v);
  }
  const start = boundaryEdges[0]?.[0];
  if (start === undefined) return { ok: false, reason: "no boundary" };
  let hullArea2 = 0;
  let current = start;
  let steps = 0;
  do {
    const next = nextOf.get(current);
    if (next === undefined) {
      return { ok: false, reason: "boundary loop broken" };
    }
    // Shoelace in local coordinates (origin = first point):
    // absolute UTM products would cancel catastrophically.
    const origin = points[0];
    hullArea2 +=
      (points[current].easting - origin.easting) *
        (points[next].northing - origin.northing) -
      (points[next].easting - origin.easting) *
        (points[current].northing - origin.northing);
    current = next;
    steps += 1;
  } while (current !== start && steps <= boundaryEdges.length + 1);
  if (steps !== boundaryEdges.length) {
    return { ok: false, reason: "boundary is not a single loop" };
  }
  const hullArea = hullArea2 / 2;
  if (!(hullArea > 0)) {
    return { ok: false, reason: "hull area not positive" };
  }
  if (Math.abs(areaSum - hullArea) > 1e-9 * Math.max(1, hullArea)) {
    return {
      ok: false,
      reason:
        `plan area sum ${areaSum} disagrees with hull area ${hullArea}`,
    };
  }
  return { ok: true, hullPointCount: h, hullAreaM2: hullArea };
}
