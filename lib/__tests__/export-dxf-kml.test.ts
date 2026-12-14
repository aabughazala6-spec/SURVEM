/**
 * DXF/KML export writer tests — SURVEM-PS-07 P-02 (§5.3/§5.4, §8
 * AC-01/AC-02/AC-05 pure half).
 *
 * Ground truth is hand-checked structure: R2000 header/units,
 * status layers, POINT/TEXT entities, SURVEM XDATA, `\U+XXXX`
 * escaping of an Arabic code, KML longitude/latitude order,
 * altitude modes, Active/Archived folders, XML escaping, and the
 * D-68 eligibility refusals (projected coordinates never reach
 * KML; degrees never reach DXF).
 */
import { describe, expect, it } from "vitest";
import { assessExport, serializeExport } from "../export";
import {
  DEFAULT_EXPORT_PARAMETERS,
  ExportError,
  type ExportParameters,
  type ExportSnapshot,
} from "../export-types";
import type { SurveyPoint } from "../types";

const UTM = { id: "EPSG:32636", name: "WGS84 / UTM zone 36N", family: "utm" } as const;
const EGYPT = {
  id: "EPSG:22992",
  name: "Egypt 1907 / Red Belt",
  family: "egypt-1907",
} as const;
const WGS84 = { id: "EPSG:4326", name: "WGS84", family: "wgs84-geographic" } as const;

