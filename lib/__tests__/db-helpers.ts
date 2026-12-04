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
import { createProject } from "../projects";
import type { DatasetType } from "../types";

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
  actingUserId?: string,
) {
  const result = await createDataset(
    {
      projectId,
      name,
      type,
      ownerId: "user-1",
      source: { kind: "total-station", reference: "TS-014" },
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
