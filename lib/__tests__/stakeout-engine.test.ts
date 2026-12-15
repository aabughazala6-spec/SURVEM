/**
 * PS-15 engine (D-179–D-183, D-194): code matching, unmatched
 * declaration, archived exclusion, ΔH rules, tolerance
 * verdicts, CRS/type/project/archived refusals, cap.
 */
import { describe, expect, it } from "vitest";
import {
  computeStakeout,
  normalizeStakeoutCode,
} from "../stakeout-engine";
import type {
  StakeoutDatasetContext,
  StakeoutEngineInput,
} from "../stakeout-engine";
import {
  STAKEOUT_DEFAULT_TOLERANCES,
  STAKEOUT_MAX_MATCHED_POINTS,
} from "../stakeout-types";
import type { SurveyPoint } from "../types";

function point(
  datasetId: string,
  code: string,
  overrides: Partial<SurveyPoint> = {},
): SurveyPoint {
  return {
    id: `${datasetId}-${code}`,
    datasetId,
    code,
    easting: 500_000,
    northing: 1_000_000,
    elevation: 100,
    heightKind: "orthometric",
    crs: "EPSG:22992",
    origin: "manual",
    status: "active",
    createdBy: "user-admin",
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides,
  };
}

function context(
  id: string,
  type: "design" | "as-built",
  overrides: Partial<StakeoutDatasetContext> = {},
): StakeoutDatasetContext {
  return {
    id,
    projectId: "project-1",
    type,
    status: "active",
    version: 3,
    crsId: "EPSG:22992",
    ...overrides,
  };
}

function input(overrides: Partial<StakeoutEngineInput> = {}): StakeoutEngineInput {
  return {
    design: context("design", "design"),
    asBuilt: context("asbuilt", "as-built"),
    designPoints: [point("design", "A1")],
    asBuiltPoints: [
      point("asbuilt", "A1", { easting: 500_000.01, elevation: 100.005 }),
    ],
    tolerances: STAKEOUT_DEFAULT_TOLERANCES,
    projectArchived: false,
    ...overrides,
  };
}

