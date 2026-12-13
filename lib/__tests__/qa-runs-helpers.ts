/**
 * Shared setup for the PS-06 P-03 QA application-layer tests.
 *
 * Follows the `traverse-runs-helpers.ts` pattern: small setup
 * helpers the QA test files share, so no test file grows past the
 * 500-line Baseline rule. Every helper takes the test Dexie
 * instance explicitly — the helpers never hold module state.
 * Records are created as ADMIN_ID: the seeded project belongs to
 * the ADMIN/ENGINEER/FIELD members, not the local-user
 * placeholder.
 */
import "fake-indexeddb/auto";

import { vi } from "vitest";
import type { SurvemDb } from "../db";
import { getDatasetById } from "../datasets";
import { makePoint } from "./db-helpers";
import type { CreatePointInput } from "../points";
import {
  DEFAULT_QA_PARAMETERS,
  type QaParameters,
} from "../qa-types";
import {
  runQaQc,
  saveQaRun,
  type ComputedQaRun,
  type SaveQaRunResult,
} from "../qa-runs";
import type { TraverseRun } from "../traverse-types";
import type { SurveyPoint } from "../types";
import { ADMIN_ID, seedCrsProject } from "./permissions-helpers";

/** Exact safe error a non-member gets from every QA call (AC-07). */
export function datasetNotFound(projectId: string, datasetId: string): string {
  return `dataset ${datasetId} not found in project ${projectId}`;
}

/** Exact denial a Field member gets from saveQaRun (§6.5). */
export const SAVE_DENIED =
  "permission denied: saveQaRun requires admin or engineer";

/** Exact denial a Field member gets from resolveQaIssue (§6.5). */
export const RESOLVE_DENIED =
  "permission denied: resolveQaIssue requires admin or engineer";

/** Exact freeze error for a write into an archived dataset (F-08). */
export const ARCHIVED_DATASET =
  "dataset is archived — unarchive it before changing its points (F-08)";

/** Exact freeze error for a write into an archived project (FR-03). */
export const ARCHIVED_PROJECT =
  "project is archived — unarchive the project before changing its datasets (FR-03)";

/**
 * Seed a CRS project (admin/engineer/field) with two clean points
 * 100 m apart: description + recorded accuracy + orthometric
 * elevation, so the default evaluation is quiet except where a
 * test adds its own findings.
 */
export async function seedQaDataset(db: SurvemDb) {
  const { project, dataset } = await seedCrsProject(db);
  const p = (code: string, overrides: Partial<CreatePointInput> = {}) =>
    makePoint(db, project.id, dataset.id, code, overrides, ADMIN_ID);
  const clean: Partial<CreatePointInput> = {
    description: "control point",
    accuracy: { sigmaE: 0.01, sigmaN: 0.01, sigmaH: 0.02, fix: "fixed" },
  };
  await p("A1", clean);
  await p("A2", { ...clean, easting: 500_100 });
  return { project, dataset };
}

