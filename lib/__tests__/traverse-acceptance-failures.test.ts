/**
 * Traverse acceptance tests (failure cases) — SURVEM-PS-05 P-06.
 *
 * Split from traverse-acceptance.test.ts by the 500-line rule.
 * Holds the §8/§5.3 failure-case gaps P-06 found: AC-05
 * case-variant clash against an existing point, result outside
 * the CRS family range at apply, connection loss during apply,
 * archived control points, and the D-50 leg cap with the
 * 1,000-leg regular-polygon reference. The coverage map lives
 * in docs/ACCEPTANCE-PS-05.md.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SurvemDb } from "../db";
import { archivePoint, unarchivePoint } from "../points-status";
import { computeTraverse as computePure } from "../traverse";
import {
  applyTraverse,
  getTraverseRun,
} from "../traverse-apply";
import {
  computeTraverse,
  saveTraverseRun,
  type TraverseDefinition,
} from "../traverse-runs";
import { TraverseError, type TraverseLegInput } from "../traverse-types";
import {
  createTestDb,
  destroyTestDb,
} from "./db-helpers";
import { ADMIN_ID } from "./permissions-helpers";
import {
  datasetVersion,
  linkDefinition,
  pointCount,
  pointId,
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

describe("AC-05 / §5.3 — apply rejections write nothing", () => {
  it("a case-variant of an existing code is rejected, no overwrite", async () => {
    const { project, dataset } = await seedSquare(db);
    const before = await datasetVersion(db, project.id, dataset.id);
    const run = await savedSquareRun(db, project.id, dataset.id);
    const applied = await applyTraverse(
      project.id,
      dataset.id,
      { runId: run.id, codes: { S2: "S2-ADJ", S3: "s3", S4: "S4-ADJ" } },
      db,
      ADMIN_ID,
    );
    expect(applied.ok).toBe(false);
    if (!applied.ok) {
      expect(applied.errors[0]).toContain(
        'code "s3" already exists in this Dataset',
      );
    }
    expect(await pointCount(db, project.id, dataset.id)).toBe(4);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
  });

  it("an adjusted coordinate outside the CRS family range is rejected", async () => {
    const { project, dataset } = await seedSquare(db);
    // Link east from S1 with a typed azimuth, then back west:
    // unadjusted S2 lands at easting 500000 + 600000 = 1,100,000,
    // outside the egypt-1907 easting range 0..1,000,000 (§5.3),
    // and because the walk returns to (nearly) the known closing
    // easting, the compass correction at S2 is ~0 — the adjusted
    // S2 stays outside. The station points themselves exist in
    // range; only the result is out.
    const computed = await computeTraverse(
      project.id,
      dataset.id,
      {
        type: "link",
        startPointCode: "S1",
        startAzimuth: 90,
        closingPointCode: "S3",
        legs: [
          {
            fromCode: "S1",
            toCode: "S2",
            angleDeg: 90,
            horizontalDistance: 600_000,
          },
          {
            fromCode: "S2",
            toCode: "S3",
            angleDeg: 359.9,
            horizontalDistance: 599_900,
          },
        ],
      },
      db,
      ADMIN_ID,
    );
    expect(computed.ok).toBe(true);
    if (!computed.ok) return;
    const saved = await saveTraverseRun(
      project.id,
      dataset.id,
      { run: computed.value, name: "TR-FAR" },
      db,
      ADMIN_ID,
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const before = await datasetVersion(db, project.id, dataset.id);
    const applied = await applyTraverse(
      project.id,
      dataset.id,
      { runId: saved.value.id, codes: { S2: "S2-ADJ" } },
      db,
      ADMIN_ID,
    );
    expect(applied.ok).toBe(false);
    if (!applied.ok) {
      expect(applied.errors[0]).toContain(
        "is outside the egypt-1907 range 0..1000000",
      );
    }
    expect(await pointCount(db, project.id, dataset.id)).toBe(4);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
    const fetched = await getTraverseRun(
      project.id,
      dataset.id,
      saved.value.id,
      db,
      ADMIN_ID,
    );
    expect(fetched.ok).toBe(true);
    if (!fetched.ok) return;
    expect(fetched.value.status).toBe("computed");
  });

  it("connection loss during apply: a Result error, zero points, zero bump (§8)", async () => {
    const { project, dataset } = await seedSquare(db);
    const before = await datasetVersion(db, project.id, dataset.id);
    const run = await savedSquareRun(db, project.id, dataset.id);
    const addSpy = vi
      .spyOn(db.points, "add")
      .mockRejectedValueOnce(new Error("simulated connection loss"));
    try {
      const applied = await applyTraverse(
        project.id,
        dataset.id,
        { runId: run.id, codes: { S2: "S2-ADJ", S3: "S3-ADJ", S4: "S4-ADJ" } },
        db,
        ADMIN_ID,
      );
      expect(addSpy).toHaveBeenCalled();
      expect(applied.ok).toBe(false);
      if (applied.ok) return;
      expect(applied.errors).toHaveLength(1);
      expect(applied.errors[0]).toContain("could not complete applyTraverse");
      expect(applied.errors[0]).toContain("simulated connection loss");
      expect(applied.errors[0]).toContain("nothing was changed");
    } finally {
      addSpy.mockRestore();
    }
    expect(await pointCount(db, project.id, dataset.id)).toBe(4);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(before);
    const fetched = await getTraverseRun(
      project.id,
      dataset.id,
      run.id,
      db,
      ADMIN_ID,
    );
    expect(fetched.ok).toBe(true);
    if (!fetched.ok) return;
    expect(fetched.value.status).toBe("computed");
  });
});

describe("§8 — archived control points", () => {
  it("archived start, backsight and closing each fail as control point not found", async () => {
    const { project, dataset } = await seedSquare(db);
    const cases: { code: string; definition: TraverseDefinition }[] = [
      // Backsight S4 archived (square definition).
      { code: "S4", definition: squareDefinition() },
      // Start S1 archived (typed azimuth, so S1 is start+closing).
      {
        code: "S1",
        definition: squareDefinition({
          backsightPointCode: undefined,
          startAzimuth: 0,
        }),
      },
      // Closing S3 archived (link definition).
      { code: "S3", definition: linkDefinition() },
    ];
    for (const { code, definition } of cases) {
      const id = await pointId(db, project.id, dataset.id, code);
      const archived = await archivePoint(
        project.id,
        dataset.id,
        id,
        db,
        ADMIN_ID,
      );
      expect(archived.ok).toBe(true);
      const result = await computeTraverse(
        project.id,
        dataset.id,
        definition,
        db,
        ADMIN_ID,
      );
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.errors[0]).toBe("control point not found");
      }
      const restored = await unarchivePoint(
        project.id,
        dataset.id,
        id,
        db,
        ADMIN_ID,
      );
      expect(restored.ok).toBe(true);
    }
  });
});

describe("D-50 — leg cap and the 1,000-leg reference", () => {
  /** Regular n-gon: interior angle (n−2)·180/n, 10 m legs. */
  function regularPolygon(n: number): TraverseLegInput[] {
    const angleDeg = ((n - 2) * 180) / n;
    return Array.from({ length: n }, (_, i) => ({
      fromCode: `T${i}`,
      toCode: `T${(i + 1) % n}`,
      angleDeg,
      horizontalDistance: 10,
    }));
  }

  it("1,000 legs close within tolerance; 1,001 are rejected by name", () => {
    const start = { easting: 500_000, northing: 1_000_000 };
    const result = computePure({
      type: "closed",
      start,
      startAzimuthDeg: 0,
      closingPoint: start,
      legs: regularPolygon(1000),
    });
    // A regular polygon closes exactly: azimuths step by 360/n
    // and the leg vectors sum to zero. Any residue is fp noise,
    // far below the 1 mm / 0.0003° bar (§5.4).
    expect(Math.abs(result.angularMisclosure ?? 0)).toBeLessThan(0.0003);
    expect(result.linearMisclosure).toBeLessThan(0.001);
    const closing =
      result.adjustedCoordinates[result.adjustedCoordinates.length - 1];
    expect(Math.abs(closing.easting - start.easting)).toBeLessThan(0.001);
    expect(Math.abs(closing.northing - start.northing)).toBeLessThan(0.001);
    expect(result.corrections).toHaveLength(1001);

    expect(() =>
      computePure({
        type: "closed",
        start,
        startAzimuthDeg: 0,
        closingPoint: start,
        legs: regularPolygon(1001),
      }),
    ).toThrowError(TraverseError);
    expect(() =>
      computePure({
        type: "closed",
        start,
        startAzimuthDeg: 0,
        closingPoint: start,
        legs: regularPolygon(1001),
      }),
    ).toThrowError("traverse has more than 1000 legs");
  });
});
