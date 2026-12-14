/**
 * Tabular export writer — SURVEM-PS-07 P-02 (§5.2, D-65–D-67,
 * D-70, D-73, D-75).
 *
 * Pure serializer: snapshot + parameters in, file content out. No
 * Dexie, no scope/role checks (§6.3 — those are the application
 * layer's, P-03). CSV (comma) and TXT (tab) share the binding
 * column sets; XYZ is the minimal points-only field form. UTF-8
 * BOM leads CSV/TXT so Excel reads Arabic correctly and the PS-03
 * import parser (which strips BOM) re-imports the file (AC-06);
 * XYZ has no BOM and no header. CRLF line endings everywhere.
 */
import type { Observation, SurveyPoint } from "./types";
import type { TraverseRun } from "./traverse-types";
import type { QaIssue, QaRun } from "./qa-types";
import {
  ExportError,
  type ExportContent,
  type ExportParameters,
  type ExportSnapshot,
} from "./export-types";
import {
  qaCheckOrder,
  type ExportSelection,
} from "./export-shared";
import { requireExportable } from "./export-assess";
import {
  conversionHeaderLine,
  convertExportSnapshotPoints,
  formatConvertedAxes,
  resolveExportConversion,
} from "./export-convert";
import {
  formatExportNumber,
  formatExportTimestamp,
  sanitizeTabularText,
  stableStringify,
  tabularCell,
} from "./export-format";

const BOM = "\uFEFF";
const CRLF = "\r\n";

/** Binding point columns (§5.2); base names match PS-03 detection. */
export const EXPORT_POINT_COLUMNS = [
  "code",
  "easting",
  "northing",
  "elevation",
  "heightKind",
  "description",
  "sigmaE",
  "sigmaN",
  "sigmaH",
  "fix",
  "origin",
  "status",
  "crs",
  "createdAt",
  "updatedAt",
] as const;

/** Text cell: formula-like values neutralized (P-07 m2, §5.2). */
const txt = sanitizeTabularText;

function num(value: number | undefined | null): string {
  return value === undefined || value === null
    ? ""
    : formatExportNumber(value);
}

function pointRow(
  point: SurveyPoint,
  datasetCrs: string | null,
  convertedAxes?: [string, string],
): string[] {
  return [
    txt(point.code),
    // Converted coordinates at declared §5.3 precision
    // (PS-09); stored coordinates at full precision (D-70).
    convertedAxes?.[0] ?? formatExportNumber(point.easting),
    convertedAxes?.[1] ?? formatExportNumber(point.northing),
    num(point.elevation),
    txt(point.heightKind),
    txt(point.description ?? ""),
    num(point.accuracy?.sigmaE),
    num(point.accuracy?.sigmaN),
    num(point.accuracy?.sigmaH),
    txt(point.accuracy?.fix ?? ""),
    txt(point.origin),
    txt(point.status),
    // Dataset CRS at export time; empty when undeclared (§5.6) —
    // never a CRS invented for the file.
    txt(datasetCrs ?? ""),
    formatExportTimestamp(point.createdAt),
    formatExportTimestamp(point.updatedAt),
  ];
}

const OBSERVATION_COLUMNS = [
  "targetCode",
  "pointId",
  "method",
  "instrument",
  "measuredAt",
  "status",
  "notes",
  "sourceRecordId",
  "createdBy",
  "createdAt",
] as const;

function observationTable(observations: Observation[]): {
  header: string[];
  rows: string[][];
} {
  // Union of value keys across the exported records, alphabetical
  // (§5.2) — deterministic because it derives from the data by a
  // declared rule.
  const keys = new Set<string>();
  for (const observation of observations) {
    for (const key of Object.keys(observation.values)) keys.add(key);
  }
  const valueKeys = Array.from(keys).sort();
  const header = [
    ...OBSERVATION_COLUMNS,
    ...valueKeys.map((key) => `value.${key}`),
  ];
  const rows = observations.map((o) => [
    txt(o.targetCode),
    txt(o.pointId ?? ""),
    txt(o.method),
    txt(o.instrument),
    formatExportTimestamp(o.measuredAt),
    txt(o.status),
    txt(o.notes ?? ""),
    txt(o.sourceRecordId ?? ""),
    txt(o.createdBy),
    formatExportTimestamp(o.createdAt),
    ...valueKeys.map((key) => num(o.values[key])),
  ]);
  return { header, rows };
}

