/**
 * COGO pure-function tests — SURVEM-PS-04 P-02 (§5.2, §8 AC-01/AC-02/AC-06).
 *
 * Ground truth is known solutions, not the implementation itself:
 * the 3-4-5 triangle, a 45° azimuth, a 100×100 square, and hand-solved
 * intersections. Tolerances are the spec's own: 1 mm / 0.0003° (§5.4).
 */
import { describe, expect, it } from "vitest";
import {
  angle,
  bearingBearing,
  distanceDistance,
  forward,
  inverse,
  offset,
  polygon,
} from "../cogo";
import {
  COGO_ANGLE_TOLERANCE_DEG,
  COGO_DISTANCE_TOLERANCE_M,
  CogoError,
} from "../cogo-types";

const MM = COGO_DISTANCE_TOLERANCE_M;
const DEG = COGO_ANGLE_TOLERANCE_DEG;

function expectCogoError(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(CogoError);
    expect((error as CogoError).code).toBe(code);
    return;
  }
  throw new Error(`expected CogoError ${code}, but nothing was thrown`);
}

describe("inverse (§5.2, AC-01)", () => {
  it("3-4-5 triangle: distance 5, azimuth atan2(3, 4)", () => {
    const r = inverse({ easting: 0, northing: 0 }, { easting: 3, northing: 4 });
    expect(r.distance).toBeCloseTo(5, 9);
    expect(r.azimuth).toBeCloseTo(36.86989764584402, 9);
    expect(r.deltaH).toBeUndefined();
    expect(r.distance3d).toBeUndefined();
  });

  it("cardinal directions normalize to 0 / 90 / 180 / 270", () => {
    const origin = { easting: 100, northing: 100 };
    expect(inverse(origin, { easting: 100, northing: 200 }).azimuth).toBeCloseTo(0, 9);
    expect(inverse(origin, { easting: 200, northing: 100 }).azimuth).toBeCloseTo(90, 9);
    expect(inverse(origin, { easting: 100, northing: 0 }).azimuth).toBeCloseTo(180, 9);
    expect(inverse(origin, { easting: 0, northing: 100 }).azimuth).toBeCloseTo(270, 9);
  });

  it("returns deltaH and 3D distance only when both points have elevations (D-32)", () => {
    const r = inverse(
      { easting: 0, northing: 0, elevation: 10 },
      { easting: 3, northing: 4, elevation: 14 },
    );
    expect(r.distance).toBeCloseTo(5, 9);
    expect(r.deltaH).toBeCloseTo(4, 9);
    expect(r.distance3d).toBeCloseTo(Math.sqrt(41), 9);
    const flat = inverse(
      { easting: 0, northing: 0, elevation: 10 },
      { easting: 3, northing: 4, elevation: null },
    );
    expect(flat.deltaH).toBeUndefined();
    expect(flat.distance3d).toBeUndefined();
  });

  it("coincident points throw the named error (D-33)", () => {
    expectCogoError(
      () => inverse({ easting: 5, northing: 5 }, { easting: 5, northing: 5 }),
      "coincident-points",
    );
  });

  it("rejects non-finite coordinates", () => {
    expectCogoError(
      () => inverse({ easting: Number.NaN, northing: 0 }, { easting: 1, northing: 1 }),
      "invalid-input",
    );
  });
});

describe("forward (§5.2, AC-02 round-trip)", () => {
  it("45° for 100 m from the origin", () => {
    const p = forward({ easting: 0, northing: 0 }, 45, 100);
    expect(p.easting).toBeCloseTo(100 * Math.SQRT1_2, 9);
    expect(p.northing).toBeCloseTo(100 * Math.SQRT1_2, 9);
  });

  it("forward then inverse returns the start point (AC-02)", () => {
    const start = { easting: 100, northing: 200 };
    const end = forward(start, 123.4567, 250.5);
    const back = inverse(end, start);
    expect(back.distance).toBeCloseTo(250.5, 9);
    // Return azimuth is the forward azimuth + 180 (mod 360).
    expect(back.azimuth).toBeCloseTo(303.4567, 9);
    const there = inverse(start, end);
    expect(there.distance).toBeCloseTo(250.5, 9);
    expect(there.azimuth).toBeCloseTo(123.4567, 9);
  });

  it("zero or negative distance throws (D-33)", () => {
    expectCogoError(() => forward({ easting: 0, northing: 0 }, 45, 0), "distance-not-positive");
    expectCogoError(() => forward({ easting: 0, northing: 0 }, 45, -10), "distance-not-positive");
  });

  it("azimuth 360 behaves as 0, negative azimuths wrap", () => {
    const a = forward({ easting: 0, northing: 0 }, 360, 10);
    const b = forward({ easting: 0, northing: 0 }, 0, 10);
    expect(a.easting).toBeCloseTo(b.easting, 9);
    expect(a.northing).toBeCloseTo(b.northing, 9);
    const c = forward({ easting: 0, northing: 0 }, -90, 10);
    expect(c.easting).toBeCloseTo(-10, 9);
    expect(c.northing).toBeCloseTo(0, 9);
  });
});

