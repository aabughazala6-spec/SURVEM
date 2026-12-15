/**
 * PS-13 P-02 pure report model (§5.2, D-151–D-164): builders render
 * stored values as-is (D-153), determinism + hash sensitivity
 * (D-162/AC-03), archived marking (D-161), parameter normalization,
 * named refusals.
 */
import { describe, expect, it } from "vitest";
import type { LevelingRun } from "../leveling-types";
import { DEFAULT_QA_PARAMETERS, type QaRun } from "../qa-types";
import { buildReportModel } from "../report-model";
import {
  hashReportModel,
  normalizeReportParameters,
  serializeReportModel,
} from "../report-serialize";
import {
  ReportError,
  type ReportParameters,
  type ReportSnapshot,
} from "../report-types";
import type { TraverseRun } from "../traverse-types";
import type { SurveyPoint } from "../types";

function point(overrides: Partial<SurveyPoint>): SurveyPoint {
  return {
    id: "p1",
    datasetId: "d1",
    code: "A1",
    easting: 615000.1234,
    northing: 810000.5,
    elevation: 25.25,
    heightKind: "orthometric",
    crs: "EPSG:22992",
    origin: "manual",
    status: "active",
    createdBy: "u1",
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

const qaRun: QaRun = {
  id: "qa1",
  datasetId: "d1",
  name: "QA-1",
  datasetVersion: 3,
  crs: "EPSG:22992",
  units: { distance: "metres" },
  parameters: DEFAULT_QA_PARAMETERS,
  examined: {
    points: 2,
    observations: 0,
    traverseRuns: 0,
    levelingRuns: 0,
    stakeoutRuns: 0, surfaces: 0, volumes: 0,
          archivedPoints: 0,
    archivedObservations: 0,
  },
  checkResults: [
    {
      checkId: "coordinate-range",
      status: "pass",
      issueCount: 0,
      storedIssueCount: 0,
    },
  ],
  verdict: "pass-with-warnings",
  issueCounts: { error: 0, warning: 1, info: 0 },
  createdBy: "u1",
  createdAt: 10,
  computedAt: 10,
};

const traverseRun: TraverseRun = {
  id: "t1",
  datasetId: "d1",
  name: "TR-1",
  type: "closed",
  startPointCode: "A1",
  startAzimuth: 45,
  closingPointCode: "A1",
  legs: [
    { fromCode: "A1", toCode: "A2", angleDeg: 90, horizontalDistance: 100 },
    { fromCode: "A2", toCode: "A1", angleDeg: 90, horizontalDistance: 100 },
  ],
  angularMisclosure: 0.001,
  linearMisclosureE: 0.01,
  linearMisclosureN: -0.02,
  linearMisclosure: 0.0223606797759979,
  relativePrecision: 8944.27190999916,
  exceedsTolerance: false,
  corrections: [
    { stationCode: "A1", dE: 0, dN: 0 },
    { stationCode: "A2", dE: -0.005, dN: 0.01 },
    { stationCode: "A1", dE: -0.01, dN: 0.02 },
  ],
  adjustedCoordinates: [
    { stationCode: "A1", easting: 100, northing: 200 },
    { stationCode: "A2", easting: 170.71, northing: 270.72 },
    { stationCode: "A1", easting: 100, northing: 200 },
  ],
  unadjustedCoordinates: [
    { stationCode: "A1", easting: 100, northing: 200 },
    { stationCode: "A2", easting: 170.715, northing: 270.71 },
    { stationCode: "A1", easting: 100.01, northing: 199.98 },
  ],
  status: "computed",
  createdBy: "u1",
  createdAt: 10,
  updatedAt: 10,
  datasetVersion: 3,
  crs: "EPSG:22992",
  units: { distance: "metres", angle: "degrees" },
  adjustmentMethod: "compass",
  computedAt: 10,
};

const levelingRun: LevelingRun = {
  id: "l1",
  datasetId: "d1",
  name: "LV-1",
  type: "closed",
  startCode: "BM1",
  startElevationM: 25,
  closingCode: "BM1",
  closingElevationM: 25,
  heightKind: "orthometric",
  setups: [
    {
      fromCode: "BM1",
      toCode: "TP1",
      backsightM: 1.5,
      foresightM: 1.2,
      distanceM: 50,
      intermediates: [{ code: "I1", readingM: 1.1 }],
    },
    {
      fromCode: "TP1",
      toCode: "BM1",
      backsightM: 1.4,
      foresightM: 1.7,
      distanceM: 50,
      intermediates: [],
    },
  ],
  misclosureM: 0.004,
  totalDistanceM: 100,
  distributionMethod: "distance",
  toleranceM: 0.003794733192202055,
  exceedsTolerance: true,
  corrections: [
    { code: "BM1", correctionM: 0, isTurningPoint: true },
    { code: "I1", correctionM: 0, isTurningPoint: false },
    { code: "TP1", correctionM: -0.002, isTurningPoint: true },
    { code: "BM1", correctionM: -0.004, isTurningPoint: true },
  ],
  adjustedElevations: [
    { code: "BM1", elevationM: 25, isTurningPoint: true },
    { code: "I1", elevationM: 25.4, isTurningPoint: false },
    { code: "TP1", elevationM: 25.298, isTurningPoint: true },
    { code: "BM1", elevationM: 25, isTurningPoint: true },
  ],
  unadjustedElevations: [
    { code: "BM1", elevationM: 25, isTurningPoint: true },
    { code: "I1", elevationM: 25.4, isTurningPoint: false },
    { code: "TP1", elevationM: 25.3, isTurningPoint: true },
    { code: "BM1", elevationM: 25.004, isTurningPoint: true },
  ],
  warnings: [],
  status: "computed",
  createdBy: "u1",
  createdAt: 10,
  updatedAt: 10,
  datasetVersion: 3,
  crs: "EPSG:22992",
  units: { distance: "metres" },
  computedAt: 10,
};

function snapshot(overrides: Partial<ReportSnapshot> = {}): ReportSnapshot {
  return {
    projectName: "Project",
    datasetName: "Dataset",
    datasetType: "field",
    datasetStatus: "active",
    datasetVersion: 3,
    crs: "EPSG:22992",
    points: [
      point({}),
      point({ id: "p2", code: "A2", status: "archived", elevation: null }),
    ],
    qaRun,
    qaIssues: [
      {
        id: "i1",
        runId: "qa1",
        datasetId: "d1",
        checkId: "duplicate-proximity",
        severity: "warning",
        status: "open",
        affected: [{ kind: "point", id: "p1", code: "A1" }],
        measured: { distanceM: 0.02 },
        createdAt: 10,
      },
    ],
    traverseRun,
    levelingRun,
    ...overrides,
  };
}

function params(overrides: Partial<ReportParameters> = {}): ReportParameters {
  return normalizeReportParameters({
    reportType: "coordinate-table",
    sourceRecordId: null,
    language: "ar",
    includeArchived: false,
    orientation: "portrait",
    ...overrides,
  });
}

describe("coordinate table model", () => {
  it("renders active points sorted, formatted 3dp, archived excluded", () => {
    const model = buildReportModel(snapshot(), params());
    expect(model.recordCount).toBe(1);
    expect(model.archivedCount).toBe(0);
    expect(model.sections[0]?.rows[0]).toEqual([
      "A1",
      "615000.123",
      "810000.500",
      "25.250",
      "enum:heightKind:orthometric",
      "enum:pointOrigin:manual",
      "enum:pointStatus:active",
      "",
    ]);
  });

  it("includeArchived includes and marks archived rows (D-161)", () => {
    const model = buildReportModel(
      snapshot({ datasetStatus: "archived" }),
      params({ includeArchived: true }),
    );
    expect(model.recordCount).toBe(2);
    expect(model.archivedCount).toBe(1);
    // Archived-at-generation lives on the record, not the model
    // (M3): the model must not change when the dataset archives.
    expect(model.warnings).not.toContain("archived-dataset");
    expect(model.sections[0]?.rows[1]?.[6]).toBe("enum:pointStatus:archived");
    expect(model.sections[0]?.rows[1]?.[3]).toBe("");
  });

  it("empty selection is declared, undeclared CRS is declared", () => {
    const model = buildReportModel(
      snapshot({ points: [], crs: null }),
      params(),
    );
    expect(model.warnings).toContain("empty-report");
    expect(model.warnings).toContain("undeclared-crs");
    expect(model.header.crs).toBeNull();
  });
});

describe("stored-run models render as stored (D-153)", () => {
  it("QA: verdict, checks and issues verbatim", () => {
    const model = buildReportModel(
      snapshot(),
      params({ reportType: "qa", sourceRecordId: "qa1" }),
    );
    expect(model.header.sourceName).toBe("QA-1");
    expect(model.header.datasetVersion).toBe(3); // run version (M4)
    expect(model.summary[0]).toEqual({
      label: "verdict",
      value: "enum:qaVerdict:pass-with-warnings",
    });
    expect(model.sections[1]?.rows[0]?.[4]).toBe('{"distanceM":0.02}');
    expect(model.recordCount).toBe(1);
  });

  it("QA: header binds run version/CRS despite current drift; capped storage declared", () => {
    const model = buildReportModel(
      snapshot({
        datasetVersion: 4,
        qaRun: { ...qaRun, issueCounts: { error: 2, warning: 0, info: 0 } },
      }),
      params({ reportType: "qa", sourceRecordId: "qa1" }),
    );
    // M4: current version 4 does not enter the hashed header.
    expect(model.header.datasetVersion).toBe(3);
    expect(model.warnings).not.toContain("source-version-differs");
    expect(model.warnings).toContain("qa-issues-capped");
  });

  it("traverse: closure exact, closing station keeps its own correction", () => {
    const model = buildReportModel(
      snapshot(),
      params({ reportType: "traverse", sourceRecordId: "t1" }),
    );
    const linear = model.summary.find((s) => s.label === "linearMisclosureM");
    expect(linear?.value).toBe("0.0223606797759979");
    const stations = model.sections[1]?.rows ?? [];
    // Start A1 correction 0.000; closing A1 correction -0.010/0.020 —
    // index alignment, not code lookup.
    expect(stations[0]?.[3]).toBe("0.000");
    expect(stations[2]?.[3]).toBe("-0.010");
    expect(stations[2]?.[4]).toBe("0.020");
    expect(model.recordCount).toBe(3);
  });

  it("leveling: misclosure/tolerance exact, exceeds declared", () => {
    const model = buildReportModel(
      snapshot(),
      params({ reportType: "leveling", sourceRecordId: "l1" }),
    );
    expect(model.warnings).toContain("exceeds-tolerance");
    expect(
      model.summary.find((s) => s.label === "misclosureM")?.value,
    ).toBe("0.004");
    const stations = model.sections[1]?.rows ?? [];
    expect(stations[3]?.[3]).toBe("-0.004");
    expect(model.recordCount).toBe(4);
  });

  it("missing source run is a named refusal", () => {
    expect(() =>
      buildReportModel(
        snapshot({ qaRun: null }),
        params({ reportType: "qa", sourceRecordId: "nope" }),
      ),
    ).toThrowError(ReportError);
    try {
      buildReportModel(
        snapshot({ traverseRun: null }),
        params({ reportType: "traverse", sourceRecordId: "nope" }),
      );
    } catch (caught) {
      expect((caught as ReportError).code).toBe("report-source-not-found");
    }
  });
});

describe("determinism and hash (D-162, AC-03)", () => {
  it("same snapshot+params+language = same serialization and hash", async () => {
    const a = buildReportModel(snapshot(), params());
    const b = buildReportModel(snapshot(), params());
    expect(serializeReportModel(a)).toBe(serializeReportModel(b));
    expect(await hashReportModel(a)).toBe(await hashReportModel(b));
    expect(await hashReportModel(a)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("input point order does not change the model", () => {
    const points = snapshot().points;
    const a = buildReportModel(snapshot(), params({ includeArchived: true }));
    const b = buildReportModel(
      snapshot({ points: [...points].reverse() }),
      params({ includeArchived: true }),
    );
    expect(serializeReportModel(a)).toBe(serializeReportModel(b));
  });

  it("changing a source value or the language changes the hash", async () => {
    const base = await hashReportModel(buildReportModel(snapshot(), params()));
    const moved = await hashReportModel(
      buildReportModel(
        snapshot({
          points: [point({ easting: 615001.1234 }), snapshot().points[1] as SurveyPoint],
        }),
        params(),
      ),
    );
    const english = await hashReportModel(
      buildReportModel(snapshot(), params({ language: "en" })),
    );
    expect(moved).not.toBe(base);
    expect(english).not.toBe(base);
  });
});

describe("parameter normalization", () => {
  it("forces irrelevant choices to effective values", () => {
    const normalized = normalizeReportParameters({
      reportType: "qa",
      sourceRecordId: " qa1 ",
      language: "en",
      includeArchived: true,
      orientation: "landscape",
      organizationName: "  Org  ",
    });
    expect(normalized).toEqual({
      reportType: "qa",
      sourceRecordId: "qa1",
      language: "en",
      includeArchived: false,
      orientation: "portrait",
      organizationName: "Org",
    });
    const coordinate = normalizeReportParameters({
      reportType: "coordinate-table",
      sourceRecordId: "qa1",
      language: "ar",
      includeArchived: true,
      orientation: "landscape",
      organizationName: "   ",
    });
    expect(coordinate.sourceRecordId).toBeNull();
    expect(coordinate.orientation).toBe("landscape");
    expect(coordinate.organizationName).toBeUndefined();
  });

  it("rejects missing source and over-long organization by name", () => {
    expect(() =>
      normalizeReportParameters({
        reportType: "leveling",
        sourceRecordId: null,
        language: "ar",
        includeArchived: false,
        orientation: "portrait",
      }),
    ).toThrowError(/report requires a source run/);
    expect(() => params({ organizationName: "x".repeat(121) })).toThrowError(
      /organization name exceeds/,
    );
  });
});
