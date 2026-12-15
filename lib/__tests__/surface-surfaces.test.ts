/**
 * PS-16 surfaces integration (D-204–D-211): sync converter
 * round-trip + poison refusal, QA surface-coverage outcomes,
 * surface report model determinism, export triangles/contours
 * bytes + refusals, fingerprint zero-omission, missing-table
 * holds, permissions matrix, map overlay cap.
 */
import { describe, expect, it } from "vitest";
import { serializeDxfExport } from "../export-dxf";
import { serializeTabularExport } from "../export-tabular";
import type { ExportParameters, ExportSnapshot } from "../export-types";
import { buildSurfaceOverlayCommands } from "../map-surface-overlay";
import { canPerform } from "../permissions";
import { checkSurfaceCoverage } from "../qa-checks-surface";
import type { QaDatasetSnapshot } from "../qa-types";
import { buildReportModel } from "../report-model";
import type { ReportParameters, ReportSnapshot } from "../report-types";
import { generateContours } from "../surface-contour";
import { computeSurface } from "../surface-engine";
import type { SurfaceRecord } from "../surface-types";
import {
  surfaceRecordFromCloud,
  surfaceRecordToCloud,
} from "../sync-convert-surface";
import {
  EMPTY_DATASET_COUNTS,
  datasetFingerprint,
} from "../sync-fingerprint";
import type { SurveyPoint } from "../types";

function gridPoints(excludedExtra = 0): SurveyPoint[] {
  const points: SurveyPoint[] = [];
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      points.push({
        id: `p-${row}${col}`,
        datasetId: "dataset-1",
        code: `G${row}${col}`,
        easting: 500_000 + col * 10,
        northing: 1_000_000 + row * 10,
        elevation: 100 + col + row * 0.5,
        heightKind: "orthometric",
        crs: "EPSG:32636",
        origin: "manual",
        status: "active",
        createdBy: "user-admin",
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      });
    }
  }
  for (let i = 0; i < excludedExtra; i += 1) {
    points.push({
      ...points[0],
      id: `x-${i}`,
      code: `X${i}`,
      easting: 500_001 + i,
      elevation: null,
    });
  }
  return points;
}

function makeSurface(excludedExtra = 0): SurfaceRecord {
  const result = computeSurface({
    dataset: {
      id: "dataset-1",
      projectId: "project-1",
      type: "field",
      status: "active",
      version: 3,
      crsId: "EPSG:32636",
    },
    points: gridPoints(excludedExtra),
    heightKind: "orthometric",
    parameters: { maxEdgeLengthM: null },
    projectArchived: false,
  });
  if (!result.ok) throw new Error(result.refusal.message);
  const c = result.value;
  return {
    id: "11111111-1111-4111-8111-111111111111",
    projectId: "project-1",
    datasetId: "dataset-1",
    datasetVersion: c.datasetVersion,
    crs: c.crs,
    heightKind: c.heightKind,
    parameters: c.parameters,
    points: c.points,
    triangles: c.triangles,
    excluded: c.excluded,
    summary: c.summary,
    createdBy: "user-admin",
    createdAt: 1_700_000_000_000,
  };
}

describe("surface sync converter (D-204)", () => {
  it("round-trips a surface through the cloud shape", () => {
    const surface = makeSurface(1);
    const cloud = surfaceRecordToCloud(surface);
    expect(cloud.height_kind).toBe("orthometric");
    expect(surfaceRecordFromCloud(cloud)).toEqual(surface);
  });

  it("refuses a poisoned cloud row by name", () => {
    const cloud = surfaceRecordToCloud(makeSurface());
    const poisoned = {
      ...cloud,
      summary: { ...(cloud.summary as object), usedCount: 999 },
    };
    expect(() => surfaceRecordFromCloud(poisoned)).toThrow(
      /cannot sync/,
    );
  });
});

describe("QA surface-coverage (D-206)", () => {
  const snapshot = (surface: SurfaceRecord | null): QaDatasetSnapshot =>
    ({
      datasetVersion: 3,
      latestSurface: surface,
    }) as QaDatasetSnapshot;

  it("absent surface is skipped, declared", () => {
    const outcome = checkSurfaceCoverage(snapshot(null));
    expect(outcome.status).toBe("skipped");
    expect(outcome.skipReason).toContain("no surface stored");
  });

  it("clean surface passes", () => {
    const outcome = checkSurfaceCoverage(snapshot(makeSurface()));
    expect(outcome.status).toBe("pass");
    expect(outcome.issues).toHaveLength(0);
  });

  it("high exclusion share is an issue; stale version warns", () => {
    const surface = makeSurface(9); // 9 used, 9 excluded = 50%
    const outcome = checkSurfaceCoverage({
      datasetVersion: 4,
      latestSurface: surface,
    } as QaDatasetSnapshot);
    expect(outcome.status).toBe("warning");
    const reasons = outcome.issues.flatMap(
      (issue) => (issue.measured.reasons as string[]) ?? [],
    );
    expect(reasons).toContain("surface-exclusion-share-high");
    expect(reasons).toContain("surface-stale-version");
    expect(outcome.notes?.[0]).toContain("surface-stale:");
  });
});

