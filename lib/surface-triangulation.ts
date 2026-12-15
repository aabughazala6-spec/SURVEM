/**
 * Hand-written Delaunay triangulation — SURVEM-PS-16 P-02
 * (D-196: Bowyer–Watson, zero dependencies, deterministic,
 * self-integrity check before save, named refusal on failure).
 *
 * Design (declared §10.4):
 * - Points are stored in normalized code order (D-199) but
 *   INSERTED in Morton (Z-order) sequence of their translated
 *   coordinates, ties by code-order index: a deterministic
 *   order that keeps each insertion near the previous one, so
 *   the point-location walk stays short at 50k points. Same
 *   inputs = same insertion order = same triangles,
 *   cocircular tie-breaks included (D-196).
 * - Coordinates are translated to a local origin (bounding-box
 *   minimum) before any predicate runs, so large UTM/Egypt
 *   1907 coordinates do not erode the incircle determinant;
 *   the predicates use coordinate differences, and the
 *   translation is declared, not hidden.
 * - Classic Bowyer–Watson with maintained adjacency: locate
 *   the containing triangle by a visibility walk from the
 *   previous insertion, grow the cavity by BFS across
 *   neighbours whose circumcircle strictly contains the point
 *   (incircle determinant only — no circumcenter is ever
 *   computed, so skinny triangles cannot poison the search),
 *   then fan-retriangulate the cavity boundary and re-stitch
 *   adjacency to the outside neighbours.
 * - A point exactly on a circumcircle (cocircular) does NOT
 *   make a triangle bad (strict incircle, relative epsilon):
 *   either diagonal is a valid Delaunay diagonal and the
 *   deterministic insertion order picks it.
 * - A fan piece that would be exactly degenerate (point
 *   collinear with a cavity boundary edge — grid rows hit
 *   this) is kept during the build as a zero-area placeholder
 *   so adjacency stays a manifold, and dropped from the
 *   result; the integrity check proves coverage afterwards.
 * - Self-integrity check (`checkTriangulationIntegrity`)
 *   runs before any surface is returned: CCW positive area,
 *   edge manifoldness with consistent orientation, Euler
 *   characteristic T = 2n − 2 − h, plan-area sum against the
 *   ordered hull polygon area, and the local Delaunay
 *   property on every interior edge. Any failure is a named
 *   refusal — a corrupt surface is never saved (§8).
 */
import { checkTriangulationIntegrity } from "./surface-integrity";
import {
  doubledArea,
  incircleStrict,
  type TriangulationPoint,
} from "./surface-predicates";
import type { SurfaceTriangle } from "./surface-types";

export type { TriangulationPoint };

export type TriangulationResult =
  | { ok: true; triangles: SurfaceTriangle[]; hullPointCount: number }
  | { ok: false; reason: string };

interface Tri {
  /** Vertices, CCW (zero-area placeholders keep fan order). */
  v: [number, number, number];
  /** Neighbour across the edge opposite each vertex; -1 none. */
  nb: [number, number, number];
  alive: boolean;
}

/** Morton (Z-order) key: interleave 21 bits per axis. */
function mortonKey(x: number, y: number, extent: number): number {
  const scale = extent > 0 ? (2 ** 21 - 1) / extent : 0;
  let ix = Math.min(2 ** 21 - 1, Math.max(0, Math.floor(x * scale)));
  let iy = Math.min(2 ** 21 - 1, Math.max(0, Math.floor(y * scale)));
  let key = 0;
  for (let bit = 0; bit < 21; bit += 1) {
    key += (ix & 1) * 2 ** (2 * bit) + (iy & 1) * 2 ** (2 * bit + 1);
    ix >>= 1;
    iy >>= 1;
  }
  return key;
}

/**
 * Supertriangle factors tried in order (review M3/B1): the
 * original 20x extent let supertriangle vertices fall inside
 * hull triangles' circumcircles (sparse corridors, skinny
 * sites, and even dense 50k sites dented the convex hull),
 * stealing hull coverage. 2000x extent is the normal case
 * now; on integrity failure the
 * build retries with a geometrically growing supertriangle
 * (bounded, declared) — the first factor whose result passes
 * the full integrity check (incl. convex-hull coverage) wins,
 * deterministically. A site that fails every factor is the
 * named refusal, never a partial surface.
 */
