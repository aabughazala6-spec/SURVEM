/**
 * Run-record converters — SURVEM-PS-10 P-02 (§4.1, §6.2, §6.3).
 *
 * PURE, round-trip tested: imports, traverses, QA runs/issues and
 * export records — the post-PS-02 entities whose cloud tables
 * migration 0004 adds. Same transport rules as
 * lib/sync-convert-core.ts: ids unchanged (D-111), epoch-ms <->
 * timestamptz, absent-optional <-> NULL, JSON fields deep-copied,
 * closed enums enforced in both directions, corrupt records refused
 * by name (§5.8). The export FILE is never synced — only its record
 * (D-71); an import's file content is likewise never stored or
 * synced (D-22), only the session proof record.
 */

import {
  EXPORT_FORMATS,
  EXPORT_KINDS,
  type ExportRecord,
} from "./export-types";
import {
  IMPORT_FORMATS,
  IMPORT_STATUSES,
  type ImportSession,
} from "./import-types";
import {
  QA_CHECK_IDS,
  QA_ISSUE_STATUSES,
  QA_SEVERITIES,
  QA_VERDICTS,
  type QaIssue,
  type QaRun,
} from "./qa-types";
import {
  asCloudRow,
  cloneJson,
  epochToIso,
  isoToEpoch,
  optFiniteNumber,
  optIsoToEpoch,
  optString,
  reqBoolean,
  reqEnum,
  reqFiniteNumber,
  reqString,
  type CloudRow,
} from "./sync-convert-shared";
import {
  TRAVERSE_RUN_STATUSES,
  TRAVERSE_TYPES,
  type TraverseRun,
} from "./traverse-types";

// --- imports --------------------------------------------------------------------

export function importSessionToCloud(session: ImportSession): CloudRow {
  const id = reqString("local", "imports", undefined, "id", session.id);
  return {
    id,
    dataset_id: reqString("local", "imports", id, "datasetId", session.datasetId),
    file_name: reqString("local", "imports", id, "fileName", session.fileName),
    file_hash: reqString("local", "imports", id, "fileHash", session.fileHash),
    file_size_bytes: reqFiniteNumber("local", "imports", id, "fileSizeBytes", session.fileSizeBytes),
    format: reqEnum("local", "imports", id, "format", session.format, IMPORT_FORMATS),
    file_crs: reqString("local", "imports", id, "fileCrs", session.fileCrs),
    mapping: cloneJson("local", "imports", id, "mapping", session.mapping),
    status: reqEnum("local", "imports", id, "status", session.status, IMPORT_STATUSES),
    total_rows: reqFiniteNumber("local", "imports", id, "totalRows", session.totalRows),
    accepted_rows: reqFiniteNumber("local", "imports", id, "acceptedRows", session.acceptedRows),
    rejected_rows: reqFiniteNumber("local", "imports", id, "rejectedRows", session.rejectedRows),
    warning_rows: reqFiniteNumber("local", "imports", id, "warningRows", session.warningRows),
    row_errors: cloneJson("local", "imports", id, "rowErrors", session.rowErrors),
    created_by: reqString("local", "imports", id, "createdBy", session.createdBy),
    created_at: epochToIso("imports", id, "createdAt", session.createdAt),
    updated_at: epochToIso("imports", id, "updatedAt", session.updatedAt),
  };
}