const TRAVERSE_COLUMNS = [
  "runName",
  "runType",
  "runStatus",
  "stationCode",
  "adjustedEasting",
  "adjustedNorthing",
  "unadjustedEasting",
  "unadjustedNorthing",
  "correctionE",
  "correctionN",
  "angularMisclosureDeg",
  "linearMisclosureM",
  "relativePrecision",
  "exceedsTolerance",
  "datasetVersion",
  "crs",
] as const;

function traverseRows(runs: TraverseRun[]): string[][] {
  const rows: string[][] = [];
  for (const run of runs) {
    run.adjustedCoordinates.forEach((station, i) => {
      const unadjusted = run.unadjustedCoordinates[i];
      const correction = run.corrections[i];
      // Lengths/codes were proven consistent by the assessment;
      // this guard keeps the writer honest if called around it.
      if (unadjusted === undefined || correction === undefined) {
        throw new ExportError(
          "export-unrepresentable",
          `traverse run "${run.name}" has inconsistent station data`,
        );
      }
      rows.push([
        txt(run.name),
        txt(run.type),
        txt(run.status),
        txt(station.stationCode),
        formatExportNumber(station.easting),
        formatExportNumber(station.northing),
        formatExportNumber(unadjusted.easting),
        formatExportNumber(unadjusted.northing),
        formatExportNumber(correction.dE),
        formatExportNumber(correction.dN),
        num(run.angularMisclosure),
        formatExportNumber(run.linearMisclosure),
        num(run.relativePrecision),
        run.exceedsTolerance ? "true" : "false",
        formatExportNumber(run.datasetVersion),
        txt(run.crs),
      ]);
    });
  }
  return rows;
}

const QA_RUN_COLUMNS = [
  "runName",
  "runDatasetVersion",
  "crs",
  "verdict",
  "errorCount",
  "warningCount",
  "infoCount",
  "checkId",
  "checkStatus",
  "issueCount",
  "storedIssueCount",
  "skipReason",
] as const;

function qaRunRows(runs: QaRun[]): string[][] {
  const rows: string[][] = [];
  for (const run of runs) {
    const checks = [...run.checkResults].sort(
      (a, b) => qaCheckOrder(a.checkId) - qaCheckOrder(b.checkId),
    );
    for (const check of checks) {
      rows.push([
        txt(run.name),
        formatExportNumber(run.datasetVersion),
        txt(run.crs ?? ""),
        txt(run.verdict),
        formatExportNumber(run.issueCounts.error),
        formatExportNumber(run.issueCounts.warning),
        formatExportNumber(run.issueCounts.info),
        txt(check.checkId),
        txt(check.status),
        formatExportNumber(check.issueCount),
        formatExportNumber(check.storedIssueCount),
        txt(check.skipReason ?? ""),
      ]);
    }
  }
  return rows;
}

const QA_ISSUE_COLUMNS = [
  "runName",
  "checkId",
  "severity",
  "status",
  "affectedCodes",
  "affected",
  "measured",
  "resolutionNote",
  "resolvedBy",
  "resolvedAt",
  "createdAt",
] as const;

function qaIssueRow(runName: string, issue: QaIssue): string[] {
  return [
    txt(runName),
    txt(issue.checkId),
    txt(issue.severity),
    txt(issue.status),
    txt(
      issue.affected
        .map((record) => record.code)
        .filter((code): code is string => code !== undefined)
        .join(";"),
    ),
    txt(stableStringify(issue.affected)),
    txt(stableStringify(issue.measured)),
    txt(issue.resolutionNote ?? ""),
    txt(issue.resolvedBy ?? ""),
    issue.resolvedAt === undefined
      ? ""
      : formatExportTimestamp(issue.resolvedAt),
    formatExportTimestamp(issue.createdAt),
  ];
}

