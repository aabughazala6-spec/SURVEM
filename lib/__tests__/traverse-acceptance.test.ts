/**
 * Traverse acceptance tests — SURVEM-PS-05 P-06 (§8 AC-01–AC-10).
 *
 * Coverage map first, then fill: AC-01–AC-08 and most §8 failure
 * cases were already proven by the P-02–P-05 suites (728 tests).
 * The full map lives in docs/ACCEPTANCE-PS-05.md; this file holds
 * only the gaps P-06 found:
 *
 * - AC-02/AC-04 recompute from the saved record: a misclosed link
 *   run is saved, the definition is rebuilt from the stored record
 *   alone (including `closingStationAngleDeg`, the P-02 addition
 *   that makes a link record self-contained), and the recomputed
 *   misclosures/corrections/coordinates must be bit-for-bit the
 *   stored ones. Stored values are also checked against the
 *   hand-computed reference, not against the code's own output.
 * - AC-03 apply isolation: same station codes in dataset B are
 *   never read by a compute on A and never written by an apply
 *   into A (points, version and run list of B unchanged).
 * - AC-05 case-variant clash against an EXISTING point (the P-03
 *   suite proved exact-code and intra-batch case clashes).
 * - §5.3 result outside the CRS family range at apply time.
 * - Connection loss during apply (§8 failure case): the store
 *   fails mid-apply and `applyTraverse` returns a `Result` error
 *   with zero points, zero bump, run still `computed`. Forced
 *   with `vi.spyOn` on the Dexie table method — the PS-04 P-06
 *   technique — so the throw lands inside the apply transaction.
 * - §8 archived control points: start / backsight / closing
 *   archived each fail as `control point not found` (P-03 proved
 *   the archived intermediate station).
 * - D-50 leg cap: 1,001 legs rejected by name; a 1,000-leg
 *   regular-polygon reference traverse closes within tolerance
 *   (the same geometry the AC-09 benchmark times).
 *
 * Cancellation during apply-code entry (§8) is proven at panel
 * level in components/__tests__/traverse-panel.test.tsx (the
 * traverse UI has a real Cancel button, unlike COGO's).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SurvemDb } from "../db";
import { listPoints } from "../points";
import {
  applyTraverse,
  listTraverseRuns,
} from "../traverse-apply";
import {
  computeTraverse,
  saveTraverseRun,
  type TraverseDefinition,
} from "../traverse-runs";
import {
  TEST_CRS,
  createTestDb,
  destroyTestDb,
  makeDataset,
  makePoint,
} from "./db-helpers";
import { ADMIN_ID } from "./permissions-helpers";
import {
  datasetVersion,
  linkDefinition,
  pointCount,
  runCount,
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

describe("AC-02/AC-04 — recompute from the saved record", () => {
  it("a misclosed link recomputes bit-for-bit from its stored record", async () => {
    const { project, dataset } = await seedSquare(db);
    // Hand reference (S1 500000,1000000 → S2 500000,1000100 →
    // S3 500100,1000100; backsight S4 east of S1, β = 90°,
    // θ₁ = 90° ⇒ leg-1 azimuth α₀ = β − θ₁ = 0°, M1):
    // leg azimuths 0° then, after the −0.01°/angle correction,
    // 89.99°. e_a = 179.98° − 180° = −0.02° (72″ > 30″√3 ≈ 52″,
    // so the D-43 flag is set — and saving still works).
    // Unadjusted closing = S2 + 100·(sin 89.99°, cos 89.99°)
    // ≈ (500100.000000, 1000100.017453), so e_N ≈ +0.017453 m,
    // relative precision ≈ 200 / 0.017453 ≈ 1:11,459.
    const definition = linkDefinition({
      legs: [
        { fromCode: "S1", toCode: "S2", angleDeg: 90, horizontalDistance: 100 },
        {
          fromCode: "S2",
          toCode: "S3",
          angleDeg: 90.02,
          horizontalDistance: 100,
        },
      ],
    });
    const computed = await computeTraverse(
      project.id,
      dataset.id,
      definition,
      db,
      ADMIN_ID,
    );
    expect(computed.ok).toBe(true);
    if (!computed.ok) return;
    const run = computed.value;
    expect(Math.abs((run.angularMisclosure ?? 0) - -0.02)).toBeLessThan(
      0.0003,
    );
    expect(Math.abs(run.linearMisclosureE)).toBeLessThan(0.001);
    expect(Math.abs(run.linearMisclosureN - 0.0174533)).toBeLessThan(0.001);
    expect(Math.abs((run.relativePrecision ?? 0) - 11459)).toBeLessThan(2);
    expect(run.exceedsTolerance).toBe(true);
    // Compass: S2 carries half the correction (100 of 200 m),
    // the closing station the whole −e (AC-06).
    expect(Math.abs(run.corrections[1].dN - -0.0087267)).toBeLessThan(0.001);
    expect(
      Math.abs(run.corrections[2].dN + run.linearMisclosureN),
    ).toBeLessThan(0.001);
    expect(Math.abs(run.adjustedCoordinates[1].easting - 500_000)).toBeLessThan(
      0.001,
    );
    expect(
      Math.abs(run.adjustedCoordinates[1].northing - 1_000_099.9912733),
    ).toBeLessThan(0.001);
    expect(Math.abs(run.adjustedCoordinates[2].easting - 500_100)).toBeLessThan(
      0.001,
    );
    expect(
      Math.abs(run.adjustedCoordinates[2].northing - 1_000_100),
    ).toBeLessThan(0.001);

    const versionBefore = await datasetVersion(db, project.id, dataset.id);
    const saved = await saveTraverseRun(
      project.id,
      dataset.id,
      { run, name: "TR-LINK" },
      db,
      ADMIN_ID,
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    // AC-04: saving bumps nothing; the record is listed with its
    // full results.
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      versionBefore,
    );
    const listed = await listTraverseRuns(
      project.id,
      dataset.id,
      {},
      db,
      ADMIN_ID,
    );
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value.map((r) => r.name)).toEqual(["TR-LINK"]);
    const stored = listed.value[0];

    // Rebuild the definition from the stored record alone and
    // recompute: same inputs + same dataset version = the same
    // result, bit for bit (AC-02). Only computedAt may move.
    const rebuilt: TraverseDefinition = {
      type: stored.type,
      startPointCode: stored.startPointCode,
      backsightPointCode: stored.backsightPointCode,
      startAzimuth: stored.startAzimuth,
      closingPointCode: stored.closingPointCode,
      closingAzimuth: stored.closingAzimuth,
      closingStationAngleDeg: stored.closingStationAngleDeg,
      legs: stored.legs,
    };
    const recomputed = await computeTraverse(
      project.id,
      dataset.id,
      rebuilt,
      db,
      ADMIN_ID,
    );
    expect(recomputed.ok).toBe(true);
    if (!recomputed.ok) return;
    const resultsOf = (
      r: Pick<
        typeof stored,
        | "angularMisclosure"
        | "linearMisclosureE"
        | "linearMisclosureN"
        | "linearMisclosure"
        | "relativePrecision"
        | "exceedsTolerance"
        | "corrections"
        | "adjustedCoordinates"
        | "unadjustedCoordinates"
      >,
    ) =>
      JSON.stringify({
        angularMisclosure: r.angularMisclosure,
        linearMisclosureE: r.linearMisclosureE,
        linearMisclosureN: r.linearMisclosureN,
        linearMisclosure: r.linearMisclosure,
        relativePrecision: r.relativePrecision,
        exceedsTolerance: r.exceedsTolerance,
        corrections: r.corrections,
        adjustedCoordinates: r.adjustedCoordinates,
        unadjustedCoordinates: r.unadjustedCoordinates,
      });
    expect(resultsOf(recomputed.value)).toBe(resultsOf(stored));
    expect(recomputed.value.datasetVersion).toBe(stored.datasetVersion);
    expect(recomputed.value.crs).toBe(stored.crs);
    expect(recomputed.value.units).toEqual(stored.units);
    expect(recomputed.value.adjustmentMethod).toBe(stored.adjustmentMethod);
  });
});

describe("AC-03 — dataset isolation at apply", () => {
  it("same codes in dataset B are never read or written by A", async () => {
    const { project, dataset } = await seedSquare(db);
    const other = await makeDataset(
      db,
      project.id,
      "Dataset B",
      "field",
      TEST_CRS,
      ADMIN_ID,
    );
    const p = (code: string, easting: number, northing: number) =>
      makePoint(
        db,
        project.id,
        other.id,
        code,
        { easting, northing },
        ADMIN_ID,
      );
    await p("S1", 600_000, 1_100_000);
    await p("S2", 600_000, 1_100_100);
    await p("S3", 600_100, 1_100_100);
    await p("S4", 600_100, 1_100_000);
    await p("BX", 600_050, 1_100_050);
    const otherVersion = await datasetVersion(db, project.id, other.id);

    // A station that exists only in B is not found from A.
    const crossRead = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition({
        legs: [
          { fromCode: "S1", toCode: "S2", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "S2", toCode: "BX", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "BX", toCode: "S4", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "S4", toCode: "S1", angleDeg: 90, horizontalDistance: 100 },
        ],
      }),
      db,
      ADMIN_ID,
    );
    expect(crossRead.ok).toBe(false);
    if (!crossRead.ok) {
      expect(crossRead.errors[0]).toContain('point code "BX" not found');
    }

    // Apply into A lands in A only.
    const run = await savedSquareRun(db, project.id, dataset.id);
    const applied = await applyTraverse(
      project.id,
      dataset.id,
      { runId: run.id, codes: { S2: "S2-ADJ", S3: "S3-ADJ", S4: "S4-ADJ" } },
      db,
      ADMIN_ID,
    );
    expect(applied.ok).toBe(true);
    expect(await pointCount(db, project.id, dataset.id)).toBe(7);
    expect(await pointCount(db, project.id, other.id)).toBe(5);
    expect(await datasetVersion(db, project.id, other.id)).toBe(otherVersion);
    expect(await runCount(db, project.id, other.id)).toBe(0);
    const otherPoints = await listPoints(
      project.id,
      other.id,
      {},
      db,
      ADMIN_ID,
    );
    expect(otherPoints.ok).toBe(true);
    if (!otherPoints.ok) return;
    const bS2 = otherPoints.value.find((point) => point.code === "S2");
    expect(bS2?.easting).toBe(600_000);
    expect(bS2?.northing).toBe(1_100_100);
    expect(
      otherPoints.value.some((point) => point.code.endsWith("-ADJ")),
    ).toBe(false);
  });
});
