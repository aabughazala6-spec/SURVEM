/**
 * Map geometry reference tests — SURVEM-PS-08 P-02 (§5.2/§5.5,
 * AC-01). Every expectation below is hand-computed from the
 * declared transform, fit margin, 1-2-5 series, and D-29 display
 * rounding — not copied from the implementation's output.
 */
import { describe, expect, it } from "vitest";
import {
  extentOfPoints,
  fitView,
  formatCoordinateReadout,
  panView,
  scaleLimits,
  screenToWorld,
  worldToScreen,
  zoomView,
} from "../map-geometry";
import {
  formatGridValue,
  gridLines,
  gridStepForScale,
  scaleBarFor,
} from "../map-grid";
import { MapError, type MapPoint, type MapViewState } from "../map-types";

const SIZE = { width: 800, height: 600 };

function point(easting: number, northing: number): MapPoint {
  return {
    id: `id-${easting}-${northing}`,
    code: "P",
    easting,
    northing,
    elevation: null,
    heightKind: "unknown",
    origin: "manual",
    status: "active",
  };
}

describe("world ↔ screen transform (§5.2, AC-01)", () => {
  const view: MapViewState = {
    centerEasting: 500_000,
    centerNorthing: 3_000_000,
    scale: 2,
  };

  it("center maps to panel center", () => {
    expect(worldToScreen(view, SIZE, 500_000, 3_000_000)).toEqual({
      x: 400,
      y: 300,
    });
  });

  it("east is right and north is up at one scale for both axes", () => {
    // +100 E, +50 N at 2px/m: x = 400+200, y = 300-100.
    expect(worldToScreen(view, SIZE, 500_100, 3_000_050)).toEqual({
      x: 600,
      y: 200,
    });
    // -100 E, -50 N: x = 400-200, y = 300+100.
    expect(worldToScreen(view, SIZE, 499_900, 2_999_950)).toEqual({
      x: 200,
      y: 400,
    });
  });

  it("inverse returns the original coordinates exactly", () => {
    expect(screenToWorld(view, SIZE, { x: 600, y: 200 })).toEqual({
      easting: 500_100,
      northing: 3_000_050,
    });
    const world = { easting: 500_123.456, northing: 2_999_876.543 };
    const screen = worldToScreen(view, SIZE, world.easting, world.northing);
    const back = screenToWorld(view, SIZE, screen);
    expect(back.easting).toBeCloseTo(world.easting, 9);
    expect(back.northing).toBeCloseTo(world.northing, 9);
  });

  it("rejects a corrupt view with a named error (§4.3)", () => {
    expect(() =>
      panView({ centerEasting: Number.NaN, centerNorthing: 0, scale: 1 }, 0, 0),
    ).toThrow(MapError);
    expect(() =>
      scaleBarFor({ centerEasting: 0, centerNorthing: 0, scale: 0 }, "metres"),
    ).toThrow(MapError);
  });
});

