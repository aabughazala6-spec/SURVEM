/**
 * PS-17 pure engine (D-212–D-218/D-227): exact TIN prism
 * overlay, zero-line cut/fill split, datum plane, declared
 * boundary areas, named refusals, determinism.
 */
import { describe, expect, it } from "vitest";
import { computeSurface } from "../surface-engine";
import type { SurfaceRecord } from "../surface-types";
import type { HeightKind, SurveyPoint } from "../types";
import { computeVolume } from "../volume-engine";

function gridSurface(
  id: string,
  z: (col: number, row: number) => number,
  options: {
    projectId?: string;
    datasetId?: string;
    version?: number;
    crs?: string;
    heightKind?: HeightKind;
    offsetE?: number;
  } = {},
): SurfaceRecord {
  const heightKind = options.heightKind ?? "orthometric";
  const crs = options.crs ?? "EPSG:32636";
  const points: SurveyPoint[] = [];
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      points.push({
        id: `${id}-p${row}${col}`,
        datasetId: options.datasetId ?? `${id}-dataset`,
        code: `G${row}${col}`,
        easting: 500_000 + (options.offsetE ?? 0) + col * 10,
        northing: 1_000_000 + row * 10,
        elevation: z(col, row),
        heightKind,
        crs,
        origin: "manual",
        status: "active",
        createdBy: "tester",
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      });
    }
  }
  const result = computeSurface({
    dataset: {
      id: options.datasetId ?? `${id}-dataset`,
      projectId: options.projectId ?? "project-1",
      type: "field",
      status: "active",
      version: options.version ?? 1,
      crsId: crs,
    },
    points,
    heightKind,
    parameters: { maxEdgeLengthM: null },
    projectArchived: false,
  });
  if (!result.ok) throw new Error(result.refusal.message);
  return {
    id,
    projectId: options.projectId ?? "project-1",
    datasetId: options.datasetId ?? `${id}-dataset`,
    datasetVersion: options.version ?? 1,
    crs,
    heightKind,
    parameters: result.value.parameters,
    points: result.value.points,
    triangles: result.value.triangles,
    excluded: result.value.excluded,
    summary: result.value.summary,
    createdBy: "tester",
    createdAt: 1_700_000_000_000,
  };
}

function twoSurface(base: SurfaceRecord, comparison: SurfaceRecord) {
  return computeVolume({
    base,
    comparison,
    datumLevelM: null,
    purpose: "cut-fill",
    projectArchived: false,
    baseDatasetArchived: false,
    comparisonDatasetArchived: false,
  });
}

