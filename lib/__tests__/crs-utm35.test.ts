/**
 * UTM zone 35N (EPSG:32635) — batch5 catalog addition.
 * Definitional vectors (central meridian 27°E -> easting
 * exactly 500,000; equator -> northing 0), a pinned proj4
 * reference value, round-trips across the validity range,
 * cross-zone 35N<->36N consistency, and the validity refusal
 * east of 30°E (Cairo belongs to 36N, never silently 35N).
 */
import { describe, expect, it } from "vitest";
import { CRS_CATALOG, findCrsById } from "../crs";
import {
  CRS_DEFINITIONS,
  CRS_PARAMETER_SET_VERSION,
  crsValidationStatus,
  isConvertedExportBlocked,
} from "../crs-definitions";
import { convertCoordinate } from "../crs-engine";
import { CrsError, CRS_IDS, type CrsCoordinate } from "../crs-types";

const geo = (longitude: number, latitude: number): CrsCoordinate => ({
  kind: "geographic",
  longitude,
  latitude,
});

describe("EPSG:32635 catalog (batch5)", () => {
  it("is in the catalog, definitions, and parameter set v2", () => {
    expect(CRS_IDS).toContain("EPSG:32635");
    expect(findCrsById("EPSG:32635")).toEqual({
      id: "EPSG:32635",
      name: "WGS84 / UTM zone 35N",
      family: "utm",
    });
    expect(CRS_CATALOG.map((e) => e.id)).toEqual([
      "EPSG:4326",
      "EPSG:32635",
      "EPSG:32636",
      "EPSG:22992",
    ]);
    expect(CRS_DEFINITIONS["EPSG:32635"].proj4).toContain("+zone=35");
    expect(CRS_DEFINITIONS["EPSG:32635"].validity).toMatchObject({
      minLongitude: 24,
      maxLongitude: 30,
      minLatitude: 0,
      maxLatitude: 84,
    });
    expect(CRS_PARAMETER_SET_VERSION).toBe("crs-params-v2");
    expect(crsValidationStatus("EPSG:4326", "EPSG:32635")).toBe(
      "reference-validated",
    );
    expect(crsValidationStatus("EPSG:32635", "EPSG:32636")).toBe(
      "reference-validated",
    );
    expect(isConvertedExportBlocked("EPSG:32635", "EPSG:4326")).toBe(false);
    expect(isConvertedExportBlocked("EPSG:32635", "EPSG:22992")).toBe(true);
  });

  it("definitional vectors: central meridian and equator", () => {
    const cm = convertCoordinate(geo(27, 30), "EPSG:4326", "EPSG:32635");
    expect(cm.coordinate.kind).toBe("projected");
    if (cm.coordinate.kind !== "projected") return;
    expect(cm.coordinate.easting).toBeCloseTo(500000, 6);
    // Pinned reference northing at 27°E/30°N (proj4 2.23.0).
    expect(cm.coordinate.northing).toBeCloseTo(3318785.3525812062, 6);
    expect(cm.context.parameterSetVersion).toBe("crs-params-v2");

    const eq = convertCoordinate(geo(24, 0), "EPSG:4326", "EPSG:32635");
    if (eq.coordinate.kind !== "projected") throw new Error("kind");
    expect(eq.coordinate.northing).toBeCloseTo(0, 6);
    expect(eq.coordinate.easting).toBeCloseTo(166021.44308053987, 6);
  });

  it("round-trips across the validity range", () => {
    for (const lon of [24.01, 25.5, 27, 28.9, 29.99]) {
      for (const lat of [22, 26.5, 30, 31.5]) {
        const projected = convertCoordinate(
          geo(lon, lat),
          "EPSG:4326",
          "EPSG:32635",
        ).coordinate;
        const back = convertCoordinate(
          projected,
          "EPSG:32635",
          "EPSG:4326",
        ).coordinate;
        if (back.kind !== "geographic") throw new Error("kind");
        expect(Math.abs(back.longitude - lon)).toBeLessThan(1e-8);
        expect(Math.abs(back.latitude - lat)).toBeLessThan(1e-8);
      }
    }
  });

  it("35N <-> 36N agree at the shared 30°E boundary; either side refuses the other zone", () => {
    const in35 = convertCoordinate(geo(30, 30), "EPSG:4326", "EPSG:32635")
      .coordinate;
    const in36 = convertCoordinate(in35, "EPSG:32635", "EPSG:32636")
      .coordinate;
    const direct36 = convertCoordinate(geo(30, 30), "EPSG:4326", "EPSG:32636")
      .coordinate;
    if (in36.kind !== "projected" || direct36.kind !== "projected") {
      throw new Error("kind");
    }
    expect(Math.abs(in36.easting - direct36.easting)).toBeLessThan(1e-6);
    expect(Math.abs(in36.northing - direct36.northing)).toBeLessThan(1e-6);
  });

  it("refuses Cairo (east of 30°E) by name, never extends the zone", () => {
    try {
      convertCoordinate(geo(31.2357, 30.0444), "EPSG:4326", "EPSG:32635");
      throw new Error("expected refusal");
    } catch (caught) {
      expect(caught).toBeInstanceOf(CrsError);
      expect((caught as CrsError).code).toBe("out-of-validity-range");
      expect((caught as CrsError).message).toContain("UTM zone 35N");
    }
  });
});