describe("extent and fit (§5.2/§5.6)", () => {
  it("extent ignores non-finite points and is null when none drawable", () => {
    expect(
      extentOfPoints([
        point(10, 20),
        point(Number.NaN, 0),
        point(30, Number.POSITIVE_INFINITY),
        point(-5, 40),
      ]),
    ).toEqual({
      minEasting: -5,
      maxEasting: 10,
      minNorthing: 20,
      maxNorthing: 40,
    });
    expect(extentOfPoints([point(Number.NaN, Number.NaN)])).toBeNull();
    expect(extentOfPoints([])).toBeNull();
  });

  it("fit: 100×50 extent in 800×600 with 5% margin per side", () => {
    // padE = 5, padN = 2.5; scaleX = 800/110 ≈ 7.2727,
    // scaleY = 600/55 ≈ 10.909 — the smaller wins.
    const view = fitView(
      { minEasting: 0, maxEasting: 100, minNorthing: 0, maxNorthing: 50 },
      SIZE,
      "metres",
    );
    expect(view.centerEasting).toBe(50);
    expect(view.centerNorthing).toBe(25);
    expect(view.scale).toBeCloseTo(800 / 110, 12);
    // Corners land inside the panel with the margin visible:
    // (0,0) → x = 400 - 50*7.2727 ≈ 36.36, y = 300 + 25*7.2727.
    const corner = worldToScreen(view, SIZE, 0, 0);
    expect(corner.x).toBeCloseTo(400 - 50 * (800 / 110), 9);
    expect(corner.y).toBeCloseTo(300 + 25 * (800 / 110), 9);
  });

  it("single point fits with the declared unit margin (§5.6)", () => {
    // Zero extent at (10,20): pad 1 per side, scale =
    // min(800/2, 600/2) = 300.
    const view = fitView(
      { minEasting: 10, maxEasting: 10, minNorthing: 20, maxNorthing: 20 },
      SIZE,
      "metres",
    );
    expect(view).toEqual({ centerEasting: 10, centerNorthing: 20, scale: 300 });
  });

  it("empty Dataset fits the declared default extent around origin", () => {
    // Default half-extent 100m, pad 10: scale = min(800/220, 600/220).
    const view = fitView(null, SIZE, "metres");
    expect(view.centerEasting).toBe(0);
    expect(view.centerNorthing).toBe(0);
    expect(view.scale).toBeCloseTo(600 / 220, 12);
  });

  it("fit scale clamps to maximum zoom for a microscopic extent", () => {
    const view = fitView(
      { minEasting: 0, maxEasting: 0.001, minNorthing: 0, maxNorthing: 0.001 },
      SIZE,
      "metres",
    );
    expect(view.scale).toBe(1000);
  });

  it("zero-size fit is a named error, not a corrupt view", () => {
    expect(() => fitView(null, { width: 0, height: 600 }, "metres")).toThrow(
      MapError,
    );
  });
});

describe("pan and zoom (D-82)", () => {
  it("pan: content follows the pointer", () => {
    // Drag right 100px, down 50px at 2px/m: center moves
    // -50 E, +25 N.
    expect(panView({ centerEasting: 0, centerNorthing: 0, scale: 2 }, 100, 50)).toEqual({
      centerEasting: -50,
      centerNorthing: 25,
      scale: 2,
    });
  });

  it("zoom keeps the anchored coordinate under the anchor", () => {
    const view: MapViewState = { centerEasting: 0, centerNorthing: 0, scale: 1 };
    const zoomed = zoomView(view, SIZE, 2, { x: 600, y: 300 }, {
      minScale: 0.1,
      maxScale: 1000,
    });
    // Anchor world (200, 0) at new scale 2: centerE = 200 - 200/2.
    expect(zoomed).toEqual({ centerEasting: 100, centerNorthing: 0, scale: 2 });
    expect(worldToScreen(zoomed, SIZE, 200, 0)).toEqual({ x: 600, y: 300 });
  });

  it("zoom clamps to declared limits instead of erroring", () => {
    const limits = { minScale: 0.5, maxScale: 1000 };
    const view: MapViewState = { centerEasting: 0, centerNorthing: 0, scale: 900 };
    expect(zoomView(view, SIZE, 2, { x: 400, y: 300 }, limits).scale).toBe(1000);
    expect(
      zoomView({ ...view, scale: 0.6 }, SIZE, 0.5, { x: 400, y: 300 }, limits).scale,
    ).toBe(0.5);
  });

  it("invalid zoom factor is a named error", () => {
    const view: MapViewState = { centerEasting: 0, centerNorthing: 0, scale: 1 };
    for (const factor of [0, -2, Number.NaN]) {
      expect(() =>
        zoomView(view, SIZE, factor, { x: 0, y: 0 }, { minScale: 0.1, maxScale: 10 }),
      ).toThrow(MapError);
    }
  });

  it("scale limits: max per units, min 8× wider than fit", () => {
    const limits = scaleLimits(
      { minEasting: 0, maxEasting: 100, minNorthing: 0, maxNorthing: 50 },
      SIZE,
      "metres",
    );
    expect(limits.maxScale).toBe(1000);
    expect(limits.minScale).toBeCloseTo(800 / 110 / 8, 12);
    expect(scaleLimits(null, SIZE, "degrees").maxScale).toBe(100_000_000);
  });
});

