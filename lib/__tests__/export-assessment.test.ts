/**
 * Export assessment / determinism / degenerate tests — SURVEM-PS-07
 * P-02 (§5.5, §5.6, §8 AC-02).
 *
 * The preview contract (D-77): assessment reports problems without
 * throwing, writers throw the first as a named `ExportError`, and
 * generation is refused whole — never a partial file or a silent
 * skip (FR-10). Determinism: same snapshot + parameters = identical
 * content, and record input order does not affect the bytes for
 * the kinds the writers sort (§5.5).
 */
import { describe, expect, it } from "vitest";
import { assessExport, serializeExport, validateExportParameters } from "../export";
import {
  DEFAULT_EXPORT_PARAMETERS,
  ExportError,
  type ExportParameters,
  type ExportSnapshot,
} from "../export-types";
import type { SurveyPoint } from "../types";

const UTM = { id: "EPSG:32636", name: "WGS84 / UTM zone 36N", family: "utm" } as const;
const WGS84 = { id: "EPSG:4326", name: "WGS84", family: "wgs84-geographic" } as const;

let seq = 0;
function point(overrides: Partial<SurveyPoint> = {}): SurveyPoint {
  seq += 1;
  return {
    id: `point-${seq}`,
    datasetId: "dataset-1",
    code: `P${seq}`,
    easting: 500000 + seq,
    northing: 3000000,
    elevation: 10,
    heightKind: "orthometric",
    crs: "EPSG:32636",
    origin: "manual",
    status: "active",
    createdBy: "user-1",
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

function snapshot(overrides: Partial<ExportSnapshot> = {}): ExportSnapshot {
  return {
    datasetName: "Site A",
    datasetVersion: 9,
    crs: { ...UTM },
    points: [],
    observations: [],
    traverseRuns: [],
    qaRuns: [],
    qaIssues: [],
    levelingRuns: [],
    ...overrides,
  };
}

function params(overrides: Partial<ExportParameters> = {}): ExportParameters {
  return { ...DEFAULT_EXPORT_PARAMETERS, ...overrides };
}

describe("determinism (D-73, AC-02)", () => {
  it("same snapshot + parameters = identical content in every format", () => {
    const points = [point({ code: "B" }), point({ code: "A" })];
    for (const format of ["csv", "txt", "xyz", "dxf"] as const) {
      const first = serializeExport(snapshot({ points }), params({ format }));
      const second = serializeExport(snapshot({ points }), params({ format }));
      expect(second.content).toBe(first.content);
    }
    const geo = snapshot({
      crs: { ...WGS84 },
      points: [point({ code: "G", easting: 31.2, northing: 30.0, crs: "EPSG:4326" })],
    });
    expect(serializeExport(geo, params({ format: "kml" })).content).toBe(
      serializeExport(geo, params({ format: "kml" })).content,
    );
  });

  it("point input order does not affect the bytes", () => {
    const points = [
      point({ code: "C3" }),
      point({ code: "a1" }),
      point({ code: "B2" }),
    ];
    const forward = serializeExport(snapshot({ points }), params());
    const reversed = serializeExport(
      snapshot({ points: [...points].reverse() }),
      params(),
    );
    expect(reversed.content).toBe(forward.content);
    const dxfForward = serializeExport(snapshot({ points }), params({ format: "dxf" }));
    const dxfReversed = serializeExport(
      snapshot({ points: [...points].reverse() }),
      params({ format: "dxf" }),
    );
    expect(dxfReversed.content).toBe(dxfForward.content);
  });

  it("changing one parameter changes the content understandably", () => {
    const points = [point({ code: "A" }), point({ code: "OLD", status: "archived" })];
    const without = serializeExport(snapshot({ points }), params());
    const withArchived = serializeExport(
      snapshot({ points }),
      params({ includeArchived: true }),
    );
    expect(withArchived.content).not.toBe(without.content);
    expect(withArchived.recordCount).toBe(without.recordCount + 1);
  });
});

describe("parameter and combination validation (§4.3, §5.6)", () => {
  it("invalid format/kind combinations are named problems", () => {
    for (const bad of [
      params({ format: "dxf", kind: "qa-issues" }),
      params({ format: "kml", kind: "observations" }),
      params({ format: "xyz", kind: "traverse-runs" }),
      params({ kind: "points", runId: "run-1" }),
    ]) {
      const assessment = assessExport(snapshot(), bad);
      expect(assessment.errors.map((e) => e.code)).toEqual([
        "invalid-export-combination",
      ]);
      expect(() => validateExportParameters(bad)).toThrowError(ExportError);
    }
  });

  it("labelHeightM outside declared bounds is a named problem", () => {
    for (const labelHeightM of [0, -1, 1001, Number.NaN]) {
      const assessment = assessExport(
        snapshot(),
        params({ format: "dxf", labelHeightM }),
      );
      expect(assessment.errors.map((e) => e.code)).toEqual([
        "invalid-export-parameter",
      ]);
    }
    expect(
      assessExport(snapshot(), params({ format: "dxf", labelHeightM: 1000 }))
        .errors,
    ).toEqual([]);
  });
});

describe("unrepresentable records refuse whole generation (D-75, FR-10)", () => {
  it("non-finite coordinates reject with count and first codes", () => {
    const bad = point({ code: "BAD", easting: Number.NaN });
    const alsoBad = point({ code: "BAD2", elevation: Number.POSITIVE_INFINITY });
    const snap = snapshot({ points: [point({ code: "OK" }), bad, alsoBad] });
    const assessment = assessExport(snap, params());
    expect(assessment.errors).toHaveLength(1);
    expect(assessment.errors[0]?.code).toBe("export-unrepresentable");
    expect(assessment.errors[0]?.count).toBe(2);
    expect(assessment.errors[0]?.examples).toEqual(["BAD", "BAD2"]);
    expect(() => serializeExport(snap, params())).toThrowError(ExportError);
  });

  it("XYZ refuses missing elevation and whitespace codes; CSV carries both", () => {
    const snap = snapshot({
      points: [
        point({ code: "FLAT", elevation: null }),
        point({ code: "HAS SPACE" }),
      ],
    });
    const xyz = assessExport(snap, params({ format: "xyz" }));
    expect(xyz.errors.map((e) => e.examples)).toEqual([["FLAT"], ["HAS SPACE"]]);
    expect(assessExport(snap, params({ format: "csv" })).errors).toEqual([]);
  });

  it("KML refuses out-of-range geographic coordinates", () => {
    const snap = snapshot({
      crs: { ...WGS84 },
      points: [point({ code: "FAR", easting: 190, northing: 30, crs: "EPSG:4326" })],
    });
    const assessment = assessExport(snap, params({ format: "kml" }));
    expect(assessment.errors.map((e) => e.code)).toEqual([
      "export-unrepresentable",
    ]);
    expect(assessment.errors[0]?.examples).toEqual(["FAR"]);
  });

  it("assessment counts match what the writer produces", () => {
    const points = [
      point({ code: "A" }),
      point({ code: "B" }),
      point({ code: "OLD", status: "archived" }),
    ];
    const snap = snapshot({ points });
    const assessment = assessExport(snap, params({ includeArchived: true }));
    const written = serializeExport(snap, params({ includeArchived: true }));
    expect(assessment.recordCount).toBe(3);
    expect(assessment.archivedCount).toBe(1);
    expect(written.recordCount).toBe(assessment.recordCount);
    expect(written.archivedCount).toBe(assessment.archivedCount);
    expect(written.warnings).toEqual(assessment.warnings);
  });
});