export function importSessionFromCloud(value: unknown): ImportSession {
  const row = asCloudRow("imports", value);
  const id = reqString("cloud", "imports", undefined, "id", row.id);
  return {
    id,
    datasetId: reqString("cloud", "imports", id, "dataset_id", row.dataset_id),
    fileName: reqString("cloud", "imports", id, "file_name", row.file_name),
    fileHash: reqString("cloud", "imports", id, "file_hash", row.file_hash),
    fileSizeBytes: reqFiniteNumber("cloud", "imports", id, "file_size_bytes", row.file_size_bytes),
    format: reqEnum("cloud", "imports", id, "format", row.format, IMPORT_FORMATS),
    fileCrs: reqString("cloud", "imports", id, "file_crs", row.file_crs),
    mapping: cloneJson<ImportSession["mapping"]>("cloud", "imports", id, "mapping", row.mapping as ImportSession["mapping"]),
    status: reqEnum("cloud", "imports", id, "status", row.status, IMPORT_STATUSES),
    totalRows: reqFiniteNumber("cloud", "imports", id, "total_rows", row.total_rows),
    acceptedRows: reqFiniteNumber("cloud", "imports", id, "accepted_rows", row.accepted_rows),
    rejectedRows: reqFiniteNumber("cloud", "imports", id, "rejected_rows", row.rejected_rows),
    warningRows: reqFiniteNumber("cloud", "imports", id, "warning_rows", row.warning_rows),
    rowErrors: cloneJson<ImportSession["rowErrors"]>("cloud", "imports", id, "row_errors", row.row_errors as ImportSession["rowErrors"]),
    createdBy: reqString("cloud", "imports", id, "created_by", row.created_by),
    createdAt: isoToEpoch("imports", id, "created_at", row.created_at),
    updatedAt: isoToEpoch("imports", id, "updated_at", row.updated_at),
  };
}

// --- traverses --------------------------------------------------------------------

export function traverseRunToCloud(run: TraverseRun): CloudRow {
  const id = reqString("local", "traverses", undefined, "id", run.id);
  return {
    id,
    dataset_id: reqString("local", "traverses", id, "datasetId", run.datasetId),
    name: reqString("local", "traverses", id, "name", run.name),
    type: reqEnum("local", "traverses", id, "type", run.type, TRAVERSE_TYPES),
    start_point_code: reqString("local", "traverses", id, "startPointCode", run.startPointCode),
    backsight_point_code: run.backsightPointCode ?? null,
    start_azimuth: run.startAzimuth ?? null,
    closing_point_code: reqString("local", "traverses", id, "closingPointCode", run.closingPointCode),
    closing_azimuth: run.closingAzimuth ?? null,
    closing_station_angle_deg: run.closingStationAngleDeg ?? null,
    legs: cloneJson("local", "traverses", id, "legs", run.legs),
    angular_misclosure: run.angularMisclosure,
    linear_misclosure_e: reqFiniteNumber("local", "traverses", id, "linearMisclosureE", run.linearMisclosureE),
    linear_misclosure_n: reqFiniteNumber("local", "traverses", id, "linearMisclosureN", run.linearMisclosureN),
    linear_misclosure: reqFiniteNumber("local", "traverses", id, "linearMisclosure", run.linearMisclosure),
    relative_precision: run.relativePrecision,
    exceeds_tolerance: reqBoolean("local", "traverses", id, "exceedsTolerance", run.exceedsTolerance),
    corrections: cloneJson("local", "traverses", id, "corrections", run.corrections),
    adjusted_coordinates: cloneJson("local", "traverses", id, "adjustedCoordinates", run.adjustedCoordinates),
    unadjusted_coordinates: cloneJson("local", "traverses", id, "unadjustedCoordinates", run.unadjustedCoordinates),
    status: reqEnum("local", "traverses", id, "status", run.status, TRAVERSE_RUN_STATUSES),
    created_by: reqString("local", "traverses", id, "createdBy", run.createdBy),
    created_at: epochToIso("traverses", id, "createdAt", run.createdAt),
    updated_at: epochToIso("traverses", id, "updatedAt", run.updatedAt),
    dataset_version: reqFiniteNumber("local", "traverses", id, "datasetVersion", run.datasetVersion),
    crs: reqString("local", "traverses", id, "crs", run.crs),
    units: cloneJson("local", "traverses", id, "units", run.units),
    adjustment_method: reqEnum("local", "traverses", id, "adjustmentMethod", run.adjustmentMethod, ["compass"] as const),
    computed_at: epochToIso("traverses", id, "computedAt", run.computedAt),
  };
}