describe("volume engine two-surface (D-212/D-214/D-216)", () => {
  it("constant offset: fill exact, areas declared", () => {
    const result = twoSurface(
      gridSurface("base", () => 100),
      gridSurface("comp", () => 102),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const r = result.value.results;
    expect(r.cutM3).toBeCloseTo(0, 9);
    expect(r.fillM3).toBeCloseTo(800, 9);
    expect(r.netM3).toBeCloseTo(800, 9);
    expect(r.intersectionAreaM2).toBeCloseTo(400, 9);
    expect(r.baseHullAreaM2).toBeCloseTo(400, 9);
    expect(r.comparisonHullAreaM2).toBeCloseTo(400, 9);
    expect(r.outsideBaseAreaM2).toBeCloseTo(0, 9);
    expect(r.outsideComparisonAreaM2).toBeCloseTo(0, 9);
    expect(r.fragmentCount).toBeGreaterThan(0);
  });

  it("identical heights on different records: zero quantity", () => {
    const result = twoSurface(
      gridSurface("base", (c) => 100 + c),
      gridSurface("comp", (c) => 100 + c),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.results.cutM3).toBeCloseTo(0, 9);
    expect(result.value.results.fillM3).toBeCloseTo(0, 9);
    expect(result.value.results.netM3).toBeCloseTo(0, 9);
  });

  it("zero line splits cut and fill exactly", () => {
    const result = twoSurface(
      gridSurface("base", () => 100),
      gridSurface("comp", (c) => 99 + c),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.results.cutM3).toBeCloseTo(100, 6);
    expect(result.value.results.fillM3).toBeCloseTo(100, 6);
    expect(result.value.results.netM3).toBeCloseTo(0, 6);
  });

  it("partial overlap declares outside areas, no extrapolation", () => {
    const result = twoSurface(
      gridSurface("base", () => 100),
      gridSurface("comp", () => 101, { offsetE: 10 }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const r = result.value.results;
    expect(r.intersectionAreaM2).toBeCloseTo(200, 6);
    expect(r.outsideBaseAreaM2).toBeCloseTo(200, 6);
    expect(r.outsideComparisonAreaM2).toBeCloseTo(200, 6);
    expect(r.fillM3).toBeCloseTo(200, 6);
  });

  it("deterministic: repeated compute is deep-equal", () => {
    const base = gridSurface("base", (c, r) => 100 + c + r);
    const comp = gridSurface("comp", (c) => 99 + c * 2);
    expect(twoSurface(base, comp)).toEqual(twoSurface(base, comp));
  });
});

describe("volume engine datum plane (D-213)", () => {
  it("tilted surface vs datum: exact mixed cut/fill", () => {
    const result = computeVolume({
      base: gridSurface("base", (c) => 100 + c),
      comparison: null,
      datumLevelM: 101,
      purpose: "stockpile",
      projectArchived: false,
      baseDatasetArchived: false,
      comparisonDatasetArchived: false,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const r = result.value.results;
    expect(r.cutM3).toBeCloseTo(100, 6);
    expect(r.fillM3).toBeCloseTo(100, 6);
    expect(r.comparisonHullAreaM2).toBeNull();
    expect(r.outsideComparisonAreaM2).toBeNull();
    expect(result.value.method).toBe("datum-plane");
  });
});

describe("volume engine named refusals", () => {
  it("same surface record refused (D-212)", () => {
    const base = gridSurface("base", () => 100);
    const result = twoSurface(base, base);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.message).toContain("volume-same-surface");
  });

  it("different projects refused", () => {
    const result = twoSurface(
      gridSurface("base", () => 100),
      gridSurface("comp", () => 101, { projectId: "project-2" }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.refusal.message).toContain("volume-project-mismatch");
    }
  });

  it("CRS mismatch refused, no conversion (D-215)", () => {
    const result = twoSurface(
      gridSurface("base", () => 100),
      gridSurface("comp", () => 101, { crs: "EPSG:22992" }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.refusal.message).toContain("volume-crs-mismatch");
    }
  });

  it("height-kind mismatch refused; unknown x unknown marked", () => {
    const mismatch = twoSurface(
      gridSurface("base", () => 100),
      gridSurface("comp", () => 101, { heightKind: "unknown" }),
    );
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) {
      expect(mismatch.refusal.message).toContain(
        "volume-height-kind-mismatch",
      );
    }
    const allowed = twoSurface(
      gridSurface("base", () => 100, { heightKind: "unknown" }),
      gridSurface("comp", () => 101, { heightKind: "unknown" }),
    );
    expect(allowed.ok).toBe(true);
    if (allowed.ok) {
      expect(allowed.value.unknownHeightBasis).toBe(true);
    }
  });

  it("no overlap refused (D-214)", () => {
    const result = twoSurface(
      gridSurface("base", () => 100),
      gridSurface("comp", () => 101, { offsetE: 1000 }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.refusal.message).toContain("volume-no-overlap");
    }
  });

  it("archived refused (D-225); bad datum/purpose refused", () => {
    const base = gridSurface("base", () => 100);
    const archived = computeVolume({
      base,
      comparison: null,
      datumLevelM: 99,
      purpose: "progress",
      projectArchived: true,
      baseDatasetArchived: false,
      comparisonDatasetArchived: false,
    });
    expect(archived.ok).toBe(false);
    if (!archived.ok) {
      expect(archived.refusal.message).toContain("volume-archived");
    }
    const badDatum = computeVolume({
      base,
      comparison: null,
      datumLevelM: Number.NaN,
      purpose: "progress",
      projectArchived: false,
      baseDatasetArchived: false,
      comparisonDatasetArchived: false,
    });
    expect(badDatum.ok).toBe(false);
    if (!badDatum.ok) {
      expect(badDatum.refusal.message).toContain("volume-datum-invalid");
    }
  });
});
