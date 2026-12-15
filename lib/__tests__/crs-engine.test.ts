/**
 * CRS pure engine tests — SURVEM-PS-09 P-02 (§5.2–§5.6,
 * AC-01/AC-02/AC-08 pure halves, D-93–D-106 approved
 * 2026-12-14).
 *
 * Reference vectors: WGS84↔UTM 36N against published values
 * (Cairo vector from the EPSG dataset via PROJ, accessed
 * 2026-12-14) and definitional exact values (central meridian /
 * equator), on grids across the validity range — never one
 * sample transformation (Decisions §7). Egypt 1907 vectors here
 * are CONSISTENCY vectors for the recorded parameters only:
 * they prove the engine applies `towgs84` in the documented
 * direction and would catch a sign flip; they do NOT validate
 * the parameters against the ground (§5.4, D-99 — that needs
 * owner control points, still outstanding).
 */
import { describe, expect, it } from "vitest";
import {
  CRS_DEFINITIONS,
  CRS_PARAMETER_SET_VERSION,
  EGYPT_1907_TOWGS84,
  crsValidationStatus,
  formatCrsValue,
  isConvertedExportBlocked,
} from "../crs-definitions";
import {
  convertBatch,
  convertCoordinate,
  requireCrsId,
} from "../crs-engine";
import { CrsError, type CrsCoordinate } from "../crs-types";

const geo = (longitude: number, latitude: number): CrsCoordinate => ({
  kind: "geographic",
  longitude,
  latitude,
});
const proj = (easting: number, northing: number): CrsCoordinate => ({
  kind: "projected",
  easting,
  northing,
});

function expectCrsError(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (caught) {
    expect(caught).toBeInstanceOf(CrsError);
    expect((caught as CrsError).code).toBe(code);
    return;
  }
  throw new Error(`expected CrsError ${code}, but nothing was thrown`);
}

describe("definitions (D-97/D-98)", () => {
  it("mounts the recorded towgs84 exactly, no invented 7-parameter set", () => {
    expect(EGYPT_1907_TOWGS84).toBe("-130.5,-105.3,145.6,0,0,0,0");
    expect(CRS_DEFINITIONS["EPSG:22992"].proj4).toContain(
      "+towgs84=-130.5,-105.3,145.6,0,0,0,0",
    );
    expect(CRS_DEFINITIONS["EPSG:22992"].proj4).toContain("+a=6378200");
    expect(CRS_DEFINITIONS["EPSG:22992"].proj4).toContain("+rf=298.3");
    expect(CRS_DEFINITIONS["EPSG:22992"].proj4).toContain("+lat_0=30");
    expect(CRS_DEFINITIONS["EPSG:22992"].proj4).toContain("+lon_0=31");
    expect(CRS_DEFINITIONS["EPSG:22992"].proj4).toContain("+x_0=615000");
    expect(CRS_DEFINITIONS["EPSG:22992"].proj4).toContain("+y_0=810000");
    expect(CRS_PARAMETER_SET_VERSION).toBe("crs-params-v2");
  });

  it("validation status and export block follow D-99", () => {
    expect(crsValidationStatus("EPSG:4326", "EPSG:32636")).toBe(
      "reference-validated",
    );
    expect(crsValidationStatus("EPSG:22992", "EPSG:4326")).toBe(
      "unvalidated",
    );
    expect(crsValidationStatus("EPSG:32636", "EPSG:22992")).toBe(
      "unvalidated",
    );
    expect(isConvertedExportBlocked("EPSG:22992", "EPSG:4326")).toBe(true);
    expect(isConvertedExportBlocked("EPSG:32636", "EPSG:22992")).toBe(true);
    expect(isConvertedExportBlocked("EPSG:32636", "EPSG:4326")).toBe(false);
    // Identity is not a converted export.
    expect(isConvertedExportBlocked("EPSG:22992", "EPSG:22992")).toBe(false);
  });

  it("display precision is 3 decimals projected, 8 geographic (D-100)", () => {
    expect(formatCrsValue(329899.6430425, "metres")).toBe("329899.643");
    expect(formatCrsValue(31.2357, "degrees")).toBe("31.23570000");
  });
});