export function traverseRunFromCloud(value: unknown): TraverseRun {
  const row = asCloudRow("traverses", value);
  const id = reqString("cloud", "traverses", undefined, "id", row.id);
  const backsightPointCode = optString("cloud", "traverses", id, "backsight_point_code", row.backsight_point_code);
  const startAzimuth = optFiniteNumber("cloud", "traverses", id, "start_azimuth", row.start_azimuth);
  const closingAzimuth = optFiniteNumber("cloud", "traverses", id, "closing_azimuth", row.closing_azimuth);
  const closingStationAngleDeg = optFiniteNumber("cloud", "traverses", id, "closing_station_angle_deg", row.closing_station_angle_deg);
  return {
    id,
    datasetId: reqString("cloud", "traverses", id, "dataset_id", row.dataset_id),
    name: reqString("cloud", "traverses", id, "name", row.name),
    type: reqEnum("cloud", "traverses", id, "type", row.type, TRAVERSE_TYPES),
    startPointCode: reqString("cloud", "traverses", id, "start_point_code", row.start_point_code),
    ...(backsightPointCode !== undefined ? { backsightPointCode } : {}),
    ...(startAzimuth !== undefined ? { startAzimuth } : {}),
    closingPointCode: reqString("cloud", "traverses", id, "closing_point_code", row.closing_point_code),
    ...(closingAzimuth !== undefined ? { closingAzimuth } : {}),
    ...(closingStationAngleDeg !== undefined ? { closingStationAngleDeg } : {}),
    legs: cloneJson<TraverseRun["legs"]>("cloud", "traverses", id, "legs", row.legs as TraverseRun["legs"]),
    angularMisclosure:
      row.angular_misclosure === null || row.angular_misclosure === undefined
        ? null
        : reqFiniteNumber("cloud", "traverses", id, "angular_misclosure", row.angular_misclosure),
    linearMisclosureE: reqFiniteNumber("cloud", "traverses", id, "linear_misclosure_e", row.linear_misclosure_e),
    linearMisclosureN: reqFiniteNumber("cloud", "traverses", id, "linear_misclosure_n", row.linear_misclosure_n),
    linearMisclosure: reqFiniteNumber("cloud", "traverses", id, "linear_misclosure", row.linear_misclosure),
    relativePrecision:
      row.relative_precision === null || row.relative_precision === undefined
        ? null
        : reqFiniteNumber("cloud", "traverses", id, "relative_precision", row.relative_precision),
    exceedsTolerance: reqBoolean("cloud", "traverses", id, "exceeds_tolerance", row.exceeds_tolerance),
    corrections: cloneJson<TraverseRun["corrections"]>("cloud", "traverses", id, "corrections", row.corrections as TraverseRun["corrections"]),
    adjustedCoordinates: cloneJson<TraverseRun["adjustedCoordinates"]>("cloud", "traverses", id, "adjusted_coordinates", row.adjusted_coordinates as TraverseRun["adjustedCoordinates"]),
    unadjustedCoordinates: cloneJson<TraverseRun["unadjustedCoordinates"]>("cloud", "traverses", id, "unadjusted_coordinates", row.unadjusted_coordinates as TraverseRun["unadjustedCoordinates"]),
    status: reqEnum("cloud", "traverses", id, "status", row.status, TRAVERSE_RUN_STATUSES),
    createdBy: reqString("cloud", "traverses", id, "created_by", row.created_by),
    createdAt: isoToEpoch("traverses", id, "created_at", row.created_at),
    updatedAt: isoToEpoch("traverses", id, "updated_at", row.updated_at),
    datasetVersion: reqFiniteNumber("cloud", "traverses", id, "dataset_version", row.dataset_version),
    crs: reqString("cloud", "traverses", id, "crs", row.crs),
    units: cloneJson<TraverseRun["units"]>("cloud", "traverses", id, "units", row.units as TraverseRun["units"]),
    adjustmentMethod: reqEnum("cloud", "traverses", id, "adjustment_method", row.adjustment_method, ["compass"] as const),
    computedAt: isoToEpoch("traverses", id, "computed_at", row.computed_at),
  };
}

// --- QA runs / issues ---------------------------------------------------------------