describe("angle (§5.2)", () => {
  it("clockwise from north to east is 90°", () => {
    const a = angle(
      { easting: 0, northing: 0 },
      { easting: 0, northing: 1 },
      { easting: 1, northing: 0 },
    );
    expect(a.angle).toBeCloseTo(90, 9);
  });

  it("clockwise from east to north wraps to 270°", () => {
    const a = angle(
      { easting: 0, northing: 0 },
      { easting: 1, northing: 0 },
      { easting: 0, northing: 1 },
    );
    expect(a.angle).toBeCloseTo(270, 9);
  });

  it("straight back along the same line is 180°, same direction is 0°", () => {
    const at = { easting: 0, northing: 0 };
    expect(angle(at, { easting: 0, northing: 1 }, { easting: 0, northing: -1 }).angle).toBeCloseTo(180, 9);
    expect(angle(at, { easting: 0, northing: 1 }, { easting: 0, northing: 2 }).angle).toBeCloseTo(0, 9);
  });

  it("vertex coinciding with an arm throws (D-33)", () => {
    expectCogoError(
      () => angle({ easting: 0, northing: 0 }, { easting: 0, northing: 0 }, { easting: 1, northing: 0 }),
      "coincident-points",
    );
  });
});

describe("bearing–bearing intersection (§5.2)", () => {
  it("45° from (0,0) and 315° from (100,0) meet at (50,50)", () => {
    const p = bearingBearing(
      { easting: 0, northing: 0 },
      45,
      { easting: 100, northing: 0 },
      315,
    );
    expect(p.easting).toBeCloseTo(50, 9);
    expect(p.northing).toBeCloseTo(50, 9);
  });

  it("parallel bearings throw (D-33)", () => {
    expectCogoError(
      () => bearingBearing({ easting: 0, northing: 0 }, 45, { easting: 100, northing: 0 }, 45),
      "parallel-bearings",
    );
    // Opposite directions are parallel too.
    expectCogoError(
      () => bearingBearing({ easting: 0, northing: 0 }, 45, { easting: 100, northing: 0 }, 225),
      "parallel-bearings",
    );
  });

  it("an intersection behind a station throws (D-33)", () => {
    // Both rays point north from different eastings: the lines cross
    // only if extended backwards, so the forward rays never meet.
    expectCogoError(
      () => bearingBearing({ easting: 0, northing: 0 }, 0, { easting: 100, northing: 0 }, 90),
      "intersection-behind-station",
    );
  });
});

