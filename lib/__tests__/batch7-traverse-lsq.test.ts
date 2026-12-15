/**
 * Batch7 least-squares traverse adjustment.
 *
 * Pure engine against a synthetic network with known truth
 * (observations derived from the truth coordinates, then noised
 * deterministically at the declared sigma scale), closure on the
 * fixed ends, outlier detection by standardized residual, the χ²
 * distribution against published critical values, the data-layer
 * method wiring, and the sync payload + declared 0016 hold.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import {
  traverseRunFromCloud,
  traverseRunToCloud,
} from "../sync-convert-records";
import type { CloudProjectSnapshot } from "../sync-fetch";
import {
  traverseLsqDependentLabel,
  traverseLsqHoldReason,
} from "../sync-push-lsq-hold";
import { applyMissingTableHolds } from "../sync-push-missing-hold";
import type { LocalSyncRecord, SyncEntity } from "../sync-types";
import {
  chiSquareCdf,
  chiSquareQuantile,
  computeTraverseLeastSquares,
} from "../traverse-lsq";
import { computeTraverse, saveTraverseRun } from "../traverse-runs";
import {
  DEFAULT_TRAVERSE_LSQ_SIGMAS,
  TraverseError,
  type TraverseComputeInput,
  type TraverseLegInput,
  type TraverseRun,
} from "../traverse-types";
import { createTestDb, destroyTestDb } from "./db-helpers";
import { ADMIN_ID } from "./permissions-helpers";
import { seedSquare, squareDefinition } from "./traverse-runs-helpers";

// Irregular hexagon, clockwise walk, known truth.
const TRUTH = [
  { code: "P1", easting: 500000, northing: 1000000 },
  { code: "P2", easting: 500012, northing: 1000085 },
  { code: "P3", easting: 500078, northing: 1000118 },
  { code: "P4", easting: 500132, northing: 1000064 },
  { code: "P5", easting: 500118, northing: 999982 },
  { code: "P6", easting: 500052, northing: 999958 },
];

function azimuthDeg(
  from: { easting: number; northing: number },
  to: { easting: number; northing: number },
): number {
  const deg =
    (Math.atan2(to.easting - from.easting, to.northing - from.northing) *
      180) /
    Math.PI;
  return ((deg % 360) + 360) % 360;
}

/** Exact closed-loop observations derived from the truth. */
function exactLegs(): TraverseLegInput[] {
  return TRUTH.map((station, i) => {
    const prev = TRUTH[(i + TRUTH.length - 1) % TRUTH.length];
    const next = TRUTH[(i + 1) % TRUTH.length];
    const angleDeg =
      ((azimuthDeg(station, prev) - azimuthDeg(station, next)) % 360 + 360) %
      360;
    return {
      fromCode: station.code,
      toCode: next.code,
      angleDeg,
      horizontalDistance: Math.hypot(
        next.easting - station.easting,
        next.northing - station.northing,
      ),
    };
  });
}

function closedInput(legs: TraverseLegInput[]): TraverseComputeInput {
  return {
    type: "closed",
    start: { easting: TRUTH[0].easting, northing: TRUTH[0].northing },
    startAzimuthDeg: azimuthDeg(TRUTH[0], TRUTH[1]),
    closingPoint: { easting: TRUTH[0].easting, northing: TRUTH[0].northing },
    legs,
  };
}