function tableFor(
  snapshot: ExportSnapshot,
  selection: ExportSelection,
  parameters: ExportParameters,
): { header: string[]; rows: string[][] } {
  switch (selection.kind) {
    case "points": {
      const conversion = resolveExportConversion(snapshot, parameters);
      if (conversion.kind === "converted") {
        const batch = convertExportSnapshotPoints(
          snapshot,
          selection.points,
          parameters,
          conversion.context,
        );
        const axesByCode = new Map(
          batch.converted.map((entry) => [
            entry.point.code,
            formatConvertedAxes(entry.coordinate, conversion.context.targetCrs),
          ]),
        );
        return {
          header: [...EXPORT_POINT_COLUMNS],
          rows: selection.points.map((point) =>
            pointRow(
              point,
              conversion.context.targetCrs,
              axesByCode.get(point.code),
            ),
          ),
        };
      }
      return {
        header: [...EXPORT_POINT_COLUMNS],
        rows: selection.points.map((point) =>
          pointRow(point, snapshot.crs?.id ?? null),
        ),
      };
    }
    case "observations":
      return observationTable(selection.observations);
    case "traverse-runs":
      return { header: [...TRAVERSE_COLUMNS], rows: traverseRows(selection.runs) };
    case "qa-runs":
      return { header: [...QA_RUN_COLUMNS], rows: qaRunRows(selection.runs) };
    case "qa-issues":
      return {
        header: [...QA_ISSUE_COLUMNS],
        rows: selection.groups.flatMap((group) =>
          group.issues.map((issue) => qaIssueRow(group.run.name, issue)),
        ),
      };
  }
}

/**
 * Serialize a tabular export (csv/txt/xyz). Throws the first
 * assessment problem as a named `ExportError` — ineligible CRS
 * never applies here (tabular carries any CRS with declaration,
 * D-68), but invalid combinations and unrepresentable records
 * refuse the whole generation (FR-10).
 */
export function serializeTabularExport(
  snapshot: ExportSnapshot,
  parameters: ExportParameters,
): ExportContent {
  if (
    parameters.format !== "csv" &&
    parameters.format !== "txt" &&
    parameters.format !== "xyz"
  ) {
    throw new ExportError(
      "invalid-export-combination",
      `tabular writer cannot write ${parameters.format}`,
    );
  }
  const { assessment, selection } = requireExportable(snapshot, parameters);
  const conversion = resolveExportConversion(snapshot, parameters);
  let content: string;
  if (parameters.format === "xyz") {
    // Points only, no header, no BOM (§5.2); elevation presence and
    // whitespace-free codes were proven by the assessment. XYZ
    // has no header to carry conversion context (§4.3) — the
    // stored export record carries it; coordinates convert at
    // declared precision.
    const points = selection.kind === "points" ? selection.points : [];
    const axesByCode =
      conversion.kind === "converted"
        ? new Map(
            convertExportSnapshotPoints(
              snapshot,
              points,
              parameters,
              conversion.context,
            ).converted.map(
              (entry) => [
                entry.point.code,
                formatConvertedAxes(
                  entry.coordinate,
                  conversion.context.targetCrs,
                ),
              ],
            ),
          )
        : null;
    content = points
      .map((point) => {
        const axes = axesByCode?.get(point.code);
        const first = axes?.[0] ?? formatExportNumber(point.easting);
        const second = axes?.[1] ?? formatExportNumber(point.northing);
        return `${point.code} ${first} ${second} ${formatExportNumber(point.elevation ?? 0)}${CRLF}`;
      })
      .join("");
  } else {
    const delimiter = parameters.format === "csv" ? "," : "\t";
    const { header, rows } = tableFor(snapshot, selection, parameters);
    const lines = [header, ...rows].map((row) =>
      row.map((cell) => tabularCell(cell, delimiter)).join(delimiter),
    );
    // Converted files declare their conversion in a leading
    // comment line (§4.3); the import parser skips leading
    // `#` lines, so a converted CSV re-imports cleanly.
    const headerComment =
      conversion.kind === "converted"
        ? `# SURVEM ${conversionHeaderLine(conversion.context)}${CRLF}`
        : "";
    content = `${BOM}${headerComment}${lines.join(CRLF)}${CRLF}`;
  }
  return {
    content,
    warnings: assessment.warnings,
    recordCount: assessment.recordCount,
    archivedCount: assessment.archivedCount,
  };
}
