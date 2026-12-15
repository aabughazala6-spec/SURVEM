/**
 * PS-16 independent-review regression tests: B1 hull coverage,
 * M1 query boundary, M2 max-edge validator tie-out, M3 sparse
 * corridors, M5 memoized index/contours, and the minors
 * (scale-aware dedup, tiny extents, contour level edge,
 * closed-loop counts, validator laxity, report hash coverage).
 */
import { describe, expect, it } from "vitest";
import { serializeDxfExport } from "../export-dxf";
import type { ExportSnapshot } from "../export-types";
import { buildSurfaceOverlayCommands } from "../map-surface-overlay";
import { buildSurfaceReportModel } from "../report-surface";
import type { ReportParameters, ReportSnapshot } from "../report-types";
import { generateContours } from "../surface-contour";
import { computeSurface, summarizeTriangles } from "../surface-engine";
import { checkTriangulationIntegrity } from "../surface-integrity";
import {
  getSurfaceIndexCached,
  querySurface,
} from "../surface-query";
import { surfaceContoursForState } from "../surface-store";
import { triangulate } from "../surface-triangulation";
import type {
  SurfacePoint,
  SurfaceRecord,
  SurfaceTriangle,
} from "../surface-types";
import { validateSurfaceShape } from "../surface-validate";
import type { SurveyPoint } from "../types";

const sp = (
  code: string, easting: number, northing: number, elevation: number,
): SurfacePoint => ({ code, easting, northing, elevation });

const survey = (
  code: string, easting: number, northing: number, elevation: number,
): SurveyPoint => ({
  id: code, datasetId: "d1", code, easting, northing, elevation,
  heightKind: "orthometric", crs: "EPSG:32636", origin: "manual",
  status: "active", createdBy: "u1",
  createdAt: 1_700_000_000_000, updatedAt: 1_700_000_000_000,
});

function buildRecord(
  points: SurveyPoint[],
  maxEdgeLengthM: number | null = null,
): SurfaceRecord {
  const result = computeSurface({
    dataset: {
      id: "d1", projectId: "p1", type: "field", status: "active",
      version: 2, crsId: "EPSG:32636",
    },
    points, heightKind: "orthometric",
    parameters: { maxEdgeLengthM }, projectArchived: false,
  });
  if (!result.ok) throw new Error(result.refusal.message);
  const c = result.value;
  return {
    id: "11111111-1111-4111-8111-111111111111",
    projectId: "p1", datasetId: "d1",
    datasetVersion: c.datasetVersion, crs: c.crs,
    heightKind: c.heightKind, parameters: c.parameters,
    points: c.points, triangles: c.triangles,
    excluded: c.excluded, summary: c.summary,
    createdBy: "u1", createdAt: 1_700_000_000_000,
  };
}

const grid3 = (): SurveyPoint[] => {
  const pts: SurveyPoint[] = [];
  for (let r = 0; r < 3; r += 1) {
    for (let col = 0; col < 3; col += 1) {
      pts.push(survey(`G${r}${col}`, col * 10, r * 10, col + r));
    }
  }
  return pts;
};

/** Recompute summary fields a fabrication would keep consistent. */
function resummarize(surface: SurfaceRecord): SurfaceRecord {
  const areas = summarizeTriangles(surface.points, surface.triangles);
  return {
    ...surface,
    summary: {
      ...surface.summary,
      inputCount: surface.points.length + surface.excluded.length,
      usedCount: surface.points.length,
      excludedCount: surface.excluded.length,
      triangleCount: surface.triangles.length,
      hullPointCount: areas.hullPointCount,
      planAreaM2: areas.planAreaM2,
      surfaceAreaM2: areas.surfaceAreaM2,
    },
  };
}

