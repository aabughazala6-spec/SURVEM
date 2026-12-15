/**
 * QA/QC pure-check tests — SURVEM-PS-06 P-02 (§5.2, §8 AC-01/AC-02/AC-06).
 *
 * Ground truth is hand-computed: combined sigma √(0.03² + 0.04²) =
 * 0.05 exactly on the limit (not an exceedance, §5.4 equality),
 * majority-elevation arithmetic, verdict aggregation cases. The
 * proximity/MAD and traverse/observation reference cases live in
 * `qa-checks-proximity.test.ts` and `qa-checks-records.test.ts`.
 */
import { describe, expect, it } from "vitest";
import { runQaChecks, validateQaParameters } from "../qa-checks";
import {
  DEFAULT_QA_PARAMETERS,
  QaError,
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
    easting: 500_000 + pointSeq * 100,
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

function resultOf(
  evaluation: ReturnType<typeof runQaChecks>,
  checkId: QaCheckId,
) {
  const result = evaluation.checkResults.find((r) => r.checkId === checkId);
  if (!result) throw new Error(`no result for ${checkId}`);
  return result;
}

describe("parameter validation (§4.4, §5.3)", () => {
  it("rejects out-of-bounds parameters with the named error", () => {
    const bad: Array<Partial<QaParameters>> = [
      { proximityRadiusM: 0 },
      { proximityRadiusM: -0.05 },
      { proximityRadiusM: 101 },
      { zOutlierThreshold: 0 },
      { zOutlierMinSample: 2 },
      { zOutlierMinSample: 3.5 },
      { accuracyHorizontalLimitM: -0.01 },
      { accuracyVerticalLimitM: 101 },
      { closureAngularArcsecPerSqrtN: 0 },
      { closureLinearRatio: 0.5 },
      { enabledChecks: [] },
    ];
    for (const patch of bad) {
      expect(
        () => validateQaParameters({ ...DEFAULT_QA_PARAMETERS, ...patch }),
        JSON.stringify(patch),
      ).toThrowError(QaError);
    }
    expect(() =>
      validateQaParameters({
        ...DEFAULT_QA_PARAMETERS,
        enabledChecks: ["nope" as QaCheckId],
      }),
    ).toThrowError(/invalid QA parameter/);
  });

  it("normalizes enabledChecks to catalogue order, deduplicated", () => {
    const normalized = validateQaParameters(
      only("unit-crs", "coordinate-range", "unit-crs"),
    );
    expect(normalized.enabledChecks).toEqual([
      "coordinate-range",
      "unit-crs",
    ]);
  });
});

describe("coordinate-range (§5.2)", () => {
  it("flags out-of-family, out-of-elevation, and non-finite values", () => {
    const evaluation = runQaChecks(
      snapshot({
        points: [
          point({ code: "OK" }),
          point({ code: "WEST", easting: 50 }), // UTM easting starts 100,000
          point({ code: "HIGH", elevation: 9500 }),
          point({ code: "NAN", easting: Number.NaN }),
        ],
      }),
      only("coordinate-range"),
    );
    const result = resultOf(evaluation, "coordinate-range");
    expect(result.status).toBe("fail");
    expect(result.issueCount).toBe(3);
    const byCode = new Map(
      evaluation.issues.map((i) => [i.affected[0].code, i]),
    );
    expect(byCode.get("WEST")?.measured.violations).toEqual([
      "easting-outside-crs-family-range",
    ]);
    expect(byCode.get("HIGH")?.measured.violations).toEqual([
      "elevation-outside-range",
    ]);
    expect(byCode.get("NAN")?.measured.violations).toEqual([
      "easting-not-finite",
    ]);
    expect(evaluation.verdict).toBe("fail");
  });

  it("judges finiteness + elevation only when the CRS is undeclared", () => {
    const evaluation = runQaChecks(
      snapshot({
        datasetCrs: null,
        points: [point({ code: "A", easting: 50 })],
      }),
      only("coordinate-range"),
    );
    expect(resultOf(evaluation, "coordinate-range").status).toBe("pass");
  });
});

describe("attribute-completeness (§5.2)", () => {
  it("flags missing description/accuracy as info; verdict stays pass", () => {
    const evaluation = runQaChecks(
      snapshot({
        points: [
          point({ code: "FULL" }),
          point({ code: "BARE", description: "  ", accuracy: undefined }),
          point({ code: "EMPTYACC", accuracy: {} }),
        ],
      }),
      only("attribute-completeness"),
    );
    expect(resultOf(evaluation, "attribute-completeness").status).toBe(
      "pass",
    );
    expect(evaluation.issueCounts).toEqual({ error: 0, warning: 0, info: 2 });
    expect(evaluation.verdict).toBe("pass"); // info never lowers it (D-53)
    const bare = evaluation.issues.find((i) => i.affected[0].code === "BARE");
    expect(bare?.measured.reasons).toEqual([
      "missing-description",
      "missing-accuracy",
    ]);
  });

  it("flags missing elevation only when a majority carry one", () => {
    const majority = runQaChecks(
      snapshot({
        points: [
          point({ code: "A" }),
          point({ code: "B" }),
          point({ code: "C", elevation: null }),
        ],
      }),
      only("attribute-completeness"),
    );
    expect(majority.issues).toHaveLength(1);
    expect(majority.issues[0].measured.reasons).toEqual([
      "missing-elevation",
    ]);

    const half = runQaChecks(
      snapshot({
        points: [point({ code: "A" }), point({ code: "B", elevation: null })],
      }),
      only("attribute-completeness"),
    );
    expect(half.issues).toHaveLength(0); // 1 of 2 is not a majority
  });
});

describe("height-kind-mix (§5.2)", () => {
  it("one dataset-level warning with exact counts; unknown is a kind", () => {
    const evaluation = runQaChecks(
      snapshot({
        points: [
          point({ code: "A", heightKind: "orthometric" }),
          point({ code: "B", heightKind: "orthometric" }),
          point({ code: "C", heightKind: "ellipsoidal" }),
          point({ code: "D", heightKind: "unknown", elevation: null }),
        ],
      }),
      only("height-kind-mix"),
    );
    // D has no elevation, so unknown does not enter the mix.
    expect(evaluation.issues).toHaveLength(1);
    expect(evaluation.issues[0].severity).toBe("warning");
    expect(evaluation.issues[0].affected).toEqual([{ kind: "dataset" }]);
    expect(evaluation.issues[0].measured).toEqual({
      orthometric: 2,
      ellipsoidal: 1,
      unknown: 0,
    });
    expect(evaluation.verdict).toBe("pass-with-warnings");
  });

  it("skips with a declared reason when nothing carries an elevation", () => {
    const evaluation = runQaChecks(
      snapshot({ points: [point({ elevation: null })] }),
      only("height-kind-mix"),
    );
    const result = resultOf(evaluation, "height-kind-mix");
    expect(result.status).toBe("skipped");
    expect(result.skipReason).toBeTruthy();
  });
});

describe("accuracy-verdict (§5.2, D-56)", () => {
  it("combined sigma on the limit passes; above it is an error", () => {
    const evaluation = runQaChecks(
      snapshot({
        points: [
          // √(0.03² + 0.04²) = 0.05 exactly = limit → not an exceedance (§5.4)
          point({
            code: "ONLIMIT",
            accuracy: { sigmaE: 0.03, sigmaN: 0.04, sigmaH: 0.1 },
          }),
          // √(0.06² + 0.08²) = 0.10 > 0.05; sigmaH 0.11 > 0.10
          point({
            code: "OVER",
            accuracy: { sigmaE: 0.06, sigmaN: 0.08, sigmaH: 0.11 },
          }),
        ],
      }),
      only("accuracy-verdict"),
    );
    expect(evaluation.issues).toHaveLength(1);
    const issue = evaluation.issues[0];
    expect(issue.affected[0].code).toBe("OVER");
    expect(issue.severity).toBe("error");
    expect(issue.measured.horizontalSigmaM).toBeCloseTo(0.1, 12);
    expect(issue.measured.reasons).toEqual([
      "horizontal-sigma-exceeds-limit",
      "vertical-sigma-exceeds-limit",
    ]);
  });

  it("skips when no point carries recorded accuracy", () => {
    const evaluation = runQaChecks(
      snapshot({ points: [point({ accuracy: undefined })] }),
      only("accuracy-verdict"),
    );
    expect(resultOf(evaluation, "accuracy-verdict").status).toBe("skipped");
  });

  // PS-06 P-07 review M1: incomplete or invalid accuracy must
  // never produce an unqualified pass (invariant 6). These are
  // the reviewer's four reproductions, verbatim.
  it("one horizontal component alone is incomplete, never a pass (M1)", () => {
    const evaluation = runQaChecks(
      snapshot({
        points: [point({ code: "HALF", accuracy: { sigmaE: 0.04 } })],
      }),
      only("accuracy-verdict", "attribute-completeness"),
    );
    // sigmaE 0.04 alone is under the 0.05 limit, but with an
    // unrecorded sigmaN of 0.04 the combined sigma would be
    // 0.0566 — the missing component is not zero.
    expect(resultOf(evaluation, "accuracy-verdict").status).toBe("warning");
    expect(evaluation.verdict).toBe("pass-with-warnings");
    const issue = evaluation.issues.find(
      (i) => i.checkId === "accuracy-verdict",
    );
    expect(issue?.severity).toBe("warning");
    expect(issue?.measured.partialHorizontalSigma).toBe(true);
    expect(issue?.measured.missingSigmaKeys).toEqual(["sigmaN"]);
    expect(issue?.measured.reasons).toEqual([
      "horizontal-sigma-incomplete",
    ]);
  });

  it("a fix label alone is not judged accuracy (M1)", () => {
    const evaluation = runQaChecks(
      snapshot({
        points: [point({ code: "FIXONLY", accuracy: { fix: "fixed" } })],
      }),
      only("accuracy-verdict", "attribute-completeness"),
    );
    expect(resultOf(evaluation, "accuracy-verdict").status).toBe("warning");
    expect(evaluation.verdict).toBe("pass-with-warnings");
    const byCheck = new Map(evaluation.issues.map((i) => [i.checkId, i]));
    expect(byCheck.get("accuracy-verdict")?.measured.reasons).toEqual([
      "no-sigma-recorded",
    ]);
    // Completeness agrees: a fix label is not recorded accuracy.
    expect(byCheck.get("attribute-completeness")?.measured.reasons).toEqual([
      "missing-accuracy",
    ]);
  });

  it("invalid sigmas error in the accuracy check itself (M1)", () => {
    for (const accuracy of [
      { sigmaE: Number.NaN, sigmaN: 0 },
      { sigmaE: 150, sigmaN: 0 },
      { sigmaE: -0.01, sigmaN: 0.01 },
    ]) {
      // unit-crs disabled: accuracy alone must not pass these.
      const evaluation = runQaChecks(
        snapshot({ points: [point({ code: "BAD", accuracy })] }),
        only("accuracy-verdict", "attribute-completeness"),
      );
      expect(resultOf(evaluation, "accuracy-verdict").status).toBe("fail");
      expect(evaluation.verdict).toBe("fail");
      const issue = evaluation.issues.find(
        (i) => i.checkId === "accuracy-verdict",
      );
      expect(issue?.severity).toBe("error");
      // The valid sigmaN half is also declared partial (M1).
      expect(issue?.measured.reasons).toEqual([
        "sigmaE-invalid-sigma",
        "horizontal-sigma-incomplete",
      ]);
      expect(issue?.measured.invalidSigmaKeys).toEqual(["sigmaE"]);
    }
  });

  it("partial sigma already over the limit is a certain exceedance (M1)", () => {
    const evaluation = runQaChecks(
      snapshot({
        points: [point({ code: "HALFOVER", accuracy: { sigmaE: 0.2 } })],
      }),
      only("accuracy-verdict"),
    );
    expect(evaluation.verdict).toBe("fail");
    const issue = evaluation.issues[0];
    expect(issue.severity).toBe("error");
    expect(issue.measured.reasons).toEqual([
      "horizontal-sigma-incomplete",
      "horizontal-sigma-exceeds-limit",
    ]);
  });

  it("sigmaH alone leaves the horizontal verdict unjudged (M1)", () => {
    const evaluation = runQaChecks(
      snapshot({
        points: [point({ code: "VERT", accuracy: { sigmaH: 0.02 } })],
      }),
      only("accuracy-verdict"),
    );
    expect(resultOf(evaluation, "accuracy-verdict").status).toBe("warning");
    expect(evaluation.issues[0].measured.reasons).toEqual([
      "horizontal-sigma-missing",
    ]);
  });
});

describe("unit-crs (§5.2, D-63)", () => {
  it("undeclared dataset CRS is a dataset-level error", () => {
    const evaluation = runQaChecks(
      snapshot({ datasetCrs: null, points: [point()] }),
      only("unit-crs"),
    );
    expect(evaluation.issues).toHaveLength(1);
    expect(evaluation.issues[0].affected).toEqual([{ kind: "dataset" }]);
    expect(evaluation.issues[0].measured.reasons).toEqual([
      "dataset-crs-undeclared",
    ]);
    expect(evaluation.verdict).toBe("fail");
  });

  it("flags point CRS mismatch and sigma above the recording guard", () => {
    const evaluation = runQaChecks(
      snapshot({
        points: [
          point({ code: "OTHER", crs: "EPSG:22992" }),
          point({
            code: "SIGMA",
            accuracy: { sigmaE: 150, sigmaN: 0.01 },
          }),
        ],
      }),
      only("unit-crs"),
    );
    expect(evaluation.issues).toHaveLength(2);
    const byCode = new Map(
      evaluation.issues.map((i) => [i.affected[0].code, i]),
    );
    expect(byCode.get("OTHER")?.measured.reasons).toEqual([
      "point-crs-differs-from-dataset",
    ]);
    expect(byCode.get("SIGMA")?.measured.reasons).toEqual([
      "sigmaE-above-recording-guard",
    ]);
  });
});

describe("aggregation, skips, determinism (D-53, AC-02, AC-06)", () => {
  it("empty dataset: checks skip with reasons, verdict pass, zero context", () => {
    const evaluation = runQaChecks(snapshot(), DEFAULT_QA_PARAMETERS);
    expect(evaluation.verdict).toBe("pass");
    expect(evaluation.examined).toEqual({
      points: 0,
      observations: 0,
      traverseRuns: 0,
      levelingRuns: 0,
      stakeoutRuns: 0, surfaces: 0, volumes: 0, fieldTasks: 0,
            archivedPoints: 0,
      archivedObservations: 0,
    });
    // §5.3 degenerate table: empty = ALL checks skipped (P-07 m1 —
    // unit-crs included when the CRS is declared).
    for (const result of evaluation.checkResults) {
      expect(result.status, result.checkId).toBe("skipped");
      expect(result.skipReason, result.checkId).toBeTruthy();
    }
  });

  it("empty dataset with undeclared CRS fails on unit-crs alone", () => {
    const evaluation = runQaChecks(
      snapshot({ datasetCrs: null }),
      DEFAULT_QA_PARAMETERS,
    );
    expect(evaluation.verdict).toBe("fail");
    expect(evaluation.issueCounts).toEqual({ error: 1, warning: 0, info: 0 });
  });

  it("disabled checks report skipped, never vanish", () => {
    const evaluation = runQaChecks(
      snapshot({ points: [point()] }),
      only("unit-crs"),
    );
    expect(evaluation.checkResults).toHaveLength(14); // PS-18 D-242
    const disabled = evaluation.checkResults.filter(
      (r) => r.checkId !== "unit-crs",
    );
    expect(disabled.every((r) => r.status === "skipped")).toBe(true);
    expect(disabled[0].skipReason).toBe("disabled by parameters");
  });

  it("same data in different input order = identical evaluation (AC-02)", () => {
    const points = [
      point({ code: "C", description: undefined }),
      point({ code: "A", easting: 50 }),
      point({ code: "B", heightKind: "ellipsoidal" }),
    ];
    const forward = runQaChecks(snapshot({ points }), DEFAULT_QA_PARAMETERS);
    const reversed = runQaChecks(
      snapshot({ points: [...points].reverse() }),
      DEFAULT_QA_PARAMETERS,
    );
    expect(JSON.stringify(reversed)).toBe(JSON.stringify(forward));
  });
});
