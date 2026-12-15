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
 *
 * Hull coverage (expectHullCoverage, review B1): the boundary
 * is proved to BE the convex hull of the point set — monotone
 * chain including collinear boundary points — by comparing
 * every hull vertex present on the boundary, any extra
 * boundary vertex within a declared dent tolerance of its
 * hull edge (1e-6 of hull extent; near-collinear boundary
 * points whose skinny hull triangle's circumcircle swallows
 * any supertriangle), and the hull polygon area against the
 * triangle plan-area sum (deficit at most 1e-7 relative —
 * a dropped hull ear of any engineering size refuses). Deriving
 * "hull area" from the triangle set's own boundary loop would
 * be a tautology (a dropped hull ear still satisfies Euler
 * and its own loop area); that check is kept only as the
 * single-loop manifold proof. Every point must also appear
 * in some triangle.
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
  // Every point must be used (a dropped ear can orphan its
  // apex vertex while Euler still balances on the remainder).
  const usedVertices = new Set<number>();
  for (const [a, b, c] of triangles) {
    usedVertices.add(a);
    usedVertices.add(b);
    usedVertices.add(c);
  }
  if (usedVertices.size !== n) {
    return {
      ok: false,
      reason: `unused points: ${n - usedVertices.size} of ${n} in no triangle`,
    };
  }
  // Convex hull by monotone chain, collinear boundary points
  // KEPT (exact cross product; pop only on a strict right
  // turn), in local coordinates (origin = first point).
  const origin = points[0];
  const order = points
    .map((_, i) => i)
    .sort((x, y) => {
      const px = points[x];
      const py = points[y];
      return (
        px.easting - py.easting ||
        px.northing - py.northing ||
        x - y
      );
    });
  const cross = (o: number, a: number, b: number): number =>
    doubledArea(
      points[o].easting, points[o].northing,
      points[a].easting, points[a].northing,
      points[b].easting, points[b].northing,
    );
  const chain = (indices: number[]): number[] => {
    const stack: number[] = [];
    for (const i of indices) {
      while (
        stack.length >= 2 &&
        cross(stack[stack.length - 2], stack[stack.length - 1], i) < 0
      ) {
        stack.pop();
      }
      stack.push(i);
    }
    return stack;
  };
  const lower = chain(order);
  const upper = chain([...order].reverse());
  // Drop each chain's last point: it repeats the other's first.
  const hull = [...lower.slice(0, -1), ...upper.slice(0, -1)];
  if (hull.length < 3) {
    return { ok: false, reason: "convex hull degenerate (collinear points)" };
  }
  const hullSet = new Set(hull);
  if ([...hullSet].some((v) => !hullVertices.has(v))) {
    return {
      ok: false,
      reason:
        `boundary is not the convex hull: a hull vertex is ` +
        `missing from the boundary (boundary vertices ` +
        `${hullVertices.size}, hull vertices ${hullSet.size})`,
    };
  }
  let hullArea2 = 0;
  let hullMinE = Infinity;
  let hullMaxE = -Infinity;
  let hullMinN = Infinity;
  let hullMaxN = -Infinity;
  for (let i = 0; i < hull.length; i += 1) {
    const current = points[hull[i]];
    const next = points[hull[(i + 1) % hull.length]];
    hullArea2 +=
      (current.easting - origin.easting) *
        (next.northing - origin.northing) -
      (next.easting - origin.easting) *
        (current.northing - origin.northing);
    if (current.easting < hullMinE) hullMinE = current.easting;
    if (current.easting > hullMaxE) hullMaxE = current.easting;
    if (current.northing < hullMinN) hullMinN = current.northing;
    if (current.northing > hullMaxN) hullMaxN = current.northing;
  }
  const hullArea = hullArea2 / 2;
  if (!(hullArea > 0)) {
    return { ok: false, reason: "hull area not positive" };
  }
  // Area tie-out: excess over the hull is never allowed;
  // deficit only within the declared dent tolerance.
  if (
    areaSum - hullArea > 1e-9 * Math.max(1, hullArea) ||
    hullArea - areaSum > 1e-7 * Math.max(1, hullArea)
  ) {
    return {
      ok: false,
      reason:
        `plan area sum ${areaSum} disagrees with convex hull area ${hullArea}`,
    };
  }
  // Euler characteristic for a triangulated point set:
  // T = 2n - 2 - h, h = boundary vertices (collinear hull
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
  // Boundary must be a single loop (manifold proof; the hull
  // identity above is the coverage proof, review B1), and
  // every non-hull boundary vertex must sit within the dent
  // tolerance of the hull edge it dents.
  const nextOf = new Map<number, number>();
  for (const [u, v] of boundaryEdges) {
    if (nextOf.has(u)) {
      return { ok: false, reason: "boundary vertex has two successors" };
    }
    nextOf.set(u, v);
  }
  const start = boundaryEdges[0]?.[0];
  if (start === undefined) return { ok: false, reason: "no boundary" };
  const loop: number[] = [];
  let current = start;
  do {
    loop.push(current);
    const next = nextOf.get(current);
    if (next === undefined) {
      return { ok: false, reason: "boundary loop broken" };
    }
    current = next;
  } while (current !== start && loop.length <= boundaryEdges.length + 1);
  if (loop.length !== boundaryEdges.length) {
    return { ok: false, reason: "boundary is not a single loop" };
  }
  const dentTolerance =
    1e-6 * Math.max(hullMaxE - hullMinE, hullMaxN - hullMinN);
  let chordStart = -1;
  for (let i = 0; i < loop.length; i += 1) {
    if (hullSet.has(loop[i])) {
      chordStart = i;
      break;
    }
  }
  if (chordStart === -1) {
    return { ok: false, reason: "boundary carries no hull vertex" };
  }
  let anchor = loop[chordStart];
  let pending: number[] = [];
  const checkDents = (chordEnd: number): string | null => {
    const a = points[anchor];
    const b = points[chordEnd];
    const abE = b.easting - a.easting;
    const abN = b.northing - a.northing;
    const abLen = Math.hypot(abE, abN);
    for (const v of pending) {
      const p = points[v];
      const distance =
        abLen === 0
          ? Math.hypot(p.easting - a.easting, p.northing - a.northing)
          : Math.abs(
              abE * (p.northing - a.northing) -
                abN * (p.easting - a.easting),
            ) / abLen;
      if (distance > dentTolerance) {
        return (
          `boundary vertex ${v} dents the convex hull by ` +
          `${distance} m, above the declared tolerance ${dentTolerance} m`
        );
      }
    }
    return null;
  };
  for (let step = 1; step <= loop.length; step += 1) {
    const v = loop[(chordStart + step) % loop.length];
    if (hullSet.has(v)) {
      const problem = checkDents(v);
      if (problem !== null) return { ok: false, reason: problem };
      anchor = v;
      pending = [];
    } else {
      pending.push(v);
    }
  }
  return { ok: true, hullPointCount: h, hullAreaM2: hullArea };
}