describe("B1 hull coverage proof", () => {
  const pts = [
    sp("A", 0, 0, 0), sp("B", 100, 0, 0), sp("C", 100, 100, 0),
    sp("D", 0, 100, 0), sp("E", 50, 50, 10),
  ];
  const built = triangulate(pts);
  if (!built.ok) throw new Error(built.reason);
  const tris = built.triangles;

  it("dropped hull-ear triangle refuses (integrity + validator)", () => {
    const dropped = tris.slice(1);
    expect(checkTriangulationIntegrity(pts, dropped).ok).toBe(false);
    const surface = resummarize({
      ...buildRecord([
        survey("A", 0, 0, 0), survey("B", 100, 0, 0),
        survey("C", 100, 100, 0), survey("D", 0, 100, 0),
        survey("E", 50, 50, 10),
      ]),
      triangles: dropped,
    });
    expect(validateSurfaceShape(surface).length).toBeGreaterThan(0);
  });

  it("dropped interior triangle refuses", () => {
    const grid: SurfacePoint[] = [];
    for (let r = 0; r < 4; r += 1) {
      for (let c = 0; c < 4; c += 1) grid.push(sp(`P${r}${c}`, c * 10, r * 10, 0));
    }
    const full = triangulate(grid);
    if (!full.ok) throw new Error(full.reason);
    const interior = full.triangles.filter(
      (t) => t.every((i) => i !== 0 && i !== 3 && i !== 12 && i !== 15),
    );
    const dropped = full.triangles.filter((t) => t !== interior[0]);
    expect(checkTriangulationIntegrity(grid, dropped).ok).toBe(false);
  });

  it("partial region (half the hull) refuses", () => {
    const half = tris.filter((t) => t.includes(4) && t.includes(0));
    expect(checkTriangulationIntegrity(pts, half).ok).toBe(false);
  });
});

describe("M1 query on east/north hull boundary", () => {
  it("edges and vertices hit, just-outside is no-data (UTM too)", () => {
    const pts = [
      sp("A", 500_000, 3_000_000, 0), sp("B", 500_100, 3_000_000, 10),
      sp("C", 500_100, 3_000_100, 20), sp("D", 500_000, 3_000_100, 10),
    ];
    const built = triangulate(pts);
    if (!built.ok) throw new Error(built.reason);
    for (const [e, n] of [
      [500_100, 3_000_050], [500_050, 3_000_100],
      [500_100, 3_000_100], [500_100, 3_000_000],
      [500_000, 3_000_100],
    ] as const) {
      expect(querySurface(pts, built.triangles, e, n).inside).toBe(true);
    }
    expect(querySurface(pts, built.triangles, 500_101, 3_000_050).inside)
      .toBe(false);
    expect(querySurface(pts, built.triangles, 500_050, 3_000_101).inside)
      .toBe(false);
  });
});

describe("M2 max-edge validator exact tie-out", () => {
  it("single triangle + huge maxEdge + removed 0 or 999999 refuses", () => {
    const genuine = buildRecord(grid3(), 15);
    expect(validateSurfaceShape(genuine)).toEqual([]);
    for (const removed of [0, 999_999]) {
      const fake = resummarize({
        ...genuine,
        parameters: { maxEdgeLengthM: 1e9 },
        triangles: [genuine.triangles[0]],
      });
      fake.summary = { ...fake.summary, removedByMaxEdgeCount: removed };
      expect(validateSurfaceShape(fake).length).toBeGreaterThan(0);
    }
  });

  it("unused duplicate-location point refuses; genuine survives JSON", () => {
    const genuine = buildRecord(grid3(), 15);
    const roundTripped = JSON.parse(
      JSON.stringify(genuine),
    ) as SurfaceRecord;
    expect(validateSurfaceShape(roundTripped)).toEqual([]);
    const withDup = resummarize({
      ...genuine,
      points: [...genuine.points, sp("ZZ", 0, 0, 99)],
    });
    expect(validateSurfaceShape(withDup).length).toBeGreaterThan(0);
  });
});

describe("M3 sparse corridors / skinny sites", () => {
  it("1000x2, 1000x5, 1000x10 corridors and base1000/h1 build", () => {
    for (const w of [2, 5, 10]) {
      const r = triangulate([
        { easting: 0, northing: 0 }, { easting: 1000, northing: 0 },
        { easting: 1000, northing: w }, { easting: 0, northing: w },
        { easting: 500, northing: w / 2 },
      ]);
      expect(r.ok).toBe(true);
    }
    const skinny = triangulate([
      { easting: 0, northing: 0 }, { easting: 1000, northing: 0 },
      { easting: 500, northing: 1 },
    ]);
    expect(skinny.ok).toBe(true);
  });

  it("normal cases deterministic and unchanged across calls", () => {
    const pts = grid3().map((p) => ({
      easting: p.easting, northing: p.northing,
    }));
    expect(triangulate(pts)).toEqual(triangulate(pts));
  });
});

