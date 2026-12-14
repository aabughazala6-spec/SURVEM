/**
 * QA/QC traverse/observation reference tests — SURVEM-PS-06 P-02
 * (§5.2, D-57, AC-01).
 *
 * Hand-computed ground truth:
 * - Closed run, 4 legs → n = 4 stations, angular limit
 *   30″ × √4 = 60″. A 70″ misclosure (70/3600 degrees) exceeds.
 * - Link run, 2 legs → n = 3, limit 30″ × √3 ≈ 51.96″.
 * - Relative precision 1:4,000 against the 1:5,000 limit exceeds;
 *   exactly 1:5,000 does not (§5.4 equality); null is perfect.
 * - Angular misclosure null = not measurable = "not checked"
 *   warning, never a pass (D-57).
 */
import { describe, expect, it } from "vitest";
import { runQaChecks } from "../qa-checks";
import {
  DEFAULT_QA_PARAMETERS,
  type QaCheckId,
  type QaDatasetSnapshot,
  type QaParameters,
} from "../qa-types";
import type { Observation, SurveyPoint } from "../types";
import type { TraverseRun } from "../traverse-types";

function point(overrides: Partial<SurveyPoint> = {}): SurveyPoint {
  return {
    id: "point-a",
    datasetId: "dataset-1",
    code: "A",
    easting: 500_000,
    northing: 3_000_000,
    elevation: 10,
    heightKind: "orthometric",
    crs: "EPSG:32636",
    description: "control",
    accuracy: { sigmaE: 0.01, sigmaN: 0.01, sigmaH: 0.02 },
    origin: "manual",
    status: "active",
    createdBy: "user-1",
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function observation(overrides: Partial<Observation> = {}): Observation {
  return {
    id: "obs-1",
    datasetId: "dataset-1",
    targetCode: "A",
    instrument: "total-station",
    method: "total-station",
    values: { hzAngle: 90, vAngle: 0, slopeDist: 100 },
    measuredAt: 1,
    status: "active",
    createdBy: "user-1",
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function traverseRun(overrides: Partial<TraverseRun> = {}): TraverseRun {
  const leg = (fromCode: string, toCode: string) => ({
    fromCode,
    toCode,
    angleDeg: 90,
    horizontalDistance: 100,
  });
  return {
    id: "run-1",
    datasetId: "dataset-1",
    name: "TR-01",
    type: "closed",
    startPointCode: "A",
    startAzimuth: 0,
    closingPointCode: "A",
    legs: [leg("A", "B"), leg("B", "C"), leg("C", "D"), leg("D", "A")],
    angularMisclosure: 0,
    linearMisclosureE: 0,
    linearMisclosureN: 0,
    linearMisclosure: 0,
    relativePrecision: null,
    exceedsTolerance: false,
    corrections: [],
    adjustedCoordinates: [],
    unadjustedCoordinates: [],
    status: "computed",
    createdBy: "user-1",
    createdAt: 1,
    updatedAt: 1,
    datasetVersion: 1,
    crs: "EPSG:32636",
    units: { distance: "metres", angle: "degrees" },
    adjustmentMethod: "compass",
    computedAt: 1,
    ...overrides,
  };
}

function snapshot(
  overrides: Partial<QaDatasetSnapshot> = {},
): QaDatasetSnapshot {
  return {
    datasetCrs: "EPSG:32636",
    points: [],
    observations: [],
    traverseRuns: [],
    levelingRuns: [],
    archivedPointIds: [],
    archivedCounts: { points: 0, observations: 0 },
    ...overrides,
  };
}

function only(...checkIds: QaCheckId[]): QaParameters {
  return { ...DEFAULT_QA_PARAMETERS, enabledChecks: checkIds };
}

describe("traverse-closure (§5.2, D-57)", () => {
  it("angular exceedance is an error with measured vs limit", () => {
    const evaluation = runQaChecks(
      snapshot({
        traverseRuns: [
          traverseRun({ angularMisclosure: 70 / 3600 }), // 70″ > 60″ limit
        ],
      }),
      only("traverse-closure"),
    );
    expect(evaluation.issues).toHaveLength(1);
    const issue = evaluation.issues[0];
    expect(issue.severity).toBe("error");
    expect(issue.affected).toEqual([
      { kind: "traverseRun", id: "run-1", code: "TR-01" },
    ]);
    expect(issue.measured.angularMisclosureArcsec).toBeCloseTo(70, 9);
    expect(issue.measured.angularLimitArcsec).toBe(60);
    expect(issue.measured.stationCount).toBe(4);
    expect(evaluation.verdict).toBe("fail");
  });

  it("linear exceedance errors; exactly 1:5,000 and perfect pass", () => {
    const leg = (fromCode: string, toCode: string) => ({
      fromCode,
      toCode,
      angleDeg: 90,
      horizontalDistance: 100,
    });
    const evaluation = runQaChecks(
      snapshot({
        traverseRuns: [
          traverseRun({
            id: "run-over",
            name: "TR-OVER",
            relativePrecision: 4000,
            linearMisclosure: 0.1,
          }),
          traverseRun({
            id: "run-on",
            name: "TR-ON",
            relativePrecision: 5000, // on the limit: not an exceedance
            linearMisclosure: 0.08,
          }),
          traverseRun({
            id: "run-perfect",
            name: "TR-PERFECT",
            type: "link",
            closingPointCode: "C",
            legs: [leg("A", "B"), leg("B", "C")],
            angularMisclosure: 10 / 3600, // 10″ < 30√3 ≈ 51.96″
            relativePrecision: null,
          }),
        ],
      }),
      only("traverse-closure"),
    );
    expect(evaluation.issues).toHaveLength(1);
    expect(evaluation.issues[0].affected[0].code).toBe("TR-OVER");
    expect(evaluation.issues[0].measured.reasons).toEqual([
      "linear-closure-exceeds-limit",
    ]);
  });

  it("unmeasurable angular closure is a not-checked warning", () => {
    const leg = (fromCode: string, toCode: string) => ({
      fromCode,
      toCode,
      angleDeg: 90,
      horizontalDistance: 100,
    });
    const evaluation = runQaChecks(
      snapshot({
        traverseRuns: [
          traverseRun({
            type: "link",
            closingPointCode: "C",
            legs: [leg("A", "B"), leg("B", "C")],
            angularMisclosure: null,
            relativePrecision: 20_000,
            linearMisclosure: 0.01,
          }),
        ],
      }),
      only("traverse-closure"),
    );
    expect(evaluation.issues).toHaveLength(1);
    const issue = evaluation.issues[0];
    expect(issue.severity).toBe("warning");
    expect(issue.measured.angularMisclosureArcsec).toBeNull();
    expect(issue.measured.stationCount).toBe(3);
    expect(issue.measured.angularLimitArcsec).toBeCloseTo(
      30 * Math.sqrt(3),
      12,
    );
    expect(evaluation.verdict).toBe("pass-with-warnings");
  });

  it("skips declared when the dataset has no traverse runs", () => {
    const evaluation = runQaChecks(snapshot(), only("traverse-closure"));
    const result = evaluation.checkResults.find(
      (r) => r.checkId === "traverse-closure",
    );
    expect(result?.status).toBe("skipped");
    expect(result?.skipReason).toBeTruthy();
  });
});

describe("observation-consistency (§5.2)", () => {
  it("consistent observation passes; orphan target warns", () => {
    const evaluation = runQaChecks(
      snapshot({
        points: [point()],
        observations: [
          observation({ id: "obs-ok" }),
          observation({ id: "obs-orphan", targetCode: "ZZZ" }),
          // Case-insensitive identity (D-07): "a" matches point A.
          observation({ id: "obs-case", targetCode: " a " }),
        ],
      }),
      only("observation-consistency"),
    );
    expect(evaluation.issues).toHaveLength(1);
    expect(evaluation.issues[0].affected[0].id).toBe("obs-orphan");
    expect(evaluation.issues[0].measured.reasons).toEqual([
      "target-code-matches-no-active-point",
    ]);
  });

  it("pointId to archived vs missing points are distinguished", () => {
    const evaluation = runQaChecks(
      snapshot({
        points: [point()],
        archivedPointIds: ["point-archived"],
        observations: [
          observation({ id: "obs-arch", pointId: "point-archived" }),
          observation({ id: "obs-missing", pointId: "point-gone" }),
          observation({ id: "obs-linked", pointId: "point-a" }),
        ],
      }),
      only("observation-consistency"),
    );
    expect(evaluation.issues).toHaveLength(2);
    const byId = new Map(evaluation.issues.map((i) => [i.affected[0].id, i]));
    expect(byId.get("obs-arch")?.measured.reasons).toEqual([
      "point-id-references-archived-point",
    ]);
    expect(byId.get("obs-missing")?.measured.reasons).toEqual([
      "point-id-references-missing-point",
    ]);
  });

  it("values missing method-schema keys warn; empty values allowed", () => {
    const evaluation = runQaChecks(
      snapshot({
        points: [point()],
        observations: [
          observation({ id: "obs-partial", values: { hzAngle: 90 } }),
          observation({ id: "obs-empty", values: {} }),
          observation({
            id: "obs-level",
            method: "level",
            values: { backsight: 1.5 },
          }),
        ],
      }),
      only("observation-consistency"),
    );
    expect(evaluation.issues).toHaveLength(2);
    const ids = evaluation.issues.map((i) => i.affected[0].id).sort();
    expect(ids).toEqual(["obs-level", "obs-partial"]);
    for (const issue of evaluation.issues) {
      expect(issue.measured.reasons).toEqual([
        "values-missing-required-keys",
      ]);
    }
    // P-07 m3: the measured record names the actual missing keys
    // and the schema they were judged against (§4.3).
    const byId = new Map(evaluation.issues.map((i) => [i.affected[0].id, i]));
    expect(byId.get("obs-partial")?.measured.missingValueKeys).toEqual([
      "slopeDist",
      "vAngle",
    ]);
    expect(byId.get("obs-partial")?.measured.requiredValueKeys).toEqual([
      "hzAngle",
      "vAngle",
      "slopeDist",
    ]);
    expect(byId.get("obs-level")?.measured.missingValueKeys).toEqual([
      "foresight",
    ]);
  });

  it("non-finite values name their keys in measured (m3)", () => {
    const evaluation = runQaChecks(
      snapshot({
        points: [point()],
        observations: [
          observation({
            id: "obs-nan",
            values: { hzAngle: Number.NaN, vAngle: 90, slopeDist: 10 },
          }),
        ],
      }),
      only("observation-consistency"),
    );
    expect(evaluation.issues).toHaveLength(1);
    expect(evaluation.issues[0].measured.reasons).toEqual([
      "values-not-finite",
    ]);
    expect(evaluation.issues[0].measured.nonFiniteValueKeys).toEqual([
      "hzAngle",
    ]);
  });
});
