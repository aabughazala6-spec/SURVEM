/**
 * Tabular export writer tests — SURVEM-PS-07 P-02 (§5.2, §8
 * AC-01/AC-02/AC-06 pure half).
 *
 * Ground truth is hand-written expected content: exact CSV bytes
 * (BOM, CRLF, RFC 4180 quoting of an Arabic description carrying a
 * comma, a quote, and a newline), exact XYZ lines, observation
 * value-key union, traverse/QA row shapes, and the D-70 header
 * contract proven against PS-03's own mapping detection.
 */
import { describe, expect, it } from "vitest";
import { serializeExport } from "../export";
import {
  DEFAULT_EXPORT_PARAMETERS,
  type ExportParameters,
  type ExportSnapshot,
} from "../export-types";
import { detectMapping } from "../import-mapping";
import type { Observation, SurveyPoint } from "../types";
import type { TraverseRun } from "../traverse-types";
import type { QaIssue, QaRun } from "../qa-types";
import { DEFAULT_QA_PARAMETERS } from "../qa-types";

const UTM = { id: "EPSG:32636", name: "WGS84 / UTM zone 36N", family: "utm" } as const;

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

describe("tabular points (CSV/TXT/XYZ)", () => {
  it("writes exact CSV bytes: BOM, CRLF, quoting, empty cells, code order", () => {
    const b = point({
      code: "B2",
      easting: 500100,
      northing: 3000100,
      elevation: null,
      heightKind: "unknown",
      description: 'نقطة, "تحكم"\nسطر ثانٍ',
      origin: "imported",
    });
    const a = point({
      code: "a1",
      accuracy: { sigmaE: 0.01, sigmaN: 0.02, fix: "fixed" },
      description: "control",
    });
    // Input order B then a: file order is by code, case-insensitive.
    const result = serializeExport(snapshot({ points: [b, a] }), params());
    const header =
      "code,easting,northing,elevation,heightKind,description,sigmaE,sigmaN,sigmaH,fix,origin,status,crs,createdAt,updatedAt";
    const rowA =
      "a1,500000.125,3000000.5,25.75,orthometric,control,0.01,0.02,,fixed,manual,active,EPSG:32636,1970-01-01T00:00:00.000Z,1970-01-01T00:00:00.000Z";
    const rowB =
      'B2,500100,3000100,,unknown,"نقطة, ""تحكم""\nسطر ثانٍ",,,,,imported,active,EPSG:32636,1970-01-01T00:00:00.000Z,1970-01-01T00:00:00.000Z';
    expect(result.content).toBe(`\uFEFF${header}\r\n${rowA}\r\n${rowB}\r\n`);
    expect(result.recordCount).toBe(2);
    expect(result.archivedCount).toBe(0);
    expect(result.warnings).toEqual([]);
  });

  it("TXT is the same columns tab-delimited; XYZ is headerless minimal", () => {
    const p = point({ code: "P1" });
    const txt = serializeExport(
      snapshot({ points: [p] }),
      params({ format: "txt" }),
    );
    expect(txt.content.startsWith("\uFEFFcode\teasting\tnorthing\t")).toBe(true);
    expect(txt.content).toContain("P1\t500000.125\t3000000.5\t25.75\t");
    const xyz = serializeExport(
      snapshot({ points: [p] }),
      params({ format: "xyz" }),
    );
    expect(xyz.content).toBe("P1 500000.125 3000000.5 25.75\r\n");
  });

  it("archived points are excluded by default and distinguished when included", () => {
    const active = point({ code: "A1" });
    const archived = point({ code: "A2", status: "archived" });
    const excluded = serializeExport(
      snapshot({ points: [active, archived] }),
      params(),
    );
    expect(excluded.recordCount).toBe(1);
    expect(excluded.content).not.toContain("A2");
    const included = serializeExport(
      snapshot({ points: [active, archived] }),
      params({ includeArchived: true }),
    );
    expect(included.recordCount).toBe(2);
    expect(included.archivedCount).toBe(1);
    expect(included.content).toContain(",archived,EPSG:32636,");
  });

  it("empty dataset exports a valid header-only file with a warning", () => {
    const csv = serializeExport(snapshot(), params());
    expect(csv.recordCount).toBe(0);
    expect(csv.content).toBe(
      "\uFEFFcode,easting,northing,elevation,heightKind,description,sigmaE,sigmaN,sigmaH,fix,origin,status,crs,createdAt,updatedAt\r\n",
    );
    expect(csv.warnings.map((w) => w.code)).toEqual(["empty-export"]);
    const xyz = serializeExport(snapshot(), params({ format: "xyz" }));
    expect(xyz.content).toBe("");
    expect(xyz.warnings.map((w) => w.code)).toEqual(["empty-export"]);
  });

  it("undeclared CRS exports tabular with empty crs cells and a warning", () => {
    const result = serializeExport(
      snapshot({ crs: null, points: [point({ code: "P1" })] }),
      params(),
    );
    expect(result.content).toContain(",active,,1970-");
    expect(result.warnings.map((w) => w.code)).toEqual(["undeclared-crs"]);
  });

  it("header binds PS-03 import detection with no missing base columns (D-70)", () => {
    const result = serializeExport(snapshot({ points: [point()] }), params());
    const headerLine = result.content
      .replace(/^\uFEFF/, "")
      .split("\r\n")[0] as string;
    const detected = detectMapping(headerLine.split(","));
    expect(detected.missing).toEqual([]);
    expect(detected.mapping.code).toEqual({
      kind: "column",
      column: { by: "header", name: "code" },
    });
    expect(detected.mapping.easting).toEqual({ by: "header", name: "easting" });
    expect(detected.mapping.northing).toEqual({
      by: "header",
      name: "northing",
    });
  });

  it("numbers round-trip exactly, -0 writes as 0, exponents expand plain", () => {
    const p = point({
      code: "P1",
      easting: 0.1 + 0.2,
      northing: -0,
      elevation: 1e-7,
      accuracy: { sigmaE: 123456789.123456789 },
    });
    const result = serializeExport(snapshot({ points: [p] }), params());
    const row = (result.content.split("\r\n")[1] as string).split(",");
    expect(parseFloat(row[1] as string)).toBe(0.1 + 0.2);
    expect(row[2]).toBe("0");
    expect(row[3]).toBe("0.0000001");
    expect(parseFloat(row[6] as string)).toBe(123456789.123456789);
  });
});