describe("M5 memoized index and contours", () => {
  it("index identity reused per surface, new arrays invalidate", () => {
    const surface = buildRecord(grid3());
    const a = getSurfaceIndexCached(surface.points, surface.triangles);
    const b = getSurfaceIndexCached(surface.points, surface.triangles);
    expect(b).toBe(a);
    const c = getSurfaceIndexCached(
      [...surface.points], surface.triangles,
    );
    expect(c).not.toBe(a);
  });

  it("contours memoized by surface + interval", () => {
    const surface = buildRecord(grid3());
    const state = {
      surfaceSelected: null,
      surfacePreview: {
        computation: {
          points: surface.points, triangles: surface.triangles,
        },
      },
      surfaceContourIntervalText: "1",
    };
    const first = surfaceContoursForState(
      state as Parameters<typeof surfaceContoursForState>[0],
    );
    const second = surfaceContoursForState(
      state as Parameters<typeof surfaceContoursForState>[0],
    );
    expect(second).toBe(first);
    const other = surfaceContoursForState({
      ...state, surfaceContourIntervalText: "2",
    } as Parameters<typeof surfaceContoursForState>[0]);
    expect(other).not.toBe(first);
  });
});

describe("minors: dedup scale, tiny extents, contours", () => {
  it("sub-um near-duplicate in a 1km site is declared duplicate", () => {
    const surface = buildRecord([
      survey("A", 0, 0, 0), survey("B", 1000, 0, 0),
      survey("C", 1000, 1000, 0), survey("D", 0, 1000, 0),
      survey("E", 500, 500, 5), survey("F", 500 + 5e-7, 500, 6),
    ]);
    expect(surface.excluded).toEqual([
      { code: "F", reason: "duplicate-location" },
    ]);
    expect(validateSurfaceShape(surface)).toEqual([]);
  });

  it("tiny extent (1e-8 m) triangulates", () => {
    const r = triangulate([
      { easting: 0, northing: 0 }, { easting: 1e-8, northing: 0 },
      { easting: 1e-8, northing: 1e-8 }, { easting: 0, northing: 1e-8 },
      { easting: 5e-9, northing: 5e-9 },
    ]);
    expect(r.ok).toBe(true);
  });

  it("valley level edge emits once; ridge level edge emits once", () => {
    for (const z of [10, 0]) {
      // Level 5 strictly inside the range (extremes 0/10 ride
      // on E/F); A-B is the level edge, C/D both on one side.
      const pts = [
        sp("A", 0, 0, 5), sp("B", 10, 0, 5),
        sp("C", 5, 10, z), sp("D", 5, -10, z),
        sp("E", -20, 0, 0), sp("F", 30, 0, 10),
      ];
      const triangles: SurfaceTriangle[] = [[0, 1, 2], [1, 0, 3]];
      const contours = generateContours(pts, triangles, 5);
      if (!contours.ok) throw new Error(contours.refusal.message);
      expect(contours.segmentCount).toBe(1);
      expect(contours.polylines).toHaveLength(1);
    }
  });

  it("closed contour has distinct vertices; overlay/DXF counts exact", () => {
    const surface = buildRecord([
      survey("A", 0, 0, 0), survey("B", 20, 0, 0),
      survey("C", 20, 20, 0), survey("D", 0, 20, 0),
      survey("E", 10, 10, 10),
    ]);
    const contours = generateContours(
      surface.points, surface.triangles, 5,
    );
    if (!contours.ok) throw new Error(contours.refusal.message);
    expect(contours.polylines).toHaveLength(1);
    const loop = contours.polylines[0];
    expect(loop.closed).toBe(true);
    expect(loop.points).toHaveLength(4);
    expect(contours.segmentCount).toBe(4);
    const overlay = buildSurfaceOverlayCommands(
      { contours: contours.polylines, triangles: null },
      { centerEasting: 10, centerNorthing: 10, scale: 10 },
      { width: 400, height: 400 },
    );
    expect(overlay.segmentsDrawn).toBe(4);
    expect(overlay.segmentsHidden).toBe(0);
    const snapshot = {
      datasetName: "D", datasetVersion: 2,
      crs: { id: "EPSG:32636", name: "UTM", family: "utm" },
      points: [], observations: [], traverseRuns: [], qaRuns: [],
      qaIssues: [], levelingRuns: [], stakeoutRuns: [],
      surfaces: [surface],
    } as unknown as ExportSnapshot;
    const dxf = serializeDxfExport(snapshot, {
      format: "dxf", kind: "surface-contours",
      includeArchived: false, includeLabels: false,
      labelHeightM: 1, contourIntervalM: 5,
    });
    const lines = dxf.content.split("\n").map((l) => l.trim());
    const at = lines.indexOf("AcDbPolyline");
    expect(lines[at + 1]).toBe("90");
    expect(lines[at + 2]).toBe("4");
    expect(lines[at + 3]).toBe("70");
    expect(lines[at + 4]).toBe("1");
  });
});