describe("reference vectors WGS84 <-> UTM 36N (AC-01)", () => {
  it("Cairo published vector, both directions", () => {
    // Published: Cairo (31.2357°E, 30.0444°N) WGS84 is UTM 36N
    // E 329,899.6 m, N 3,325,016.7 m (EPSG dataset via PROJ).
    const utm = convertCoordinate(geo(31.2357, 30.0444), "EPSG:4326", "EPSG:32636");
    expect(utm.coordinate.kind).toBe("projected");
    if (utm.coordinate.kind === "projected") {
      expect(Math.abs(utm.coordinate.easting - 329899.6)).toBeLessThan(0.1);
      expect(Math.abs(utm.coordinate.northing - 3325016.7)).toBeLessThan(0.1);
    }
    const back = convertCoordinate(
      proj(329899.6, 3325016.7),
      "EPSG:32636",
      "EPSG:4326",
    );
    if (back.coordinate.kind === "geographic") {
      expect(Math.abs(back.coordinate.longitude - 31.2357)).toBeLessThan(1e-6);
      expect(Math.abs(back.coordinate.latitude - 30.0444)).toBeLessThan(1e-6);
    }
    expect(utm.context.validationStatus).toBe("reference-validated");
    expect(utm.context.parameterSetVersion).toBe(CRS_PARAMETER_SET_VERSION);
    expect(utm.context.sourceUnits).toBe("degrees");
    expect(utm.context.targetUnits).toBe("metres");
    expect(utm.context.identity).toBe(false);
  });

  it("definitional exact vectors: equator and central meridian", () => {
    const origin = convertCoordinate(geo(33, 0), "EPSG:4326", "EPSG:32636");
    if (origin.coordinate.kind === "projected") {
      expect(Math.abs(origin.coordinate.easting - 500000)).toBeLessThan(1e-6);
      expect(Math.abs(origin.coordinate.northing)).toBeLessThan(1e-6);
    }
    for (const latitude of [22, 26, 30, 33.5]) {
      const onMeridian = convertCoordinate(
        geo(33, latitude),
        "EPSG:4326",
        "EPSG:32636",
      );
      if (onMeridian.coordinate.kind === "projected") {
        expect(Math.abs(onMeridian.coordinate.easting - 500000)).toBeLessThan(1e-6);
      }
    }
  });

  it("symmetry about the central meridian (axis-swap guard)", () => {
    const west = convertCoordinate(geo(31.5, 30), "EPSG:4326", "EPSG:32636");
    const east = convertCoordinate(geo(34.5, 30), "EPSG:4326", "EPSG:32636");
    if (
      west.coordinate.kind === "projected" &&
      east.coordinate.kind === "projected"
    ) {
      expect(
        Math.abs(
          west.coordinate.easting + east.coordinate.easting - 1000000,
        ),
      ).toBeLessThan(1e-6);
      expect(
        Math.abs(west.coordinate.northing - east.coordinate.northing),
      ).toBeLessThan(1e-6);
    }
  });
});

