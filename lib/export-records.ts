/**
 * Export record reads — SURVEM-PS-07 P-03 (§6.3, D-71/D-72).
 *
 * Split out of `lib/export-runs.ts` by the 500-line rule (the
 * qa-save pattern). Reading the export history is governance
 * information every assigned member may see (D-72, the
 * `viewImport` / `viewQaRun` pattern) — including Field, who
 * may not generate. A non-member gets exactly the dataset
 * not-found error (AC-07); a foreign record id reads as
 * not-found, never as another dataset's record (AC-03).
 *
 * Permission rows are REUSED in P-03: `viewPoint` (all members)
 * until P-05 names `viewExport` (§6.5).
 */

import Dexie from "dexie";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import { validateListOptions, type ListOptions } from "./dataset-write";
import type { ExportRecord } from "./export-types";
import { resolveActingUserId } from "./permissions";
import { withStorageErrors } from "./storage-errors";
import type { ValidationResult } from "./validation";

async function listExportRecordsImpl(
  projectId: string,
  datasetId: string,
  options: ListOptions = {},
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ExportRecord[]>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "viewPoint",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const validated = validateListOptions(options);
  if (!validated.ok) return validated;
  // The `[datasetId+createdAt]` compound index (schema v8),
  // scanned in REVERSE: newest first (PS-05 P-07 m5 pattern).
  // The default page (100) is then the most recent exports, and
  // older records stay reachable through offset pagination.
  const rows = await dbInstance.exports
    .where("[datasetId+createdAt]")
    .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
    .reverse()
    .offset(validated.offset)
    .limit(validated.limit)
    .toArray();
  return { ok: true, value: rows };
}

export const listExportRecords = withStorageErrors(
  "listExportRecords",
  listExportRecordsImpl,
);

async function getExportRecordImpl(
  projectId: string,
  datasetId: string,
  recordId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ExportRecord>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "viewPoint",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const record = await dbInstance.exports.get(recordId);
  if (record === undefined || record.datasetId !== datasetId) {
    return {
      ok: false,
      errors: [`export record ${recordId} not found in dataset ${datasetId}`],
    };
  }
  return { ok: true, value: record };
}

export const getExportRecord = withStorageErrors(
  "getExportRecord",
  getExportRecordImpl,
);
