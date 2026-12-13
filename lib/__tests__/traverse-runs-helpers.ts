/**
 * Shared setup for the PS-05 P-03 traverse application-layer tests.
 *
 * Follows the `db-helpers.ts` / `cogo-points-helpers.ts` pattern:
 * small setup helpers the traverse test files share, so no test file
 * grows past the 500-line Baseline rule. Every helper takes the test
 * Dexie instance explicitly — the helpers never hold module state.
 * Points are created as ADMIN_ID: the seeded project belongs to the
 * ADMIN/ENGINEER/FIELD members, not the local-user placeholder, so
 * the default actor of `makePoint` cannot create in it.
 */
import "fake-indexeddb/auto";

import type { SurvemDb } from "../db";
import { getDatasetById } from "../datasets";
import { listPoints } from "../points";
import type { CreatePointInput } from "../points";
import {
  computeTraverse,
  saveTraverseRun,
  type ComputedTraverseRun,
  type TraverseDefinition,
} from "../traverse-runs";
import { listTraverseRuns } from "../traverse-apply";
import type { TraverseRun } from "../traverse-types";
import { makePoint } from "./db-helpers";
import { ADMIN_ID, seedCrsProject } from "./permissions-helpers";

/**
 * Seed a CRS project with the 100×100 square control points
 * (clockwise walk, interior on the right — the same square as the
 * P-02 pure tests): S1 (500000,1000000) → S2 (500000,1000100) →
 * S3 (500100,1000100) → S4 (500100,1000000) → S1.
 */
export async function seedSquare(db: SurvemDb) {
  const { project, dataset } = await seedCrsProject(db);
  const p = (code: string, overrides: Partial<CreatePointInput> = {}) =>
    makePoint(db, project.id, dataset.id, code, overrides, ADMIN_ID);
  await p("S1");
  await p("S2", { easting: 500_000, northing: 1_000_100 });
  await p("S3", { easting: 500_100, northing: 1_000_100 });
  await p("S4", { easting: 500_100, northing: 1_000_000 });
  return { project, dataset };
}

/**
 * Closed 100×100 square definition: backsight S4 — the previous
 * station in the loop, east of S1 (β = 90°), so with θ₁ = 90° the
 * derived leg-1 azimuth α₀ = β − θ₁ = 0° (D-40/D-42, P-07 review
 * M1) — all interior angles 90°, closing on S1. Zero misclosure.
 */
export function squareDefinition(
  overrides: Partial<TraverseDefinition> = {},
): TraverseDefinition {
  return {
    type: "closed",
    startPointCode: "S1",
    backsightPointCode: "S4",
    closingPointCode: "S1",
    legs: [
      { fromCode: "S1", toCode: "S2", angleDeg: 90, horizontalDistance: 100 },
      { fromCode: "S2", toCode: "S3", angleDeg: 90, horizontalDistance: 100 },
      { fromCode: "S3", toCode: "S4", angleDeg: 90, horizontalDistance: 100 },
      { fromCode: "S4", toCode: "S1", angleDeg: 90, horizontalDistance: 100 },
    ],
    ...overrides,
  };
}

/**
 * Link definition S1 → S2 → S3, closing on S3 with azimuth 180°
 * (south). Backsight S4 east of S1 (β = 90°), θ₁ = 90° ⇒ leg-1
 * azimuth α₀ = 0° (M1). Zero misclosure: leg azimuths 0° then
 * 90°, closing angle 90° at S3.
 */
export function linkDefinition(
  overrides: Partial<TraverseDefinition> = {},
): TraverseDefinition {
  return {
    type: "link",
    startPointCode: "S1",
    backsightPointCode: "S4",
    closingPointCode: "S3",
    closingAzimuth: 180,
    closingStationAngleDeg: 90,
    legs: [
      { fromCode: "S1", toCode: "S2", angleDeg: 90, horizontalDistance: 100 },
      { fromCode: "S2", toCode: "S3", angleDeg: 90, horizontalDistance: 100 },
    ],
    ...overrides,
  };
}

/** A computed (unsaved) closed-square run. */
export async function computedSquareRun(
  db: SurvemDb,
  projectId: string,
  datasetId: string,
  actor = ADMIN_ID,
): Promise<ComputedTraverseRun> {
  const result = await computeTraverse(
    projectId,
    datasetId,
    squareDefinition(),
    db,
    actor,
  );
  if (!result.ok) {
    throw new Error(`setup failed: ${result.errors.join("; ")}`);
  }
  return result.value;
}

/** A saved closed-square run (name TR-01 by default). */
export async function savedSquareRun(
  db: SurvemDb,
  projectId: string,
  datasetId: string,
  name = "TR-01",
  actor = ADMIN_ID,
): Promise<TraverseRun> {
  const run = await computedSquareRun(db, projectId, datasetId, actor);
  const saved = await saveTraverseRun(
    projectId,
    datasetId,
    { run, name },
    db,
    actor,
  );
  if (!saved.ok) {
    throw new Error(`setup failed: ${saved.errors.join("; ")}`);
  }
  return saved.value;
}

export async function datasetVersion(
  db: SurvemDb,
  projectId: string,
  datasetId: string,
): Promise<number> {
  const result = await getDatasetById(projectId, datasetId, db, ADMIN_ID);
  if (!result.ok) throw new Error(`setup failed: ${result.errors.join("; ")}`);
  return result.value.version;
}

export async function pointCount(
  db: SurvemDb,
  projectId: string,
  datasetId: string,
): Promise<number> {
  const result = await listPoints(projectId, datasetId, {}, db, ADMIN_ID);
  if (!result.ok) throw new Error(`setup failed: ${result.errors.join("; ")}`);
  return result.value.length;
}

export async function runCount(
  db: SurvemDb,
  projectId: string,
  datasetId: string,
): Promise<number> {
  const result = await listTraverseRuns(
    projectId,
    datasetId,
    {},
    db,
    ADMIN_ID,
  );
  if (!result.ok) throw new Error(`setup failed: ${result.errors.join("; ")}`);
  return result.value.length;
}

export async function pointId(
  db: SurvemDb,
  projectId: string,
  datasetId: string,
  code: string,
): Promise<string> {
  const result = await listPoints(projectId, datasetId, {}, db, ADMIN_ID);
  if (!result.ok) throw new Error(`setup failed: ${result.errors.join("; ")}`);
  const point = result.value.find((p) => p.code === code);
  if (point === undefined) throw new Error(`setup failed: no point ${code}`);
  return point.id;
}