describe("distance–distance intersection (§5.2)", () => {
  it("two 5 m circles 6 m apart give (3, 4) and (3, −4)", () => {
    const r = distanceDistance(
      { easting: 0, northing: 0 },
      5,
      { easting: 6, northing: 0 },
      5,
    );
    expect(r.solutions).toHaveLength(2);
    expect(r.solutions[0].easting).toBeCloseTo(3, 9);
    expect(r.solutions[0].northing).toBeCloseTo(4, 9);
    expect(r.solutions[1].easting).toBeCloseTo(3, 9);
    expect(r.solutions[1].northing).toBeCloseTo(-4, 9);
    // Both solutions really are 5 m from both centres.
    for (const s of r.solutions) {
      expect(inverse({ easting: 0, northing: 0 }, s).distance).toBeCloseTo(5, 9);
      expect(inverse({ easting: 6, northing: 0 }, s).distance).toBeCloseTo(5, 9);
    }
  });

  it("tangent circles give a single solution", () => {
    const r = distanceDistance(
      { easting: 0, northing: 0 },
      5,
      { easting: 10, northing: 0 },
      5,
    );
    expect(r.solutions).toHaveLength(1);
    expect(r.solutions[0].easting).toBeCloseTo(5, 9);
    expect(r.solutions[0].northing).toBeCloseTo(0, 9);
  });

  it("non-intersecting circles throw (D-33)", () => {
    // Too far apart.
    expectCogoError(
      () => distanceDistance({ easting: 0, northing: 0 }, 5, { easting: 20, northing: 0 }, 5),
      "circles-do-not-intersect",
    );
    // One circle inside the other without touching.
    expectCogoError(
      () => distanceDistance({ easting: 0, northing: 0 }, 10, { easting: 1, northing: 0 }, 2),
      "circles-do-not-intersect",
    );
    // Coincident centres.
    expectCogoError(
      () => distanceDistance({ easting: 0, northing: 0 }, 5, { easting: 0, northing: 0 }, 5),
      "circles-do-not-intersect",
    );
  });

  it("zero or negative radius throws", () => {
    expectCogoError(
      () => distanceDistance({ easting: 0, northing: 0 }, 0, { easting: 6, northing: 0 }, 5),
      "distance-not-positive",
    );
  });
});

describe("offset (§5.2, D-25)", () => {
  it("north azimuth: +10 goes east (right), −10 goes west (left)", () => {
    const right = offset({ easting: 0, northing: 0 }, 0, 10);
    expect(right.easting).toBeCloseTo(10, 9);
    expect(right.northing).toBeCloseTo(0, 9);
    const left = offset({ easting: 0, northing: 0 }, 0, -10);
    expect(left.easting).toBeCloseTo(-10, 9);
    expect(left.northing).toBeCloseTo(0, 9);
  });

  it("east azimuth: +10 goes south (right of east)", () => {
    const p = offset({ easting: 100, northing: 100 }, 90, 10);
    expect(p.easting).toBeCloseTo(100, 9);
    expect(p.northing).toBeCloseTo(90, 9);
  });

  it("zero offset throws (D-33)", () => {
    expectCogoError(() => offset({ easting: 0, northing: 0 }, 45, 0), "distance-not-positive");
  });
});