let seq = 0;
function point(overrides: Partial<SurveyPoint> = {}): SurveyPoint {
  seq += 1;
  return {
    id: `point-${seq}`,
    datasetId: "dataset-1",
    code: `P${seq}`,
    easting: 500000.125,
    northing: 3000000.5,
    elevation: 25.75,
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

describe("DXF writer (§5.3)", () => {
  it("writes R2000 header, metre units, layers, POINT+TEXT, XDATA, context comments", () => {
    const p = point({ code: "P1", description: "وصف حر" });
    const result = serializeExport(
      snapshot({ points: [p] }),
      params({ format: "dxf" }),
    );
    const dxf = result.content;
    expect(dxf.startsWith("999\r\nSURVEM export\r\n")).toBe(true);
    expect(dxf).toContain("999\r\ncrs: EPSG:32636\r\n");
    expect(dxf).toContain("999\r\ndatasetVersion: 9\r\n");
    expect(dxf).toContain("9\r\n$ACADVER\r\n1\r\nAC1015\r\n");
    expect(dxf).toContain("9\r\n$INSUNITS\r\n70\r\n6\r\n");
    expect(dxf).toContain("2\r\nSURVEM_POINTS\r\n");
    expect(dxf).toContain("2\r\nSURVEM_POINTS_ARCHIVED\r\n");
    expect(dxf).toContain("2\r\nSURVEM\r\n"); // APPID registration
    expect(dxf).toContain(
      "0\r\nPOINT\r\n5\r\n",
    );
    expect(dxf).toContain("8\r\nSURVEM_POINTS\r\n100\r\nAcDbPoint\r\n10\r\n500000.125\r\n20\r\n3000000.5\r\n30\r\n25.75\r\n");
    expect(dxf).toContain("1001\r\nSURVEM\r\n1000\r\ncode=P1\r\n1000\r\norigin=manual\r\n1000\r\nstatus=active\r\n1000\r\nheightKind=orthometric\r\n1000\r\nelevationMissing=false\r\n");
    // Label one label-height (1 m) east of the point.
    expect(dxf).toContain("0\r\nTEXT\r\n");
    expect(dxf).toContain("8\r\nSURVEM_LABELS\r\n");
    expect(dxf).toContain("10\r\n500001.125\r\n20\r\n3000000.5\r\n30\r\n25.75\r\n40\r\n1\r\n1\r\nP1\r\n");
    expect(dxf.endsWith("0\r\nEOF\r\n")).toBe(true);
    // Pure ASCII, CRLF only; description omission declared.
    expect(/^[\x00-\x7f]*$/.test(dxf)).toBe(true);
    expect(dxf).not.toContain("وصف");
    expect(result.warnings.map((w) => w.code)).toEqual([
      "dxf-description-omitted",
    ]);
  });

  it("escapes Arabic codes as \\U+XXXX and flags missing elevation", () => {
    const p = point({ code: "ن1", elevation: null, heightKind: "unknown" });
    const result = serializeExport(
      snapshot({ points: [p] }),
      params({ format: "dxf", includeLabels: false }),
    );
    // ن = U+0646.
    expect(result.content).toContain("1000\r\ncode=\\U+06461\r\n");
    expect(result.content).toContain("30\r\n0\r\n");
    expect(result.content).toContain("1000\r\nelevationMissing=true\r\n");
    expect(result.content).not.toContain("0\r\nTEXT\r\n");
    expect(result.warnings.map((w) => w.code)).toEqual([
      "dxf-missing-elevation",
    ]);
  });

  it("archived points land on archived layers when included", () => {
    const archived = point({ code: "OLD", status: "archived" });
    const result = serializeExport(
      snapshot({ points: [archived] }),
      params({ format: "dxf", includeArchived: true }),
    );
    expect(result.content).toContain("8\r\nSURVEM_POINTS_ARCHIVED\r\n");
    expect(result.content).toContain("8\r\nSURVEM_LABELS_ARCHIVED\r\n");
    expect(result.archivedCount).toBe(1);
  });

  it("empty dataset is a valid DXF with no entities and a warning", () => {
    const result = serializeExport(snapshot(), params({ format: "dxf" }));
    expect(result.recordCount).toBe(0);
    expect(result.content).toContain("2\r\nENTITIES\r\n0\r\nENDSEC\r\n0\r\nEOF\r\n");
    expect(result.warnings.map((w) => w.code)).toEqual(["empty-export"]);
  });
});

describe("KML writer (§5.4)", () => {
  const geoPoint = (overrides: Partial<SurveyPoint> = {}): SurveyPoint =>
    point({
      easting: 31.2357,
      northing: 30.0444,
      crs: "EPSG:4326",
      ...overrides,
    });

  it("writes Document context, Active folder, lon/lat order, ExtendedData", () => {
    const p = geoPoint({
      code: "P1",
      description: "نقطة <تحكم> & مرجع",
      accuracy: { sigmaE: 0.01, fix: "fixed" },
    });
    const result = serializeExport(
      snapshot({ crs: { ...WGS84 }, points: [p] }),
      params({ format: "kml" }),
    );
    const kml = result.content;
    expect(kml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n')).toBe(true);
    expect(kml).toContain('<kml xmlns="http://www.opengis.net/kml/2.2">');
    expect(kml).toContain("<name>Site A</name>");
    expect(kml).toContain("crs: EPSG:4326; units: degrees (elevation metres); datasetVersion: 9; kind: points; recordCount: 1");
    expect(kml).toContain("<Folder>\n<name>Active</name>");
    expect(kml).toContain("<name>P1</name>");
    expect(kml).toContain(
      "<description>نقطة &lt;تحكم&gt; &amp; مرجع</description>",
    );
    expect(kml).toContain('<Data name="origin"><value>manual</value></Data>');
    expect(kml).toContain('<Data name="sigmaE"><value>0.01</value></Data>');
    expect(kml).toContain('<Data name="fix"><value>fixed</value></Data>');
    expect(kml).toContain(
      "<Point><altitudeMode>absolute</altitudeMode><coordinates>31.2357,30.0444,25.75</coordinates></Point>",
    );
    expect(kml.endsWith("</Document>\n</kml>\n")).toBe(true);
    expect(kml).not.toContain("\uFEFF");
    expect(result.warnings).toEqual([]);
  });

  it("missing elevation clamps to ground; archived get their own folder", () => {
    const flat = geoPoint({ code: "F1", elevation: null });
    const old = geoPoint({ code: "OLD", status: "archived" });
    const result = serializeExport(
      snapshot({ crs: { ...WGS84 }, points: [flat, old] }),
      params({ format: "kml", includeArchived: true }),
    );
    expect(result.content).toContain(
      "<Point><altitudeMode>clampToGround</altitudeMode><coordinates>31.2357,30.0444</coordinates></Point>",
    );
    expect(result.content).toContain("<Folder>\n<name>Archived</name>");
    expect(result.archivedCount).toBe(1);
  });

  it("non-orthometric elevation is declared with a warning, not converted", () => {
    const p = geoPoint({ code: "E1", heightKind: "ellipsoidal" });
    const result = serializeExport(
      snapshot({ crs: { ...WGS84 }, points: [p] }),
      params({ format: "kml" }),
    );
    expect(result.content).toContain(
      '<Data name="heightKind"><value>ellipsoidal</value></Data>',
    );
    expect(result.warnings.map((w) => w.code)).toEqual(["kml-height-kind"]);
  });

  it("empty geographic dataset is a valid KML with an empty Active folder", () => {
    const result = serializeExport(
      snapshot({ crs: { ...WGS84 } }),
      params({ format: "kml" }),
    );
    expect(result.content).toContain("<Folder>\n<name>Active</name>\n</Folder>");
    expect(result.warnings.map((w) => w.code)).toEqual(["empty-export"]);
  });
});

describe("CRS eligibility (D-68, AC-05 pure half)", () => {
  it("KML refuses projected and undeclared CRS with a named error", () => {
    for (const crs of [{ ...UTM }, { ...EGYPT }, null]) {
      const snap = snapshot({ crs, points: [point()] });
      const assessment = assessExport(snap, params({ format: "kml" }));
      expect(assessment.errors.map((e) => e.code)).toEqual([
        "export-crs-ineligible",
      ]);
      expect(() => serializeExport(snap, params({ format: "kml" }))).toThrowError(
        ExportError,
      );
    }
  });

  it("DXF refuses geographic and undeclared CRS; Egypt 1907 is eligible", () => {
    for (const crs of [{ ...WGS84 }, null]) {
      const assessment = assessExport(
        snapshot({ crs, points: [point()] }),
        params({ format: "dxf" }),
      );
      expect(assessment.errors.map((e) => e.code)).toEqual([
        "export-crs-ineligible",
      ]);
    }
    const egypt = serializeExport(
      snapshot({ crs: { ...EGYPT }, points: [point({ crs: "EPSG:22992" })] }),
      params({ format: "dxf" }),
    );
    expect(egypt.content).toContain("999\r\ncrs: EPSG:22992\r\n");
  });

  it("tabular carries every CRS family and undeclared, with declaration", () => {
    for (const crs of [{ ...UTM }, { ...EGYPT }, { ...WGS84 }, null]) {
      const assessment = assessExport(
        snapshot({ crs, points: [point()] }),
        params({ format: "csv" }),
      );
      expect(assessment.errors).toEqual([]);
    }
  });
});