describe("least-squares traverse — known-truth network", () => {
  it("recovers the truth exactly from exact observations", () => {
    const output = computeTraverseLeastSquares(
      closedInput(exactLegs()),
      DEFAULT_TRAVERSE_LSQ_SIGMAS,
    );
    const stats = output.leastSquares;
    expect(stats).toBeDefined();
    if (stats === undefined) return;
    // 6 angles + 6 distances + 1 azimuth; 5 free stations.
    expect(stats.observationCount).toBe(13);
    expect(stats.unknownCount).toBe(10);
    expect(stats.degreesOfFreedom).toBe(3);
    expect(stats.chiSquare).toBeLessThan(1e-12);
    expect(stats.chiSquarePass).toBe(true);
    expect(stats.pValue).toBeCloseTo(1, 6);
    for (let i = 0; i < TRUTH.length; i++) {
      expect(output.adjustedCoordinates[i].easting).toBeCloseTo(
        TRUTH[i].easting,
        6,
      );
      expect(output.adjustedCoordinates[i].northing).toBeCloseTo(
        TRUTH[i].northing,
        6,
      );
    }
    expect(
      stats.residuals.every((r) => Math.abs(r.standardizedResidual) < 0.01),
    ).toBe(true);
    expect(stats.residuals.some((r) => r.outlier)).toBe(false);
  });

  it("adjusts sigma-scale noise back toward the truth and passes χ²", () => {
    const angleNoiseArcsec = [3, -2, 4, -3, 2, -4];
    const distanceNoiseMm = [2, -3, 1, -2, 3, -1];
    const legs = exactLegs().map((leg, i) => ({
      ...leg,
      angleDeg: leg.angleDeg + angleNoiseArcsec[i] / 3600,
      horizontalDistance: leg.horizontalDistance + distanceNoiseMm[i] / 1000,
    }));
    const output = computeTraverseLeastSquares(
      closedInput(legs),
      DEFAULT_TRAVERSE_LSQ_SIGMAS,
    );
    const stats = output.leastSquares;
    if (stats === undefined) throw new Error("stats missing");
    expect(stats.chiSquarePass).toBe(true);
    expect(stats.chiSquare).toBeLessThanOrEqual(stats.chiSquareCritical95);
    expect(stats.sigma0Hat).toBeGreaterThan(0);
    // Adjusted stations land within a centimetre of the truth —
    // the noise was millimetric, so anything larger is a blunder
    // in the engine, not the observations.
    for (let i = 0; i < TRUTH.length; i++) {
      const error = Math.hypot(
        output.adjustedCoordinates[i].easting - TRUTH[i].easting,
        output.adjustedCoordinates[i].northing - TRUTH[i].northing,
      );
      expect(error).toBeLessThan(0.01);
    }
    // Residuals are at the noise scale, none flagged.
    expect(stats.residuals.some((r) => r.outlier)).toBe(false);
  });

  it("closes exactly on the fixed start/closing station", () => {
    const legs = exactLegs().map((leg, i) =>
      i === 2
        ? { ...leg, horizontalDistance: leg.horizontalDistance + 0.02 }
        : leg,
    );
    const output = computeTraverseLeastSquares(
      closedInput(legs),
      DEFAULT_TRAVERSE_LSQ_SIGMAS,
    );
    const last = output.adjustedCoordinates[output.adjustedCoordinates.length - 1];
    expect(last.easting).toBe(TRUTH[0].easting);
    expect(last.northing).toBe(TRUTH[0].northing);
    // The closing correction is exactly the negative misclosure.
    const closingCorrection =
      output.corrections[output.corrections.length - 1];
    expect(closingCorrection.dE).toBeCloseTo(-output.linearMisclosureE, 9);
    expect(closingCorrection.dN).toBeCloseTo(-output.linearMisclosureN, 9);
  });

  it("flags a blundered distance as the dominant outlier and fails χ²", () => {
    const legs = exactLegs().map((leg, i) =>
      i === 3
        ? { ...leg, horizontalDistance: leg.horizontalDistance + 0.08 }
        : leg,
    );
    const output = computeTraverseLeastSquares(
      closedInput(legs),
      DEFAULT_TRAVERSE_LSQ_SIGMAS,
    );
    const stats = output.leastSquares;
    if (stats === undefined) throw new Error("stats missing");
    expect(stats.chiSquarePass).toBe(false);
    expect(stats.pValue).toBeLessThan(0.05);
    const dominant = [...stats.residuals].sort(
      (a, b) => b.standardizedResidual - a.standardizedResidual,
    )[0];
    expect(dominant.kind).toBe("distance");
    expect(dominant.stationCode).toBe("P4");
    expect(dominant.toCode).toBe("P5");
    expect(dominant.outlier).toBe(true);
    expect(dominant.standardizedResidual).toBeGreaterThan(3);
  });

  it("adjusts a link traverse between fixed ends", () => {
    // P1 → P2 → P3 → P4, closing azimuth observed at P4 toward a
    // foresight due east, closing angle from the truth.
    const stations = TRUTH.slice(0, 4);
    const legs: TraverseLegInput[] = stations.slice(0, 3).map((station, i) => {
      const next = stations[i + 1];
      const prev = stations[i - 1] ?? { easting: station.easting - 50, northing: station.northing };
      const angleDeg =
        i === 0
          ? 90
          : ((azimuthDeg(station, prev) - azimuthDeg(station, next)) % 360 +
              360) %
            360;
      return {
        fromCode: station.code,
        toCode: next.code,
        angleDeg,
        horizontalDistance: Math.hypot(
          next.easting - station.easting,
          next.northing - station.northing,
        ),
      };
    });
    const closingAzimuthDeg = 90;
    const lastLegAzimuth = azimuthDeg(stations[2], stations[3]);
    const closingStationAngleDeg =
      ((lastLegAzimuth + 180 - closingAzimuthDeg) % 360 + 360) % 360;
    const output = computeTraverseLeastSquares(
      {
        type: "link",
        start: { easting: stations[0].easting, northing: stations[0].northing },
        startAzimuthDeg: azimuthDeg(stations[0], stations[1]),
        closingPoint: {
          easting: stations[3].easting,
          northing: stations[3].northing,
        },
        closingAzimuthDeg,
        closingStationAngleDeg,
        legs,
      },
      DEFAULT_TRAVERSE_LSQ_SIGMAS,
    );
    const stats = output.leastSquares;
    if (stats === undefined) throw new Error("stats missing");
    // 2 azimuths + 2 intermediate angles + 3 distances; 2 free stations.
    expect(stats.observationCount).toBe(7);
    expect(stats.degreesOfFreedom).toBe(3);
    expect(stats.chiSquare).toBeLessThan(1e-12);
    for (let i = 0; i < stations.length; i++) {
      expect(output.adjustedCoordinates[i].easting).toBeCloseTo(
        stations[i].easting,
        6,
      );
      expect(output.adjustedCoordinates[i].northing).toBeCloseTo(
        stations[i].northing,
        6,
      );
    }
  });

  it("weights by sigma: a loose angle sigma lets distances fit tighter", () => {
    const legs = exactLegs().map((leg, i) =>
      i === 1 ? { ...leg, angleDeg: leg.angleDeg + 30 / 3600 } : leg,
    );
    const tight = computeTraverseLeastSquares(closedInput(legs), {
      angleArcsec: 2,
      distanceMm: 2,
      distancePpm: 2,
    });
    const loose = computeTraverseLeastSquares(closedInput(legs), {
      angleArcsec: 60,
      distanceMm: 2,
      distancePpm: 2,
    });
    const distanceResidualSum = (out: typeof tight) =>
      (out.leastSquares?.residuals ?? [])
        .filter((r) => r.kind === "distance")
        .reduce((sum, r) => sum + Math.abs(r.residual), 0);
    expect(distanceResidualSum(loose)).toBeLessThan(
      distanceResidualSum(tight),
    );
  });

  it("refuses non-positive sigmas and over-cap traverses by name", () => {
    expect(() =>
      computeTraverseLeastSquares(closedInput(exactLegs()), {
        angleArcsec: 0,
        distanceMm: 2,
        distancePpm: 2,
      }),
    ).toThrow(TraverseError);
    expect(() =>
      computeTraverseLeastSquares(closedInput(exactLegs()), {
        angleArcsec: 5,
        distanceMm: 0,
        distancePpm: 0,
      }),
    ).toThrow(/distance sigma must be positive/);
    const manyLegs: TraverseLegInput[] = Array.from({ length: 251 }, (_, i) => ({
      fromCode: `S${i}`,
      toCode: `S${i + 1}`,
      angleDeg: 90,
      horizontalDistance: 10,
    }));
    expect(() =>
      computeTraverseLeastSquares(
        { ...closedInput(manyLegs) },
        DEFAULT_TRAVERSE_LSQ_SIGMAS,
      ),
    ).toThrow(/at most 250 legs/);
  });
});