describe("minors: validator laxity", () => {
  it("fractional counts, duplicate excluded, extra parameter keys refuse", () => {
    const genuine = buildRecord(grid3());
    const fractional = {
      ...genuine,
      summary: { ...genuine.summary, usedCount: 9.000000001 },
    };
    expect(validateSurfaceShape(fractional).length).toBeGreaterThan(0);
    const dupExcluded = resummarize({
      ...genuine,
      excluded: [
        { code: "X", reason: "archived" as const },
        { code: " x ", reason: "archived" as const },
      ],
    });
    dupExcluded.summary = {
      ...dupExcluded.summary,
      excludedByReason: {
        ...dupExcluded.summary.excludedByReason, archived: 2,
      },
    };
    expect(validateSurfaceShape(dupExcluded).length).toBeGreaterThan(0);
    const extraKey = {
      ...genuine,
      parameters: { maxEdgeLengthM: null, evil: 1 },
    } as unknown as SurfaceRecord;
    expect(validateSurfaceShape(extraKey).length).toBeGreaterThan(0);
    const missingKey = {
      ...genuine, parameters: {},
    } as unknown as SurfaceRecord;
    expect(validateSurfaceShape(missingKey).length).toBeGreaterThan(0);
  });
});

describe("minors: report hash coverage", () => {
  it("model binds exact coords, triangles, contour geometry", () => {
    const surface = buildRecord([
      survey("A", 0, 0, 0), survey("B", 20, 0, 0),
      survey("C", 20, 20, 0), survey("D", 0, 20, 0),
      survey("E", 10, 10, 10.0004),
    ]);
    const snapshot = {
      projectName: "P", datasetName: "D", datasetType: "field",
      datasetVersion: 2, crs: "EPSG:32636",
    } as unknown as ReportSnapshot;
    const parameters = {
      reportType: "surface", language: "en",
      orientation: "portrait", contourIntervalM: 5,
    } as unknown as ReportParameters;
    const model = buildSurfaceReportModel(snapshot, parameters, surface);
    expect(model.recordCount).toBe(surface.points.length);
    const titles = model.sections.map((s) => s.title);
    expect(titles).toContain("surfaceTriangles");
    const points = model.sections[0];
    expect(points.rows.flat()).toContain("10.0004");
    const triangles = model.sections.find(
      (s) => s.title === "surfaceTriangles",
    );
    expect(triangles?.totalRows).toBe(surface.triangles.length);
    const contours = model.sections.find(
      (s) => s.title === "surfaceContours",
    );
    expect(contours?.rows[0][4]).toContain(",");
    // A sub-mm elevation change changes the hashed model.
    const tweaked = buildRecord([
      survey("A", 0, 0, 0), survey("B", 20, 0, 0),
      survey("C", 20, 20, 0), survey("D", 0, 20, 0),
      survey("E", 10, 10, 10.0008),
    ]);
    const model2 = buildSurfaceReportModel(snapshot, parameters, tweaked);
    expect(JSON.stringify(model2)).not.toBe(JSON.stringify(model));
  });
});

describe("triangle type sanity", () => {
  it("stored triangles are canonical triples", () => {
    const surface = buildRecord(grid3());
    const tri: SurfaceTriangle = surface.triangles[0];
    expect(tri).toHaveLength(3);
  });
});
