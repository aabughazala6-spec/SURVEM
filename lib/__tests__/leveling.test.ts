/**
 * Leveling pure-layer tests — SURVEM-PS-12 P-02 (§5.2, AC-01/AC-02).
 *
 * Reference cases are hand-computed in the comments (independent
 * of the implementation): HI walk, misclosure, equal and distance
 * distribution, intermediates, closed loop, tolerance flag, and
 * the FR-08 degenerate inputs as named errors.
 */
import { describe, expect, it } from "vitest";
import { computeLevelingRun, encodeLevelingDerivedFrom } from "../leveling";
import {
  LevelingError,
  MAX_LEVELING_SETUPS,
  type LevelingComputeInput,
} from "../leveling-types";

/**
 * Link BM1 (100.000) → TP1 → BM2 (known 101.000), hand walk:
 * setup 1: HI = 100.000 + 1.500 = 101.500; TP1 = 101.500 − 0.500
 * = 101.000. Intermediate A1 (reading 1.000) = 100.500.
 * setup 2: HI = 101.000 + 1.200 = 102.200; computed BM2 =
 * 102.200 − 1.192 = 101.008. Intermediate A2 (2.200) = 100.000.
 * Misclosure e = 101.008 − 101.000 = +0.008.
 */
function linkInput(
  overrides: Partial<LevelingComputeInput> = {},
): LevelingComputeInput {
  return {
    type: "link",
    startCode: "BM1",
    startElevationM: 100,
    closingCode: "BM2",
    closingElevationM: 101,
    setups: [
      {
        fromCode: "BM1",
        toCode: "TP1",
        backsightM: 1.5,
        foresightM: 0.5,
        intermediates: [{ code: "A1", readingM: 1 }],
      },
      {
        fromCode: "TP1",
        toCode: "BM2",
        backsightM: 1.2,
        foresightM: 1.192,
        intermediates: [{ code: "A2", readingM: 2.2 }],
      },
    ],
    ...overrides,
  };
}

describe("link run, equal distribution (no distances)", () => {
  const out = computeLevelingRun(linkInput());

  it("walks the HI method and measures the misclosure", () => {
    expect(out.misclosureM).toBeCloseTo(0.008, 12);
    expect(out.distributionMethod).toBe("equal");
    expect(out.totalDistanceM).toBeNull();
    expect(
      out.unadjustedElevations.map((s) => [s.code, s.elevationM]),
    ).toEqual([
      ["BM1", 100],
      ["A1", 100.5],
      ["TP1", 101],
      ["A2", 100],
      ["BM2", expect.closeTo(101.008, 12)],
    ]);
  });

  it("distributes equally per setup, cumulative per station", () => {
    // c(TP1) = −0.008 × 1/2 = −0.004; c(BM2) = −0.008 exactly.
    const byCode = new Map(out.corrections.map((c) => [c.code, c]));
    expect(byCode.get("BM1")?.correctionM).toBe(0);
    expect(byCode.get("TP1")?.correctionM).toBeCloseTo(-0.004, 12);
    expect(byCode.get("BM2")?.correctionM).toBe(-out.misclosureM);
    const adjusted = new Map(
      out.adjustedElevations.map((s) => [s.code, s.elevationM]),
    );
    expect(adjusted.get("TP1")).toBeCloseTo(100.996, 12);
    // Closing adjusted = known exactly, not approximately.
    expect(adjusted.get("BM2")).toBe(101);
    expect(adjusted.get("BM1")).toBe(100);
  });

  it("intermediates take their setup's correction (HI station)", () => {
    const byCode = new Map(out.corrections.map((c) => [c.code, c]));
    // A1 hangs from BM1's HI: correction 0. A2 hangs from TP1's
    // HI: TP1's cumulative correction −0.004.
    expect(byCode.get("A1")?.correctionM).toBe(0);
    expect(byCode.get("A2")?.correctionM).toBeCloseTo(-0.004, 12);
    expect(byCode.get("A1")?.isTurningPoint).toBe(false);
    const adjusted = new Map(
      out.adjustedElevations.map((s) => [s.code, s.elevationM]),
    );
    expect(adjusted.get("A1")).toBe(100.5);
    expect(adjusted.get("A2")).toBeCloseTo(99.996, 12);
  });

  it("per-setup correction increments sum to −e", () => {
    const turning = out.corrections.filter((c) => c.isTurningPoint);
    let increments = 0;
    for (let i = 1; i < turning.length; i++) {
      increments += turning[i].correctionM - turning[i - 1].correctionM;
    }
    expect(increments).toBeCloseTo(-out.misclosureM, 12);
  });

  it("tolerance without distances is 6 mm√n, flag only", () => {
    expect(out.toleranceM).toBeCloseTo(0.006 * Math.SQRT2, 15);
    expect(out.exceedsTolerance).toBe(false); // 8 mm < 8.485 mm
  });
});

