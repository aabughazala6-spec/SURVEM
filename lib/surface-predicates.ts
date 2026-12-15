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
  return det > SURFACE_PREDICATE_EPS * scale;
}
