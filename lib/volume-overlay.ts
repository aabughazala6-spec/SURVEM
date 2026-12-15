/**
 * Volume overlay geometry — SURVEM-PS-17 P-02 (D-214/D-216).
 *
 * The exact fragment machinery behind lib/volume-engine.ts:
 * plane triangles over shifted plan coordinates, convex
 * hull area, Sutherland–Hodgman clipping of a base
 * triangle against a comparison triangle, zero-line split
 * and exact linear integration. Split from the engine by
 * the 500-line rule; pure, no Dexie.
 */
import type { SurfaceRecord } from "./surface-types";

export interface PlaneTri {
  /** Shifted plan coords of the three vertices. */
  x: [number, number, number];
  y: [number, number, number];
  /** Height plane z = a·x + b·y + c over shifted coords. */
  a: number;
  b: number;
  c: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  area: number;
}

export interface FragmentVertex {
  x: number;
  y: number;
  d: number;
}

export function buildTriangles(
  surface: SurfaceRecord,
  originX: number,
  originY: number,
): PlaneTri[] | null {
  const tris: PlaneTri[] = [];
  for (const tri of surface.triangles) {
    const pts = tri.map((index) => surface.points[index]);
    if (pts.some((point) => point === undefined)) return null;
    const [p0, p1, p2] = pts as [
      NonNullable<(typeof pts)[number]>,
      NonNullable<(typeof pts)[number]>,
      NonNullable<(typeof pts)[number]>,
    ];
    const x: [number, number, number] = [
      p0.easting - originX,
      p1.easting - originX,
      p2.easting - originX,
    ];
    const y: [number, number, number] = [
      p0.northing - originY,
      p1.northing - originY,
      p2.northing - originY,
    ];
    const z: [number, number, number] = [
      p0.elevation,
      p1.elevation,
      p2.elevation,
    ];
    if (
      ![...x, ...y, ...z].every((value) => Number.isFinite(value))
    ) {
      return null;
    }
    const det =
      (x[1] - x[0]) * (y[2] - y[0]) -
      (x[2] - x[0]) * (y[1] - y[0]);
    if (!(det > 0)) return null;
    const a =
      ((z[1] - z[0]) * (y[2] - y[0]) -
        (z[2] - z[0]) * (y[1] - y[0])) /
      det;
    const b =
      ((x[1] - x[0]) * (z[2] - z[0]) -
        (x[2] - x[0]) * (z[1] - z[0])) /
      det;
    tris.push({
      x,
      y,
      a,
      b,
      c: z[0] - a * x[0] - b * y[0],
      minX: Math.min(x[0], x[1], x[2]),
      maxX: Math.max(x[0], x[1], x[2]),
      minY: Math.min(y[0], y[1], y[2]),
      maxY: Math.max(y[0], y[1], y[2]),
      area: det / 2,
    });
  }
  return tris;
}