export const SURFACE_SUPERTRIANGLE_FACTORS = [
  2_000, 20_000, 200_000, 2_000_000,
] as const;

/**
 * Triangulate `points` (already deduplicated, at least 3, not
 * all collinear — the engine refuses those by name first).
 * Returns canonical triangles: CCW, smallest index first,
 * list sorted lexicographically.
 */
export function triangulate(
  points: readonly TriangulationPoint[],
): TriangulationResult {
  // Exact-collinear pre-check: no supertriangle size helps,
  // and retrying would only repeat the refusal.
  if (points.length >= 3) {
    const p0 = points[0];
    const p1 = points.find(
      (p) => p.easting !== p0.easting || p.northing !== p0.northing,
    );
    if (
      p1 === undefined ||
      points.every(
        (p) =>
          doubledArea(
            p0.easting, p0.northing,
            p1.easting, p1.northing,
            p.easting, p.northing,
          ) === 0,
      )
    ) {
      return { ok: false, reason: "all points collinear" };
    }
  }
  let last: TriangulationResult = {
    ok: false,
    reason: "no supertriangle attempt ran",
  };
  for (const factor of SURFACE_SUPERTRIANGLE_FACTORS) {
    last = triangulateAttempt(points, factor);
    if (last.ok) return last;
  }
  return last;
}