/** A fabricated stored traverse run (closure-check fixture). */
export function fabricatedTraverseRun(
  datasetId: string,
  overrides: Partial<TraverseRun> = {},
): TraverseRun {
  return {
    id: crypto.randomUUID(),
    datasetId,
    name: "TR-01",
    type: "closed",
    startPointCode: "S1",
    startAzimuth: 0,
    closingPointCode: "S1",
    legs: [
      { fromCode: "S1", toCode: "S2", angleDeg: 90, horizontalDistance: 100 },
      { fromCode: "S2", toCode: "S3", angleDeg: 90, horizontalDistance: 100 },
      { fromCode: "S3", toCode: "S4", angleDeg: 90, horizontalDistance: 100 },
      { fromCode: "S4", toCode: "S1", angleDeg: 90, horizontalDistance: 100 },
    ],
    adjustedCoordinates: [
      { stationCode: "S1", easting: 500_000, northing: 1_000_000 },
      { stationCode: "S2", easting: 500_000, northing: 1_000_100 },
      { stationCode: "S3", easting: 500_100, northing: 1_000_100 },
      { stationCode: "S4", easting: 500_100, northing: 1_000_000 },
      { stationCode: "S1", easting: 500_000, northing: 1_000_000 },
    ],
    corrections: [
      { stationCode: "S1", dE: 0, dN: 0 },
      { stationCode: "S2", dE: 0, dN: 0 },
      { stationCode: "S3", dE: 0, dN: 0 },
      { stationCode: "S4", dE: 0, dN: 0 },
      { stationCode: "S1", dE: 0, dN: 0 },
    ],
    angularMisclosure: 0,
    linearMisclosureE: 0,
    linearMisclosureN: 0,
    linearMisclosure: 0,
    relativePrecision: null,
    exceedsTolerance: false,
    adjustmentMethod: "compass",
    crs: "EPSG:22992",
    datasetVersion: 1,
    unadjustedCoordinates: [
      { stationCode: "S1", easting: 500_000, northing: 1_000_000 },
      { stationCode: "S2", easting: 500_000, northing: 1_000_100 },
      { stationCode: "S3", easting: 500_100, northing: 1_000_100 },
      { stationCode: "S4", easting: 500_100, northing: 1_000_000 },
      { stationCode: "S1", easting: 500_000, northing: 1_000_000 },
    ],
    status: "computed",
    units: { distance: "metres", angle: "degrees" },
    computedAt: 1_700_000_000_000,
    createdBy: ADMIN_ID,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides,
  };
}

/** Evaluate with default parameters (or overrides), as `actor`. */
export async function evaluatedRun(
  db: SurvemDb,
  projectId: string,
  datasetId: string,
  parameters: QaParameters = DEFAULT_QA_PARAMETERS,
  actor = ADMIN_ID,
): Promise<ComputedQaRun> {
  const result = await runQaQc(projectId, datasetId, parameters, db, actor);
  if (!result.ok) {
    throw new Error(`setup failed: ${result.errors.join("; ")}`);
  }
  return result.value;
}

/** Evaluate + save (name QA-01 by default), as `actor`. */
export async function savedRun(
  db: SurvemDb,
  projectId: string,
  datasetId: string,
  name = "QA-01",
  actor = ADMIN_ID,
): Promise<SaveQaRunResult> {
  const run = await evaluatedRun(db, projectId, datasetId, undefined, actor);
  const saved = await saveQaRun(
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

/**
 * Run `fn` with `db.transaction` mocked once: `midWrite` runs
 * between the pre-transaction gates and the real transaction, then
 * the original transaction runs. Same technique as the traverse
 * race tests (PS-04 P-07 M2 pattern).
 */
export async function withMidWriteInterference<T>(
  db: SurvemDb,
  midWrite: () => Promise<void>,
  fn: () => Promise<T>,
): Promise<T> {
  const originalTransaction = db.transaction.bind(db);
  const txSpy = vi.spyOn(db, "transaction").mockImplementationOnce(
    (async (...args: unknown[]) => {
      await midWrite();
      return (
        originalTransaction as (...a: unknown[]) => Promise<unknown>
      )(...args);
    }) as typeof db.transaction,
  );
  try {
    return await fn();
  } finally {
    txSpy.mockRestore();
  }
}

/**
 * Seed a dataset whose evaluation yields exactly one error issue
 * (a point with sigmaE 0.2 m against the 0.05 m limit), saved as
 * QA-01. Shared by the issue-lifecycle and read tests.
 */
export async function seedWithIssue(db: SurvemDb) {
  const { project, dataset } = await seedQaDataset(db);
  await db.points.add({
    id: crypto.randomUUID(),
    datasetId: dataset.id,
    code: "BAD-SIGMA",
    easting: 500_200,
    northing: 1_000_000,
    elevation: 100,
    heightKind: "orthometric",
    crs: "EPSG:22992",
    description: "noisy fix",
    accuracy: { sigmaE: 0.2, sigmaN: 0.01, sigmaH: 0.02 },
    origin: "manual",
    status: "active",
    createdBy: ADMIN_ID,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  } satisfies SurveyPoint);
  const { run, issues } = await savedRun(db, project.id, dataset.id);
  if (issues.length !== 1) {
    throw new Error(`setup failed: expected 1 issue, got ${issues.length}`);
  }
  return { project, dataset, run, issue: issues[0] };
}
