/**
 * Shared helpers for the PS-03 P-06 import-permission tests.
 *
 * Follows the existing `db-helpers.ts` / `permissions-helpers.ts`
 * pattern: small setup helpers the permission test files share, so
 * no test file grows past the 500-line Baseline rule. Every helper
 * takes the test Dexie instance explicitly — the helpers never hold
 * module state.
 */
import { getDatasetById } from "../datasets";
import type { SurvemDb } from "../db";
import { previewImport } from "../import";
import { detectMapping } from "../import-mapping";
import { TEST_CRS } from "./db-helpers";
import { ADMIN_ID } from "./permissions-helpers";
import { listPoints } from "../points";

export function csvBytes(text: string): ArrayBuffer {
  const encoded = new TextEncoder().encode(text);
  return encoded.buffer.slice(
    encoded.byteOffset,
    encoded.byteOffset + encoded.byteLength,
  );
}

export async function previewCsv(
  db: SurvemDb,
  projectId: string,
  datasetId: string,
  text: string,
  actor: string = ADMIN_ID,
) {
  const bytes = csvBytes(text);
  const { mapping } = detectMapping(["code", "easting", "northing"]);
  return previewImport(
    projectId,
    datasetId,
    {
      fileName: "points.csv",
      fileSizeBytes: bytes.byteLength,
      bytes,
      format: "csv",
      fileCrs: TEST_CRS.id,
      mapping,
    },
    db,
    actor,
  );
}

/** Preview with NO acting user at all — resolves to the local-user placeholder. */
export async function previewAnon(
  db: SurvemDb,
  projectId: string,
  datasetId: string,
  text: string,
) {
  const bytes = csvBytes(text);
  const { mapping } = detectMapping(["code", "easting", "northing"]);
  return previewImport(
    projectId,
    datasetId,
    {
      fileName: "points.csv",
      fileSizeBytes: bytes.byteLength,
      bytes,
      format: "csv",
      fileCrs: TEST_CRS.id,
      mapping,
    },
    db,
  );
}

export async function datasetVersion(
  db: SurvemDb,
  projectId: string,
  datasetId: string,
): Promise<number> {
  const result = await getDatasetById(projectId, datasetId, db, ADMIN_ID);
  if (!result.ok) {
    throw new Error(`setup failed: ${result.errors.join("; ")}`);
  }
  return result.value.version;
}

export async function pointCount(
  db: SurvemDb,
  projectId: string,
  datasetId: string,
): Promise<number> {
  const result = await listPoints(projectId, datasetId, {}, db, ADMIN_ID);
  if (!result.ok) {
    throw new Error(`setup failed: ${result.errors.join("; ")}`);
  }
  return result.value.length;
}

/** The exact safe error a non-member gets from every import call. */
export function datasetNotFound(projectId: string, datasetId: string): string {
  return `dataset ${datasetId} not found in project ${projectId}`;
}

export const IMPORT_DENIED =
  "permission denied: importPoints requires admin or engineer";
export const ARCHIVED_DATASET =
  "dataset is archived — unarchive it before changing its points (F-08)";
export const ARCHIVED_PROJECT =
  "project is archived — unarchive the project before changing its datasets (FR-03)";

export const TWO_ROWS =
  "code,easting,northing\nP-001,500000,1000000\nP-002,500100,1000100\n";
