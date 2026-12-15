/**
 * Contour generation — SURVEM-PS-16 P-02 (D-201).
 *
 * Marching triangles over the STORED surface snapshot: the
 * interval is a per-generation parameter (default 1.0 m,
 * choices 0.25/0.5/1/2/5 or a custom positive value), every
 * 5th line is major, and contours are computed on demand —
 * never stored, never re-triangulated.
 *
 * Declared rules (§10.4):
 * - Levels are exact multiples of the interval strictly
 *   between the surface min and max elevation; a level equal
 *   to an extreme would be a point/edge, not a line.
 * - Edge crossings are interpolated canonically from the
 *   lower point index to the higher, so the two triangles
 *   sharing an edge produce bit-identical endpoints and
 *   segments join exactly.
 * - A vertex exactly on the level counts as "not below":
 *   edges from it to below cross at the vertex, edges to
 *   above do not cross. A flat triangle at the level emits
 *   no segment (declared). An EDGE exactly on the level is
 *   emitted as a segment from either side (ridge: third
 *   vertex below; valley: third vertex above — review minor:
 *   the valley case was silently omitted before) and
 *   deduplicated by exact endpoints, so it appears once.
 *   A saddle whose centre vertex sits exactly on the level
 *   joins deterministically through that vertex by the same
 *   rules (declared; either pairing is a valid level set
 *   through a saddle point).
 * - Closed polylines do NOT repeat the first point at the
 *   end: `closed` carries the closure, points are the
 *   distinct vertices (review minor — DXF/overlay counts).
 * - Segments join into polylines (closed loops flagged);
 *   output order is deterministic: level, then first point,
 *   then length. The same surface + interval always produce
 *   the same polylines.
 * - Work is proportional to emitted segments: each triangle
 *   visits only the levels crossing its own z-range.
 */
import {
  SURFACE_MAJOR_CONTOUR_EVERY,
  SURFACE_MAX_CONTOUR_LEVELS,
  type SurfacePoint,
  type SurfaceRefusal,
  type SurfaceTriangle,
} from "./surface-types";

export interface ContourPoint {
  easting: number;
  northing: number;
}

export interface ContourPolyline {
  level: number;
  major: boolean;
  closed: boolean;
  points: ContourPoint[];
}

export type ContourResult =
  | { ok: true; polylines: ContourPolyline[]; segmentCount: number }
  | { ok: false; refusal: SurfaceRefusal };

interface Segment {
  level: number;
  major: boolean;
  a: ContourPoint;
  b: ContourPoint;
}

function pointKey(p: ContourPoint): string {
  return `${p.easting},${p.northing}`;
}

