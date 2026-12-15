/**
 * Delivery-register reads — SURVEM-PS-13 P-03/P-05 (§4, D-155/D-160).
 * The register is governance information every assigned member may
 * see (the viewExport pattern), Field included; generation is
 * admin/engineer (lib/report-runs.ts). A non-member gets exactly
 * the dataset not-found error; a foreign record id reads as
 * not-found, never as another dataset's record.
 */

import Dexie from "dexie";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import { validateListOptions, type ListOptions } from "./dataset-write";
import { resolveActingUserId } from "./permissions";
import type { ReportRecord } from "./report-types";
import { withStorageErrors } from "./storage-errors";
import type { ValidationResult } from "./validation";

async function listReportRecordsImpl(
  projectId: string,
  datasetId: string,
  options: ListOptions = {},
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ReportRecord[]>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "viewReport",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const validated = validateListOptions(options);
  if (!validated.ok) return validated;
  // Newest first via the [datasetId+createdAt] compound (v11).
  const rows = await dbInstance.reports
    .where("[datasetId+createdAt]")
    .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
    .reverse()
    .offset(validated.offset)
    .limit(validated.limit)
    .toArray();
  return { ok: true, value: rows };
}

export const listReportRecords = withStorageErrors(
  "listReportRecords",
  listReportRecordsImpl,
);

async function getReportRecordImpl(
  projectId: string,
  datasetId: string,
  recordId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ReportRecord>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "viewReport",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const record = await dbInstance.reports.get(recordId);
  if (record === undefined || record.datasetId !== datasetId) {
    return {
      ok: false,
      errors: [`report record ${recordId} not found in dataset ${datasetId}`],
    };
  }
  return { ok: true, value: record };
}

export const getReportRecord = withStorageErrors(
  "getReportRecord",
  getReportRecordImpl,
);
