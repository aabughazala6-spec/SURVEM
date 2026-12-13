/**
 * Traverse pure-function tests — SURVEM-PS-05 P-02 (§5.2, §8 AC-01/AC-02/AC-06).
 *
 * Ground truth is known solutions, not the implementation itself:
 * the 100×100 square (azimuth propagation returns to 0° after 4
 * legs, angular misclosure 0), a hand-solved misclosed link
 * traverse, and compass corrections checked station by station.
 * Tolerances are the spec's own: 1 mm / 0.0003° (§5.4).
 *
 * Two spec-wording notes are covered here (see `lib/traverse.ts`):
 * the link angle correction uses `+e_a / n` (the spec's blanket
 * `−e_a / n` has the wrong sign for links), and AC-06's "sum of
 * corrections" is tested as the property that actually holds —
 * the closing station's correction is exactly `−e`.
 */
import { describe, expect, it } from "vitest";
import { COGO_ANGLE_TOLERANCE_DEG, COGO_DISTANCE_TOLERANCE_M } from "../cogo-types";
import {
  computeTraverse,
  encodeTraverseDerivedFrom,
  rawCircleReadingToInteriorAngle,
  reduceSlopeDistance,
} from "../traverse";
import { TraverseError, type TraverseComputeInput } from "../traverse-types";

const MM = COGO_DISTANCE_TOLERANCE_M;
const DEG = COGO_ANGLE_TOLERANCE_DEG;

function expectTraverseError(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(TraverseError);
    expect((error as TraverseError).code).toBe(code);
    return;
  }
  throw new Error(`expected TraverseError ${code}, but nothing was thrown`);
}

/** 100×100 closed square A→D→C→B→A, start azimuth 0° (north). */
function squareClosed(overrides?: {
  legAngles?: number[];
  legDistances?: number[];
}): TraverseComputeInput {
  const angles = overrides?.legAngles ?? [90, 90, 90, 90];
  const distances = overrides?.legDistances ?? [100, 100, 100, 100];
  const pairs: Array<[string, string]> = [
    ["A", "D"],
    ["D", "C"],
    ["C", "B"],
    ["B", "A"],
  ];
  return {
    type: "closed",
    start: { easting: 0, northing: 0 },
    startAzimuthDeg: 0,
    closingPoint: { easting: 0, northing: 0 },
    legs: pairs.map(([fromCode, toCode], i) => ({
      fromCode,
      toCode,
      angleDeg: angles[i],
      horizontalDistance: distances[i],
    })),
  };
}

/**
 * Link traverse S0(0,0) → S1 → S2(100,100), start azimuth 0°.
 * Perfect when the second angle and the closing angle are 90° and
 * the known closing azimuth is 180°; perturb `secondAngle` to
 * misclose it.
 */
function linkTraverse(overrides?: {
  secondAngle?: number;
  closingAngle?: number;
  closingAzimuth?: number;
}): TraverseComputeInput {
  const input: TraverseComputeInput = {
    type: "link",
    start: { easting: 0, northing: 0 },
    startAzimuthDeg: 0,
    closingPoint: { easting: 100, northing: 100 },
    legs: [
      { fromCode: "S0", toCode: "S1", angleDeg: 90, horizontalDistance: 100 },
      {
        fromCode: "S1",
        toCode: "S2",
        angleDeg: overrides?.secondAngle ?? 90,
        horizontalDistance: 100,
      },
    ],
  };
  if (overrides?.closingAzimuth !== undefined) {
    input.closingAzimuthDeg = overrides.closingAzimuth;
  } else {
    input.closingAzimuthDeg = 180;
  }
  if (overrides?.closingAngle !== undefined) {
    input.closingStationAngleDeg = overrides.closingAngle;
  } else {
    input.closingStationAngleDeg = 90;
  }
  return input;
}

