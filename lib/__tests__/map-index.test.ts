/**
 * Map hit-testing tests — SURVEM-PS-08 P-02 (§5.4/§5.6, D-84).
 * Nearest capture, radius edge, deterministic ties, coincident
 * overlap declaration, hidden-archived exclusion, and input-order
 * independence. Screen positions hand-computed: panel 800×600,
 * view center (0,0) scale 1 → world (e,n) is screen (400+e, 300-n).
 */
import { describe, expect, it } from "vitest";
import { buildMapPointIndex, hitTestMap } from "../map-index";
import { selectDisplayedPoints } from "../map-scene";
import {
  DEFAULT_MAP_LAYERS,
  MapError,
  type MapPoint,
  type MapViewState,
} from "../map-types";

const SIZE = { width: 800, height: 600 };
const VIEW: MapViewState = { centerEasting: 0, centerNorthing: 0, scale: 1 };

function point(overrides: Partial<MapPoint> = {}): MapPoint {
  return {
    id: overrides.code ?? "id",
    code: "P",
    easting: 0,
    northing: 0,
    elevation: null,
    heightKind: "unknown",
    origin: "manual",
    status: "active",
    ...overrides,
  };
}

describe("hit-testing (§5.4)", () => {
  it("captures the nearest point within the radius", () => {
    const index = buildMapPointIndex([
      point({ code: "FAR", easting: 9, northing: 0 }),
      point({ code: "NEAR", easting: 3, northing: 4 }),
    ]);
    const hit = hitTestMap(index, VIEW, SIZE, { x: 400, y: 300 });
    expect(hit?.point.code).toBe("NEAR");
    expect(hit?.distancePx).toBeCloseTo(5, 12);
    expect(hit?.candidateCount).toBe(2);
    expect(hit?.alternatives.map((p) => p.code)).toEqual(["FAR"]);
  });

  it("radius edge is inclusive; just outside misses", () => {
    const index = buildMapPointIndex([point({ code: "EDGE", easting: 10, northing: 0 })]);
    expect(hitTestMap(index, VIEW, SIZE, { x: 400, y: 300 })?.point.code).toBe("EDGE");
    const outside = buildMapPointIndex([
      point({ code: "OUT", easting: 10.5, northing: 0 }),
    ]);
    expect(hitTestMap(outside, VIEW, SIZE, { x: 400, y: 300 })).toBeNull();
  });

  it("click on empty space and zero-size panel return null", () => {
    const index = buildMapPointIndex([point({ code: "A", easting: 0, northing: 0 })]);
    expect(hitTestMap(index, VIEW, SIZE, { x: 100, y: 100 })).toBeNull();
    expect(hitTestMap(index, VIEW, { width: 0, height: 0 }, { x: 0, y: 0 })).toBeNull();
    expect(hitTestMap(buildMapPointIndex([]), VIEW, SIZE, { x: 400, y: 300 })).toBeNull();
  });

  it("distance tie breaks by smaller code, then id", () => {
    const index = buildMapPointIndex([
      point({ id: "id-b", code: "B", easting: 5, northing: 0 }),
      point({ id: "id-a", code: "A", easting: -5, northing: 0 }),
    ]);
    const hit = hitTestMap(index, VIEW, SIZE, { x: 400, y: 300 });
    expect(hit?.point.code).toBe("A");
    expect(hit?.alternatives.map((p) => p.code)).toEqual(["B"]);
  });

  it("coincident points: deterministic winner, overlap declared (§5.6)", () => {
    const index = buildMapPointIndex([
      point({ code: "C", easting: 0, northing: 0 }),
      point({ code: "A", easting: 0, northing: 0 }),
      point({ code: "B", easting: 0, northing: 0 }),
    ]);
    const hit = hitTestMap(index, VIEW, SIZE, { x: 400, y: 300 });
    expect(hit?.point.code).toBe("A");
    expect(hit?.distancePx).toBe(0);
    expect(hit?.candidateCount).toBe(3);
    expect(hit?.alternatives.map((p) => p.code)).toEqual(["B", "C"]);
  });

  it("hidden archived points are never captured (§5.4)", () => {
    const points = [
      point({ code: "ARCH", easting: 0, northing: 0, status: "archived" }),
      point({ code: "ACT", easting: 50, northing: 0 }),
    ];
    const hiddenIndex = buildMapPointIndex(
      selectDisplayedPoints(points, DEFAULT_MAP_LAYERS),
    );
    expect(hitTestMap(hiddenIndex, VIEW, SIZE, { x: 400, y: 300 })).toBeNull();
    const shownIndex = buildMapPointIndex(
      selectDisplayedPoints(points, { ...DEFAULT_MAP_LAYERS, showArchived: true }),
    );
    expect(hitTestMap(shownIndex, VIEW, SIZE, { x: 400, y: 300 })?.point.code).toBe(
      "ARCH",
    );
  });

  it("non-finite points are excluded from the index", () => {
    const index = buildMapPointIndex([
      point({ code: "BAD", easting: Number.NaN, northing: 0 }),
      point({ code: "OK", easting: 0, northing: 0 }),
    ]);
    expect(index.points.map((p) => p.code)).toEqual(["OK"]);
    expect(hitTestMap(index, VIEW, SIZE, { x: 400, y: 300 })?.point.code).toBe("OK");
  });

  it("hit result is input-order independent (AC-02)", () => {
    const points: MapPoint[] = [];
    for (let i = 0; i < 200; i += 1) {
      points.push(
        point({
          id: `h-${i}`,
          code: `H${String(i).padStart(3, "0")}`,
          easting: (i % 20) * 15 - 140,
          northing: Math.floor(i / 20) * 15 - 70,
        }),
      );
    }
    const forward = hitTestMap(buildMapPointIndex(points), VIEW, SIZE, {
      x: 403,
      y: 297,
    });
    const reversed = hitTestMap(buildMapPointIndex([...points].reverse()), VIEW, SIZE, {
      x: 403,
      y: 297,
    });
    expect(reversed).toEqual(forward);
    expect(forward).not.toBeNull();
  });

  it("finds the exact point in a 5,000-point grid", () => {
    const points: MapPoint[] = [];
    for (let i = 0; i < 100; i += 1) {
      for (let j = 0; j < 50; j += 1) {
        points.push(
          point({
            id: `g-${i}-${j}`,
            code: `G${i}x${j}`,
            easting: i * 10 - 500,
            northing: j * 10 - 250,
          }),
        );
      }
    }
    const index = buildMapPointIndex(points);
    // World (0,0) is grid point i=50, j=25 → screen (400,300).
    const hit = hitTestMap(index, VIEW, SIZE, { x: 400, y: 300 });
    expect(hit?.point.code).toBe("G50x25");
    expect(hit?.distancePx).toBe(0);
  });

  it("invalid radius is a named error", () => {
    const index = buildMapPointIndex([point()]);
    expect(() => hitTestMap(index, VIEW, SIZE, { x: 0, y: 0 }, -1)).toThrow(MapError);
    expect(() => hitTestMap(index, VIEW, SIZE, { x: 0, y: 0 }, Number.NaN)).toThrow(
      MapError,
    );
  });
});