function triangulateAttempt(
  points: readonly TriangulationPoint[],
  supertriangleFactor: number,
): TriangulationResult {
  const n = points.length;
  if (n < 3) return { ok: false, reason: "fewer than 3 points" };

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
  const xs = new Float64Array(n + 3);
  const ys = new Float64Array(n + 3);
  for (let i = 0; i < n; i += 1) {
    xs[i] = points[i].easting - minE;
    ys[i] = points[i].northing - minN;
  }
  const width = maxE - minE;
  const height = maxN - minN;
  const extent = Math.max(width, height);
  if (!(extent > 0) || !Number.isFinite(extent)) {
    return { ok: false, reason: "degenerate extent" };
  }
  // Supertriangle vertices n, n+1, n+2, CCW around the centre.
  const cx0 = width / 2;
  const cy0 = height / 2;
  // Scale-aware (review minor): no absolute +1 m term, which
  // dominated tiny-extent sites and broke point location.
  const m = extent * supertriangleFactor;
  xs[n] = cx0 - m;
  ys[n] = cy0 - m;
  xs[n + 1] = cx0 + m;
  ys[n + 1] = cy0 - m;
  xs[n + 2] = cx0;
  ys[n + 2] = cy0 + 2 * m;

  const tris: Tri[] = [
    { v: [n, n + 1, n + 2], nb: [-1, -1, -1], alive: true },
  ];

  const orient = (a: number, b: number, px: number, py: number): number =>
    doubledArea(xs[a], ys[a], xs[b], ys[b], px, py);

  /** Visibility walk from `hint` to the triangle containing
   *  (px, py); on-edge counts as inside (declared). */
  function locate(hint: number, px: number, py: number): number {
    let current = hint;
    // A walk crosses O(sqrt n) triangles in practice; the cap
    // is a corruption guard, never expected to trip.
    for (let steps = 0; steps < tris.length + 16; steps += 1) {
      const tri = tris[current];
      let moved = false;
      for (let i = 0; i < 3; i += 1) {
        const u = tri.v[(i + 1) % 3];
        const w = tri.v[(i + 2) % 3];
        if (orient(u, w, px, py) < 0) {
          const next = tri.nb[i];
          if (next === -1) return current;
          current = next;
          moved = true;
          break;
        }
      }
      if (!moved) return current;
    }
    return -1;
  }

  function isBad(tri: Tri, px: number, py: number): boolean {
    const [a, b, c] = tri.v;
    return incircleStrict(
      xs[a], ys[a], xs[b], ys[b], xs[c], ys[c], px, py,
    );
  }

  const morton = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    morton[i] = mortonKey(xs[i], ys[i], extent);
  }
  const order = Array.from({ length: n }, (_, i) => i).sort(
    (x, y) => morton[x] - morton[y] || x - y,
  );

  let hint = 0;
  const cavityMark: number[] = [];
  let stamp = 0;

  for (const p of order) {
    const px = xs[p];
    const py = ys[p];
    const start = locate(hint, px, py);
    if (start === -1 || !tris[start].alive) {
      return { ok: false, reason: `point location failed at ${p}` };
    }
    // Cavity BFS from the containing triangle. The containing
    // triangle is always bad (a point inside a triangle is
    // inside its circumdisk; on-edge/on-vertex degeneracies
    // are seeded explicitly so the cavity is never empty).
    stamp += 1;
    const cavity: number[] = [];
    const stack = [start];
    cavityMark[start] = stamp;
    while (stack.length > 0) {
      const index = stack.pop() as number;
      cavity.push(index);
      const tri = tris[index];
      for (let i = 0; i < 3; i += 1) {
        const next = tri.nb[i];
        if (next === -1 || cavityMark[next] === stamp) continue;
        if (isBad(tris[next], px, py)) {
          cavityMark[next] = stamp;
          stack.push(next);
        }
      }
    }
    // Boundary edges: cavity edge whose neighbour is outside
    // the cavity. Directed as stored (cavity on the left).
    interface Boundary {
      u: number;
      v: number;
      outside: number;
      cavityTri: number;
    }
    const boundary: Boundary[] = [];
    for (const index of cavity) {
      const tri = tris[index];
      tri.alive = false;
      for (let i = 0; i < 3; i += 1) {
        const next = tri.nb[i];
        if (next !== -1 && cavityMark[next] === stamp) continue;
        boundary.push({
          u: tri.v[(i + 1) % 3],
          v: tri.v[(i + 2) % 3],
          outside: next,
          cavityTri: index,
        });
      }
    }
    if (boundary.length < 3) {
      return { ok: false, reason: `cavity boundary degenerate at ${p}` };
    }
    // Fan retriangulation + adjacency stitching. Fan triangle
    // for boundary edge (u, v) is (u, v, p): neighbour slots
    // [across (v,p), across (p,u), across (u,v)=outside].
    const fanByVertexEdge = new Map<number, number>();
    let firstFan = -1;
    for (const edge of boundary) {
      const fanIndex = tris.length;
      tris.push({
        v: [edge.u, edge.v, p],
        nb: [-1, -1, edge.outside],
        alive: true,
      });
      if (firstFan === -1) firstFan = fanIndex;
      // Link to the outside neighbour's back-reference.
      if (edge.outside !== -1) {
        const outside = tris[edge.outside];
        for (let i = 0; i < 3; i += 1) {
          if (outside.nb[i] === edge.cavityTri) {
            outside.nb[i] = fanIndex;
          }
        }
      }
      // Link fan neighbours sharing edge (p, vertex): this
      // fan's slot 0 is across (v, p), slot 1 across (p, u).
      const link = (vertex: number, slot: 0 | 1): void => {
        const other = fanByVertexEdge.get(vertex);
        if (other === undefined) {
          fanByVertexEdge.set(vertex, fanIndex);
          return;
        }
        tris[fanIndex].nb[slot] = other;
        const otherTri = tris[other];
        // The other fan shares (p, vertex) as its slot 0 when
        // vertex is its v, slot 1 when vertex is its u.
        if (otherTri.v[1] === vertex) otherTri.nb[0] = fanIndex;
        else if (otherTri.v[0] === vertex) otherTri.nb[1] = fanIndex;
        fanByVertexEdge.delete(vertex);
      };
      link(edge.v, 0);
      link(edge.u, 1);
    }
    hint = firstFan;
  }

  const triangles: SurfaceTriangle[] = [];
  for (const tri of tris) {
    if (!tri.alive) continue;
    const [a, b, c] = tri.v;
    if (a >= n || b >= n || c >= n) continue;
    // Drop zero-area placeholders (declared above).
    const area2 = doubledArea(
      xs[a], ys[a], xs[b], ys[b], xs[c], ys[c],
    );
    if (!(area2 > 0)) continue;
    triangles.push(canonicalTriangle(a, b, c));
  }
  triangles.sort(compareTriangles);

  const integrity = checkTriangulationIntegrity(points, triangles);
  if (!integrity.ok) return integrity;
  return {
    ok: true,
    triangles,
    hullPointCount: integrity.hullPointCount,
  };
}

export function canonicalTriangle(
  a: number, b: number, c: number,
): SurfaceTriangle {
  if (a < b && a < c) return [a, b, c];
  if (b < a && b < c) return [b, c, a];
  return [c, a, b];
}

export function compareTriangles(
  x: SurfaceTriangle, y: SurfaceTriangle,
): number {
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}
