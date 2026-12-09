/**
 * Traverse application-layer tests — SURVEM-PS-05 P-03 (§6.3, §8).
 *
 * computeTraverse on the closed square and the link traverse (§5.2).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { archiveDataset } from "../datasets";
import { archivePoint } from "../points-status";
import {
  ADMIN_ID,
  FIELD_ID,
  OUTSIDER_ID,
} from "./permissions-helpers";
import type { SurvemDb } from "../db";
import { createTestDb, destroyTestDb } from "./db-helpers";
import {
  datasetVersion,
  linkDefinition,
  pointCount,
  pointId,
  seedSquare,
  squareDefinition,
} from "./traverse-runs-helpers";
import {
  computeTraverse,
} from "../traverse-runs";


let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

const MM = 3; // 1 mm tolerance, §5.4
const DEG = 4; // 0.0003° tolerance, §5.4
describe("computeTraverse — closed square (§5.2, AC-01)", () => {
  it("computes the 100×100 square with zero misclosure", async () => {
    const { project, dataset } = await seedSquare(db);
    const version = await datasetVersion(db, project.id, dataset.id);
    const result = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition(),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const run = result.value;
    expect(run.type).toBe("closed");
    expect(run.status).toBe("computed");
    expect(run.datasetId).toBe(dataset.id);
    expect(run.datasetVersion).toBe(version);
    expect(run.crs).toBe("EPSG:22992");
    expect(run.adjustmentMethod).toBe("compass");
    expect(run.angularMisclosure).toBeCloseTo(0, DEG);
    expect(run.linearMisclosure).toBeLessThan(0.001);
    expect(run.relativePrecision).toBeNull();
    expect(run.exceedsTolerance).toBe(false);
    // Adjusted coordinates are the square corners.
    expect(run.adjustedCoordinates[1]).toEqual(
      expect.objectContaining({ stationCode: "S2", easting: 500_000 }),
    );
    expect(run.adjustedCoordinates[1].northing).toBeCloseTo(1_000_100, MM);
    expect(run.adjustedCoordinates[2].easting).toBeCloseTo(500_100, MM);
    expect(run.adjustedCoordinates[2].northing).toBeCloseTo(1_000_100, MM);
    expect(run.adjustedCoordinates[3].easting).toBeCloseTo(500_100, MM);
    expect(run.adjustedCoordinates[3].northing).toBeCloseTo(1_000_000, MM);
    // No points were written and the version did not move.
    expect(await pointCount(db, project.id, dataset.id)).toBe(4);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(version);
  });

  it("accepts a typed start azimuth instead of a backsight", async () => {
    const { project, dataset } = await seedSquare(db);
    const result = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition({ backsightPointCode: undefined, startAzimuth: 0 }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.angularMisclosure).toBeCloseTo(0, DEG);
    expect(result.value.startAzimuth).toBe(0);
  });

  it("rejects backsight and start azimuth together, and neither", async () => {
    const { project, dataset } = await seedSquare(db);
    const both = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition({ startAzimuth: 0 }),
      db,
      ADMIN_ID,
    );
    expect(both.ok).toBe(false);
    if (!both.ok) {
      expect(both.errors).toContain(
        "exactly one of backsight or start azimuth is required",
      );
    }
    const neither = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition({ backsightPointCode: undefined }),
      db,
      ADMIN_ID,
    );
    expect(neither.ok).toBe(false);
    if (!neither.ok) {
      expect(neither.errors).toContain(
        "exactly one of backsight or start azimuth is required",
      );
    }
  });

  it("rejects a missing start point and a missing closing point", async () => {
    const { project, dataset } = await seedSquare(db);
    const noStart = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition({ startPointCode: "SX" }),
      db,
      ADMIN_ID,
    );
    expect(noStart.ok).toBe(false);
    if (!noStart.ok) {
      expect(noStart.errors).toContain("control point not found");
    }
    const noClose = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition({ closingPointCode: "SX" }),
      db,
      ADMIN_ID,
    );
    expect(noClose.ok).toBe(false);
    if (!noClose.ok) {
      expect(noClose.errors).toContain("control point not found");
    }
  });

  it("rejects a closed traverse whose closing point is not the start", async () => {
    const { project, dataset } = await seedSquare(db);
    const result = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition({ closingPointCode: "S2" }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain(
        "closing point must be the start point in a closed traverse",
      );
    }
  });

  it("rejects a missing intermediate station (§4.3)", async () => {
    const { project, dataset } = await seedSquare(db);
    const result = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition({
        legs: [
          { fromCode: "S1", toCode: "S2", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "S2", toCode: "SX", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "SX", toCode: "S4", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "S4", toCode: "S1", angleDeg: 90, horizontalDistance: 100 },
        ],
      }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]).toContain('point code "SX" not found');
    }
  });

  it("rejects an archived intermediate station as not found", async () => {
    const { project, dataset } = await seedSquare(db);
    // S3 is a pure intermediate station (S2 is also the backsight, so
    // archiving S2 would fail earlier as "control point not found").
    const s3 = await pointId(db, project.id, dataset.id, "S3");
    const archived = await archivePoint(project.id, dataset.id, s3, db, ADMIN_ID);
    expect(archived.ok).toBe(true);
    const result = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition(),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]).toContain('point code "S3" not found');
    }
  });

  it("still computes in an archived dataset (reads are not frozen)", async () => {
    const { project, dataset } = await seedSquare(db);
    const archived = await archiveDataset(project.id, dataset.id, db, ADMIN_ID);
    expect(archived.ok).toBe(true);
    const result = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition(),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
  });
});
describe("computeTraverse — link traverse (§5.2)", () => {
  it("computes a perfect link with zero misclosure", async () => {
    const { project, dataset } = await seedSquare(db);
    const result = await computeTraverse(
      project.id,
      dataset.id,
      linkDefinition(),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.angularMisclosure).toBeCloseTo(0, DEG);
    expect(result.value.linearMisclosure).toBeLessThan(0.001);
    expect(result.value.adjustedCoordinates[2].easting).toBeCloseTo(500_100, MM);
    expect(result.value.adjustedCoordinates[2].northing).toBeCloseTo(1_000_100, MM);
  });

  it("measures a misclosed link and flags the tolerance (D-43)", async () => {
    const { project, dataset } = await seedSquare(db);
    const result = await computeTraverse(
      project.id,
      dataset.id,
      linkDefinition({
        legs: [
          { fromCode: "S1", toCode: "S2", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "S2", toCode: "S3", angleDeg: 90.02, horizontalDistance: 100 },
        ],
      }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.angularMisclosure).toBeCloseTo(-0.02, DEG);
    expect(result.value.exceedsTolerance).toBe(true);
  });

  it("returns null angular misclosure without a closing azimuth", async () => {
    const { project, dataset } = await seedSquare(db);
    const result = await computeTraverse(
      project.id,
      dataset.id,
      linkDefinition({ closingAzimuth: undefined, closingStationAngleDeg: undefined }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.angularMisclosure).toBeNull();
    expect(result.value.linearMisclosure).toBeLessThan(0.001);
  });

  it("rejects a closing azimuth on a closed traverse", async () => {
    const { project, dataset } = await seedSquare(db);
    const result = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition({ closingAzimuth: 180 }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain(
        "closing azimuth is for link traverses only",
      );
    }
  });
});