describe("χ² distribution", () => {
  it("matches published 95% critical values", () => {
    expect(chiSquareQuantile(0.95, 1)).toBeCloseTo(3.8415, 3);
    expect(chiSquareQuantile(0.95, 2)).toBeCloseTo(5.9915, 3);
    expect(chiSquareQuantile(0.95, 3)).toBeCloseTo(7.8147, 3);
    expect(chiSquareQuantile(0.95, 10)).toBeCloseTo(18.307, 3);
    expect(chiSquareCdf(7.8147, 3)).toBeCloseTo(0.95, 3);
    expect(chiSquareCdf(0, 3)).toBe(0);
  });
});

describe("data layer + stored run (batch7)", () => {
  let db: SurvemDb;
  beforeEach(() => {
    db = createTestDb();
  });
  afterEach(async () => {
    await destroyTestDb(db);
  });

  it("computes and saves a least-squares run with its statistics", async () => {
    const { project, dataset } = await seedSquare(db);
    const result = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition({ adjustmentMethod: "least-squares" }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.adjustmentMethod).toBe("least-squares");
    expect(result.value.leastSquares?.sigmas).toEqual(
      DEFAULT_TRAVERSE_LSQ_SIGMAS,
    );
    expect(result.value.leastSquares?.degreesOfFreedom).toBe(3);
    const saved = await saveTraverseRun(
      project.id,
      dataset.id,
      { run: result.value, name: "TR-LSQ" },
      db,
      ADMIN_ID,
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const stored = await db.traverses.get(saved.value.id);
    expect(stored?.adjustmentMethod).toBe("least-squares");
    expect(stored?.leastSquares?.chiSquarePass).toBe(true);
  });

  it("keeps compass the default and carries no statistics", async () => {
    const { project, dataset } = await seedSquare(db);
    const result = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition(),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.adjustmentMethod).toBe("compass");
    expect(result.value.leastSquares).toBeUndefined();
  });
});