describe("1-2-5 grid (§5.5)", () => {
  it("step selection at hand-computed scales", () => {
    // Target spacing 113px: step ≈ 113/scale, snapped to 1-2-5.
    expect(gridStepForScale(1)).toBe(100); // 113 → 100 (113px)
    expect(gridStepForScale(0.5)).toBe(200); // 226 → 200 (100px)
    expect(gridStepForScale(2)).toBe(50); // 56.5 → 50 (100px)
    expect(gridStepForScale(10)).toBe(10); // 11.3 → 10 (100px)
    expect(gridStepForScale(0.01)).toBe(10_000); // 11300 → 10000
    expect(gridStepForScale(3)).toBe(50); // 37.7 → 50 (150px)
    expect(gridStepForScale(0.7)).toBe(200); // 161 → 200 (140px)
    expect(gridStepForScale(10_000)).toBeCloseTo(0.01, 12); // degrees
  });

  it("grid lines cover the panel at rounded values with labels", () => {
    const view: MapViewState = { centerEasting: 0, centerNorthing: 0, scale: 1 };
    const lines = gridLines(view, { width: 400, height: 300 });
    const vertical = lines.filter((line) => line.axis === "easting");
    const horizontal = lines.filter((line) => line.axis === "northing");
    expect(vertical.map((line) => line.value)).toEqual([-200, -100, 0, 100, 200]);
    expect(vertical.map((line) => line.screen)).toEqual([0, 100, 200, 300, 400]);
    expect(vertical.map((line) => line.label)).toEqual([
      "-200",
      "-100",
      "0",
      "100",
      "200",
    ]);
    // Northing range ±150: lines at -100, 0, 100; north up means
    // +100 is near the top (y=50), -100 near the bottom (y=250).
    expect(horizontal.map((line) => line.value)).toEqual([-100, 0, 100]);
    expect(horizontal.map((line) => line.screen)).toEqual([250, 150, 50]);
  });

  it("fractional degree grid labels carry step decimals", () => {
    const view: MapViewState = {
      centerEasting: 31.5,
      centerNorthing: 30,
      scale: 10_000,
    };
    const vertical = gridLines(view, { width: 400, height: 300 }).filter(
      (line) => line.axis === "easting",
    );
    expect(vertical.map((line) => line.label)).toEqual([
      "31.48",
      "31.49",
      "31.50",
      "31.51",
      "31.52",
    ]);
    expect(formatGridValue(-0.001, 0.01)).toBe("0.00");
  });

  it("zero-size panel yields no grid lines", () => {
    expect(
      gridLines({ centerEasting: 0, centerNorthing: 0, scale: 1 }, { width: 0, height: 0 }),
    ).toEqual([]);
  });
});

describe("scale bar (§5.5, D-88)", () => {
  const view = (scale: number): MapViewState => ({
    centerEasting: 0,
    centerNorthing: 0,
    scale,
  });

  it("largest 1-2-5 length fitting the pixel maximum, metres", () => {
    expect(scaleBarFor(view(1), "metres")).toEqual({
      type: "scale-bar",
      value: 100,
      lengthPx: 100,
      label: "100 m",
    });
    expect(scaleBarFor(view(0.5), "metres").label).toBe("200 m");
    expect(scaleBarFor(view(0.5), "metres").lengthPx).toBe(100);
    expect(scaleBarFor(view(3), "metres").label).toBe("50 m");
    expect(scaleBarFor(view(3), "metres").lengthPx).toBe(150);
  });

  it("degrees carry the degree mark, never a claimed metre", () => {
    const bar = scaleBarFor(view(10_000), "degrees");
    expect(bar.value).toBeCloseTo(0.01, 12);
    expect(bar.label).toBe("0.01°");
    expect(bar.lengthPx).toBeCloseTo(100, 9);
  });

  it("unknown units claim no unit", () => {
    expect(scaleBarFor(view(1), "unknown").label).toBe("100");
  });
});

