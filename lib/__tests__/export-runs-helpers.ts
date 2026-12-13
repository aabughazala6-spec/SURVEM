/**
 * Shared setup for the PS-07 P-03 export application-layer tests.
 *
 * Follows the `qa-runs-helpers.ts` pattern: small setup helpers
 * the export test files share, so no test file grows past the
 * 500-line Baseline rule. Every helper takes the test Dexie
 * instance explicitly — the helpers never hold module state.
 * Records are created as ADMIN_ID: the seeded project belongs to
 * the ADMIN/ENGINEER/FIELD members, not the local-user
 * placeholder.
 */
import "fake-indexeddb/auto";

import { vi } from "vitest";
import { findCrsById } from "../crs";
import type { SurvemDb } from "../db";
import {
  DEFAULT_EXPORT_PARAMETERS,
  type ExportParameters,
} from "../export-types";
import type { GeneratedExport } from "../export-runs";
import type { CreatePointInput } from "../points";
import { makePoint } from "./db-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  addMemberAs,
  makeDatasetAs,
  makeProjectAs,
  seedCrsProject,
} from "./permissions-helpers";

/** Exact safe error a non-member gets from every export call (AC-07). */
export function datasetNotFound(projectId: string, datasetId: string): string {
  return `dataset ${datasetId} not found in project ${projectId}`;
}

/**
 * Exact denial a Field member gets from preview/generate
 * (the named `exportDataset` row since P-05).
 */
export const GENERATE_DENIED =
  "permission denied: exportDataset requires admin or engineer";

/** Decode a generated export's bytes (P-07 m9: no content copy). */
export function generatedText(generated: GeneratedExport): string {
  return new TextDecoder().decode(generated.bytes);
}

/** Export parameters with defaults + overrides. */
export function params(
  overrides: Partial<ExportParameters> = {},
): ExportParameters {
  return { ...DEFAULT_EXPORT_PARAMETERS, ...overrides };
}

/**
 * Seed a CRS project (admin/engineer/field, Egypt 1907 dataset)
 * with two clean active points. Dataset version after seeding:
 * creation v1 + two material point writes.
 */
export async function seedExportDataset(db: SurvemDb) {
  const { project, dataset } = await seedCrsProject(db);
  const p = (code: string, overrides: Partial<CreatePointInput> = {}) =>
    makePoint(db, project.id, dataset.id, code, overrides, ADMIN_ID);
  await p("A1", { description: "control point" });
  await p("A2", { easting: 500_100 });
  return { project, dataset };
}

/**
 * Seed a geographic (EPSG:4326) project/dataset with one point —
 * the only CRS family KML accepts (D-68).
 */
export async function seedGeographicDataset(db: SurvemDb) {
  const project = await makeProjectAs(db, ADMIN_ID, "Nile Survey");
  await addMemberAs(db, project.id, ADMIN_ID, ENGINEER_ID, "engineer");
  await addMemberAs(db, project.id, ADMIN_ID, FIELD_ID, "field");
  const crs = findCrsById("EPSG:4326");
  if (crs === undefined) throw new Error("setup failed: no EPSG:4326");
  const dataset = await makeDatasetAs(
    db,
    project.id,
    ADMIN_ID,
    "Geo Dataset",
    "field",
    crs,
  );
  await makePoint(
    db,
    project.id,
    dataset.id,
    "G1",
    { easting: 31.25, northing: 30.05, elevation: 25, crs: "EPSG:4326" },
    ADMIN_ID,
  );
  return { project, dataset };
}

/**
 * Run `fn` with `db.transaction` mocked so `midWrite` runs just
 * before the SECOND transaction — `generateExport`'s record
 * write, after the snapshot read transaction has completed.
 * That is the window the in-transaction membership/role/version
 * re-checks exist for (PS-04 P-07 M2 pattern, adapted: the QA
 * helper interferes before the first transaction, which for
 * export would only re-prove the snapshot gate).
 */
export async function withWriteInterference<T>(
  db: SurvemDb,
  midWrite: () => Promise<void>,
  fn: () => Promise<T>,
): Promise<T> {
  const originalTransaction = db.transaction.bind(db);
  let calls = 0;
  const txSpy = vi.spyOn(db, "transaction").mockImplementation((async (
    ...args: unknown[]
  ) => {
    calls += 1;
    if (calls === 2) {
      await midWrite();
    }
    return (originalTransaction as (...a: unknown[]) => Promise<unknown>)(
      ...args,
    );
  }) as typeof db.transaction);
  try {
    return await fn();
  } finally {
    txSpy.mockRestore();
  }
}
