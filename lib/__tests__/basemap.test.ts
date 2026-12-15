/**
 * Basemap pure-layer tests — SURVEM-PS-19 (D-251–D-268).
 * Reference vectors for EPSG:3857, tile placement against
 * the slippy-map formula, eligibility (D-260), key handling
 * (D-254: no keyless fallback), and the display-only wall
 * (D-253: EPSG:3857 never enters the dataset CRS catalog).
 */
import { describe, expect, it } from "vitest";
import {
  BASEMAP_LAYERS,
  BasemapTransformError,
  BASEMAP_MAX_ZOOM,
  basemapApiKey,
  basemapEligibility,
  basemapTileUrl,
  basemapTilesForView,
  basemapZoomFor,
  datasetToWebMercator,
  lonLatToWebMercator,
  screenMercatorAffine,
  webMercatorToLonLat,
} from "../basemap";
import { CRS_IDS } from "../crs-types";
import { PERMISSION_MATRIX, canPerform } from "../permissions";
import { EPSG_3857_DISPLAY_ONLY } from "../crs-definitions";

// Cairo reference point.
const CAIRO = { longitude: 31.2357, latitude: 30.0444 };

describe("EPSG:3857 display transform (D-253)", () => {
  it("matches the spherical Mercator reference vector", () => {
    const m = lonLatToWebMercator(CAIRO.longitude, CAIRO.latitude);
    expect(m.x).toBeCloseTo(3477142.2185714557, 6);
    expect(m.y).toBeCloseTo(3509258.3271820145, 6);
  });

  it("round-trips through the inverse", () => {
    const m = lonLatToWebMercator(CAIRO.longitude, CAIRO.latitude);
    const back = webMercatorToLonLat(m.x, m.y);
    expect(back.longitude).toBeCloseTo(CAIRO.longitude, 9);
    expect(back.latitude).toBeCloseTo(CAIRO.latitude, 9);
  });

  it("clamps latitude to the declared validity edge", () => {
    const pole = lonLatToWebMercator(0, 90);
    expect(Number.isFinite(pole.y)).toBe(true);
    expect(pole.y).toBeCloseTo(20037508.342789244, 3);
  });

  it("EPSG:3857 is display-only, never a dataset CRS", () => {
    expect(CRS_IDS).not.toContain("EPSG:3857");
    expect(EPSG_3857_DISPLAY_ONLY.displayOnly).toBe(true);
  });

  it("UTM dataset coordinate lands on the same earth point", () => {
    // UTM 36N coordinate of the Cairo reference (engine
    // round-trip: convert back and compare lon/lat).
    const viaUtm = datasetToWebMercator("EPSG:32636", 330000, 3324000);
    const lonLat = webMercatorToLonLat(viaUtm.x, viaUtm.y);
    expect(lonLat.longitude).toBeGreaterThan(31.1);
    expect(lonLat.longitude).toBeLessThan(31.4);
    expect(lonLat.latitude).toBeGreaterThan(29.9);
    expect(lonLat.latitude).toBeLessThan(30.2);
  });
});

describe("eligibility and key (D-260/D-254)", () => {
  it("blocks Egypt 1907 by name", () => {
    expect(basemapEligibility("EPSG:22992")).toEqual({
      ok: false,
      reason: "egypt-1907-blocked",
    });
  });

  it("undeclared/unknown CRS is unavailable", () => {
    expect(basemapEligibility(null).ok).toBe(false);
    expect(basemapEligibility("EPSG:3857").ok).toBe(false);
    expect(basemapEligibility("EPSG:32636")).toEqual({
      ok: true,
      crsId: "EPSG:32636",
    });
  });

  it("absent/blank key means unavailable, never keyless", () => {
    expect(basemapApiKey(undefined)).toBeNull();
    expect(basemapApiKey("")).toBeNull();
    expect(basemapApiKey("   ")).toBeNull();
    expect(basemapApiKey(" abc ")).toBe("abc");
  });

  it("tile URLs carry the token only to Esri endpoints", () => {
    const imagery = basemapTileUrl("imagery", 15, 19227, 13514, "KEY");
    expect(imagery).toContain("ibasemaps-api.arcgis.com");
    expect(imagery).toContain("/tile/15/13514/19227?token=KEY");
    const streets = basemapTileUrl("streets", 15, 19227, 13514, "KEY");
    expect(streets).toContain("static-map-tiles-api.arcgis.com");
    expect(streets).toContain("/arcgis/streets/static/tile/15/13514/19227");
    const outdoor = basemapTileUrl("outdoor", 15, 19227, 13514, "KEY");
    expect(outdoor).toContain("/arcgis/outdoor/static/tile/");
  });

  it("every layer carries mandatory attribution (D-256)", () => {
    for (const layer of Object.values(BASEMAP_LAYERS)) {
      expect(layer.attribution).toContain("Esri");
    }
  });
});

