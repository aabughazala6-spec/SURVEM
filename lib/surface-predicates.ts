/**
 * Geometric predicates for the surface engine — SURVEM-PS-16
 * P-02 (D-196). Split from lib/surface-triangulation.ts so
 * the integrity check and the builder share them without an
 * import cycle.
 */

export interface TriangulationPoint {
  easting: number;
  northing: number;
}

/** Relative epsilon for orientation/incircle predicates. */
export const SURFACE_PREDICATE_EPS = 1e-12;

export function circumcircle(
  ax: number, ay: number,
  bx: number, by: number,
  cx: number, cy: number,
): { x: number; y: number; r2: number } | null {
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (d === 0 || !Number.isFinite(d)) return null;
  const a2 = ax * ax + ay * ay;
  const b2 = bx * bx + by * by;
  const c2 = cx * cx + cy * cy;
  const x = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d;
  const y = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
  const dx = ax - x;
  const dy = ay - y;
  return { x, y, r2: dx * dx + dy * dy };
}

/** Signed doubled area of triangle (a,b,c); > 0 is CCW. */
export function doubledArea(
  ax: number, ay: number,
  bx: number, by: number,
  cx: number, cy: number,
): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

/**
 * Incircle determinant: > 0 when d is strictly inside the
 * circumcircle of CCW triangle (a,b,c). Computed relative to
 * d for numerical stability at large coordinates.
 */
export function incircleDeterminant(
  ax: number, ay: number,
  bx: number, by: number,
  cx: number, cy: number,
  dx: number, dy: number,
): number {
  const adx = ax - dx;
  const ady = ay - dy;
  const bdx = bx - dx;
  const bdy = by - dy;
  const cdx = cx - dx;
  const cdy = cy - dy;
  const abdet = adx * bdy - bdx * ady;
  const bcdet = bdx * cdy - cdx * bdy;
  const cadet = cdx * ady - adx * cdy;
  const alift = adx * adx + ady * ady;
  const blift = bdx * bdx + bdy * bdy;
  const clift = cdx * cdx + cdy * cdy;
  return alift * bcdet + blift * cadet + clift * abdet;
}


/**
 * Normalized incircle test: true when d is strictly inside
 * the circumcircle of CCW (a,b,c), with the epsilon scaled
 * by the magnitude of the determinant's own terms — never by
 * a bounding extent, which would make supertriangle-scale
 * triangles immune to the cavity search (declared §10.4).
 * Cocircular (det ~ 0 relative to its terms) is NOT inside.
 */
export function incircleStrict(
  ax: number, ay: number,
  bx: number, by: number,
  cx: number, cy: number,
  dx: number, dy: number,
): boolean {
  const adx = ax - dx;
  const ady = ay - dy;
  const bdx = bx - dx;
  const bdy = by - dy;
  const cdx = cx - dx;
  const cdy = cy - dy;
  const abdet = adx * bdy - bdx * ady;
  const bcdet = bdx * cdy - cdx * bdy;
  const cadet = cdx * ady - adx * cdy;
  const alift = adx * adx + ady * ady;
  const blift = bdx * bdx + bdy * bdy;
  const clift = cdx * cdx + cdy * cdy;
  const t1 = alift * bcdet;
  const t2 = blift * cadet;
  const t3 = clift * abdet;
  const det = t1 + t2 + t3;
  const scale = Math.abs(t1) + Math.abs(t2) + Math.abs(t3);
  if (Math.abs(det) > SURFACE_PREDICATE_EPS * scale) return det > 0;
  // Filter fallback: near-zero determinant decided exactly
  // (double-double), still strictly-inside only — a truly
  // cocircular point has determinant 0 and is not inside.
  return (
    incircleSignExact(ax, ay, bx, by, cx, cy, dx, dy) >
    SURFACE_PREDICATE_EPS * scale
  );
}

/**
 * Double-double (compensated) arithmetic for the incircle
 * filter fallback (review B1/M3): when the plain determinant
 * is within the relative epsilon of zero — skinny hull
 * triangles, near-collinear boundary points, far
 * supertriangle vertices — its sign is decided by a
 * double-double recomputation (~106-bit significand) instead
 * of declaring cocircular. Without this, a jittered grid's
 * hull-edge triangles (circumradius >> extent) were stolen
 * by the supertriangle at every retry factor and the hull
 * coverage proof rightly refused a buildable site.
 */
type DD = readonly [number, number];

function twoSum(a: number, b: number): DD {
  const s = a + b;
  const bb = s - a;
  const err = a - (s - bb) + (b - bb);
  return [s, err];
}

function split(a: number): DD {
  const c = 134217729 * a; // 2^27 + 1
  const hi = c - (c - a);
  return [hi, a - hi];
}

function twoProduct(a: number, b: number): DD {
  const p = a * b;
  const [ah, al] = split(a);
  const [bh, bl] = split(b);
  const err = ah * bh - p + ah * bl + al * bh + al * bl;
  return [p, err];
}

function ddAdd(x: DD, y: DD): DD {
  const [s, e] = twoSum(x[0], y[0]);
  const t = e + (x[1] + y[1]);
  const hi = s + t;
  return [hi, t - (hi - s)];
}

function ddMul(x: DD, y: DD): DD {
  const [p, e] = twoProduct(x[0], y[0]);
  const t = e + (x[0] * y[1] + x[1] * y[0]);
  const hi = p + t;
  return [hi, t - (hi - p)];
}

function ddSub(x: DD, y: DD): DD {
  return ddAdd(x, [-y[0], -y[1]]);
}

/** Sign of the incircle determinant in double-double. */
export function incircleSignExact(
  ax: number, ay: number,
  bx: number, by: number,
  cx: number, cy: number,
  dx: number, dy: number,
): number {
  const adx = ax - dx;
  const ady = ay - dy;
  const bdx = bx - dx;
  const bdy = by - dy;
  const cdx = cx - dx;
  const cdy = cy - dy;
  const abdet = ddSub(twoProduct(adx, bdy), twoProduct(bdx, ady));
  const bcdet = ddSub(twoProduct(bdx, cdy), twoProduct(cdx, bdy));
  const cadet = ddSub(twoProduct(cdx, ady), twoProduct(adx, cdy));
  const alift = ddAdd(twoProduct(adx, adx), twoProduct(ady, ady));
  const blift = ddAdd(twoProduct(bdx, bdx), twoProduct(bdy, bdy));
  const clift = ddAdd(twoProduct(cdx, cdx), twoProduct(cdy, cdy));
  const det = ddAdd(
    ddAdd(ddMul(alift, bcdet), ddMul(blift, cadet)),
    ddMul(clift, abdet),
  );
  return det[0] + det[1];
}
