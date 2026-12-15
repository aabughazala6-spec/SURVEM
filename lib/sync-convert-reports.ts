/**
 * Report record converters — SURVEM-PS-13 P-03 (D-155, migration
 * 0006) + P-07 M5 validation.
 *
 * The ExportRecord pattern (camelCase<->snake_case,
 * epoch-ms<->timestamptz, absent-optional<->NULL, closed enums
 * refused by name) PLUS full cross-field validation in both
 * directions: `parameters` must be a plain object that
 * normalizes to exactly itself and agrees with the row's
 * report_type / source_record_id / language; the content hash
 * must be 64 lowercase hex; version/count must be integers in
 * range; archived_dataset must be boolean. A poisoned cloud row
 * is refused by name here and never reaches the register UI;
 * a poisoned local row is refused before it can push. The
 * migration carries matching CHECKs (0006) so the cloud refuses
 * the same shapes at write time.
 */
import { validateApprovalMark } from "./review-state";
import type { ApprovalMark } from "./review-types";
import {
  normalizeReportParameters,
  reportParametersEqual,
} from "./report-serialize";
import {
  REPORT_LANGUAGES,
  REPORT_TYPES,
  type ReportParameters,
  type ReportRecord,
} from "./report-types";
import {
  asCloudRow,
  cloneJson,
  epochToIso,
  isoToEpoch,
  reqBoolean,
  reqEnum,
  reqString,
  type CloudRow,
} from "./sync-convert-shared";
import { SyncError } from "./sync-types";

const CONTENT_HASH_PATTERN = /^[0-9a-f]{64}$/;

function fail(
  direction: "local" | "cloud",
  recordId: string | undefined,
  problem: string,
): never {
  throw new SyncError(
    direction === "local" ? "invalid-local-record" : "invalid-cloud-record",
    `reports record${recordId !== undefined ? ` ${recordId}` : ""} cannot sync: ${problem}`,
    { entity: "reports", ...(recordId !== undefined ? { recordId } : {}) },
  );
}

function reqInteger(
  direction: "local" | "cloud",
  recordId: string,
  field: string,
  value: unknown,
  minimum: number,
): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < minimum
  ) {
    fail(
      direction,
      recordId,
      `${field} must be an integer >= ${minimum}`,
    );
  }
  return value as number;
}

const PARAMETER_KEYS = new Set([
  "reportType",
  "sourceRecordId",
  "language",
  "includeArchived",
  "orientation",
  "organizationName",
]);

/**
 * Validate parameters shape + cross-field consistency against
 * the row fields. Returns the parameters exactly as recorded
 * (normalization must be a no-op: a record claiming parameters
 * that normalization would rewrite is inconsistent proof).
 */
function validatedParameters(
  direction: "local" | "cloud",
  recordId: string,
  value: unknown,
  expected: {
    reportType: string;
    sourceRecordId: string | null;
    language: string;
  },
): ReportParameters {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    fail(direction, recordId, "parameters must be an object");
  }
  const raw = value as Record<string, unknown>;
  for (const key of Object.keys(raw)) {
    if (!PARAMETER_KEYS.has(key)) {
      fail(direction, recordId, `parameters carries unknown key "${key}"`);
    }
  }
  if (typeof raw.includeArchived !== "boolean") {
    fail(direction, recordId, "parameters.includeArchived must be a boolean");
  }
  if (
    raw.organizationName !== undefined &&
    typeof raw.organizationName !== "string"
  ) {
    fail(direction, recordId, "parameters.organizationName must be a string");
  }
  let normalized: ReportParameters;
  try {
    normalized = normalizeReportParameters(raw as unknown as ReportParameters);
  } catch (caught) {
    fail(
      direction,
      recordId,
      `parameters invalid: ${caught instanceof Error ? caught.message : "unknown"}`,
    );
  }
  const parameters = cloneJson<ReportParameters>(
    direction,
    "reports",
    recordId,
    "parameters",
    raw as unknown as ReportParameters,
  );
  if (!reportParametersEqual(normalized, parameters)) {
    fail(
      direction,
      recordId,
      "parameters are not in normalized form (they do not match the choices that produce a report)",
    );
  }
  if (parameters.reportType !== expected.reportType) {
    fail(
      direction,
      recordId,
      `parameters.reportType "${parameters.reportType}" disagrees with report_type "${expected.reportType}"`,
    );
  }
  if (parameters.sourceRecordId !== expected.sourceRecordId) {
    fail(
      direction,
      recordId,
      "parameters.sourceRecordId disagrees with source_record_id",
    );
  }
  if (parameters.language !== expected.language) {
    fail(
      direction,
      recordId,
      `parameters.language "${parameters.language}" disagrees with language "${expected.language}"`,
    );
  }
  return parameters;
}

function validatedHash(
  direction: "local" | "cloud",
  recordId: string,
  value: unknown,
): string {
  const hash = reqString(direction, "reports", recordId, "contentHash", value);
  if (!CONTENT_HASH_PATTERN.test(hash)) {
    fail(direction, recordId, "content_hash must be 64 lowercase hex characters");
  }
  return hash;
}

