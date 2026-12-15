/**
 * PS-16 engine tests (D-195–D-203): selection/exclusion
 * precedence, CRS refusals, duplicate rule, caps, max-edge
 * filter, contour known answers, query inside/outside/edge.
 */
import { describe, expect, it } from "vitest";
import { generateContours } from "../surface-contour";
import {
  computeSurface,
  type SurfaceDatasetContext,
} from "../surface-engine";
import { buildSurfaceIndex, querySurfaceIndex } from "../surface-query";
import type { SurveyPoint } from "../types";

let counter = 0;
function point(
  code: string,
  easting: number,
  northing: number,
  elevation: number | null,
  extra: Partial<SurveyPoint> = {},
): SurveyPoint {
  counter += 1;
  return {
    id: `p-${counter}`,
    datasetId: "ds-1",
    code,
    easting,
    northing,
    elevation,
    heightKind: "unknown",
    crs: "EPSG:32636",
    origin: "manual",
    status: "active",
    createdBy: "user-1",
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  };
}

const dataset: SurfaceDatasetContext = {
  id: "ds-1",
  projectId: "proj-1",
  type: "field",
  status: "active",
  version: 3,
  crsId: "EPSG:32636",
};

function build(
  points: SurveyPoint[],
  overrides: Partial<Parameters<typeof computeSurface>[0]> = {},
) {
  return computeSurface({
    dataset,
    points,
    heightKind: "unknown",
    parameters: { maxEdgeLengthM: null },
    projectArchived: false,
    ...overrides,
  });
}

/** 3x3 grid, elevation = easting/10 (planar slope east). */
function slopeGrid(): SurveyPoint[] {
  const points: SurveyPoint[] = [];
  for (let y = 0; y < 3; y += 1) {
    for (let x = 0; x < 3; x += 1) {
      points.push(
        point(`G${x}${y}`, x * 10, y * 10, x),
      );
    }
  }
  return points;
}

describe("computeSurface selection (D-197/D-199)", () => {
  it("excludes with declared reasons in precedence order", () => {
    const result = build([
      ...slopeGrid(),
      point("A1", 100, 100, null),
      point("A2", 110, 100, 5, { heightKind: "orthometric" }),
      point("A3", 120, 100, 5, { status: "archived" }),
      point("A4", 130, 100, null, { status: "archived" }),
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.summary.usedCount).toBe(9);
    expect(result.value.summary.excludedByReason).toEqual({
      archived: 2,
      "no-elevation": 1,
      "height-kind-mismatch": 1,
      "duplicate-location": 0,
    });
    expect(result.value.excluded.map((e) => e.code)).toEqual([
      "A1", "A2", "A3", "A4",
    ]);
  });

  it("duplicate location: first by code order kept, rest declared", () => {
    const result = build([
      point("B2", 0, 0, 99),
      point("B1", 0, 0, 10),
      point("B3", 10, 0, 10),
      point("B4", 0, 10, 10),
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.points.map((p) => p.code)).toEqual([
      "B1", "B3", "B4",
    ]);
    expect(result.value.points[0].elevation).toBe(10);
    expect(result.value.excluded).toEqual([
      { code: "B2", reason: "duplicate-location" },
    ]);
  });

  it("height kind is user-chosen; default unknown selects unknown only", () => {
    const points = slopeGrid().map((p) => ({
      ...p,
      heightKind: "orthometric" as const,
    }));
    const refused = build(points);
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.refusal.code).toBe("surface-too-few-points");
    }
    const ok = build(points, { heightKind: "orthometric" });
    expect(ok.ok).toBe(true);
  });

  it("summary areas: planar slope plan vs surface area", () => {
    const result = build(slopeGrid());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { summary } = result.value;
    expect(summary.planAreaM2).toBeCloseTo(400, 9);
    // dz/dx = 0.1 → surface = plan * sqrt(1.01)
    expect(summary.surfaceAreaM2).toBeCloseTo(400 * Math.sqrt(1.01), 6);
    expect(summary.minElevation).toBe(0);
    expect(summary.maxElevation).toBe(2);
    expect(summary.hullPointCount).toBe(8);
  });
});

describe("computeSurface refusals", () => {
  it("missing CRS and EPSG:4326 refuse by name (D-198)", () => {
    const missing = build(slopeGrid(), {
      dataset: { ...dataset, crsId: null },
    });
    expect(!missing.ok && missing.refusal.code).toBe(
      "surface-crs-missing",
    );
    const geographic = build(slopeGrid(), {
      dataset: { ...dataset, crsId: "EPSG:4326" },
    });
    expect(!geographic.ok && geographic.refusal.code).toBe(
      "surface-crs-geographic",
    );
  });

  it("Egypt 1907 same-CRS surface is allowed (D-198)", () => {
    const result = build(slopeGrid(), {
      dataset: { ...dataset, crsId: "EPSG:22992" },
    });
    expect(result.ok).toBe(true);
  });

  it("archived dataset/project refuse (D-208)", () => {
    const archived = build(slopeGrid(), {
      dataset: { ...dataset, status: "archived" },
    });
    expect(!archived.ok && archived.refusal.code).toBe(
      "surface-archived",
    );
    const project = build(slopeGrid(), { projectArchived: true });
    expect(!project.ok && project.refusal.code).toBe(
      "surface-archived",
    );
  });

  it("all collinear refuses by name", () => {
    const result = build([
      point("C1", 0, 0, 1),
      point("C2", 10, 0, 2),
      point("C3", 20, 0, 3),
    ]);
    expect(!result.ok && result.refusal.code).toBe("surface-collinear");
  });

  it("invalid max edge refuses", () => {
    const result = build(slopeGrid(), {
      parameters: { maxEdgeLengthM: -5 },
    });
    expect(!result.ok && result.refusal.code).toBe(
      "surface-max-edge-invalid",
    );
  });

  it("max-edge filter removes and counts long triangles (D-200)", () => {
    const result = build(
      [
        point("D1", 0, 0, 0),
        point("D2", 10, 0, 0),
        point("D3", 10, 10, 0),
        point("D4", 0, 10, 0),
        point("D5", 1000, 5, 0),
      ],
      { parameters: { maxEdgeLengthM: 50 } },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.summary.removedByMaxEdgeCount).toBeGreaterThan(0);
    expect(result.value.summary.planAreaM2).toBeCloseTo(100, 9);
  });
});

