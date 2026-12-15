/**
 * Tabular export writer — SURVEM-PS-07 P-02 (§5.2, D-65–D-67,
 * D-70, D-73, D-75).
 *
 * Pure serializer: snapshot + parameters in, file content out. No
 * Dexie, no scope/role checks (§6.3 — those are the application
 * layer's, P-03). CSV (comma) and TXT (tab) share the binding
 * column sets; XYZ is the minimal field form (points, and since
 * PS-12 D-148 leveling stations as code + adjusted elevation). UTF-8
 * BOM leads CSV/TXT so Excel reads Arabic correctly and the PS-03
 * import parser (which strips BOM) re-imports the file (AC-06);
 * XYZ has no BOM and no header — except a converted XYZ,
 * whose leading `#` context line the import parser skips
 * (PS-09 P-08 M1). CRLF line endings everywhere.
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
import { qaCheckOrder, type ExportSelection } from "./export-shared";
import { requireExportable } from "./export-assess";
import { approvalHeaderLine } from "./review-state";
import { STAKEOUT_COLUMNS, stakeoutRows } from "./export-stakeout";
import {
  SURFACE_TRIANGLE_COLUMNS,
  surfaceTriangleRows,
} from "./export-surface";
import { VOLUME_RECORD_COLUMNS, volumeRecordRows } from "./export-volume";
import { TASK_COLUMNS, taskRows } from "./export-tasks";
import {
  LEVELING_COLUMNS,
  levelingRows,
  levelingXyzRows,
} from "./export-leveling";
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
        // Join by input index, never by code (P-08 M2).
        const axesByIndex: Array<[string, string] | undefined> = [];
        for (const entry of batch.converted) {
          axesByIndex[entry.index] = formatConvertedAxes(
            entry.coordinate,
            conversion.context.targetCrs,
          );
        }
        // Axis/sigma headers follow the target (FR-10, m5):
        // longitude/latitude on degree values, and sigmas
        // renamed to declare they are source-CRS metres, not
        // transformed. Import detection binds both forms.
        const geographic = conversion.context.targetCrs === "EPSG:4326";
        const header = EXPORT_POINT_COLUMNS.map((column) => {
          if (geographic && column === "easting") return "longitude";
          if (geographic && column === "northing") return "latitude";
          if (column === "sigmaE") return "sigmaE_source_metres";
          if (column === "sigmaN") return "sigmaN_source_metres";
          if (column === "sigmaH") return "sigmaH_source_metres";
          return column;
        });
        return {
          header,
          rows: selection.points.map((point, index) =>
            pointRow(point, conversion.context.targetCrs, axesByIndex[index]),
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
    case "leveling-runs":
      return {
        header: [...LEVELING_COLUMNS],
        rows: levelingRows(selection.runs),
      };
    case "stakeout-runs":
      return {
        header: [...STAKEOUT_COLUMNS],
        rows: stakeoutRows(selection.runs),
      };
    case "surface-triangles":
      return {
        header: [...SURFACE_TRIANGLE_COLUMNS],
        rows: surfaceTriangleRows(selection.surfaces),
      };
    case "surface-contours":
      // DXF only (D-207) — parameterProblems refuses tabular.
      return { header: [], rows: [] };
    case "volume-records":
      return { header: [...VOLUME_RECORD_COLUMNS], rows: volumeRecordRows(selection.volumes) };
    case "tasks":
      return { header: [...TASK_COLUMNS], rows: taskRows(selection.tasks) };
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
  // PS-14 D-171: approval/unapproved header segment, present
  // whenever the application layer supplied the mark.
  const approvalSegment =
    snapshot.approval !== undefined
      ? approvalHeaderLine(snapshot.approval, snapshot.datasetVersion)
      : null;
  let content: string;
  if (parameters.format === "xyz") {
    // Points only, no BOM (§5.2); elevation presence and
    // whitespace-free codes were proven by the assessment. An
    // unconverted XYZ stays headerless exactly as PS-07. A
    // converted XYZ carries one leading `#` context line
    // (PS-09 §4.3, P-08 M1): invariant 8 — the recipient
    // knows the file was converted, from where to where,
    // under which parameters, without returning to the
    // system. The PS-03 import parser skips leading `#`
    // lines, so the file still re-imports.
    if (selection.kind === "leveling-runs") {
      // PS-12 D-148: code + adjusted elevation per station.
      content =
        (approvalSegment !== null
          ? `# SURVEM ${approvalSegment}${CRLF}`
          : "") +
        levelingXyzRows(selection.runs)
          .map((row) => `${row}${CRLF}`)
          .join("");
      return {
        content,
        warnings: assessment.warnings,
        recordCount: assessment.recordCount,
        archivedCount: assessment.archivedCount,
      };
    }
    const points = selection.kind === "points" ? selection.points : [];
    const axesByIndex: Array<[string, string] | undefined> = [];
    if (conversion.kind === "converted") {
      for (const entry of convertExportSnapshotPoints(
        snapshot,
        points,
        parameters,
        conversion.context,
      ).converted) {
        axesByIndex[entry.index] = formatConvertedAxes(
          entry.coordinate,
          conversion.context.targetCrs,
        );
      }
    }
    const rows = points
      .map((point, index) => {
        const axes = axesByIndex[index];
        const first = axes?.[0] ?? formatExportNumber(point.easting);
        const second = axes?.[1] ?? formatExportNumber(point.northing);
        return `${point.code} ${first} ${second} ${formatExportNumber(point.elevation ?? 0)}${CRLF}`;
      })
      .join("");
    const leadingParts: string[] = [];
    if (conversion.kind === "converted") {
      leadingParts.push(conversionHeaderLine(conversion.context));
    }
    if (approvalSegment !== null) leadingParts.push(approvalSegment);
    if (conversion.kind === "converted") {
      leadingParts.push(
        `row format: code ${conversion.context.targetCrs === "EPSG:4326" ? "longitude latitude" : "easting northing"} elevation(metres)`,
      );
    }
    content =
      leadingParts.length > 0
        ? `# SURVEM ${leadingParts.join("; ")}${CRLF}${rows}`
        : rows;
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
      (conversion.kind === "converted"
        ? `# SURVEM ${conversionHeaderLine(conversion.context)}${CRLF}`
        : "") +
      (approvalSegment !== null
        ? `# SURVEM ${approvalSegment}${CRLF}`
        : "");
    content = `${BOM}${headerComment}${lines.join(CRLF)}${CRLF}`;
  }
  return {
    content,
    warnings: assessment.warnings,
    recordCount: assessment.recordCount,
    archivedCount: assessment.archivedCount,
  };
}