describe("link run, distance distribution", () => {
  it("weights by setup distance and uses 12 mm√K", () => {
    const input = linkInput();
    input.setups[0].distanceM = 300;
    input.setups[1].distanceM = 100;
    const out = computeLevelingRun(input);
    expect(out.distributionMethod).toBe("distance");
    expect(out.totalDistanceM).toBe(400);
    // c(TP1) = −0.008 × 300/400 = −0.006 → adjusted 100.994.
    const tp1 = out.adjustedElevations.find((s) => s.code === "TP1");
    expect(tp1?.elevationM).toBeCloseTo(100.994, 12);
    // Tolerance 12 mm × √0.4 km = 7.589 mm < 8 mm → exceeds.
    expect(out.toleranceM).toBeCloseTo(0.012 * Math.sqrt(0.4), 15);
    expect(out.exceedsTolerance).toBe(true);
    const closing = out.adjustedElevations[out.adjustedElevations.length - 1];
    expect(closing.elevationM).toBe(101);
  });

  it("partial distances fall back to equal, recorded as such", () => {
    const input = linkInput();
    input.setups[0].distanceM = 300;
    const out = computeLevelingRun(input);
    expect(out.distributionMethod).toBe("equal");
    expect(out.totalDistanceM).toBeNull();
  });

  it("tolerance coefficients are adjustable parameters", () => {
    const out = computeLevelingRun(
      linkInput({ toleranceMmPerSqrtSetup: 3 }),
    );
    expect(out.toleranceM).toBeCloseTo(0.003 * Math.SQRT2, 15);
    expect(out.exceedsTolerance).toBe(true);
  });
});

describe("closed loop", () => {
  it("returns to the start benchmark; hand-computed adjustment", () => {
    // BM 50.000 → TP1: HI 51.000, TP1 = 51.000 − 2.000 = 49.000.
    // TP1 → BM: HI 51.500, computed BM = 51.500 − 1.494 = 50.006.
    // e = +0.006; equal: c(TP1) = −0.003 → 48.997; closing 50 exact.
    const out = computeLevelingRun({
      type: "closed",
      startCode: "BM",
      startElevationM: 50,
      closingCode: "BM",
      closingElevationM: 50,
      setups: [
        {
          fromCode: "BM",
          toCode: "TP1",
          backsightM: 1,
          foresightM: 2,
          intermediates: [],
        },
        {
          fromCode: "TP1",
          toCode: "BM",
          backsightM: 2.5,
          foresightM: 1.494,
          intermediates: [],
        },
      ],
    });
    expect(out.misclosureM).toBeCloseTo(0.006, 12);
    const adjusted = new Map(
      out.adjustedElevations.map((s) => [s.code, s.elevationM]),
    );
    expect(adjusted.get("TP1")).toBeCloseTo(48.997, 12);
    expect(out.adjustedElevations[2].elevationM).toBe(50);
    expect(out.corrections[2].correctionM).toBe(-out.misclosureM);
  });

  it("single-setup closed loop is legal", () => {
    const out = computeLevelingRun({
      type: "closed",
      startCode: "BM",
      startElevationM: 10,
      closingCode: "bm",
      closingElevationM: 10,
      setups: [
        {
          fromCode: "BM",
          toCode: "BM",
          backsightM: 1.5,
          foresightM: 1.5,
          intermediates: [{ code: "A1", readingM: 0.5 }],
        },
      ],
    });
    expect(out.misclosureM).toBe(0);
    expect(out.adjustedElevations.map((s) => s.elevationM)).toEqual([
      10, 11, 10,
    ]);
  });
});

describe("exactness on dyadic values", () => {
  it("increments sum to −e exactly; closing correction is −e", () => {
    // All values dyadic: e = 101 − 100.9921875 = 0.0078125 (1/128).
    const out = computeLevelingRun({
      type: "link",
      startCode: "BM1",
      startElevationM: 100,
      closingCode: "BM2",
      closingElevationM: 100.9921875,
      setups: [
        {
          fromCode: "BM1",
          toCode: "TP1",
          backsightM: 1.5,
          foresightM: 0.5,
          intermediates: [],
        },
        {
          fromCode: "TP1",
          toCode: "BM2",
          backsightM: 1.25,
          foresightM: 1.25,
          intermediates: [],
        },
      ],
    });
    expect(out.misclosureM).toBe(0.0078125);
    const turning = out.corrections.filter((c) => c.isTurningPoint);
    let increments = 0;
    for (let i = 1; i < turning.length; i++) {
      increments += turning[i].correctionM - turning[i - 1].correctionM;
    }
    expect(increments).toBe(-0.0078125);
    expect(turning[2].correctionM).toBe(-0.0078125);
    expect(out.adjustedElevations[2].elevationM).toBe(100.9921875);
  });
});

