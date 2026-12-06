/**
 * COGO angle helpers tests — SURVEM-PS-04 P-02 (§4.3, §4.4, §5.4).
 *
 * Covers D-26 (azimuth convention + DMS input) and D-29 (display
 * rounding vs full-precision storage), plus the `derivedFrom`
 * encoding from §4.4.
 */
import { describe, expect, it } from "vitest";
import {
  degreesToDms,
  encodeDerivedFrom,
  formatArea,
  formatAzimuth,
  formatCoordinate,
  formatDistance,
  normalizeAzimuth,
  parseDms,
  roundForDisplay,
} from "../cogo-angles";
import {
  COGO_DISPLAY_DECIMALS,
  COGO_FUNCTIONS,
  CogoError,
  MAX_POLYGON_VERTICES,
} from "../cogo-types";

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

describe("normalizeAzimuth (D-26, §4.3)", () => {
  it("passes 0–360 through, maps 360 to 0", () => {
    expect(normalizeAzimuth(0)).toBe(0);
    expect(normalizeAzimuth(45.1234)).toBeCloseTo(45.1234, 9);
    expect(normalizeAzimuth(359.9999)).toBeCloseTo(359.9999, 9);
    expect(normalizeAzimuth(360)).toBe(0);
    expect(normalizeAzimuth(720)).toBe(0);
  });

  it("wraps negatives by adding 360", () => {
    expect(normalizeAzimuth(-90)).toBe(270);
    expect(normalizeAzimuth(-1)).toBe(359);
    expect(normalizeAzimuth(-360)).toBe(0);
    expect(normalizeAzimuth(450)).toBe(90);
  });

  it("never returns -0", () => {
    expect(Object.is(normalizeAzimuth(-0), -0)).toBe(false);
    expect(normalizeAzimuth(-0)).toBe(0);
  });

  it("rejects non-finite input", () => {
    expectCogoError(() => normalizeAzimuth(Number.NaN), "invalid-input");
    expectCogoError(() => normalizeAzimuth(Infinity), "invalid-input");
  });
});

describe("parseDms / degreesToDms (D-26, §4.3)", () => {
  it("parses 45°07'24.2\" to 45.123388…°", () => {
    expect(parseDms(`45°07'24.2"`)).toBeCloseTo(
      45 + 7 / 60 + 24.2 / 3600,
      9,
    );
  });

  it("parses whole degrees and 360°00'00\" (= 0°)", () => {
    expect(parseDms(`90°00'00"`)).toBe(90);
    expect(parseDms(`360°00'00"`)).toBe(0);
    expect(parseDms(`0°00'00"`)).toBe(0);
  });

  it("round-trips through degreesToDms within a tenth of a second", () => {
    for (const deg of [0, 45.1234, 123.4567, 270.5, 359.9999]) {
      expect(parseDms(degreesToDms(deg))).toBeCloseTo(
        normalizeAzimuth(deg),
        4,
      );
    }
  });

  it("formats 45.123388…° as 45°07'24.2\"", () => {
    expect(degreesToDms(45 + 7 / 60 + 24.2 / 3600)).toBe(`45°07'24.2"`);
    expect(degreesToDms(90)).toBe(`90°00'00.0"`);
  });

  it("rejects incomplete or wrong formats — never guesses", () => {
    // Missing seconds symbol.
    expectCogoError(() => parseDms(`45°07'24.2`), "invalid-angle");
    // Missing degree symbol.
    expectCogoError(() => parseDms(`45 07'24.2"`), "invalid-angle");
    // Minutes out of range.
    expectCogoError(() => parseDms(`45°60'00"`), "invalid-angle");
    // Seconds out of range.
    expectCogoError(() => parseDms(`45°07'60"`), "invalid-angle");
    // 360 with non-zero minutes.
    expectCogoError(() => parseDms(`360°01'00"`), "invalid-angle");
    // Decimal degrees are not DMS.
    expectCogoError(() => parseDms("45.1234"), "invalid-angle");
    // Quadrant bearings are display-only, never input.
    expectCogoError(() => parseDms("N45°E"), "invalid-angle");
  });
});

describe("display rounding (D-29, §5.4)", () => {
  it("uses the spec's display decimals", () => {
    expect(COGO_DISPLAY_DECIMALS).toEqual({
      distance: 3,
      azimuth: 4,
      area: 3,
      coordinate: 3,
    });
  });

  it("rounds for display without touching the stored value", () => {
    // The full-precision value stays available; the formatted one is
    // a separate, rounded number.
    const full = 123.456789;
    expect(formatDistance(full)).toBe(123.457);
    expect(full).toBe(123.456789);
    expect(formatAzimuth(45.123456)).toBe(45.1235);
    expect(formatArea(10000.123456)).toBe(10000.123);
    expect(formatCoordinate(123456.7894)).toBe(123456.789);
  });

  it("formatAzimuth normalizes before and after rounding", () => {
    expect(formatAzimuth(360)).toBe(0);
    // 359.99999° rounds to 360.0000, which must display as 0, not 360.
    expect(formatAzimuth(-0.00001)).toBe(0);
    expect(formatAzimuth(450.123456)).toBe(90.1235);
  });

  it("roundForDisplay rounds half away from zero at the decimal", () => {
    expect(roundForDisplay(1.2345, 3)).toBe(1.235);
    expect(roundForDisplay(1.2344, 3)).toBe(1.234);
  });
});

describe("encodeDerivedFrom (§4.4)", () => {
  it("matches the spec's example formats", () => {
    expect(
      encodeDerivedFrom("forward", ["P1"], ["az=45.0000", "dist=100.000"]),
    ).toBe("cogo:forward:P1:az=45.0000:dist=100.000");
    expect(
      encodeDerivedFrom(
        "bearingBearing",
        ["P1", "P2"],
        ["az1=30.0000", "az2=120.0000"],
      ),
    ).toBe("cogo:bearingBearing:P1,P2:az1=30.0000:az2=120.0000");
    expect(
      encodeDerivedFrom("offset", ["P1"], ["az=90.0000", "dist=-5.000"]),
    ).toBe("cogo:offset:P1:az=90.0000:dist=-5.000");
  });

  it("covers all seven functions", () => {
    expect(COGO_FUNCTIONS).toEqual([
      "inverse",
      "forward",
      "angle",
      "bearingBearing",
      "distanceDistance",
      "offset",
      "polygon",
    ]);
    for (const fn of COGO_FUNCTIONS) {
      expect(encodeDerivedFrom(fn, ["P1"], ["x=1"])).toBe(`cogo:${fn}:P1:x=1`);
    }
  });
});

describe("limits (D-36)", () => {
  it("caps polygons at 50,000 vertices", () => {
    expect(MAX_POLYGON_VERTICES).toBe(50000);
  });
});
