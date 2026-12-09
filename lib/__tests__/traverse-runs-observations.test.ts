/**
 * Traverse application-layer tests — SURVEM-PS-05 P-03 (§6.3, §8).
 *
 * computeTraverse with linked total-station observations (D-39) and
 * scope, CRS and role gates (D-30, AC-07).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeObservation } from "./db-helpers";
import {
  ADMIN_ID,
  FIELD_ID,
  OUTSIDER_ID,
  makeDatasetAs,
  seedCrsProject,
  seedProject,
} from "./permissions-helpers";
import type { SurvemDb } from "../db";
import { createTestDb, destroyTestDb } from "./db-helpers";
import {
  linkDefinition,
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
describe("computeTraverse — linked observations (D-39)", () => {
  it("accepts a leg whose values match its total-station observation", async () => {
    const { project, dataset } = await seedSquare(db);
    // Raw circle reading φ=270° → interior θ=90°; vAngle 0 → horizontal = slope.
    const observation = await makeObservation(
      db,
      project.id,
      dataset.id,
      "S2",
      { values: { hzAngle: 270, vAngle: 0, slopeDist: 100 } },
      ADMIN_ID,
    );
    const result = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition({
        legs: [
          {
            fromCode: "S1",
            toCode: "S2",
            angleDeg: 90,
            horizontalDistance: 100,
            observationId: observation.id,
          },
          { fromCode: "S2", toCode: "S3", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "S3", toCode: "S4", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "S4", toCode: "S1", angleDeg: 90, horizontalDistance: 100 },
        ],
      }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.angularMisclosure).toBeCloseTo(0, DEG);
  });

  it("rejects a leg whose angle does not match its observation", async () => {
    const { project, dataset } = await seedSquare(db);
    const observation = await makeObservation(
      db,
      project.id,
      dataset.id,
      "S2",
      { values: { hzAngle: 270, vAngle: 0, slopeDist: 100 } },
      ADMIN_ID,
    );
    const result = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition({
        legs: [
          {
            fromCode: "S1",
            toCode: "S2",
            angleDeg: 91,
            horizontalDistance: 100,
            observationId: observation.id,
          },
          { fromCode: "S2", toCode: "S3", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "S3", toCode: "S4", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "S4", toCode: "S1", angleDeg: 90, horizontalDistance: 100 },
        ],
      }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain("leg does not match its observation");
    }
  });

  it("rejects a leg linked to a missing or non-total-station observation", async () => {
    const { project, dataset } = await seedSquare(db);
    const missing = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition({
        legs: [
          {
            fromCode: "S1",
            toCode: "S2",
            angleDeg: 90,
            horizontalDistance: 100,
            observationId: "99999999-9999-4999-8999-999999999999",
          },
          { fromCode: "S2", toCode: "S3", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "S3", toCode: "S4", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "S4", toCode: "S1", angleDeg: 90, horizontalDistance: 100 },
        ],
      }),
      db,
      ADMIN_ID,
    );
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.errors).toContain("leg does not match its observation");
    }
    const gnss = await makeObservation(
      db,
      project.id,
      dataset.id,
      "S2",
      {
        method: "gnss",
        values: { satellites: 12, hdop: 0.8 },
      },
      ADMIN_ID,
    );
    const wrongMethod = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition({
        legs: [
          {
            fromCode: "S1",
            toCode: "S2",
            angleDeg: 90,
            horizontalDistance: 100,
            observationId: gnss.id,
          },
          { fromCode: "S2", toCode: "S3", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "S3", toCode: "S4", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "S4", toCode: "S1", angleDeg: 90, horizontalDistance: 100 },
        ],
      }),
      db,
      ADMIN_ID,
    );
    expect(wrongMethod.ok).toBe(false);
    if (!wrongMethod.ok) {
      expect(wrongMethod.errors).toContain(
        "leg does not match its observation",
      );
    }
  });

  it("rejects a leg linked to an observation from another dataset (AC-03)", async () => {
    const { project, dataset } = await seedSquare(db);
    const other = await seedCrsProject(db, "Other project");
    const foreign = await makeObservation(
      db,
      other.project.id,
      other.dataset.id,
      "S2",
      { values: { hzAngle: 270, vAngle: 0, slopeDist: 100 } },
      ADMIN_ID,
    );
    const result = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition({
        legs: [
          {
            fromCode: "S1",
            toCode: "S2",
            angleDeg: 90,
            horizontalDistance: 100,
            observationId: foreign.id,
          },
          { fromCode: "S2", toCode: "S3", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "S3", toCode: "S4", angleDeg: 90, horizontalDistance: 100 },
          { fromCode: "S4", toCode: "S1", angleDeg: 90, horizontalDistance: 100 },
        ],
      }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain("leg does not match its observation");
    }
  });
});
describe("computeTraverse — scope, CRS and roles", () => {
  it("rejects a geographic CRS and a dataset with no CRS", async () => {
    const { project } = await seedProject(db);
    const geographic = await makeDatasetAs(db, project.id, ADMIN_ID, "Geo", "field", {
      id: "EPSG:4326",
      name: "WGS 84",
      family: "wgs84-geographic",
    });
    const geo = await computeTraverse(
      project.id,
      geographic.id,
      squareDefinition(),
      db,
      ADMIN_ID,
    );
    expect(geo.ok).toBe(false);
    if (!geo.ok) {
      expect(geo.errors).toContain("traverse requires a projected CRS");
    }
    const { project: project2, dataset } = await seedProject(db, "No CRS project");
    const noCrs = await computeTraverse(
      project2.id,
      dataset.id,
      squareDefinition(),
      db,
      ADMIN_ID,
    );
    expect(noCrs.ok).toBe(false);
    if (!noCrs.ok) {
      expect(noCrs.errors).toContain("traverse requires a projected CRS");
    }
  });

  it("lets Field compute and hides the dataset from a non-member (AC-07)", async () => {
    const { project, dataset } = await seedSquare(db);
    const field = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition(),
      db,
      FIELD_ID,
    );
    expect(field.ok).toBe(true);
    const outsider = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition(),
      db,
      OUTSIDER_ID,
    );
    expect(outsider.ok).toBe(false);
    if (!outsider.ok) {
      expect(outsider.errors).toContain(
        `dataset ${dataset.id} not found in project ${project.id}`,
      );
    }
  });

  it("is deterministic: the same inputs give the same result (AC-02)", async () => {
    const { project, dataset } = await seedSquare(db);
    const first = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition(),
      db,
      ADMIN_ID,
    );
    const second = await computeTraverse(
      project.id,
      dataset.id,
      squareDefinition(),
      db,
      ADMIN_ID,
    );
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.value.angularMisclosure).toBe(second.value.angularMisclosure);
    expect(first.value.linearMisclosure).toBe(second.value.linearMisclosure);
    expect(first.value.corrections).toEqual(second.value.corrections);
    expect(first.value.adjustedCoordinates).toEqual(
      second.value.adjustedCoordinates,
    );
  });
});