describe("coincident overlap above the cap (P-07 M3/m1)", () => {
  it("30 coincident: honest candidateCount, 20 alternatives, code winner", () => {
    const points = Array.from({ length: 30 }, (_, i) =>
      point({
        id: `c-${i}`,
        code: `C${String(i).padStart(2, "0")}`,
        easting: 0,
        northing: 0,
      }),
    );
    const hit = hitTestMap(
      buildMapPointIndex([...points].reverse()),
      VIEW,
      SIZE,
      { x: 400, y: 300 },
    );
    expect(hit?.point.code).toBe("C00");
    expect(hit?.candidateCount).toBe(30);
    expect(hit?.alternatives).toHaveLength(20);
    expect(hit?.alternatives[0]?.code).toBe("C01");
    expect(hit?.alternatives.at(-1)?.code).toBe("C20");
  });

  it("50,000 coincident: partial selection keeps winner/count exact", () => {
    const points = Array.from({ length: 50_000 }, (_, i) =>
      point({
        id: `c-${i}`,
        code: `C${String(i).padStart(6, "0")}`,
        easting: 0,
        northing: 0,
      }),
    );
    const hit = hitTestMap(buildMapPointIndex(points), VIEW, SIZE, {
      x: 400,
      y: 300,
    });
    expect(hit?.point.code).toBe("C000000");
    expect(hit?.candidateCount).toBe(50_000);
    expect(hit?.alternatives).toHaveLength(20);
  });

  it("point at 1e308 is capturable without an infinite cell loop (M1)", () => {
    const index = buildMapPointIndex([
      point({ code: "FAR", easting: 1e308, northing: 0 }),
    ]);
    const view = { centerEasting: 1e308, centerNorthing: 0, scale: 300 };
    const hit = hitTestMap(index, view, SIZE, { x: 400, y: 300 });
    expect(hit?.point.code).toBe("FAR");
    expect(hit?.candidateCount).toBe(1);
  });
});