export function qaRunToCloud(run: QaRun): CloudRow {
  const id = reqString("local", "qaRuns", undefined, "id", run.id);
  return {
    id,
    dataset_id: reqString("local", "qaRuns", id, "datasetId", run.datasetId),
    name: reqString("local", "qaRuns", id, "name", run.name),
    dataset_version: reqFiniteNumber("local", "qaRuns", id, "datasetVersion", run.datasetVersion),
    crs: run.crs,
    units: cloneJson("local", "qaRuns", id, "units", run.units),
    parameters: cloneJson("local", "qaRuns", id, "parameters", run.parameters),
    examined: cloneJson("local", "qaRuns", id, "examined", run.examined),
    check_results: cloneJson("local", "qaRuns", id, "checkResults", run.checkResults),
    verdict: reqEnum("local", "qaRuns", id, "verdict", run.verdict, QA_VERDICTS),
    issue_counts: cloneJson("local", "qaRuns", id, "issueCounts", run.issueCounts),
    created_by: reqString("local", "qaRuns", id, "createdBy", run.createdBy),
    created_at: epochToIso("qaRuns", id, "createdAt", run.createdAt),
    computed_at: epochToIso("qaRuns", id, "computedAt", run.computedAt),
  };
}

export function qaRunFromCloud(value: unknown): QaRun {
  const row = asCloudRow("qaRuns", value);
  const id = reqString("cloud", "qaRuns", undefined, "id", row.id);
  return {
    id,
    datasetId: reqString("cloud", "qaRuns", id, "dataset_id", row.dataset_id),
    name: reqString("cloud", "qaRuns", id, "name", row.name),
    datasetVersion: reqFiniteNumber("cloud", "qaRuns", id, "dataset_version", row.dataset_version),
    crs: row.crs === null || row.crs === undefined
      ? null
      : reqString("cloud", "qaRuns", id, "crs", row.crs),
    units: cloneJson<QaRun["units"]>("cloud", "qaRuns", id, "units", row.units as QaRun["units"]),
    parameters: cloneJson<QaRun["parameters"]>("cloud", "qaRuns", id, "parameters", row.parameters as QaRun["parameters"]),
    examined: cloneJson<QaRun["examined"]>("cloud", "qaRuns", id, "examined", row.examined as QaRun["examined"]),
    checkResults: cloneJson<QaRun["checkResults"]>("cloud", "qaRuns", id, "check_results", row.check_results as QaRun["checkResults"]),
    verdict: reqEnum("cloud", "qaRuns", id, "verdict", row.verdict, QA_VERDICTS),
    issueCounts: cloneJson<QaRun["issueCounts"]>("cloud", "qaRuns", id, "issue_counts", row.issue_counts as QaRun["issueCounts"]),
    createdBy: reqString("cloud", "qaRuns", id, "created_by", row.created_by),
    createdAt: isoToEpoch("qaRuns", id, "created_at", row.created_at),
    computedAt: isoToEpoch("qaRuns", id, "computed_at", row.computed_at),
  };
}

export function qaIssueToCloud(issue: QaIssue): CloudRow {
  const id = reqString("local", "qaIssues", undefined, "id", issue.id);
  return {
    id,
    run_id: reqString("local", "qaIssues", id, "runId", issue.runId),
    dataset_id: reqString("local", "qaIssues", id, "datasetId", issue.datasetId),
    check_id: reqEnum("local", "qaIssues", id, "checkId", issue.checkId, QA_CHECK_IDS),
    severity: reqEnum("local", "qaIssues", id, "severity", issue.severity, QA_SEVERITIES),
    status: reqEnum("local", "qaIssues", id, "status", issue.status, QA_ISSUE_STATUSES),
    affected: cloneJson("local", "qaIssues", id, "affected", issue.affected),
    measured: cloneJson("local", "qaIssues", id, "measured", issue.measured),
    resolution_note: issue.resolutionNote ?? null,
    resolved_by: issue.resolvedBy ?? null,
    resolved_at:
      issue.resolvedAt === undefined
        ? null
        : epochToIso("qaIssues", id, "resolvedAt", issue.resolvedAt),
    created_at: epochToIso("qaIssues", id, "createdAt", issue.createdAt),
  };
}