describe("sync payload + declared 0016 hold (batch7)", () => {
  function lsqRun(): TraverseRun {
    const output = computeTraverseLeastSquares(
      closedInput(exactLegs()),
      DEFAULT_TRAVERSE_LSQ_SIGMAS,
    );
    return {
      id: "11111111-1111-4111-8111-111111111111",
      datasetId: "22222222-2222-4222-8222-222222222222",
      name: "TR-LSQ",
      type: "closed",
      startPointCode: "P1",
      startAzimuth: azimuthDeg(TRUTH[0], TRUTH[1]),
      closingPointCode: "P1",
      legs: exactLegs(),
      angularMisclosure: output.angularMisclosure,
      linearMisclosureE: output.linearMisclosureE,
      linearMisclosureN: output.linearMisclosureN,
      linearMisclosure: output.linearMisclosure,
      relativePrecision: output.relativePrecision,
      exceedsTolerance: output.exceedsTolerance,
      corrections: output.corrections,
      adjustedCoordinates: output.adjustedCoordinates,
      unadjustedCoordinates: output.unadjustedCoordinates,
      status: "computed",
      createdBy: "33333333-3333-4333-8333-333333333333",
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
      datasetVersion: 1,
      crs: "EPSG:32636",
      units: { distance: "metres", angle: "degrees" },
      adjustmentMethod: "least-squares",
      leastSquares: output.leastSquares,
      computedAt: 1700000000000,
    };
  }

  it("round-trips method + statistics through the cloud row", () => {
    const run = lsqRun();
    const row = traverseRunToCloud(run);
    expect(row.adjustment_method).toBe("least-squares");
    expect(row.lsq_stats).toEqual(run.leastSquares);
    const back = traverseRunFromCloud(row);
    expect(back.adjustmentMethod).toBe("least-squares");
    expect(back.leastSquares).toEqual(run.leastSquares);
  });

  it("omits lsq_stats for compass runs (pre-0016 payload unchanged)", () => {
    const run = { ...lsqRun(), adjustmentMethod: "compass" as const };
    delete run.leastSquares;
    const row = traverseRunToCloud(run);
    expect(row.adjustment_method).toBe("compass");
    expect("lsq_stats" in row).toBe(false);
    expect(traverseRunFromCloud(row).leastSquares).toBeUndefined();
  });

  it("holds least-squares runs by name while 0016 is pending", () => {
    expect(
      traverseLsqDependentLabel("traverses", {
        adjustmentMethod: "least-squares",
      }),
    ).toBe("least-squares traverse run");
    expect(
      traverseLsqDependentLabel("traverses", { adjustmentMethod: "compass" }),
    ).toBeNull();
    expect(traverseLsqHoldReason("least-squares traverse run")).toContain(
      "migration 0016",
    );

    const held: Array<{ entity: SyncEntity; reason: string }> = [];
    const local = {
      traverses: new Map<string, LocalSyncRecord>([
        ["run-lsq", { adjustmentMethod: "least-squares" } as LocalSyncRecord],
        ["run-compass", { adjustmentMethod: "compass" } as LocalSyncRecord],
      ]),
    } as unknown as Record<SyncEntity, Map<string, LocalSyncRecord>>;
    const batch = applyMissingTableHolds(
      {
        entity: "traverses",
        operation: "upsert",
        items: [
          { recordId: "run-lsq", outboxIds: ["o1"] },
          { recordId: "run-compass", outboxIds: ["o2"] },
        ],
      },
      { traverseLsqMissing: true } as CloudProjectSnapshot,
      local,
      (entity, _item, reason) => held.push({ entity, reason }),
    );
    expect(held).toHaveLength(1);
    expect(held[0].entity).toBe("traverses");
    expect(held[0].reason).toContain("migration 0016");
    expect(batch?.items.map((item) => item.recordId)).toEqual(["run-compass"]);
  });
});