/**
 * PS-14 D-171 approval mark validation (P-07 M5): absent only
 * on pre-PS-14 records; when present, full shape + consistency
 * with the register record's own dataset version via the
 * shared validator — a fabricated approved proof (version
 * mismatch, proof remnants on unapproved, insane time) is
 * refused by name here, and pull additionally cross-validates
 * the named review record before display.
 */
function validatedApproval(
  direction: "local" | "cloud",
  id: string,
  value: unknown,
  recordDatasetVersion: number,
): ApprovalMark | undefined {
  if (value === undefined || value === null) return undefined;
  const result = validateApprovalMark(value, recordDatasetVersion);
  if (!result.ok) return fail(direction, id, result.problem);
  return result.mark;
}

export function reportRecordToCloud(record: ReportRecord): CloudRow {
  const id = reqString("local", "reports", undefined, "id", record.id);
  const reportType = reqEnum(
    "local", "reports", id, "reportType", record.reportType, REPORT_TYPES,
  );
  const language = reqEnum(
    "local", "reports", id, "language", record.language, REPORT_LANGUAGES,
  );
  const sourceRecordId =
    record.sourceRecordId === null || record.sourceRecordId === undefined
      ? null
      : reqString("local", "reports", id, "sourceRecordId", record.sourceRecordId);
  if ((reportType === "coordinate-table") !== (sourceRecordId === null)) {
    fail(
      "local",
      id,
      "a coordinate table has no source run and a run report always names one",
    );
  }
  return {
    id,
    dataset_id: reqString("local", "reports", id, "datasetId", record.datasetId),
    report_type: reportType,
    source_record_id: sourceRecordId,
    parameters: validatedParameters("local", id, record.parameters, {
      reportType,
      sourceRecordId,
      language,
    }),
    language,
    dataset_version: reqInteger("local", id, "datasetVersion", record.datasetVersion, 1),
    crs:
      record.crs === null || record.crs === undefined
        ? null
        : reqString("local", "reports", id, "crs", record.crs),
    archived_dataset: reqBoolean(
      "local", "reports", id, "archivedDataset", record.archivedDataset,
    ),
    approval:
      validatedApproval(
        "local", id, record.approval,
        reqInteger("local", id, "datasetVersion", record.datasetVersion, 1),
      ) ?? null,
    content_hash: validatedHash("local", id, record.contentHash),
    record_count: reqInteger("local", id, "recordCount", record.recordCount, 0),
    created_by: reqString("local", "reports", id, "createdBy", record.createdBy),
    created_at: epochToIso("reports", id, "createdAt", record.createdAt),
  };
}

export function reportRecordFromCloud(value: unknown): ReportRecord {
  const row = asCloudRow("reports", value);
  const id = reqString("cloud", "reports", undefined, "id", row.id);
  const reportType = reqEnum(
    "cloud", "reports", id, "report_type", row.report_type, REPORT_TYPES,
  );
  const language = reqEnum(
    "cloud", "reports", id, "language", row.language, REPORT_LANGUAGES,
  );
  const sourceRecordId =
    row.source_record_id === null || row.source_record_id === undefined
      ? null
      : reqString("cloud", "reports", id, "source_record_id", row.source_record_id);
  if ((reportType === "coordinate-table") !== (sourceRecordId === null)) {
    fail(
      "cloud",
      id,
      "a coordinate table has no source run and a run report always names one",
    );
  }
  // Absent/null only from a pre-PS-14 row (0007 adds the column).
  const approval = validatedApproval(
    "cloud", id, row.approval,
    reqInteger("cloud", id, "dataset_version", row.dataset_version, 1),
  );
  return {
    id,
    datasetId: reqString("cloud", "reports", id, "dataset_id", row.dataset_id),
    reportType,
    sourceRecordId,
    parameters: validatedParameters("cloud", id, row.parameters, {
      reportType,
      sourceRecordId,
      language,
    }),
    language,
    datasetVersion: reqInteger("cloud", id, "dataset_version", row.dataset_version, 1),
    crs:
      row.crs === null || row.crs === undefined
        ? null
        : reqString("cloud", "reports", id, "crs", row.crs),
    // Absent only from a pre-0006-shaped row; the column is
    // NOT NULL DEFAULT false once 0006 is applied (M3).
    archivedDataset:
      row.archived_dataset === undefined
        ? false
        : reqBoolean("cloud", "reports", id, "archived_dataset", row.archived_dataset),
    ...(approval !== undefined ? { approval } : {}),
    contentHash: validatedHash("cloud", id, row.content_hash),
    recordCount: reqInteger("cloud", id, "record_count", row.record_count, 0),
    createdBy: reqString("cloud", "reports", id, "created_by", row.created_by),
    createdAt: isoToEpoch("reports", id, "created_at", row.created_at),
  };
}
