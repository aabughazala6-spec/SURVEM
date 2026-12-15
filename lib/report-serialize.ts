/**
 * Report parameter normalization + canonical serialization + hash —
 * SURVEM-PS-13 P-02 (§5.2, D-152/D-156/D-162).
 *
 * Normalization runs first everywhere (preview, binding, record):
 * irrelevant choices are forced to their effective values
 * (landscape is coordinate-only D-158, includeArchived is
 * coordinate-only, a coordinate report has no source run), so the
 * record can never claim parameters that did not produce the
 * report (the PS-07 m7 pattern). Invalid shapes are named
 * `ReportError`s before any snapshot read.
 *
 * The content hash is SHA-256 over the canonical serialization:
 * recursively sorted keys (stableStringify), formatted text rows,
 * NO generation time and NO generator inside (D-162) — those are
 * printed from the record, outside the hashed model.
 */
import { stableStringify } from "./export-format";
import { sha256Hex } from "./import-parse";
import {
  REPORT_LANGUAGES,
  REPORT_ORIENTATIONS,
  REPORT_PARAMETER_BOUNDS,
  REPORT_TYPES,
  ReportError,
  type ReportModel,
  type ReportParameters,
} from "./report-types";

function invalid(message: string): ReportError {
  return new ReportError("invalid-report-parameter", message);
}

/**
 * Validate + normalize raw parameters to the effective choices.
 * Throws `ReportError` (`invalid-report-parameter`) on a bad enum,
 * a missing source run for a run report, or an over-long
 * organization name. A blank organization name means none.
 */
export function normalizeReportParameters(
  raw: ReportParameters,
): ReportParameters {
  if (!(REPORT_TYPES as readonly string[]).includes(raw.reportType)) {
    throw invalid(`unknown report type ${String(raw.reportType)}`);
  }
  if (!(REPORT_LANGUAGES as readonly string[]).includes(raw.language)) {
    throw invalid(`unknown report language ${String(raw.language)}`);
  }
  if (
    !(REPORT_ORIENTATIONS as readonly string[]).includes(raw.orientation)
  ) {
    throw invalid(`unknown report orientation ${String(raw.orientation)}`);
  }
  const isCoordinate = raw.reportType === "coordinate-table";
  const isSourceLess = isCoordinate || raw.reportType === "field-day";
  const sourceRecordId =
    raw.sourceRecordId === null || raw.sourceRecordId === undefined
      ? null
      : String(raw.sourceRecordId).trim();
  if (!isSourceLess && (sourceRecordId === null || sourceRecordId === "")) {
    throw invalid("report requires a source run");
  }
  const organizationName =
    raw.organizationName === undefined
      ? undefined
      : raw.organizationName.trim();
  if (
    organizationName !== undefined &&
    organizationName.length >
      REPORT_PARAMETER_BOUNDS.organizationNameMaxLength
  ) {
    throw invalid(
      `organization name exceeds ${REPORT_PARAMETER_BOUNDS.organizationNameMaxLength} characters`,
    );
  }
  const isSurface = raw.reportType === "surface";
  const contourIntervalM = raw.contourIntervalM ?? 1;
  if (
    isSurface &&
    (!Number.isFinite(contourIntervalM) || contourIntervalM <= 0)
  ) {
    throw invalid(
      "contour interval must be finite and above 0 metres",
    );
  }
  return {
    reportType: raw.reportType,
    sourceRecordId: isSourceLess ? null : sourceRecordId,
    language: raw.language,
    includeArchived: isCoordinate ? raw.includeArchived === true : false,
    orientation: isCoordinate ? raw.orientation : "portrait",
    ...(organizationName !== undefined && organizationName !== ""
      ? { organizationName }
      : {}),
    ...(isSurface ? { contourIntervalM } : {}),
  };
}

/** True when two normalized parameter sets are the same choices. */
export function reportParametersEqual(
  a: ReportParameters,
  b: ReportParameters,
): boolean {
  return (
    a.reportType === b.reportType &&
    a.sourceRecordId === b.sourceRecordId &&
    a.language === b.language &&
    a.includeArchived === b.includeArchived &&
    a.orientation === b.orientation &&
    (a.organizationName ?? null) === (b.organizationName ?? null) &&
    (a.contourIntervalM ?? null) === (b.contourIntervalM ?? null)
  );
}

/**
 * Canonical serialization of the content model (D-162): sorted
 * keys at every level, array order as built (deterministic by
 * construction). This exact string is what the hash covers and
 * what regeneration must reproduce.
 */
export function serializeReportModel(model: ReportModel): string {
  return stableStringify(model);
}

/** SHA-256 (64 hex) of the canonical model serialization. */
export async function hashReportModel(model: ReportModel): Promise<string> {
  const bytes = new TextEncoder().encode(serializeReportModel(model));
  return sha256Hex(
    bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer,
  );
}
