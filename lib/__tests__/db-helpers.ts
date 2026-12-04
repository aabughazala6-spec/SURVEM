/**
 * Shared setup for the Dexie data-layer tests.
 *
 * fake-indexeddb provides the IndexedDB implementation so Dexie can run
 * in Node under Vitest. This module imports it, AND each test file must
 * also import "fake-indexeddb/auto" as its FIRST import: Dexie captures
 * the IndexedDB globals when its own module loads, so the fake must be
 * installed before anything that transitively imports Dexie.
 */
import "fake-indexeddb/auto";

import { SurvemDb } from "../db";
import { createDataset } from "../datasets";
import { createObservation, type CreateObservationInput } from "../observations";
import { createPoint, type CreatePointInput } from "../points";
import { createProject } from "../projects";
import type { CrsDescriptor, DatasetType } from "../types";

/**
 * The shared CRS fixture for the PS-02 data-layer tests: Egypt 1907 /
 * Red Belt (EPSG:22992), the Baseline's Egypt datum. The towgs84
 * string is the documented Baseline value, recorded only — never
 * used for conversion in PS-02.
 */
export const TEST_CRS_ID = "EPSG:22992";
export const TEST_CRS: CrsDescriptor = {
  id: TEST_CRS_ID,
  name: "Egypt 1907 / Red Belt",
  family: "egypt-1907",
  towgs84: "+towgs84=-130.5,-105.3,145.6,0,0,0,0",
};

/** In-range coordinates for TEST_CRS (egypt-1907: easting 0..1e6, northing 0..2e6). */
export const TEST_EASTING = 500_000;
export const TEST_NORTHING = 1_000_000;

let counter = 0;

export function createTestDb(): SurvemDb {
  counter += 1;
  return new SurvemDb(`test-p03-${counter}`);
}

export async function destroyTestDb(db: SurvemDb): Promise<void> {
  await db.delete();
}

export async function makeProject(
  db: SurvemDb,
  name = "Cairo Metro Line 4",
  actingUserId?: string,
) {
  const result = await createProject(
    { name, description: "test project", createdBy: "user-1" },
    db,
    actingUserId,
  );
  if (!result.ok) {
    throw new Error(`setup failed: ${result.errors.join("; ")}`);
  }
  return result.value;
}

export async function makeDataset(
  db: SurvemDb,
  projectId: string,
  name: string,
  type: DatasetType = "field",
  crs?: CrsDescriptor,
  actingUserId?: string,
) {
  const result = await createDataset(
    {
      projectId,
      name,
      type,
      ownerId: "user-1",
      source: { kind: "total-station", reference: "TS-014" },
      ...(crs !== undefined ? { crs } : {}),
    },
    db,
    actingUserId,
  );
  if (!result.ok) {
    throw new Error(`setup failed: ${result.errors.join("; ")}`);
  }
  return result.value;
}

/** Create a point in a dataset that already declares TEST_CRS. */
export async function makePoint(
  db: SurvemDb,
  projectId: string,
  datasetId: string,
  code = "P-001",
  overrides: Partial<CreatePointInput> = {},
  actingUserId?: string,
) {
  const result = await createPoint(
    projectId,
    datasetId,
    {
      code,
      easting: TEST_EASTING,
      northing: TEST_NORTHING,
      elevation: 100,
      heightKind: "orthometric",
      crs: TEST_CRS_ID,
      ...overrides,
    },
    db,
    actingUserId,
  );
  if (!result.ok) {
    throw new Error(`setup failed: ${result.errors.join("; ")}`);
  }
  return result.value;
}

/** Create an observation against a target code (no point needed). */
export async function makeObservation(
  db: SurvemDb,
  projectId: string,
  datasetId: string,
  targetCode = "P-001",
  overrides: Partial<CreateObservationInput> = {},
  actingUserId?: string,
) {
  const result = await createObservation(
    projectId,
    datasetId,
    {
      targetCode,
      instrument: "TS-014",
      method: "total-station",
      values: { hzAngle: 123.456, vAngle: 89.123, slopeDist: 45.67 },
      measuredAt: 1_700_000_000_000,
      ...overrides,
    },
    db,
    actingUserId,
  );
  if (!result.ok) {
    throw new Error(`setup failed: ${result.errors.join("; ")}`);
  }
  return result.value;
}

/** A well-formed UUID that names no record in any test database. */
export const UNKNOWN_ID = "99999999-9999-4999-8999-999999999999";