describe("contours (D-201)", () => {
  it("planar slope: level 1 is the straight line E=10", () => {
    const built = build(slopeGrid());
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const contours = generateContours(
      built.value.points,
      built.value.triangles,
      1,
    );
    expect(contours.ok).toBe(true);
    if (!contours.ok) return;
    // Levels strictly between 0 and 2 at interval 1: only 1.
    expect(contours.polylines).toHaveLength(1);
    const line = contours.polylines[0];
    expect(line.level).toBe(1);
    expect(line.major).toBe(false);
    for (const p of line.points) {
      expect(p.easting).toBeCloseTo(10, 9);
    }
    const northings = line.points.map((p) => p.northing).sort((a, b) => a - b);
    expect(northings[0]).toBeCloseTo(0, 9);
    expect(northings[northings.length - 1]).toBeCloseTo(20, 9);
  });

  it("major every 5th line; interval choices", () => {
    const built = build(slopeGrid());
    if (!built.ok) throw new Error("build failed");
    const contours = generateContours(
      built.value.points,
      built.value.triangles,
      0.25,
    );
    expect(contours.ok).toBe(true);
    if (!contours.ok) return;
    const levels = contours.polylines.map((l) => [l.level, l.major]);
    expect(levels).toContainEqual([1.25, true]);
    expect(levels).toContainEqual([1, false]);
  });

  it("invalid interval and absurd level count refuse by name", () => {
    const built = build(slopeGrid());
    if (!built.ok) throw new Error("build failed");
    const bad = generateContours(built.value.points, built.value.triangles, 0);
    expect(!bad.ok && bad.refusal.code).toBe(
      "surface-contour-interval-invalid",
    );
    const fine = generateContours(
      built.value.points,
      built.value.triangles,
      0.00001,
    );
    expect(!fine.ok && fine.refusal.code).toBe(
      "surface-contour-interval-invalid",
    );
  });

  it("closed loop around a peak", () => {
    const points: SurveyPoint[] = [];
    for (let y = 0; y < 5; y += 1) {
      for (let x = 0; x < 5; x += 1) {
        const d = Math.hypot(x - 2, y - 2);
        points.push(point(`P${x}${y}`, x * 10, y * 10, 10 - d * 2));
      }
    }
    const built = build(points);
    if (!built.ok) throw new Error("build failed");
    const contours = generateContours(
      built.value.points,
      built.value.triangles,
      1,
    );
    expect(contours.ok).toBe(true);
    if (!contours.ok) return;
    expect(contours.polylines.some((l) => l.closed)).toBe(true);
  });
});

describe("query (D-202)", () => {
  it("inside: barycentric elevation, slope, aspect downhill west", () => {
    const built = build(slopeGrid());
    if (!built.ok) throw new Error("build failed");
    const index = buildSurfaceIndex(
      built.value.points,
      built.value.triangles,
    );
    const hit = querySurfaceIndex(index, 15, 5);
    expect(hit.inside).toBe(true);
    if (!hit.inside) return;
    expect(hit.elevation).toBeCloseTo(1.5, 9);
    expect(hit.slopePercent).toBeCloseTo(10, 6);
    // Elevation rises east → slope faces west (270°).
    expect(hit.aspectDegrees).toBeCloseTo(270, 6);
  });

  it("outside hull is declared no-data, never extrapolated", () => {
    const built = build(slopeGrid());
    if (!built.ok) throw new Error("build failed");
    const index = buildSurfaceIndex(
      built.value.points,
      built.value.triangles,
    );
    expect(querySurfaceIndex(index, 100, 100)).toEqual({ inside: false });
    expect(querySurfaceIndex(index, -1, 5)).toEqual({ inside: false });
  });

  it("on vertex and on edge: deterministic hit with exact elevation", () => {
    const built = build(slopeGrid());
    if (!built.ok) throw new Error("build failed");
    const index = buildSurfaceIndex(
      built.value.points,
      built.value.triangles,
    );
    const vertex = querySurfaceIndex(index, 10, 10);
    expect(vertex.inside && vertex.elevation).toBeCloseTo(1, 9);
    const edge = querySurfaceIndex(index, 10, 5);
    expect(edge.inside && edge.elevation).toBeCloseTo(1, 9);
    const again = querySurfaceIndex(index, 10, 5);
    expect(JSON.stringify(again)).toBe(JSON.stringify(edge));
  });

  it("flat surface: slope 0, aspect null", () => {
    const built = build(
      slopeGrid().map((p) => ({ ...p, elevation: 7 })),
    );
    if (!built.ok) throw new Error("build failed");
    const index = buildSurfaceIndex(
      built.value.points,
      built.value.triangles,
    );
    const hit = querySurfaceIndex(index, 5, 5);
    expect(hit.inside).toBe(true);
    if (!hit.inside) return;
    expect(hit.elevation).toBeCloseTo(7, 9);
    expect(hit.slopeDegrees).toBe(0);
    expect(hit.aspectDegrees).toBeNull();
  });
});