describe("tabular records (observations / traverse / QA)", () => {
  it("observations flatten value keys as a sorted union, empty when absent", () => {
    const base: Observation = {
      id: "obs-1",
      datasetId: "dataset-1",
      targetCode: "T1",
      instrument: "total-station",
      method: "total-station",
      values: { slopeDist: 100.5, hzAngle: 45.25 },
      measuredAt: 0,
      status: "active",
      createdBy: "user-1",
      createdAt: 0,
      updatedAt: 0,
    };
    const gnss: Observation = {
      ...base,
      id: "obs-2",
      targetCode: "T2",
      method: "gnss",
      instrument: "gnss-receiver",
      values: { sigmaE: 0.01 },
      measuredAt: 1000,
    };
    const result = serializeExport(
      snapshot({ observations: [gnss, base] }),
      params({ kind: "observations" }),
    );
    const lines = result.content.replace(/^\uFEFF/, "").split("\r\n");
    expect(lines[0]).toBe(
      "targetCode,pointId,method,instrument,measuredAt,status,notes,sourceRecordId,createdBy,createdAt,value.hzAngle,value.sigmaE,value.slopeDist",
    );
    // measuredAt order: T1 (0) before T2 (1000) despite input order.
    expect(lines[1]).toContain("T1,,total-station,total-station,1970-01-01T00:00:00.000Z,active,,,user-1,1970-01-01T00:00:00.000Z,45.25,,100.5");
    expect(lines[2]).toContain("T2,,gnss,gnss-receiver,1970-01-01T00:00:01.000Z,active,,,user-1,1970-01-01T00:00:00.000Z,,0.01,");
  });

  it("traverse stations carry run closure context in every row", () => {
    const run: TraverseRun = {
      id: "trav-1",
      datasetId: "dataset-1",
      name: "TR-01",
      type: "closed",
      startPointCode: "S1",
      closingPointCode: "S1",
      legs: [],
      angularMisclosure: 0.001,
      linearMisclosureE: 0.01,
      linearMisclosureN: -0.02,
      linearMisclosure: 0.022360679774997897,
      relativePrecision: 8500,
      exceedsTolerance: false,
      corrections: [
        { stationCode: "S1", dE: 0, dN: 0 },
        { stationCode: "S2", dE: -0.005, dN: 0.01 },
      ],
      adjustedCoordinates: [
        { stationCode: "S1", easting: 500000, northing: 3000000 },
        { stationCode: "S2", easting: 500100, northing: 3000000 },
      ],
      unadjustedCoordinates: [
        { stationCode: "S1", easting: 500000, northing: 3000000 },
        { stationCode: "S2", easting: 500100.005, northing: 2999999.99 },
      ],
      status: "computed",
      createdBy: "user-1",
      createdAt: 0,
      updatedAt: 0,
      datasetVersion: 7,
      crs: "EPSG:32636",
      units: { distance: "metres", angle: "degrees" },
      adjustmentMethod: "compass",
      computedAt: 0,
    };
    const result = serializeExport(
      snapshot({ traverseRuns: [run] }),
      params({ kind: "traverse-runs" }),
    );
    const lines = result.content.replace(/^\uFEFF/, "").split("\r\n");
    expect(result.recordCount).toBe(2);
    expect(lines[1]).toBe(
      "TR-01,closed,computed,S1,500000,3000000,500000,3000000,0,0,0.001,0.022360679774997897,8500,false,7,EPSG:32636",
    );
    expect(lines[2]).toContain("S2,500100,3000000,500100.005,2999999.99,-0.005,0.01,");
    // runId selects one run; an unknown runId is a named refusal.
    expect(() =>
      serializeExport(
        snapshot({ traverseRuns: [run] }),
        params({ kind: "traverse-runs", runId: "nope" }),
      ),
    ).toThrowError(/source run nope was not found/);
  });

  it("QA runs export one row per check; issues export canonical JSON", () => {
    const run: QaRun = {
      id: "qa-1",
      datasetId: "dataset-1",
      name: "QA-01",
      datasetVersion: 9,
      crs: "EPSG:32636",
      units: { distance: "metres" },
      parameters: { ...DEFAULT_QA_PARAMETERS },
      examined: {
        points: 10,
        observations: 0,
        traverseRuns: 0, levelingRuns: 0,
        stakeoutRuns: 0, surfaces: 0, volumes: 0,
              archivedPoints: 0,
        archivedObservations: 0,
      },
      checkResults: [
        {
          checkId: "duplicate-proximity",
          status: "fail",
          issueCount: 600,
          storedIssueCount: 500,
        },
        {
          checkId: "coordinate-range",
          status: "pass",
          issueCount: 0,
          storedIssueCount: 0,
        },
      ],
      verdict: "fail",
      issueCounts: { error: 600, warning: 0, info: 0 },
      createdBy: "user-1",
      createdAt: 0,
      computedAt: 0,
    };
    const issue: QaIssue = {
      id: "issue-1",
      runId: "qa-1",
      datasetId: "dataset-1",
      checkId: "duplicate-proximity",
      severity: "error",
      status: "open",
      affected: [{ kind: "point", id: "point-1", code: "P1" }],
      // Key order deliberately reversed: export canonicalizes it.
      measured: { radiusM: 0.05, nearestDistanceM: 0.01 },
      createdAt: 0,
    };
    const runs = serializeExport(
      snapshot({ qaRuns: [run] }),
      params({ kind: "qa-runs" }),
    );
    const runLines = runs.content.replace(/^\uFEFF/, "").split("\r\n");
    // Catalogue order, not stored order: coordinate-range first.
    expect(runLines[1]).toBe(
      "QA-01,9,EPSG:32636,fail,600,0,0,coordinate-range,pass,0,0,",
    );
    expect(runLines[2]).toBe(
      "QA-01,9,EPSG:32636,fail,600,0,0,duplicate-proximity,fail,600,500,",
    );
    const issues = serializeExport(
      snapshot({ qaRuns: [run], qaIssues: [issue] }),
      params({ kind: "qa-issues" }),
    );
    expect(issues.content).toContain(
      'QA-01,duplicate-proximity,error,open,P1,"[{""code"":""P1"",""id"":""point-1"",""kind"":""point""}]","{""nearestDistanceM"":0.01,""radiusM"":0.05}",,,,1970-01-01T00:00:00.000Z',
    );
    // Capped storage is declared, with exact totals (D-52, §4.4).
    expect(issues.warnings.map((w) => w.code)).toEqual(["qa-issues-capped"]);
    expect(issues.warnings[0]?.count).toBe(599);
  });
});