describe("tile placement for a view (D-257/D-263)", () => {
  // Geographic view centred on Cairo at ~zoom 15 resolution:
  // scale px/degree chosen so Mercator m/px ≈ 4.777.
  const view = {
    centerEasting: CAIRO.longitude,
    centerNorthing: CAIRO.latitude,
    scale: 111319.49079327357 / 4.777314267578125,
  };
  const size = { width: 800, height: 420 };

  it("picks zoom 15 and includes the Cairo slippy tile", () => {
    const { zoom, tiles } = basemapTilesForView(
      "imagery",
      "EPSG:4326",
      view,
      size,
    );
    expect(zoom).toBe(15);
    expect(tiles.some((t) => t.x === 19227 && t.y === 13514)).toBe(true);
    expect(tiles.length).toBeGreaterThan(4);
    expect(tiles.length).toBeLessThan(64);
  });

  it("tile quads cover the panel centre", () => {
    const { tiles } = basemapTilesForView("streets", "EPSG:4326", view, size);
    const covering = tiles.filter(
      (t) =>
        t.topLeft.x <= 400 &&
        t.topRight.x >= 400 &&
        t.topLeft.y <= 210 &&
        t.bottomLeft.y >= 210,
    );
    expect(covering.length).toBe(1);
  });

  it("zoom clamps at the declared maximum", () => {
    const affine = screenMercatorAffine(
      "EPSG:4326",
      { ...view, scale: view.scale * 1000 },
      size,
    );
    expect(basemapZoomFor(affine)).toBe(BASEMAP_MAX_ZOOM);
  });

  it("tile computation for a panel is well under 16 ms", () => {
    const start = performance.now();
    for (let i = 0; i < 100; i += 1) {
      basemapTilesForView("imagery", "EPSG:4326", view, size);
    }
    const perCall = (performance.now() - start) / 100;
    expect(perCall).toBeLessThan(16);
  });
});

describe("review fixes (1B/4M/8m regression)", () => {
  it("m2: tile mathematics refuses Egypt 1907 directly", () => {
    expect(() => datasetToWebMercator("EPSG:22992", 615000, 810000)).toThrow(
      BasemapTransformError,
    );
    expect(() =>
      basemapTilesForView(
        "imagery",
        "EPSG:22992",
        { centerEasting: 615000, centerNorthing: 810000, scale: 0.2 },
        { width: 800, height: 420 },
      ),
    ).toThrow(/Egypt 1907/);
  });

  it("m5: non-finite lon/lat is a named refusal, poles clamp", () => {
    expect(() => lonLatToWebMercator(Number.NaN, 30)).toThrow(
      BasemapTransformError,
    );
    expect(() => lonLatToWebMercator(31, Number.POSITIVE_INFINITY)).toThrow(
      BasemapTransformError,
    );
    expect(lonLatToWebMercator(0, -90).y).toBeCloseTo(
      -20037508.342789244,
      3,
    );
  });

  it("M2: corners outside CRS validity do not kill a valid centre", () => {
    // Scale 0.001 px/m: panel corners are ±400 km from the
    // Cairo UTM centre (outside UTM 36N validity), while
    // interior samples stay valid — interior sampling must
    // still fit an affine instead of erroring the basemap.
    const affine = screenMercatorAffine(
      "EPSG:32636",
      { centerEasting: 330000, centerNorthing: 3324000, scale: 0.001 },
      { width: 800, height: 420 },
    );
    expect(Number.isFinite(affine.a)).toBe(true);
    expect(Number.isFinite(affine.e)).toBe(true);
    const { tiles } = basemapTilesForView(
      "imagery",
      "EPSG:32636",
      { centerEasting: 330000, centerNorthing: 3324000, scale: 0.001 },
      { width: 800, height: 420 },
    );
    expect(tiles.length).toBeGreaterThan(0);
  });

  it("M2: a view off the earth throws the named transform error", () => {
    expect(() =>
      screenMercatorAffine(
        "EPSG:32636",
        { centerEasting: 5_000_000, centerNorthing: 3324000, scale: 0.2 },
        { width: 800, height: 420 },
      ),
    ).toThrow(BasemapTransformError);
  });

  it("m1: viewBasemap permission row is any assigned member", () => {
    expect(PERMISSION_MATRIX.viewBasemap).toEqual([
      "admin",
      "engineer",
      "field",
    ]);
    for (const role of ["admin", "engineer", "field"] as const) {
      expect(canPerform("viewBasemap", role)).toBe(true);
    }
  });
});