describe("surface report (D-207)", () => {
  const snapshot = (surface: SurfaceRecord): ReportSnapshot => ({
    projectName: "P",
    datasetName: "D",
    datasetType: "field",
    datasetStatus: "active",
    datasetVersion: 3,
    crs: "EPSG:32636",
    points: [],
    qaRun: null,
    qaIssues: [],
    traverseRun: null,
    levelingRun: null,
    surface,
  });
  const parameters = (language: "ar" | "en"): ReportParameters => ({
    reportType: "surface",
    sourceRecordId: "11111111-1111-4111-8111-111111111111",
    language,
    includeArchived: false,
    orientation: "portrait",
    contourIntervalM: 1,
  });

  it("builds deterministically with convex-hull warning declared", () => {
    const surface = makeSurface(1);
    const a = buildReportModel(snapshot(surface), parameters("en"));
    const b = buildReportModel(snapshot(surface), parameters("en"));
    expect(a).toEqual(b);
    expect(a.warnings).toContain("surface-convex-hull");
    expect(a.warnings).toContain("surface-excluded-points");
    expect(a.recordCount).toBe(9);
    expect(a.sections.map((s) => s.title)).toEqual([
      "surfacePoints",
      "surfaceExcluded",
      "surfaceTriangles",
      "surfaceContours",
    ]);
  });
});

describe("surface export (D-207)", () => {
  const snapshot = (surface: SurfaceRecord): ExportSnapshot => ({
    datasetName: "D",
    datasetVersion: 3,
    crs: {
      id: "EPSG:32636",
      name: "WGS 84 / UTM zone 36N",
      family: "utm",
    },
    points: [],
    observations: [],
    traverseRuns: [],
    qaRuns: [],
    qaIssues: [],
    levelingRuns: [],
    stakeoutRuns: [],
    surfaces: [surface],
  });
  const params = (over: Partial<ExportParameters>): ExportParameters => ({
    format: "csv",
    kind: "surface-triangles",
    includeArchived: false,
    includeLabels: true,
    labelHeightM: 1,
    ...over,
  });

  it("triangles CSV is deterministic, one row per triangle", () => {
    const surface = makeSurface();
    const a = serializeTabularExport(snapshot(surface), params({}));
    const b = serializeTabularExport(snapshot(surface), params({}));
    expect(a.content).toBe(b.content);
    expect(a.recordCount).toBe(surface.triangles.length);
    expect(a.content).toContain("surfaceId");
    expect(a.content).toContain("G00");
  });

  it("contours DXF carries declared layers and LWPOLYLINE", () => {
    const surface = makeSurface();
    const out = serializeDxfExport(
      snapshot(surface),
      params({ format: "dxf", kind: "surface-contours", contourIntervalM: 0.5 }),
    );
    expect(out.content).toContain("SURVEM_CONTOURS");
    expect(out.content).toContain("LWPOLYLINE");
    expect(out.recordCount).toBeGreaterThan(0);
    const again = serializeDxfExport(
      snapshot(surface),
      params({ format: "dxf", kind: "surface-contours", contourIntervalM: 0.5 }),
    );
    expect(again.content).toBe(out.content);
  });

  it("wrong format combinations refuse by name", () => {
    const surface = makeSurface();
    expect(() =>
      serializeDxfExport(snapshot(surface), params({ format: "dxf" })),
    ).toThrow(/surface triangles/);
    expect(() =>
      serializeTabularExport(
        snapshot(surface),
        params({ kind: "surface-contours" }),
      ),
    ).toThrow(/surface contours/);
  });
});

describe("fingerprint + permissions + map cap", () => {
  it("surfaces omitted from fingerprint while zero (B1)", () => {
    const dataset = {
      id: "dataset-1",
      projectId: "project-1",
      name: "D",
      type: "field" as const,
      status: "active" as const,
      version: 3,
      ownerId: "user-admin",
      source: { kind: "total-station" },
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    };
    const zero = datasetFingerprint(dataset, EMPTY_DATASET_COUNTS, []);
    const one = datasetFingerprint(
      dataset,
      { ...EMPTY_DATASET_COUNTS, surfaces: 1 },
      [],
    );
    expect(zero).not.toBe(one);
  });

  it("permissions: field computes/views, cannot save (D-205)", () => {
    expect(canPerform("computeSurface", "field")).toBe(true);
    expect(canPerform("viewSurface", "field")).toBe(true);
    expect(canPerform("saveSurface", "field")).toBe(false);
    expect(canPerform("saveSurface", "engineer")).toBe(true);
    expect(canPerform("saveSurface", "admin")).toBe(true);
  });

  it("map overlay cap counts drawn/hidden (D-211)", () => {
    const surface = makeSurface();
    const contours = generateContours(
      surface.points, surface.triangles, 0.1,
    );
    if (!contours.ok) throw new Error("contours refused");
    const result = buildSurfaceOverlayCommands(
      { contours: contours.polylines, triangles: surface },
      { centerEasting: 500_010, centerNorthing: 1_000_010, scale: 10 },
      { width: 800, height: 420 },
    );
    expect(result.segmentsDrawn).toBeGreaterThan(0);
    expect(result.segmentsHidden).toBe(0);
    expect(result.commands[0]?.type).toBe("surface-line");
  });
});
