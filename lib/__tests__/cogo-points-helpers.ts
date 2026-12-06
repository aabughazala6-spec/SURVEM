/**
 * Shared setup for the PS-04 P-03 COGO application-layer tests.
 *
 * Follows the `db-helpers.ts` / `permissions-helpers.ts` pattern:
 * small setup helpers the COGO test files share, so no test file
 * grows past the 500-line Baseline rule. Every helper takes the
 * test Dexie instance explicitly — the helpers never hold module
 * state. Points are created as ADMIN_ID: the seeded project belongs
 * to the ADMIN/ENGINEER/FIELD members, not the local-user
 * placeholder, so the default actor of `makePoint` cannot create
 * in it.
 */
import "fake-indexeddb/auto";

import type { SurvemDb } from "../db";
import { getDatasetById } from "../datasets";
import { runCogo } from "../cogo-points";
import type { CogoResult } from "../cogo-types";
import { listPoints } from "../points";
import type { CreatePointInput } from "../points";
import { ADMIN_ID, seedCrsProject } from "./permissions-helpers";
import { makePoint } from "./db-helpers";

/**
 * P1 (500000,1000000,elev 100), P2 (500003,1000004,elev 104) — the
 * 3-4-5 triangle; P3 east, P4 north, P5 NE corner of the 100×100
 * square; P6 6 m east of P1 (clean distance–distance pair).
 */
export async function seedCogo(db: SurvemDb) {
  const { project, dataset } = await seedCrsProject(db);
  const p = (code: string, overrides: Partial<CreatePointInput> = {}) =>
    makePoint(db, project.id, dataset.id, code, overrides, ADMIN_ID);
  await p("P1");
  await p("P2", { easting: 500_003, northing: 1_000_004, elevation: 104 });
  await p("P3", { easting: 500_100, northing: 1_000_000 });
  await p("P4", { easting: 500_000, northing: 1_000_100 });
  await p("P5", { easting: 500_100, northing: 1_000_100 });
  await p("P6", { easting: 500_006, northing: 1_000_000 });
  return { project, dataset };
}

/** A forward result ready to save, computed as `actor`. */
export async function forwardResult(
  db: SurvemDb,
  projectId: string,
  datasetId: string,
  actor: string,
): Promise<CogoResult> {
  const result = await runCogo(
    projectId,
    datasetId,
    { function: "forward", from: "P1", azimuth: 45, distance: 100 },
    db,
    actor,
  );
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

export async function pointCount(
  db: SurvemDb,
  projectId: string,
  datasetId: string,
): Promise<number> {
  const result = await listPoints(projectId, datasetId, {}, db, ADMIN_ID);
  if (!result.ok) throw new Error(`setup failed: ${result.errors.join("; ")}`);
  return result.value.length;
}