/** Convex hull area (monotone chain) over shifted points. */
export function hullArea(surface: SurfaceRecord): number {
  const origin = surface.points[0] as SurfaceRecord["points"][number];
  const points = surface.points
    .map(
      (point) =>
        [
          point.easting - origin.easting,
          point.northing - origin.northing,
        ] as const,
    )
    .sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const cross = (
    o: readonly [number, number],
    a: readonly [number, number],
    b: readonly [number, number],
  ): number =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Array<readonly [number, number]> = [];
  for (const point of points) {
    while (
      lower.length >= 2 &&
      cross(
        lower[lower.length - 2] as readonly [number, number],
        lower[lower.length - 1] as readonly [number, number],
        point,
      ) <= 0
    ) {
      lower.pop();
    }
    lower.push(point);
  }
  const upper: Array<readonly [number, number]> = [];
  for (let i = points.length - 1; i >= 0; i -= 1) {
    const point = points[i] as readonly [number, number];
    while (
      upper.length >= 2 &&
      cross(
        upper[upper.length - 2] as readonly [number, number],
        upper[upper.length - 1] as readonly [number, number],
        point,
      ) <= 0
    ) {
      upper.pop();
    }
    upper.push(point);
  }
  const hull = [...lower.slice(0, -1), ...upper.slice(0, -1)];
  let twice = 0;
  for (let i = 0; i < hull.length; i += 1) {
    const p = hull[i] as readonly [number, number];
    const q = hull[(i + 1) % hull.length] as readonly [number, number];
    twice += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(twice) / 2;
}

/** Signed area of a fragment polygon (CCW positive). */
export function polygonArea(polygon: readonly FragmentVertex[]): number {
  let twice = 0;
  for (let i = 0; i < polygon.length; i += 1) {
    const p = polygon[i] as FragmentVertex;
    const q = polygon[(i + 1) % polygon.length] as FragmentVertex;
    twice += p.x * q.y - q.x * p.y;
  }
  return twice / 2;
}

/** Exact integral of linear d over a fragment polygon. */
function polygonIntegral(
  polygon: readonly FragmentVertex[],
): number {
  let total = 0;
  const origin = polygon[0] as FragmentVertex;
  for (let i = 1; i + 1 < polygon.length; i += 1) {
    const p = polygon[i] as FragmentVertex;
    const q = polygon[i + 1] as FragmentVertex;
    const twiceArea =
      (p.x - origin.x) * (q.y - origin.y) -
      (q.x - origin.x) * (p.y - origin.y);
    total += (twiceArea / 2) * ((origin.d + p.d + q.d) / 3);
  }
  return total;
}

/** Clip a fragment to d ≥ 0 (keepPositive) or d ≤ 0. */
function clipByZeroLine(
  polygon: readonly FragmentVertex[],
  keepPositive: boolean,
): FragmentVertex[] {
  const inside = (vertex: FragmentVertex): boolean =>
    keepPositive ? vertex.d >= 0 : vertex.d <= 0;
  const out: FragmentVertex[] = [];
  for (let i = 0; i < polygon.length; i += 1) {
    const current = polygon[i] as FragmentVertex;
    const previous = polygon[
      (i + polygon.length - 1) % polygon.length
    ] as FragmentVertex;
    const currentIn = inside(current);
    const previousIn = inside(previous);
    if (currentIn !== previousIn) {
      const t = previous.d / (previous.d - current.d);
      out.push({
        x: previous.x + (current.x - previous.x) * t,
        y: previous.y + (current.y - previous.y) * t,
        d: 0,
      });
    }
    if (currentIn) out.push(current);
  }
  return out;
}

export interface VolumeAccumulator {
  cut: number;
  fill: number;
  area: number;
  fragments: number;
}

/** Integrate one fragment, split by the zero line (D-216). */
export function integrateFragment(
  polygon: FragmentVertex[],
  acc: VolumeAccumulator,
): void {
  if (polygon.length < 3) return;
  const area = polygonArea(polygon);
  if (!(area > 0)) return;
  acc.area += area;
  acc.fragments += 1;
  const positive = clipByZeroLine(polygon, true);
  if (positive.length >= 3) acc.fill += polygonIntegral(positive);
  const negative = clipByZeroLine(polygon, false);
  if (negative.length >= 3) acc.cut -= polygonIntegral(negative);
}

/** Clip base triangle against comparison triangle. */
export function overlayFragment(
  base: PlaneTri,
  comparison: PlaneTri,
): FragmentVertex[] {
  let polygon: FragmentVertex[] = [0, 1, 2].map((i) => {
    const x = base.x[i] as number;
    const y = base.y[i] as number;
    return {
      x,
      y,
      d:
        comparison.a * x +
        comparison.b * y +
        comparison.c -
        (base.a * x + base.b * y + base.c),
    };
  });
  for (let edge = 0; edge < 3 && polygon.length > 0; edge += 1) {
    const ax = comparison.x[edge] as number;
    const ay = comparison.y[edge] as number;
    const bx = comparison.x[(edge + 1) % 3] as number;
    const by = comparison.y[(edge + 1) % 3] as number;
    const ex = bx - ax;
    const ey = by - ay;
    const side = (vertex: FragmentVertex): number =>
      ex * (vertex.y - ay) - ey * (vertex.x - ax);
    const out: FragmentVertex[] = [];
    for (let i = 0; i < polygon.length; i += 1) {
      const current = polygon[i] as FragmentVertex;
      const previous = polygon[
        (i + polygon.length - 1) % polygon.length
      ] as FragmentVertex;
      const currentSide = side(current);
      const previousSide = side(previous);
      const currentIn = currentSide >= 0;
      const previousIn = previousSide >= 0;
      if (currentIn !== previousIn) {
        const t = previousSide / (previousSide - currentSide);
        out.push({
          x: previous.x + (current.x - previous.x) * t,
          y: previous.y + (current.y - previous.y) * t,
          d: previous.d + (current.d - previous.d) * t,
        });
      }
      if (currentIn) out.push(current);
    }
    polygon = out;
  }
  return polygon;
}