describe("closed square (§5.2, AC-01)", () => {
  it("100×100 square: azimuths 0/90/180/270, zero misclosure, perfect precision", () => {
    const r = computeTraverse(squareClosed());
    expect(r.angularMisclosure).toBeCloseTo(0, DEG);
    expect(r.angleCorrectionDeg).toBeCloseTo(0, DEG);
    expect(r.legAzimuths).toHaveLength(4);
    expect(r.legAzimuths[0]).toBeCloseTo(0, DEG);
    expect(r.legAzimuths[1]).toBeCloseTo(90, DEG);
    expect(r.legAzimuths[2]).toBeCloseTo(180, DEG);
    expect(r.legAzimuths[3]).toBeCloseTo(270, DEG);
    expect(r.linearMisclosure).toBeLessThan(MM);
    expect(r.relativePrecision).toBeNull();
    expect(r.exceedsTolerance).toBe(false);
    expect(r.totalLength).toBeCloseTo(400, MM);
    const corners: Array<[number, number]> = [
      [0, 0],
      [0, 100],
      [100, 100],
      [100, 0],
      [0, 0],
    ];
    r.unadjustedCoordinates.forEach((pt, i) => {
      expect(pt.easting).toBeCloseTo(corners[i][0], MM);
      expect(pt.northing).toBeCloseTo(corners[i][1], MM);
    });
    // Start station never moves; adjusted == unadjusted here.
    expect(r.corrections[0].dE).toBeCloseTo(0, MM);
    expect(r.corrections[0].dN).toBeCloseTo(0, MM);
    expect(r.adjustedCoordinates[4].easting).toBeCloseTo(0, MM);
    expect(r.adjustedCoordinates[4].northing).toBeCloseTo(0, MM);
  });

  it("determinism (AC-02): same input gives the identical result", () => {
    const a = computeTraverse(squareClosed());
    const b = computeTraverse(squareClosed());
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

describe("closed traverse with angular misclosure", () => {
  it("one angle +0.01° (36″): e_a = 0.01°, correction −0.0025°/angle, no exceed (limit 60″)", () => {
    const r = computeTraverse(squareClosed({ legAngles: [90, 90.01, 90, 90] }));
    expect(r.angularMisclosure).toBeCloseTo(0.01, DEG);
    expect(r.angleCorrectionDeg).toBeCloseTo(-0.0025, DEG);
    expect(r.exceedsTolerance).toBe(false);
    // Hand-computed linear misclosure on corrected coordinates.
    expect(r.linearMisclosureE).toBeCloseTo(0.00873, 3);
    expect(r.linearMisclosureN).toBeCloseTo(0.00873, 3);
    expect(r.linearMisclosure).toBeCloseTo(0.01234, 3);
    expect(r.relativePrecision).not.toBeNull();
    expect(r.relativePrecision as number).toBeGreaterThan(5000);
    // Adjusted closing station is the known point (AC-06).
    const closing = r.adjustedCoordinates[4];
    expect(closing.easting).toBeCloseTo(0, MM);
    expect(closing.northing).toBeCloseTo(0, MM);
  });

  it("one angle +0.1° (360″): exceeds the 30″√4 = 60″ limit", () => {
    const r = computeTraverse(squareClosed({ legAngles: [90, 90.1, 90, 90] }));
    expect(r.angularMisclosure).toBeCloseTo(0.1, DEG);
    expect(r.exceedsTolerance).toBe(true);
  });
});

describe("link traverse (§5.2)", () => {
  it("perfect link: e_a = 0, S2 = (100, 100), perfect precision", () => {
    const r = computeTraverse(linkTraverse());
    expect(r.angularMisclosure).toBeCloseTo(0, DEG);
    expect(r.angleCorrectionDeg).toBeCloseTo(0, DEG);
    expect(r.legAzimuths).toHaveLength(2);
    expect(r.legAzimuths[0]).toBeCloseTo(0, DEG);
    expect(r.legAzimuths[1]).toBeCloseTo(90, DEG);
    expect(r.unadjustedCoordinates[2].easting).toBeCloseTo(100, MM);
    expect(r.unadjustedCoordinates[2].northing).toBeCloseTo(100, MM);
    expect(r.linearMisclosure).toBeLessThan(MM);
    expect(r.relativePrecision).toBeNull();
    expect(r.exceedsTolerance).toBe(false);
  });

  it("second angle +0.02°: e_a = −0.02°, correction −0.01°/angle, end azimuth closes to 180°", () => {
    const r = computeTraverse(linkTraverse({ secondAngle: 90.02 }));
    expect(r.angularMisclosure).toBeCloseTo(-0.02, DEG);
    // Link sign: c = +e_a / n (see lib/traverse.ts SIGN NOTE).
    expect(r.angleCorrectionDeg).toBeCloseTo(-0.01, DEG);
    // Corrected end azimuth equals the known closing azimuth exactly.
    const alphaEnd =
      r.legAzimuths[1] + 180 - (90 + r.angleCorrectionDeg);
    expect(((alphaEnd % 360) + 360) % 360).toBeCloseTo(180, DEG);
    // Hand-computed linear misclosure on corrected coordinates.
    expect(r.linearMisclosureE).toBeCloseTo(-0.0000015, 4);
    expect(r.linearMisclosureN).toBeCloseTo(0.0174533, 4);
    expect(r.relativePrecision).not.toBeNull();
    expect(Math.abs((r.relativePrecision as number) - 11459.16)).toBeLessThan(1);
    // Angular 72″ exceeds 30″√3 ≈ 52″ → flagged, not blocked.
    expect(r.exceedsTolerance).toBe(true);
    const closing = r.adjustedCoordinates[2];
    expect(closing.easting).toBeCloseTo(100, MM);
    expect(closing.northing).toBeCloseTo(100, MM);
  });

  it("no closing azimuth: angular misclosure null, no angle correction, linear closure still measured", () => {
    const input = linkTraverse();
    delete input.closingAzimuthDeg;
    delete input.closingStationAngleDeg;
    const r = computeTraverse(input);
    expect(r.angularMisclosure).toBeNull();
    expect(r.angleCorrectionDeg).toBe(0);
    expect(r.linearMisclosure).toBeLessThan(MM);
    expect(r.exceedsTolerance).toBe(false);
  });

  it("closing azimuth without a closing-station angle: angular misclosure null", () => {
    const input = linkTraverse();
    delete input.closingStationAngleDeg;
    const r = computeTraverse(input);
    expect(r.angularMisclosure).toBeNull();
    expect(r.angleCorrectionDeg).toBe(0);
  });
});

describe("compass corrections (AC-06)", () => {
  it("square with the last leg 100.05 m: corrections proportional to cumulative length", () => {
    const r = computeTraverse(squareClosed({ legDistances: [100, 100, 100, 100.05] }));
    expect(r.angularMisclosure).toBeCloseTo(0, DEG);
    expect(r.linearMisclosureE).toBeCloseTo(-0.05, MM);
    expect(r.linearMisclosureN).toBeCloseTo(0, MM);
    expect(r.relativePrecision).not.toBeNull();
    expect(Math.abs((r.relativePrecision as number) - 8001)).toBeLessThan(1);
    expect(r.exceedsTolerance).toBe(false);
    // Cumulative corrections: −e_E · (L_i / L), L = 400.05.
    expect(r.corrections[1].dE).toBeCloseTo(0.0124984, 4);
    expect(r.corrections[2].dE).toBeCloseTo(0.0249969, 4);
    expect(r.corrections[3].dE).toBeCloseTo(0.0374953, 4);
    // The closing station's correction is exactly −e (the property
    // that holds); the *sum* of all cumulative corrections is not
    // −e — AC-06's "sum" wording does not hold for cumulative
    // per-station corrections as §5.2 defines them.
    expect(r.corrections[4].dE + r.linearMisclosureE).toBeCloseTo(0, MM);
    const closing = r.adjustedCoordinates[4];
    expect(closing.easting).toBeCloseTo(0, MM);
    expect(closing.northing).toBeCloseTo(0, MM);
  });

  it("last leg 100.10 m: relative precision ≈ 1:4,001, exceeds 1:5,000", () => {
    const r = computeTraverse(squareClosed({ legDistances: [100, 100, 100, 100.1] }));
    expect(r.linearMisclosure).toBeCloseTo(0.1, MM);
    expect(r.relativePrecision).not.toBeNull();
    expect(r.relativePrecision as number).toBeLessThan(5000);
    expect(r.exceedsTolerance).toBe(true);
  });
});

describe("degenerate inputs (§5.3, D-49)", () => {
  it("fewer than 3 stations", () => {
    expectTraverseError(
      () =>
        computeTraverse({
          type: "link",
          start: { easting: 0, northing: 0 },
          startAzimuthDeg: 0,
          closingPoint: { easting: 100, northing: 0 },
          legs: [{ fromCode: "A", toCode: "B", angleDeg: 90, horizontalDistance: 100 }],
        }),
      "traverse-too-few-stations",
    );
    expectTraverseError(
      () =>
        computeTraverse({
          type: "closed",
          start: { easting: 0, northing: 0 },
          startAzimuthDeg: 0,
          closingPoint: { easting: 0, northing: 0 },
          legs: [
            { fromCode: "A", toCode: "B", angleDeg: 90, horizontalDistance: 100 },
            { fromCode: "B", toCode: "A", angleDeg: 90, horizontalDistance: 100 },
          ],
        }),
      "traverse-too-few-stations",
    );
  });

  it("duplicate station code (link A→B→A)", () => {
    expectTraverseError(
      () =>
        computeTraverse({
          type: "link",
          start: { easting: 0, northing: 0 },
          startAzimuthDeg: 0,
          closingPoint: { easting: 0, northing: 0 },
          legs: [
            { fromCode: "A", toCode: "B", angleDeg: 90, horizontalDistance: 100 },
            { fromCode: "B", toCode: "A", angleDeg: 90, horizontalDistance: 100 },
          ],
        }),
      "duplicate-station-code",
    );
  });

  it("duplicate station code under identity (closed A→B→a→D→A, P-07 M2)", () => {
    // "a" is station A under trim + case-fold identity: an
    // intermediate repeat of the start station, not a new station.
    expectTraverseError(
      () =>
        computeTraverse({
          type: "closed",
          start: { easting: 0, northing: 0 },
          startAzimuthDeg: 0,
          closingPoint: { easting: 0, northing: 0 },
          legs: [
            { fromCode: "A", toCode: "B", angleDeg: 90, horizontalDistance: 100 },
            { fromCode: "B", toCode: "a", angleDeg: 90, horizontalDistance: 100 },
            { fromCode: "a", toCode: "D", angleDeg: 90, horizontalDistance: 100 },
            { fromCode: "D", toCode: "A", angleDeg: 90, horizontalDistance: 100 },
          ],
        }),
      "duplicate-station-code",
    );
  });

  it("closing station angle on a closed traverse (P-07 m7)", () => {
    const input = squareClosed();
    input.closingStationAngleDeg = 90;
    expectTraverseError(
      () => computeTraverse(input),
      "closing-station-angle-for-closed",
    );
  });

  it("legs not chained", () => {
    expectTraverseError(
      () =>
        computeTraverse({
          type: "link",
          start: { easting: 0, northing: 0 },
          startAzimuthDeg: 0,
          closingPoint: { easting: 100, northing: 100 },
          legs: [
            { fromCode: "A", toCode: "B", angleDeg: 90, horizontalDistance: 100 },
            { fromCode: "C", toCode: "D", angleDeg: 90, horizontalDistance: 100 },
          ],
        }),
      "legs-not-chained",
    );
  });

  it("closed traverse not returning to the start station", () => {
    const input = squareClosed();
    input.legs[3].toCode = "X";
    expectTraverseError(() => computeTraverse(input), "legs-not-chained");
  });

  it("leg distance zero or negative", () => {
    expectTraverseError(
      () => computeTraverse(squareClosed({ legDistances: [100, 0, 100, 100] })),
      "leg-distance-not-positive",
    );
    expectTraverseError(
      () => computeTraverse(squareClosed({ legDistances: [100, -5, 100, 100] })),
      "leg-distance-not-positive",
    );
  });

  it("interior angle 0 or 360", () => {
    expectTraverseError(
      () => computeTraverse(squareClosed({ legAngles: [0, 90, 90, 90] })),
      "interior-angle-out-of-range",
    );
    expectTraverseError(
      () => computeTraverse(squareClosed({ legAngles: [360, 90, 90, 90] })),
      "interior-angle-out-of-range",
    );
  });

  it("closing azimuth in a closed traverse", () => {
    const input = squareClosed();
    input.closingAzimuthDeg = 180;
    expectTraverseError(() => computeTraverse(input), "closing-azimuth-for-closed");
  });

  it("non-finite angle", () => {
    const input = squareClosed();
    input.legs[0].angleDeg = Number.NaN;
    expectTraverseError(() => computeTraverse(input), "invalid-input");
  });

  it("closing-station angle out of range", () => {
    const input = linkTraverse({ closingAngle: 0 });
    expectTraverseError(() => computeTraverse(input), "interior-angle-out-of-range");
  });
});

describe("entry conversions and encoding (D-40, D-41, §4.4)", () => {
  it("raw circle reading to interior angle: θ = (360° − φ) mod 360", () => {
    expect(rawCircleReadingToInteriorAngle(90)).toBeCloseTo(270, DEG);
    expect(rawCircleReadingToInteriorAngle(270)).toBeCloseTo(90, DEG);
    expect(rawCircleReadingToInteriorAngle(0)).toBe(0);
    expect(rawCircleReadingToInteriorAngle(360)).toBe(0);
  });

  it("slope distance reduction: slopeDist × cos(vAngle)", () => {
    expect(reduceSlopeDistance(100, 0)).toBeCloseTo(100, MM);
    expect(reduceSlopeDistance(100, 60)).toBeCloseTo(50, MM);
    expect(reduceSlopeDistance(100, -60)).toBeCloseTo(50, MM);
    expect(() => reduceSlopeDistance(100, 90)).toThrow(TraverseError);
    expect(() => reduceSlopeDistance(0, 0)).toThrow(TraverseError);
    expect(() => reduceSlopeDistance(-5, 0)).toThrow(TraverseError);
  });

  it("derivedFrom encoding: trav:<runId>:<stationCode>:v=<version>", () => {
    expect(encodeTraverseDerivedFrom("9f2a", "S2", 7)).toBe("trav:9f2a:S2:v=7");
  });
});
