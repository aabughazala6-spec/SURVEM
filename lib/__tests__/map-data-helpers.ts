/**
 * Shared setup for the PS-08 P-03 map application-layer tests.
 *
 * Follows the `qa-runs-helpers.ts` pattern: small setup helpers
 * the map test files share, so no test file grows past the
 * 500-line Baseline rule. Records are created as ADMIN_ID: the
 * seeded project belongs to the ADMIN/ENGINEER/FIELD members,
 * not the local-user placeholder.
 */
import "fake-indexeddb/auto";

import type { SurvemDb } from "../db";
import { getDatasetById } from "../datasets";
import {
  loadMapSnapshot,
  type LoadedMapSnapshot,
} from "../map-data";
import { makePoint } from "./db-helpers";
import type { CreatePointInput } from "../points";
import type { SurveyPoint } from "../types";
import { ADMIN_ID, seedCrsProject } from "./permissions-helpers";

/** Exact safe error a non-member gets from every map call (AC-07). */
export function datasetNotFound(projectId: string, datasetId: string): string {
  return `dataset ${datasetId} not found in project ${projectId}`;
}

/**
 * Seed a CRS project (admin/engineer/field) with three active
 * points 100 m apart, one carrying description + recorded
 * accuracy so the MapPoint conversion is observable.
 */
export async function seedMapDataset(db: SurvemDb) {
  const { project, dataset } = await seedCrsProject(db);
  const p = (code: string, overrides: Partial<CreatePointInput> = {}) =>
    makePoint(db, project.id, dataset.id, code, overrides, ADMIN_ID);
  const a1 = await p("A1", {
    description: "control point",
    accuracy: { sigmaE: 0.01, sigmaN: 0.01, sigmaH: 0.02, fix: "fixed" },
  });
  const a2 = await p("A2", { easting: 500_100 });
  const a3 = await p("A3", { easting: 500_200, northing: 1_000_100 });
  return { project, dataset, points: [a1, a2, a3] };
}

/** Load a snapshot as `actor`, failing setup loudly on refusal. */
export async function loadedSnapshot(
  db: SurvemDb,
  projectId: string,
  datasetId: string,
  actor = ADMIN_ID,
): Promise<LoadedMapSnapshot> {
  const result = await loadMapSnapshot(projectId, datasetId, db, actor);
  if (!result.ok) {
    throw new Error(`setup failed: ${result.errors.join("; ")}`);
  }
  return result.value;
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

/**
 * A fabricated stored point record for direct seeding (archived,
 * non-finite, bulk cap fixtures) — shapes the write paths would
 * refuse but stored data can still carry (FR-10).
 */
export function fabricatedPoint(
  datasetId: string,
  overrides: Partial<SurveyPoint> = {},
): SurveyPoint {
  return {
    id: crypto.randomUUID(),
    datasetId,
    code: "FAB-1",
    easting: 500_000,
    northing: 1_000_000,
    elevation: 100,
    heightKind: "orthometric",
    crs: "EPSG:22992",
    origin: "manual",
    status: "active",
    createdBy: ADMIN_ID,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides,
  };
}
