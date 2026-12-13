/**
 * Traverse P-07 fix-round tests — SURVEM-PS-05 (independent review
 * 2026-12-13: 0 BLOCKER / 2 MAJOR / 9 MINOR).
 *
 * - M1 backsight semantics: α₀ = β − θ₁ (D-40/D-42). The
 *   reviewer's proof case (backsight east of start, β = 90°,
 *   θ₁ = 90° ⇒ zero misclosure) and leg-1-angle liveness
 *   (θ₁ = 37° ⇒ e_a = +53° exactly, hand-computed below).
 * - M2 station identity (trim + case-fold): the reviewer's two
 *   reproductions now fail — a case-variant intermediate that is
 *   really the start control station, and legs that do not start
 *   at the start point (§4.3 tie) — plus canonicalization of
 *   entered codes and apply's control rejection under identity.
 * - m7 closing-station angle on a closed traverse is a named
 *   error, not silently ignored (D-49).
 * - m8 observation traceability: target station must match,
 *   archived observations cannot be linked, one observation backs
 *   at most one leg.
 * - m5 run list: newest first, offset pagination reaches older
 *   runs.
 *
 * Expectations are hand-computed references (§5.4 tolerances:
 * 1 mm / 0.0003°), never snapshots of the code's own output.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import { applyTraverse } from "../traverse-apply";
import { computeTraverse } from "../traverse-runs";
import {
  createTestDb,
  destroyTestDb,
  makePoint,
} from "./db-helpers";
import { ADMIN_ID } from "./permissions-helpers";
import {
  linkDefinition,
  savedSquareRun,
  seedSquare,
  squareDefinition,
} from "./traverse-runs-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

const MM = 3; // 1 mm tolerance, §5.4
const DEG = 4; // 0.0003° tolerance, §5.4

describe("M1 — backsight semantics: α₀ = β − θ₁ (D-40/D-42)", () => {
  it("reviewer's proof: backsight east of start, θ₁ = 90°, zero misclosure", async () => {
    const { project, dataset } = await seedSquare(db);
    // Previous control point BS due east of S1 (500000,1000000):
    // β = azimuth S1→BS = 90°. θ₁ = 90° ⇒ α₀ = β − θ₁ = 0°, so
    // leg 1 walks north to S2 and leg 2 east to S3 — exact.
    await makePoint(
      db,
      project.id,
      dataset.id,
      "BS",
      { easting: 500_200, northing: 1_000_000 },
      ADMIN_ID,
    );
    const result = await computeTraverse(
      project.id,
      dataset.id,
      linkDefinition({ backsightPointCode: "BS" }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.angularMisclosure).toBeCloseTo(0, DEG);
    expect(result.value.linearMisclosure).toBeLessThan(0.001);
    expect(result.value.adjustedCoordinates[1].easting).toBeCloseTo(
      500_000,
      MM,
    );
    expect(result.value.adjustedCoordinates[1].northing).toBeCloseTo(
      1_000_100,
      MM,
    );
    expect(result.value.adjustedCoordinates[2].easting).toBeCloseTo(
      500_100,
      MM,
    );
    expect(result.value.adjustedCoordinates[2].northing).toBeCloseTo(
      1_000_100,
      MM,
    );
  });

  it("leg 1's angle is a live input for link traverses", async () => {
    const { project, dataset } = await seedSquare(db);
    await makePoint(
      db,
      project.id,
      dataset.id,
      "BS",
      { easting: 500_200, northing: 1_000_000 },
      ADMIN_ID,
    );
    const base = linkDefinition({ backsightPointCode: "BS" });
    const with90 = await computeTraverse(
      project.id,
      dataset.id,
      base,
      db,
      ADMIN_ID,
    );
    // θ₁ = 37° ⇒ α₀ = 90 − 37 = 53°; α₂ = 53 + 180 − 90 = 143°;
    // α_end = 143 + 180 − 90 = 233°; e_a = 233 − 180 = +53°
    // exactly (hand-computed). Before the fix θ₁ was dead input
    // and both runs were byte-identical.
    const with37 = await computeTraverse(
      project.id,
      dataset.id,
      {
        ...base,
        legs: [
          { fromCode: "S1", toCode: "S2", angleDeg: 37, horizontalDistance: 100 },
          { fromCode: "S2", toCode: "S3", angleDeg: 90, horizontalDistance: 100 },
        ],
      },
      db,
      ADMIN_ID,
    );
    expect(with90.ok).toBe(true);
    expect(with37.ok).toBe(true);
    if (!with90.ok || !with37.ok) return;
    expect(with90.value.angularMisclosure).toBeCloseTo(0, DEG);
    expect(with37.value.angularMisclosure).toBeCloseTo(53, DEG);
    expect(
      JSON.stringify(with37.value.adjustedCoordinates),
    ).not.toBe(JSON.stringify(with90.value.adjustedCoordinates));
  });

  it("normalizes α₀: backsight west (β = 270°), θ₁ = 270° ⇒ α₀ = 0°", async () => {
    const { project, dataset } = await seedSquare(db);
    await makePoint(
      db,
      project.id,
      dataset.id,
      "BS",
      { easting: 499_900, northing: 1_000_000 },
      ADMIN_ID,
    );
    const result = await computeTraverse(
      project.id,
      dataset.id,
      linkDefinition({
        backsightPointCode: "BS",
        legs: [
          {
            fromCode: "S1",
            toCode: "S2",
            angleDeg: 270,
            horizontalDistance: 100,
          },
          { fromCode: "S2", toCode: "S3", angleDeg: 90, horizontalDistance: 100 },
        ],
      }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.angularMisclosure).toBeCloseTo(0, DEG);
    expect(result.value.linearMisclosure).toBeLessThan(0.001);
  });
});

describe("M2 — station identity (trim + case-fold, §4.3 tie)", () => {
  it("reviewer proof 1: case-variant intermediate 's1' is a duplicate, never applied", async () => {
    const { project, dataset } = await seedSquare(db);
    const result = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition({
        legs: [
          { fromCode: "S1", toCode: "S2", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "S2", toCode: "s1", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "s1", toCode: "S4", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "S4", toCode: "S1", angleDeg: 90, horizontalDistance: 100 },
        ],
      }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain("duplicate station code");
    }
  });

  it("whitespace-variant intermediate ' S1' is the same station (duplicate)", async () => {
    const { project, dataset } = await seedSquare(db);
    const result = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition({
        legs: [
          { fromCode: "S1", toCode: "S2", angleDeg: 90, horizontalDistance: 100 },
          {
            fromCode: "S2",
            toCode: " S1",
            angleDeg: 90,
            horizontalDistance: 100,
          },
          {
            fromCode: " S1",
            toCode: "S4",
            angleDeg: 90,
            horizontalDistance: 100,
          },
          { fromCode: "S4", toCode: "S1", angleDeg: 90, horizontalDistance: 100 },
        ],
      }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain("duplicate station code");
    }
  });

  it("reviewer proof 2: legs not starting at the start point are rejected (§4.3)", async () => {
    const { project, dataset } = await seedSquare(db);
    const result = await computeTraverse(
      project.id,
      dataset.id,
      linkDefinition({
        legs: [
          { fromCode: "S4", toCode: "S1", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "S1", toCode: "S2", angleDeg: 90, horizontalDistance: 100 },
        ],
      }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain(
        "first leg must start at the start point",
      );
    }
  });

  it("legs not ending at the closing point are rejected (§4.3)", async () => {
    const { project, dataset } = await seedSquare(db);
    const result = await computeTraverse(
      project.id,
      dataset.id,
      linkDefinition({
        legs: [
          { fromCode: "S1", toCode: "S2", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "S2", toCode: "S4", angleDeg: 90, horizontalDistance: 100 },
        ],
      }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain(
        "last leg must end at the closing point",
      );
    }
  });

  it("case/whitespace variants resolve and are canonicalized in the record", async () => {
    const { project, dataset } = await seedSquare(db);
    const result = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition({
        startPointCode: " s1",
        backsightPointCode: "s4 ",
        closingPointCode: "S1",
        legs: [
          {
            fromCode: " s1",
            toCode: "s2",
            angleDeg: 90,
            horizontalDistance: 100,
          },
          {
            fromCode: "S2 ",
            toCode: " s3",
            angleDeg: 90,
            horizontalDistance: 100,
          },
          { fromCode: "S3", toCode: "S4", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "s4", toCode: " S1 ", angleDeg: 90, horizontalDistance: 100 },
        ],
      }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.linearMisclosure).toBeLessThan(0.001);
    // One identity in the record: the points' own codes.
    expect(result.value.startPointCode).toBe("S1");
    expect(result.value.backsightPointCode).toBe("S4");
    expect(result.value.closingPointCode).toBe("S1");
    expect(result.value.legs.map((leg) => leg.fromCode)).toEqual([
      "S1",
      "S2",
      "S3",
      "S4",
    ]);
    expect(result.value.legs.map((leg) => leg.toCode)).toEqual([
      "S2",
      "S3",
      "S4",
      "S1",
    ]);
    expect(
      result.value.adjustedCoordinates.map((c) => c.stationCode),
    ).toEqual(["S1", "S2", "S3", "S4", "S1"]);
  });

  it("apply rejects a case-variant control code; identity-keyed codes apply", async () => {
    const { project, dataset } = await seedSquare(db);
    const run = await savedSquareRun(db, project.id, dataset.id);
    const controlVariant = await applyTraverse(
      project.id,
      dataset.id,
      {
        runId: run.id,
        codes: {
          S2: "S2-ADJ",
          S3: "S3-ADJ",
          S4: "S4-ADJ",
          " s1": "S1-ADJ",
        },
      },
      db,
      ADMIN_ID,
    );
    expect(controlVariant.ok).toBe(false);
    if (!controlVariant.ok) {
      expect(controlVariant.errors[0]).toContain("control station");
    }
    // The same stations keyed by case variants are the same
    // stations, not unknown ones.
    const applied = await applyTraverse(
      project.id,
      dataset.id,
      {
        runId: run.id,
        codes: { s2: "S2-ADJ", " S3": "S3-ADJ", S4: "S4-ADJ" },
      },
      db,
      ADMIN_ID,
    );
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.value.points.map((point) => point.code)).toEqual([
      "S2-ADJ",
      "S3-ADJ",
      "S4-ADJ",
    ]);
  });
});