export function generateContours(
  points: readonly SurfacePoint[],
  triangles: readonly SurfaceTriangle[],
  intervalM: number,
): ContourResult {
  if (!Number.isFinite(intervalM) || intervalM <= 0) {
    return {
      ok: false,
      refusal: {
        code: "surface-contour-interval-invalid",
        message: `surface-contour-interval-invalid: contour interval must be finite and above 0 m (got ${String(intervalM)})`,
      },
    };
  }
  if (points.length === 0 || triangles.length === 0) {
    return { ok: true, polylines: [], segmentCount: 0 };
  }
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of points) {
    if (p.elevation < minZ) minZ = p.elevation;
    if (p.elevation > maxZ) maxZ = p.elevation;
  }
  const kMin = Math.floor(minZ / intervalM) + 1;
  const kMax = Math.ceil(maxZ / intervalM) - 1;
  if (kMax - kMin + 1 > SURFACE_MAX_CONTOUR_LEVELS) {
    return {
      ok: false,
      refusal: {
        code: "surface-contour-interval-invalid",
        message: `surface-contour-interval-invalid: interval ${intervalM} m over elevation range ${minZ}..${maxZ} m would draw more than ${SURFACE_MAX_CONTOUR_LEVELS} contour levels — increase the interval`,
      },
    };
  }
  if (kMax < kMin) return { ok: true, polylines: [], segmentCount: 0 };

  const segmentsByLevel = new Map<number, Segment[]>();
  const seenSegments = new Set<string>();

  const crossing = (
    i: number,
    j: number,
    level: number,
  ): ContourPoint | null => {
    // Canonical direction: lower index first (declared above).
    const lo = Math.min(i, j);
    const hi = Math.max(i, j);
    const a = points[lo];
    const b = points[hi];
    const aBelow = a.elevation < level;
    const bBelow = b.elevation < level;
    if (aBelow === bBelow) return null;
    const t = (level - a.elevation) / (b.elevation - a.elevation);
    return {
      easting: a.easting + t * (b.easting - a.easting),
      northing: a.northing + t * (b.northing - a.northing),
    };
  };

  for (const [a, b, c] of triangles) {
    const triMin = Math.min(
      points[a].elevation, points[b].elevation, points[c].elevation,
    );
    const triMax = Math.max(
      points[a].elevation, points[b].elevation, points[c].elevation,
    );
    const kStartRaw = Math.floor(triMin / intervalM) + 1;
    // A level exactly at triMin still carries a level edge
    // (valley edge on the level, third vertex above).
    const kStart =
      triMin / intervalM === Math.round(triMin / intervalM) &&
      triMin < triMax
        ? Math.max(kMin, Math.round(triMin / intervalM))
        : Math.max(kMin, kStartRaw);
    const kEnd = Math.min(kMax, Math.ceil(triMax / intervalM) - 1);
    // A level exactly at a vertex still crosses edges to
    // below vertices; include k where level == triMax when
    // some vertex is below it (vertex-on-level rule).
    const kEndInclusive =
      triMax / intervalM === Math.round(triMax / intervalM) &&
      triMin < triMax
        ? Math.min(kMax, Math.round(triMax / intervalM))
        : kEnd;
    for (let k = kStart; k <= kEndInclusive; k += 1) {
      const level = k * intervalM;
      const hits: ContourPoint[] = [];
      for (const [i, j] of [[a, b], [b, c], [c, a]] as const) {
        const hit = crossing(i, j, level);
        if (hit !== null) hits.push(hit);
      }
      if (hits.length === 0) {
        // Level edge with the third vertex above (valley):
        // no crossing exists, the edge itself is the segment.
        const onLevel = [a, b, c].filter(
          (i) => points[i].elevation === level,
        );
        if (onLevel.length === 2) {
          hits.push(
            {
              easting: points[onLevel[0]].easting,
              northing: points[onLevel[0]].northing,
            },
            {
              easting: points[onLevel[1]].easting,
              northing: points[onLevel[1]].northing,
            },
          );
        }
      }
      if (hits.length !== 2) continue;
      const [p, q] = hits;
      if (p.easting === q.easting && p.northing === q.northing) {
        continue;
      }
      const keyA = pointKey(p);
      const keyB = pointKey(q);
      const segKey =
        keyA < keyB ? `${k}|${keyA}|${keyB}` : `${k}|${keyB}|${keyA}`;
      if (seenSegments.has(segKey)) continue;
      seenSegments.add(segKey);
      const segment: Segment = {
        level,
        major: k % SURFACE_MAJOR_CONTOUR_EVERY === 0,
        a: p,
        b: q,
      };
      const list = segmentsByLevel.get(k);
      if (list === undefined) segmentsByLevel.set(k, [segment]);
      else list.push(segment);
    }
  }

  const polylines: ContourPolyline[] = [];
  let segmentCount = 0;
  const levels = [...segmentsByLevel.keys()].sort((x, y) => x - y);
  for (const k of levels) {
    const segments = segmentsByLevel.get(k) as Segment[];
    segmentCount += segments.length;
    polylines.push(...joinSegments(segments));
  }
  polylines.sort((x, y) => {
    if (x.level !== y.level) return x.level - y.level;
    const xp = x.points[0];
    const yp = y.points[0];
    if (xp.easting !== yp.easting) return xp.easting - yp.easting;
    if (xp.northing !== yp.northing) return xp.northing - yp.northing;
    return x.points.length - y.points.length;
  });
  return { ok: true, polylines, segmentCount };
}

/** Join one level's segments into polylines by exact
 *  endpoint matching. Deterministic: segments are consumed
 *  in stored (triangle) order, chains extend at both ends. */
function joinSegments(segments: Segment[]): ContourPolyline[] {
  const byEndpoint = new Map<string, number[]>();
  segments.forEach((segment, index) => {
    for (const end of [segment.a, segment.b]) {
      const key = pointKey(end);
      const list = byEndpoint.get(key);
      if (list === undefined) byEndpoint.set(key, [index]);
      else list.push(index);
    }
  });
  const used = new Uint8Array(segments.length);
  const polylines: ContourPolyline[] = [];

  const extend = (
    chain: ContourPoint[],
    atHead: boolean,
  ): void => {
    for (;;) {
      const end = atHead ? chain[0] : chain[chain.length - 1];
      const candidates = byEndpoint.get(pointKey(end)) ?? [];
      let nextIndex = -1;
      for (const candidate of candidates) {
        if (used[candidate] === 0) {
          nextIndex = candidate;
          break;
        }
      }
      if (nextIndex === -1) return;
      used[nextIndex] = 1;
      const segment = segments[nextIndex];
      const other =
        pointKey(segment.a) === pointKey(end) ? segment.b : segment.a;
      if (atHead) chain.unshift(other);
      else chain.push(other);
      // Closed loop: back at the other end.
      if (
        chain.length > 2 &&
        pointKey(chain[0]) === pointKey(chain[chain.length - 1])
      ) {
        return;
      }
    }
  };

  segments.forEach((segment, index) => {
    if (used[index] === 1) return;
    used[index] = 1;
    const chain: ContourPoint[] = [segment.a, segment.b];
    extend(chain, false);
    const closed =
      chain.length > 2 &&
      pointKey(chain[0]) === pointKey(chain[chain.length - 1]);
    if (!closed) extend(chain, true);
    const nowClosed =
      chain.length > 2 &&
      pointKey(chain[0]) === pointKey(chain[chain.length - 1]);
    // Distinct vertices only: drop the repeated closing point.
    if (nowClosed) chain.pop();
    polylines.push({
      level: segment.level,
      major: segment.major,
      closed: nowClosed,
      points: chain,
    });
  });
  return polylines;
}