export function qaIssueFromCloud(value: unknown): QaIssue {
  const row = asCloudRow("qaIssues", value);
  const id = reqString("cloud", "qaIssues", undefined, "id", row.id);
  const resolutionNote = optString("cloud", "qaIssues", id, "resolution_note", row.resolution_note);
  const resolvedBy = optString("cloud", "qaIssues", id, "resolved_by", row.resolved_by);
  const resolvedAt = optIsoToEpoch("qaIssues", id, "resolved_at", row.resolved_at);
  return {
    id,
    runId: reqString("cloud", "qaIssues", id, "run_id", row.run_id),
    datasetId: reqString("cloud", "qaIssues", id, "dataset_id", row.dataset_id),
    checkId: reqEnum("cloud", "qaIssues", id, "check_id", row.check_id, QA_CHECK_IDS),
    severity: reqEnum("cloud", "qaIssues", id, "severity", row.severity, QA_SEVERITIES),
    status: reqEnum("cloud", "qaIssues", id, "status", row.status, QA_ISSUE_STATUSES),
    affected: cloneJson<QaIssue["affected"]>("cloud", "qaIssues", id, "affected", row.affected as QaIssue["affected"]),
    measured: cloneJson<QaIssue["measured"]>("cloud", "qaIssues", id, "measured", row.measured as QaIssue["measured"]),
    ...(resolutionNote !== undefined ? { resolutionNote } : {}),
    ...(resolvedBy !== undefined ? { resolvedBy } : {}),
    ...(resolvedAt !== undefined ? { resolvedAt } : {}),
    createdAt: isoToEpoch("qaIssues", id, "created_at", row.created_at),
  };
}

// --- exports -------------------------------------------------------------------------

export function exportRecordToCloud(record: ExportRecord): CloudRow {
  const id = reqString("local", "exports", undefined, "id", record.id);
  return {
    id,
    dataset_id: reqString("local", "exports", id, "datasetId", record.datasetId),
    format: reqEnum("local", "exports", id, "format", record.format, EXPORT_FORMATS),
    kind: reqEnum("local", "exports", id, "kind", record.kind, EXPORT_KINDS),
    parameters: cloneJson("local", "exports", id, "parameters", record.parameters),
    dataset_version: reqFiniteNumber("local", "exports", id, "datasetVersion", record.datasetVersion),
    crs: record.crs,
    file_name: reqString("local", "exports", id, "fileName", record.fileName),
    file_hash: reqString("local", "exports", id, "fileHash", record.fileHash),
    file_size_bytes: reqFiniteNumber("local", "exports", id, "fileSizeBytes", record.fileSizeBytes),
    record_count: reqFiniteNumber("local", "exports", id, "recordCount", record.recordCount),
    created_by: reqString("local", "exports", id, "createdBy", record.createdBy),
    created_at: epochToIso("exports", id, "createdAt", record.createdAt),
  };
}

export function exportRecordFromCloud(value: unknown): ExportRecord {
  const row = asCloudRow("exports", value);
  const id = reqString("cloud", "exports", undefined, "id", row.id);
  return {
    id,
    datasetId: reqString("cloud", "exports", id, "dataset_id", row.dataset_id),
    format: reqEnum("cloud", "exports", id, "format", row.format, EXPORT_FORMATS),
    kind: reqEnum("cloud", "exports", id, "kind", row.kind, EXPORT_KINDS),
    parameters: cloneJson<ExportRecord["parameters"]>("cloud", "exports", id, "parameters", row.parameters as ExportRecord["parameters"]),
    datasetVersion: reqFiniteNumber("cloud", "exports", id, "dataset_version", row.dataset_version),
    crs: row.crs === null || row.crs === undefined
      ? null
      : reqString("cloud", "exports", id, "crs", row.crs),
    fileName: reqString("cloud", "exports", id, "file_name", row.file_name),
    fileHash: reqString("cloud", "exports", id, "file_hash", row.file_hash),
    fileSizeBytes: reqFiniteNumber("cloud", "exports", id, "file_size_bytes", row.file_size_bytes),
    recordCount: reqFiniteNumber("cloud", "exports", id, "record_count", row.record_count),
    createdBy: reqString("cloud", "exports", id, "created_by", row.created_by),
    createdAt: isoToEpoch("exports", id, "created_at", row.created_at),
  };
}