describe("Egypt 1907 consistency + towgs84 direction (§5.2, not ground truth)", () => {
  it("applies the recorded parameters in the documented direction", () => {
    // Consistency vector for the RECORDED parameters: Cairo
    // WGS84 under towgs84=-130.5,-105.3,145.6,0,0,0,0 lands
    // here. A sign-flipped datum shift (the classic silent
    // error) lands hundreds of metres away and fails this.
    const egypt = convertCoordinate(
      geo(31.2357, 30.0444),
      "EPSG:4326",
      "EPSG:22992",
    );
    if (egypt.coordinate.kind === "projected") {
      expect(Math.abs(egypt.coordinate.easting - 637754.74)).toBeLessThan(0.05);
      expect(Math.abs(egypt.coordinate.northing - 814733.66)).toBeLessThan(0.05);
      // Negative: NOT the registry 7-parameter result
      // (E 637,570.9 / N 814,926.7 published) — the recorded
      // controlled requirement is mounted as-is (D-97/D-98
      // declared conflict), never silently swapped.
      const distance = Math.hypot(
        egypt.coordinate.easting - 637570.9,
        egypt.coordinate.northing - 814926.7,
      );
      expect(distance).toBeGreaterThan(100);
    }
    expect(egypt.context.validationStatus).toBe("unvalidated");
  });

  it("projected <-> projected passes through the WGS84 pivot (D-93)", () => {
    const viaUtm = convertCoordinate(
      proj(329899.64304250357, 3325016.736225272),
      "EPSG:32636",
      "EPSG:22992",
    );
    const direct = convertCoordinate(
      geo(31.2357, 30.0444),
      "EPSG:4326",
      "EPSG:22992",
    );
    if (
      viaUtm.coordinate.kind === "projected" &&
      direct.coordinate.kind === "projected"
    ) {
      expect(
        Math.abs(viaUtm.coordinate.easting - direct.coordinate.easting),
      ).toBeLessThan(0.001);
      expect(
        Math.abs(viaUtm.coordinate.northing - direct.coordinate.northing),
      ).toBeLessThan(0.001);
    }
  });
});

describe("round-trip + determinism on validity grids (AC-02)", () => {
  it("UTM grid round-trips within 1e-8 degrees / 1 mm", () => {
    for (let lon = 30; lon <= 36; lon += 0.5) {
      for (let lat = 22; lat <= 33.5; lat += 1.15) {
        const utm = convertCoordinate(geo(lon, lat), "EPSG:4326", "EPSG:32636");
        const back = convertCoordinate(utm.coordinate, "EPSG:32636", "EPSG:4326");
        if (back.coordinate.kind === "geographic") {
          expect(Math.abs(back.coordinate.longitude - lon)).toBeLessThan(1e-8);
          expect(Math.abs(back.coordinate.latitude - lat)).toBeLessThan(1e-8);
        }
        const again = convertCoordinate(back.coordinate, "EPSG:4326", "EPSG:32636");
        if (
          utm.coordinate.kind === "projected" &&
          again.coordinate.kind === "projected"
        ) {
          expect(
            Math.abs(again.coordinate.easting - utm.coordinate.easting),
          ).toBeLessThan(0.001);
          expect(
            Math.abs(again.coordinate.northing - utm.coordinate.northing),
          ).toBeLessThan(0.001);
        }
      }
    }
  });

  it("Egypt 1907 grid round-trips within tolerance (consistency)", () => {
    for (let lon = 29.5; lon <= 33.5; lon += 0.5) {
      for (let lat = 22.5; lat <= 33.5; lat += 1.1) {
        const egypt = convertCoordinate(geo(lon, lat), "EPSG:4326", "EPSG:22992");
        const back = convertCoordinate(egypt.coordinate, "EPSG:22992", "EPSG:4326");
        if (back.coordinate.kind === "geographic") {
          expect(Math.abs(back.coordinate.longitude - lon)).toBeLessThan(1e-8);
          expect(Math.abs(back.coordinate.latitude - lat)).toBeLessThan(1e-8);
        }
      }
    }
  });

  it("same input + same parameter version = identical output; order-free", () => {
    const a = convertCoordinate(geo(31.2357, 30.0444), "EPSG:4326", "EPSG:32636");
    const b = convertCoordinate(geo(31.2357, 30.0444), "EPSG:4326", "EPSG:32636");
    expect(a.coordinate).toEqual(b.coordinate);
    const items = [
      { code: "P2", coordinate: geo(32, 29) },
      { code: "P1", coordinate: geo(31, 30) },
    ];
    const forward = convertBatch(items, "EPSG:4326", "EPSG:32636");
    const reversed = convertBatch([...items].reverse(), "EPSG:4326", "EPSG:32636");
    expect(forward.successes.map((s) => s.code)).toEqual(["P2", "P1"]);
    expect(reversed.successes[0]?.coordinate).toEqual(
      forward.successes[1]?.coordinate,
    );
    expect(reversed.successes[1]?.coordinate).toEqual(
      forward.successes[0]?.coordinate,
    );
  });
});