describe("degenerate inputs are named errors (FR-08)", () => {
  const fails = (input: LevelingComputeInput, code: string) => {
    try {
      computeLevelingRun(input);
    } catch (caught) {
      expect(caught).toBeInstanceOf(LevelingError);
      expect((caught as LevelingError).code).toBe(code);
      return;
    }
    throw new Error(`expected LevelingError ${code}`);
  };

  it("rejects zero setups and more than the cap", () => {
    fails(linkInput({ setups: [] }), "leveling-too-few-setups");
    const many = Array.from({ length: MAX_LEVELING_SETUPS + 1 }, (_, i) => ({
      fromCode: `S${i}`,
      toCode: `S${i + 1}`,
      backsightM: 1,
      foresightM: 1,
      intermediates: [],
    }));
    fails(
      linkInput({
        startCode: "S0",
        closingCode: `S${MAX_LEVELING_SETUPS + 1}`,
        setups: many,
      }),
      "leveling-too-many-setups",
    );
  });

  it("rejects non-finite readings and benchmark elevations", () => {
    const bad = linkInput();
    bad.setups[0].backsightM = Number.NaN;
    fails(bad, "invalid-input");
    fails(linkInput({ startElevationM: Number.POSITIVE_INFINITY }), "invalid-input");
    const badIntermediate = linkInput();
    badIntermediate.setups[1].intermediates[0].readingM = Number.NaN;
    fails(badIntermediate, "invalid-input");
  });

  it("rejects zero/negative setup distance when entered", () => {
    const zero = linkInput();
    zero.setups[0].distanceM = 0;
    fails(zero, "setup-distance-not-positive");
    const negative = linkInput();
    negative.setups[0].distanceM = -5;
    fails(negative, "setup-distance-not-positive");
  });

  it("rejects unchained setups and broken benchmark ties", () => {
    const unchained = linkInput();
    unchained.setups[1].fromCode = "TP9";
    fails(unchained, "setups-not-chained");
    const wrongStart = linkInput();
    wrongStart.setups[0].fromCode = "XX";
    fails(wrongStart, "first-setup-not-start");
    const wrongEnd = linkInput();
    wrongEnd.setups[1].toCode = "XX";
    fails(wrongEnd, "last-setup-not-closing");
  });

  it("rejects duplicate station codes outside turning points", () => {
    const dupIntermediate = linkInput();
    dupIntermediate.setups[0].intermediates[0].code = "tp1";
    fails(dupIntermediate, "duplicate-station-code");
    const dupTurning = linkInput();
    dupTurning.setups[1].toCode = "BM1";
    dupTurning.closingCode = "BM1";
    fails(dupTurning, "duplicate-station-code");
  });

  it("rejects empty codes and closed-loop mismatches", () => {
    fails(linkInput({ startCode: "  " }), "benchmark-code-required");
    const emptySetup = linkInput();
    emptySetup.setups[0].toCode = "";
    fails(emptySetup, "setup-code-required");
    const emptyIntermediate = linkInput();
    emptyIntermediate.setups[0].intermediates[0].code = " ";
    fails(emptyIntermediate, "intermediate-code-required");
    fails(
      linkInput({ type: "closed" }),
      "closing-station-not-start",
    );
    fails(
      linkInput({
        type: "closed",
        closingCode: "BM1",
        closingElevationM: 100.5,
        setups: [
          {
            fromCode: "BM1",
            toCode: "BM1",
            backsightM: 1,
            foresightM: 1,
            intermediates: [],
          },
        ],
      }),
      "closing-elevation-mismatch",
    );
  });

  it("rejects a non-positive tolerance coefficient", () => {
    fails(
      linkInput({ toleranceMmPerSqrtKm: 0 }),
      "invalid-input",
    );
  });
});

describe("derivedFrom encoding", () => {
  it("matches the lvl: pattern with compute-time version", () => {
    expect(encodeLevelingDerivedFrom("run-1", "TP1", 7)).toBe(
      "lvl:run-1:TP1:v=7",
    );
  });
});