describe("polygon (§5.2, AC-06, D-34)", () => {
  const squareCw = [
    { easting: 0, northing: 0 },
    { easting: 0, northing: 100 },
    { easting: 100, northing: 100 },
    { easting: 100, northing: 0 },
  ];
  const squareCcw = [...squareCw].reverse();

  it("100×100 square: area 10000, perimeter 400, centroid (50,50)", () => {
    const r = polygon(squareCw);
    expect(r.area).toBeCloseTo(10000, 9);
    expect(r.perimeter).toBeCloseTo(400, 9);
    expect(r.centroid.easting).toBeCloseTo(50, 9);
    expect(r.centroid.northing).toBeCloseTo(50, 9);
  });

  it("CW and CCW give identical area and centroid within tolerance (AC-06)", () => {
    const cw = polygon(squareCw);
    const ccw = polygon(squareCcw);
    expect(Math.abs(cw.area - ccw.area)).toBeLessThanOrEqual(MM);
    expect(Math.abs(cw.perimeter - ccw.perimeter)).toBeLessThanOrEqual(MM);
    expect(Math.abs(cw.centroid.easting - ccw.centroid.easting)).toBeLessThanOrEqual(MM);
    expect(Math.abs(cw.centroid.northing - ccw.centroid.northing)).toBeLessThanOrEqual(MM);
    expect(cw.area).toBeGreaterThan(0);
  });

  it("3-4-5 right triangle: area 6, perimeter 12, centroid (4/3, 1)", () => {
    const r = polygon([
      { easting: 0, northing: 0 },
      { easting: 4, northing: 0 },
      { easting: 0, northing: 3 },
    ]);
    expect(r.area).toBeCloseTo(6, 9);
    expect(r.perimeter).toBeCloseTo(12, 9);
    expect(r.centroid.easting).toBeCloseTo(4 / 3, 9);
    expect(r.centroid.northing).toBeCloseTo(1, 9);
  });

  it("auto-closes: an explicit closing vertex changes nothing", () => {
    const open = polygon(squareCw);
    const closed = polygon([...squareCw, { easting: 0, northing: 0 }]);
    expect(closed.area).toBeCloseTo(open.area, 9);
    expect(closed.perimeter).toBeCloseTo(open.perimeter, 9);
  });

  it("fewer than 3 distinct vertices throws (D-33)", () => {
    expectCogoError(
      () => polygon([{ easting: 0, northing: 0 }, { easting: 1, northing: 1 }]),
      "polygon-too-few-vertices",
    );
    expectCogoError(
      () =>
        polygon([
          { easting: 0, northing: 0 },
          { easting: 0, northing: 0 },
          { easting: 1, northing: 1 },
          { easting: 1, northing: 1 },
        ]),
      "polygon-too-few-vertices",
    );
  });

  it("collinear vertices throw — no centroid (D-33)", () => {
    expectCogoError(
      () =>
        polygon([
          { easting: 0, northing: 0 },
          { easting: 1, northing: 1 },
          { easting: 2, northing: 2 },
        ]),
      "degenerate-polygon",
    );
  });

  it("self-intersecting (bow-tie) polygon throws (D-33)", () => {
    expectCogoError(
      () =>
        polygon([
          { easting: 0, northing: 0 },
          { easting: 10, northing: 10 },
          { easting: 10, northing: 0 },
          { easting: 0, northing: 10 },
        ]),
      "self-intersecting-polygon",
    );
  });

  it("tiny convex square at UTM coordinates does not false-positive (P-07 M1)", () => {
    // 0.1 m sides at (500000, 1000000): the grid key
    // cx · 2³² + cy exceeds 2⁵³ here, so neighbouring cells
    // collide into one bucket and an edge is inserted twice —
    // polygon() must still report the convex square, not a
    // self-intersection (the i === j skip in lib/cogo.ts).
    // Area tolerance is loose on purpose: shoelace at UTM
    // magnitude cancels ~5e11 terms down to 0.01, so the
    // double-precision error is ~5e-5 m² (pre-existing
    // behaviour, not a P-07 finding).
    const r = polygon([
      { easting: 500_000, northing: 1_000_000 },
      { easting: 500_000.1, northing: 1_000_000 },
      { easting: 500_000.1, northing: 1_000_000.1 },
      { easting: 500_000, northing: 1_000_000.1 },
    ]);
    expect(r.area).toBeCloseTo(0.01, 3);
    expect(r.perimeter).toBeCloseTo(0.4, 9);
  });

  it("tiny bow-tie at UTM coordinates still throws (P-07 M1)", () => {
    // Same scale as the test above: key collisions must not
    // hide a real self-intersection.
    expectCogoError(
      () =>
        polygon([
          { easting: 500_000, northing: 1_000_000 },
          { easting: 500_000.1, northing: 1_000_000.1 },
          { easting: 500_000.1, northing: 1_000_000 },
          { easting: 500_000, northing: 1_000_000.1 },
        ]),
      "self-intersecting-polygon",
    );
  });

  it("a concave but simple polygon works", () => {
    // L-shape: 10×10 square missing the top-right 5×5 quadrant.
    const r = polygon([
      { easting: 0, northing: 0 },
      { easting: 10, northing: 0 },
      { easting: 10, northing: 5 },
      { easting: 5, northing: 5 },
      { easting: 5, northing: 10 },
      { easting: 0, northing: 10 },
    ]);
    expect(r.area).toBeCloseTo(75, 9);
    expect(r.perimeter).toBeCloseTo(40, 9);
  });

  it("accepts a SurveyPoint-shaped input (easting/northing/elevation)", () => {
    const r = polygon([
      { easting: 0, northing: 0, elevation: 12 },
      { easting: 4, northing: 0, elevation: 12 },
      { easting: 0, northing: 3, elevation: 12 },
    ]);
    expect(r.area).toBeCloseTo(6, 9);
  });

  it("tolerances are the spec's own (1 mm / 0.0003°)", () => {
    expect(MM).toBe(0.001);
    expect(DEG).toBe(0.0003);
  });
});