describe("identity (§5.3)", () => {
  it("returns values exactly as given, declared no-conversion", () => {
    const result = convertCoordinate(
      proj(637754.7397327352, 814733.6591246432),
      "EPSG:22992",
      "EPSG:22992",
    );
    expect(result.coordinate).toEqual(
      proj(637754.7397327352, 814733.6591246432),
    );
    expect(result.context.identity).toBe(true);
  });
});

describe("named refusals (§5.5/§5.6, D-103)", () => {
  it("non-finite, unknown CRS, kind mismatch", () => {
    expectCrsError(
      () => convertCoordinate(geo(Number.NaN, 30), "EPSG:4326", "EPSG:32636"),
      "non-finite-coordinate",
    );
    expectCrsError(
      () =>
        convertCoordinate(
          proj(Number.POSITIVE_INFINITY, 100),
          "EPSG:32636",
          "EPSG:4326",
        ),
      "non-finite-coordinate",
    );
    expectCrsError(() => requireCrsId("EPSG:3857"), "unknown-crs");
    expectCrsError(() => requireCrsId(""), "unknown-crs");
    expectCrsError(
      () => convertCoordinate(proj(31, 30), "EPSG:4326", "EPSG:32636"),
      "coordinate-kind-mismatch",
    );
  });

  it("no longitude wrapping, no polar conversion", () => {
    expectCrsError(
      () => convertCoordinate(geo(181, 30), "EPSG:4326", "EPSG:4326"),
      "out-of-validity-range",
    );
    expectCrsError(
      () => convertCoordinate(geo(-180.0000001, 0), "EPSG:4326", "EPSG:4326"),
      "out-of-validity-range",
    );
    expectCrsError(
      () => convertCoordinate(geo(33, 89), "EPSG:4326", "EPSG:32636"),
      "out-of-validity-range",
    );
    expectCrsError(
      () => convertCoordinate(geo(33, -5), "EPSG:4326", "EPSG:32636"),
      "out-of-validity-range",
    );
  });

  it("UTM zone boundary: on it converts, a millimetre beyond refuses", () => {
    const onEdge = convertCoordinate(geo(36, 30), "EPSG:4326", "EPSG:32636");
    expect(onEdge.coordinate.kind).toBe("projected");
    expectCrsError(
      () =>
        convertCoordinate(geo(36.000000009, 30), "EPSG:4326", "EPSG:32636"),
      "out-of-validity-range",
    );
    expectCrsError(
      () => convertCoordinate(geo(29.9, 30), "EPSG:4326", "EPSG:32636"),
      "out-of-validity-range",
    );
  });

  it("Egypt 1907 area-of-use boundary refuses outside points", () => {
    expectCrsError(
      () => convertCoordinate(geo(28.9, 30), "EPSG:4326", "EPSG:22992"),
      "out-of-validity-range",
    );
    expectCrsError(
      () => convertCoordinate(geo(31, 20), "EPSG:4326", "EPSG:22992"),
      "out-of-validity-range",
    );
    // Egypt-valid but west of UTM 36N: the UTM leg refuses.
    expectCrsError(
      () => convertCoordinate(geo(29.5, 30), "EPSG:4326", "EPSG:32636"),
      "out-of-validity-range",
    );
  });

  it("batch declares failures with codes, never drops silently", () => {
    const batch = convertBatch(
      [
        { code: "OK", coordinate: geo(31.2357, 30.0444) },
        { code: "BAD-NAN", coordinate: geo(Number.NaN, 30) },
        { code: "BAD-RANGE", coordinate: geo(20, 30) },
      ],
      "EPSG:4326",
      "EPSG:32636",
    );
    expect(batch.successes.map((s) => s.code)).toEqual(["OK"]);
    expect(batch.failures.map((f) => f.code)).toEqual([
      "BAD-NAN",
      "BAD-RANGE",
    ]);
    expect(batch.failures[0]?.errorCode).toBe("non-finite-coordinate");
    expect(batch.failures[1]?.errorCode).toBe("out-of-validity-range");
    expect(batch.context.sourceCrs).toBe("EPSG:4326");
  });
});