describe("cursor readout (§5.5, D-29)", () => {
  it("metres at 3 decimals, axes named", () => {
    expect(formatCoordinateReadout(500_000.1234, 3_000_000.5, "metres")).toBe(
      "E 500000.123 · N 3000000.500",
    );
  });

  it("degrees at 6 decimals, Lon/Lat named", () => {
    expect(formatCoordinateReadout(31.2357111, 30.0444199, "degrees")).toBe(
      "Lon 31.235711 · Lat 30.044420",
    );
  });

  it("negative zero reads as zero", () => {
    expect(formatCoordinateReadout(-0.0001, 0, "metres")).toBe("E 0.000 · N 0.000");
  });
});

describe("extreme finite coordinates (P-07 M1/m5)", () => {
  it("single point at 1e308 fits finite and grid iteration is pixel-bounded", () => {
    const view = fitView(
      {
        minEasting: 1e308,
        maxEasting: 1e308,
        minNorthing: 0,
        maxNorthing: 0,
      },
      SIZE,
      "metres",
    );
    expect(view.centerEasting).toBe(1e308);
    expect(Number.isFinite(view.scale)).toBe(true);
    expect(view.scale).toBeGreaterThan(0);
    // Used to loop forever on ceil(1e308 / 0.5) = Infinity.
    const lines = gridLines(view, SIZE);
    expect(lines.length).toBeLessThanOrEqual(40);
    expect(lines.every((line) => Number.isFinite(line.screen))).toBe(true);
    // Easting axis omitted: no distinct rounded values exist.
    expect(lines.some((line) => line.axis === "easting")).toBe(false);
  });

  it("points at ±1e308 fit to a positive finite scale, both in frame", () => {
    const view = fitView(
      {
        minEasting: -1e308,
        maxEasting: 1e308,
        minNorthing: 0,
        maxNorthing: 0,
      },
      SIZE,
      "metres",
    );
    expect(view.centerEasting).toBe(0);
    expect(view.scale).toBeGreaterThan(0);
    expect(Number.isFinite(view.scale)).toBe(true);
    const west = worldToScreen(view, SIZE, -1e308, 0);
    const east = worldToScreen(view, SIZE, 1e308, 0);
    expect(west.x).toBeGreaterThanOrEqual(0);
    expect(east.x).toBeLessThanOrEqual(SIZE.width);
    const lines = gridLines(view, SIZE);
    expect(lines.length).toBeLessThanOrEqual(40);
    const bar = scaleBarFor(view, "metres");
    expect(Number.isFinite(bar.value)).toBe(true);
    expect(Number.isFinite(bar.lengthPx)).toBe(true);
  });

  it("zoom never moves scale opposite the requested direction (m5)", () => {
    const center = { x: 400, y: 300 };
    // Current scale below the (moved) minimum: zoom-out must
    // not clamp UP to the minimum.
    const belowMin = { centerEasting: 0, centerNorthing: 0, scale: 0.1 };
    expect(
      zoomView(belowMin, SIZE, 0.8, center, {
        minScale: 0.5,
        maxScale: 1000,
      }).scale,
    ).toBe(0.1);
    // Current scale above the maximum: zoom-in must not clamp
    // DOWN to the maximum.
    const aboveMax = { centerEasting: 0, centerNorthing: 0, scale: 2000 };
    expect(
      zoomView(aboveMax, SIZE, 1.25, center, {
        minScale: 0.5,
        maxScale: 1000,
      }).scale,
    ).toBe(2000);
    // Ordinary clamping still stops at the limit.
    expect(
      zoomView({ ...belowMin, scale: 0.6 }, SIZE, 0.5, center, {
        minScale: 0.5,
        maxScale: 1000,
      }).scale,
    ).toBe(0.5);
  });
});
