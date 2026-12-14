/**
 * QA/QC proximity + z-outlier reference tests — SURVEM-PS-06 P-02
 * (§5.2, D-54/D-55, AC-01).
 *
 * Hand-computed ground truth:
 * - Chain A(0) B(+0.04) C(+0.08) at radius 0.05: A–B and B–C are
 *   within radius, A–C (0.08) is not — connected components still
 *   make ONE cluster of 3, nearest pair 0.04.
 * - Elevations [10, 10.1, 9.9, 10.2, 9.8, 10.05, 9.95, 15]:
 *   median = (10 + 10.05)/2 = 10.025; absolute deviations sorted
 *   [0.025, 0.025, 0.075, 0.075, 0.125, 0.175, 0.225, 4.975],
 *   MAD = (0.075 + 0.125)/2 = 0.1; Mz(15) = 0.6745 × 4.975 / 0.1
 *   = 33.556375 — the only value past the 3.5 threshold (next
 *   largest |Mz| = 0.6745 × 0.225 / 0.1 ≈ 1.518).
 * Tolerances are the spec's own (§5.4): 1 mm distances, 0.01 z.
 */
import { describe, expect, it } from "vitest";
import { runQaChecks } from "../qa-checks";
import {
  DEFAULT_QA_PARAMETERS,
  type QaCheckId,
  type QaDatasetSnapshot,
  type QaParameters,
} from "../qa-types";
import type { SurveyPoint } from "../types";