describe("stakeout engine matching (D-180)", () => {
  it("matches by normalized code (trim + case-insensitive)", () => {
    expect(normalizeStakeoutCode("  A1 ")).toBe("a1");
    const result = computeStakeout(
      input({
        designPoints: [point("design", " a1")],
        asBuiltPoints: [point("asbuilt", "A1")],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.summary.matchedCount).toBe(1);
    expect(result.value.results[0]?.code).toBe(" a1");
    expect(result.value.results[0]?.asBuiltCode).toBe("A1");
  });

  it("declares unmatched codes on both sides, sorted", () => {
    const result = computeStakeout(
      input({
        designPoints: [
          point("design", "B2"),
          point("design", "A1"),
          point("design", "C3"),
        ],
        asBuiltPoints: [point("asbuilt", "A1"), point("asbuilt", "D4")],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.unmatchedDesignCodes).toEqual(["B2", "C3"]);
    expect(result.value.unmatchedAsBuiltCodes).toEqual(["D4"]);
    expect(result.value.summary.unmatchedDesignCount).toBe(2);
    expect(result.value.summary.unmatchedAsBuiltCount).toBe(1);
  });

  it("excludes archived points and counts them", () => {
    const result = computeStakeout(
      input({
        designPoints: [
          point("design", "A1"),
          point("design", "A2", { status: "archived" }),
        ],
        asBuiltPoints: [
          point("asbuilt", "A1"),
          point("asbuilt", "A2"),
          point("asbuilt", "A3", { status: "archived" }),
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.summary.matchedCount).toBe(1);
    expect(result.value.summary.archivedDesignCount).toBe(1);
    expect(result.value.summary.archivedAsBuiltCount).toBe(1);
    expect(result.value.unmatchedAsBuiltCodes).toEqual(["A2"]);
  });

  it("refuses duplicate normalized active codes by name", () => {
    const result = computeStakeout(
      input({
        designPoints: [point("design", "A1"), point("design", "a1")],
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.code).toBe("stakeout-duplicate-code");
  });

  it("no matches is its own verdict, never within", () => {
    const result = computeStakeout(
      input({ asBuiltPoints: [point("asbuilt", "Z9")] }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.summary.verdict).toBe("no-matches");
    expect(result.value.summary.maxHorizontalM).toBeNull();
  });
});

describe("stakeout deviations and verdicts (D-182/D-183)", () => {
  it("deviation is as-built minus design with magnitude", () => {
    const result = computeStakeout(
      input({
        asBuiltPoints: [
          point("asbuilt", "A1", {
            easting: 499_999.97,
            northing: 1_000_000.04,
            elevation: 99.99,
          }),
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const row = result.value.results[0];
    expect(row?.deltaE).toBeCloseTo(-0.03, 9);
    expect(row?.deltaN).toBeCloseTo(0.04, 9);
    expect(row?.horizontalM).toBeCloseTo(0.05, 9);
    expect(row?.deltaH).toBeCloseTo(-0.01, 9);
    expect(row?.verdict).toBe("outside");
    expect(result.value.summary.verdict).toBe("outside");
  });

  it("tolerance equality is within; just above is outside", () => {
    // Zero-base coordinates: at survey magnitudes the double
    // subtraction itself carries ~5e-11 m of representation
    // noise, so exact-equality is judged where it is exact.
    const at = computeStakeout(
      input({
        designPoints: [
          point("design", "A1", { easting: 0, northing: 0, elevation: 0 }),
        ],
        asBuiltPoints: [
          point("asbuilt", "A1", {
            easting: 0.025,
            northing: 0,
            elevation: 0.02,
          }),
        ],
      }),
    );
    expect(at.ok && at.value.results[0]?.verdict).toBe("within");
    const above = computeStakeout(
      input({
        asBuiltPoints: [
          point("asbuilt", "A1", { easting: 500_000.026 }),
        ],
      }),
    );
    expect(above.ok && above.value.results[0]?.verdict).toBe("outside");
  });

  it("ΔH unavailable reasons are declared, verdict horizontal-only", () => {
    const cases: Array<{
      design: Partial<SurveyPoint>;
      asBuilt: Partial<SurveyPoint>;
      reason: string;
    }> = [
      {
        design: { elevation: null },
        asBuilt: {},
        reason: "design-height-missing",
      },
      {
        design: {},
        asBuilt: { elevation: null },
        reason: "asbuilt-height-missing",
      },
      {
        design: { elevation: null },
        asBuilt: { elevation: null },
        reason: "both-heights-missing",
      },
      {
        design: {},
        asBuilt: { heightKind: "ellipsoidal" },
        reason: "height-kind-mismatch",
      },
    ];
    for (const testCase of cases) {
      const result = computeStakeout(
        input({
          designPoints: [point("design", "A1", testCase.design)],
          asBuiltPoints: [
            point("asbuilt", "A1", {
              easting: 500_000.01,
              ...testCase.asBuilt,
            }),
          ],
        }),
      );
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      const row = result.value.results[0];
      expect(row?.deltaH).toBeNull();
      expect(row?.deltaHUnavailableReason).toBe(testCase.reason);
      expect(row?.horizontalOnly).toBe(true);
      expect(row?.verdict).toBe("within");
      expect(result.value.summary.horizontalOnlyCount).toBe(1);
    }
  });

  it("results sort largest horizontal first", () => {
    const result = computeStakeout(
      input({
        designPoints: [point("design", "A1"), point("design", "A2")],
        asBuiltPoints: [
          point("asbuilt", "A1", { easting: 500_000.01 }),
          point("asbuilt", "A2", { easting: 500_000.09 }),
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.results.map((r) => r.code)).toEqual([
      "A2",
      "A1",
    ]);
  });
});

describe("stakeout refusals (D-179/D-181/D-191/D-194)", () => {
  it("refuses CRS mismatch and missing CRS by name", () => {
    const mismatch = computeStakeout(
      input({ asBuilt: context("asbuilt", "as-built", { crsId: "EPSG:32636" }) }),
    );
    expect(!mismatch.ok && mismatch.refusal.code).toBe(
      "stakeout-crs-mismatch",
    );
    const missing = computeStakeout(
      input({ design: context("design", "design", { crsId: null }) }),
    );
    expect(!missing.ok && missing.refusal.code).toBe(
      "stakeout-crs-missing",
    );
  });

  it("refuses wrong types, different projects, archived sides", () => {
    const wrongType = computeStakeout(
      input({ design: context("design", "as-built") }),
    );
    expect(!wrongType.ok && wrongType.refusal.code).toBe(
      "stakeout-dataset-type",
    );
    const otherProject = computeStakeout(
      input({
        asBuilt: context("asbuilt", "as-built", {
          projectId: "project-2",
        }),
      }),
    );
    expect(!otherProject.ok && otherProject.refusal.code).toBe(
      "stakeout-different-project",
    );
    const archived = computeStakeout(
      input({
        asBuilt: context("asbuilt", "as-built", { status: "archived" }),
      }),
    );
    expect(!archived.ok && archived.refusal.code).toBe(
      "stakeout-archived",
    );
    const projectArchived = computeStakeout(
      input({ projectArchived: true }),
    );
    expect(!projectArchived.ok && projectArchived.refusal.code).toBe(
      "stakeout-archived",
    );
  });

  it("refuses invalid tolerances", () => {
    for (const tolerances of [
      { horizontalM: 0, verticalM: 0.02 },
      { horizontalM: 0.025, verticalM: -1 },
      { horizontalM: Number.NaN, verticalM: 0.02 },
      { horizontalM: 101, verticalM: 0.02 },
    ]) {
      const result = computeStakeout(input({ tolerances }));
      expect(!result.ok && result.refusal.code).toBe(
        "stakeout-tolerance-invalid",
      );
    }
  });

  it("cap: exactly at cap computes, one over refuses by name", () => {
    const make = (n: number) => {
      const designPoints: SurveyPoint[] = [];
      const asBuiltPoints: SurveyPoint[] = [];
      for (let i = 0; i < n; i++) {
        designPoints.push(point("design", `P${i}`));
        asBuiltPoints.push(point("asbuilt", `P${i}`));
      }
      return input({ designPoints, asBuiltPoints });
    };
    const atCap = computeStakeout(make(STAKEOUT_MAX_MATCHED_POINTS));
    expect(atCap.ok).toBe(true);
    const over = computeStakeout(make(STAKEOUT_MAX_MATCHED_POINTS + 1));
    expect(!over.ok && over.refusal.code).toBe("stakeout-cap-exceeded");
  });
});