let pointSeq = 0;
function point(overrides: Partial<SurveyPoint> = {}): SurveyPoint {
  pointSeq += 1;
  return {
    id: `point-${pointSeq}`,
    datasetId: "dataset-1",
    code: `P${pointSeq}`,
    easting: 500_000,
    northing: 3_000_000,
    elevation: 10,
    heightKind: "orthometric",
    crs: "EPSG:32636",
    description: "control",
    accuracy: { sigmaE: 0.01, sigmaN: 0.01, sigmaH: 0.02, fix: "fixed" },
    origin: "manual",
    status: "active",
    createdBy: "user-1",
    createdAt: 1,
    updatedAt: 1,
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

describe("duplicate-proximity (§5.2, D-54)", () => {
  it("chains A-B-C into one cluster; far point stays out", () => {
    const evaluation = runQaChecks(
      snapshot({
        points: [
          point({ code: "A", easting: 500_000 }),
          point({ code: "B", easting: 500_000.04 }),
          point({ code: "C", easting: 500_000.08 }),
          point({ code: "D", easting: 500_010 }),
        ],
      }),
      only("duplicate-proximity"),
    );
    expect(evaluation.issues).toHaveLength(1);
    const issue = evaluation.issues[0];
    expect(issue.severity).toBe("warning");
    expect(issue.affected.map((a) => a.code)).toEqual(["A", "B", "C"]);
    expect(issue.measured.memberCount).toBe(3);
    expect(issue.measured.nearestDistanceM as number).toBeCloseTo(0.04, 9);
    expect(issue.measured.radiusM).toBe(0.05);
    expect(evaluation.verdict).toBe("pass-with-warnings");
  });

  it("distance exactly at the radius IS proximity (§5.4 equality)", () => {
    const evaluation = runQaChecks(
      snapshot({
        points: [
          point({ code: "E", easting: 500_000 }),
          point({ code: "F", easting: 500_000.05 }),
          point({ code: "G", easting: 500_000.101 }), // 0.051 from F: out
        ],
      }),
      only("duplicate-proximity"),
    );
    expect(evaluation.issues).toHaveLength(1);
    expect(evaluation.issues[0].affected.map((a) => a.code)).toEqual([
      "E",
      "F",
    ]);
  });

  it("identical coordinates with different codes cluster at distance 0", () => {
    const evaluation = runQaChecks(
      snapshot({
        points: [point({ code: "X" }), point({ code: "Y" })],
      }),
      only("duplicate-proximity"),
    );
    expect(evaluation.issues).toHaveLength(1);
    expect(evaluation.issues[0].measured.nearestDistanceM).toBe(0);
  });

  it("skips on geographic CRS with a declared reason (D-63)", () => {
    const evaluation = runQaChecks(
      snapshot({
        datasetCrs: "EPSG:4326",
        points: [
          point({ code: "A", easting: 31, northing: 30, crs: "EPSG:4326" }),
          point({ code: "B", easting: 31, northing: 30, crs: "EPSG:4326" }),
        ],
      }),
      only("duplicate-proximity"),
    );
    const result = evaluation.checkResults.find(
      (r) => r.checkId === "duplicate-proximity",
    );
    expect(result?.status).toBe("skipped");
    expect(result?.skipReason).toMatch(/geographic/);
    expect(evaluation.issues).toHaveLength(0);
  });

  it("runs on recorded numbers when the CRS is undeclared (D-63)", () => {
    const evaluation = runQaChecks(
      snapshot({
        datasetCrs: null,
        points: [point({ code: "A" }), point({ code: "B" })],
      }),
      only("duplicate-proximity"),
    );
    expect(evaluation.issues).toHaveLength(1);
  });
});

describe("z-outlier (§5.2, D-55)", () => {
  it("flags the hand-computed MAD outlier and only it", () => {
    const elevations = [10, 10.1, 9.9, 10.2, 9.8, 10.05, 9.95, 15];
    const evaluation = runQaChecks(
      snapshot({
        points: elevations.map((elevation, i) =>
          point({ code: `Z${i}`, elevation, easting: 500_000 + i * 100 }),
        ),
      }),
      only("z-outlier"),
    );
    expect(evaluation.issues).toHaveLength(1);
    const issue = evaluation.issues[0];
    expect(issue.affected[0].code).toBe("Z7");
    expect(issue.measured.medianM).toBeCloseTo(10.025, 12);
    expect(issue.measured.madM).toBeCloseTo(0.1, 12);
    expect(issue.measured.modifiedZScore as number).toBeCloseTo(
      33.556375,
      6,
    );
    expect(issue.measured.sampleSize).toBe(8);
  });

  it("group below minimum sample skips declared, never passes silently", () => {
    const evaluation = runQaChecks(
      snapshot({
        points: [10, 10, 10, 10, 10, 10, 500].map((elevation, i) =>
          point({ code: `S${i}`, elevation, easting: 500_000 + i * 100 }),
        ),
      }),
      only("z-outlier"),
    );
    const result = evaluation.checkResults.find(
      (r) => r.checkId === "z-outlier",
    );
    expect(result?.status).toBe("skipped"); // 7 < 8, even with a wild value
    expect(result?.skipReason).toMatch(/minimum sample/);
    expect(evaluation.issues).toHaveLength(0);
  });

  it("MAD = 0: a value off the median is an unbounded-score issue", () => {
    const evaluation = runQaChecks(
      snapshot({
        points: [10, 10, 10, 10, 10, 10, 10, 12].map((elevation, i) =>
          point({ code: `M${i}`, elevation, easting: 500_000 + i * 100 }),
        ),
      }),
      only("z-outlier"),
    );
    expect(evaluation.issues).toHaveLength(1);
    const issue = evaluation.issues[0];
    expect(issue.affected[0].code).toBe("M7");
    expect(issue.measured.madM).toBe(0);
    expect(issue.measured.modifiedZScore).toBeNull();
    expect(issue.measured.madZero).toBe(true);
  });

  it("groups by heightKind: geoid offset does not flag either group", () => {
    // Orthometric ~10 m, ellipsoidal ~35 m (geoid separation).
    // Pooled, every point would look extreme; grouped, none does.
    const ortho = [10, 10.1, 9.9, 10.2, 9.8, 10.05, 9.95, 10.15].map(
      (elevation, i) =>
        point({
          code: `O${i}`,
          elevation,
          heightKind: "orthometric",
          easting: 500_000 + i * 100,
        }),
    );
    const ellip = [35, 35.1, 34.9, 35.2, 34.8, 35.05, 34.95, 35.15].map(
      (elevation, i) =>
        point({
          code: `E${i}`,
          elevation,
          heightKind: "ellipsoidal",
          easting: 501_000 + i * 100,
        }),
    );
    const evaluation = runQaChecks(
      snapshot({ points: [...ortho, ...ellip] }),
      only("z-outlier"),
    );
    expect(evaluation.issues).toHaveLength(0);
    const result = evaluation.checkResults.find(
      (r) => r.checkId === "z-outlier",
    );
    expect(result?.status).toBe("pass");
  });

  it("null elevations are filtered, not counted as zero", () => {
    const withNulls = [
      ...[10, 10.1, 9.9, 10.2, 9.8, 10.05, 9.95, 15].map((elevation, i) =>
        point({ code: `Z${i}`, elevation, easting: 500_000 + i * 100 }),
      ),
      point({ code: "NULL1", elevation: null, easting: 501_000 }),
      point({ code: "NULL2", elevation: null, easting: 501_100 }),
    ];
    const evaluation = runQaChecks(
      snapshot({ points: withNulls }),
      only("z-outlier"),
    );
    expect(evaluation.issues).toHaveLength(1);
    expect(evaluation.issues[0].measured.sampleSize).toBe(8);
  });
});
