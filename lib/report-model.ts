/**
 * Pure report model builders — SURVEM-PS-13 P-02 (§5.2, D-151–D-164).
 *
 * One builder per generated type, from stored records exactly as
 * stored (D-153: no recompute — a QA verdict, a misclosure, an
 * adjusted coordinate is rendered, never re-derived). The model is
 * deterministic (D-162): coordinate rows sort by code then id
 * (codepoint, never locale), QA issues keep stored order, traverse /
 * leveling stations keep walk order. Same snapshot + parameters +
 * language = same model = same hash, in any UI language.
 *
 * Formatting (D-29 display rules, D-164): metres 3 dp, angles 4 dp,
 * Western digits always; summary engineering values that judge a
 * verdict (misclosures, tolerances) keep canonical full precision so
 * the printed number is the stored number. Enum cells are
 * `enum:<group>:<value>` tokens translated at print time.
 */
import { byCodeThenId, formatExportNumber, stableStringify } from "./export-format";
import type { LevelingRun } from "./leveling-types";
import type { QaIssue, QaRun } from "./qa-types";
import {
  ReportError,
  type ReportHeader,
  type ReportModel,
  type ReportParameters,
  type ReportSection,
  type ReportSnapshot,
  type ReportSummaryEntry,
} from "./report-types";
import { buildStakeoutReportModel } from "./report-stakeout";
import { buildSurfaceReportModel } from "./report-surface";
import { buildVolumeReportModel } from "./report-volume";
import { buildCloudReportModel } from "./report-cloud";
import { buildFieldDayReportModel } from "./report-field";
import type { TraverseRun } from "./traverse-types";
import type { ApprovalMark } from "./review-types";
import type { SurveyPoint } from "./types";

/** Metres, 3 dp (D-29); -0 normalized so "-0.000" never prints. */
export function formatReportMetres(value: number): string {
  if (!Number.isFinite(value)) {
    throw new ReportError(
      "report-unrepresentable",
      `non-finite value ${String(value)} cannot be reported`,
    );
  }
  const text = value.toFixed(3);
  return text === "-0.000" ? "0.000" : text;
}

/** Degrees, 4 dp (D-29 azimuth rule). */
export function formatReportDegrees(value: number): string {
  if (!Number.isFinite(value)) {
    throw new ReportError(
      "report-unrepresentable",
      `non-finite value ${String(value)} cannot be reported`,
    );
  }
  const text = value.toFixed(4);
  return text === "-0.0000" ? "0.0000" : text;
}

/** Canonical full-precision value for verdict-bearing summaries. */
function exact(value: number): string {
  try {
    return formatExportNumber(value);
  } catch {
    throw new ReportError(
      "report-unrepresentable",
      `non-finite value ${String(value)} cannot be reported`,
    );
  }
}

function enumToken(group: string, value: string): string {
  return `enum:${group}:${value}`;
}

/**
 * Free user text carried in a cell/summary value (PS-13 P-07
 * minor: enum-token injection). A point description literally
 * reading `enum:qaVerdict:pass` must print as typed, never
 * resolve through the dictionary as if the builder emitted a
 * verdict token. Builder-emitted tokens are the only unescaped
 * `enum:` values; free text starting with that prefix is
 * escaped `enum\:` and the print/preview resolver unescapes it.
 */
export function freeText(value: string): string {
  return value.startsWith("enum:") ? `enum\\:${value.slice(5)}` : value;
}

/** Stored epoch ms as ISO text (language-neutral, hash-stable). */
function isoTime(epochMs: number): string {
  return new Date(epochMs).toISOString();
}

interface SourceContext {
  name: string;
  /** Run's stored compute-time dataset version (M4). */
  datasetVersion: number;
  /** Run's stored compute-time CRS (M4). */
  crs: string | null;
  computedAt: number;
}

/** Unapproved mark when the snapshot carries none (pure layer). */
const UNAPPROVED_MARK: ApprovalMark = {
  status: "unapproved", recordId: null, approvedBy: null,
  approvedAt: null, datasetVersion: null, qaVerdict: null,
  selfApproval: false, previousVersionApproval: false,
  previousVersion: null,
};

function header(
  snapshot: ReportSnapshot,
  parameters: ReportParameters,
  source: SourceContext | null,
): ReportHeader {
  return {
    projectName: snapshot.projectName,
    datasetName: snapshot.datasetName,
    datasetType: snapshot.datasetType,
    // M4: a run report binds the run's version/CRS; only a
    // coordinate table binds the current snapshot's.
    datasetVersion: source?.datasetVersion ?? snapshot.datasetVersion,
    crs: source !== null ? source.crs : snapshot.crs,
    organizationName: parameters.organizationName ?? null,
    sourceName: source?.name ?? null,
    sourceComputedAt: source?.computedAt ?? null,
    approval: snapshot.approval ?? UNAPPROVED_MARK,
  };
}

function section(
  title: string,
  columns: string[],
  rows: string[][],
): ReportSection {
  return { title, columns, rows, totalRows: rows.length };
}

function baseModel(
  snapshot: ReportSnapshot,
  parameters: ReportParameters,
  source: SourceContext | null,
): Omit<ReportModel, "summary" | "sections" | "recordCount" | "archivedCount"> {
  const warnings: string[] = [];
  // Archived-at-generation and current-vs-run divergence are
  // deliberately NOT model warnings (M3/M4): they are shown from
  // the record / current context outside the hash, so later
  // archiving or dataset movement cannot break regeneration.
  const effectiveCrs = source !== null ? source.crs : snapshot.crs;
  if (effectiveCrs === null) warnings.push("undeclared-crs");
  // PS-14 D-171/D-170: unapproved is a declared warning.
  const approval = snapshot.approval ?? UNAPPROVED_MARK;
  if (approval.status === "unapproved") {
    warnings.push(
      approval.previousVersionApproval
        ? "approval-previous-version"
        : "unapproved",
    );
  } else if (
    source !== null &&
    approval.datasetVersion !== source.datasetVersion
  ) {
    // Run-source tension, declared in the hashed model
    // (P-07 minor): the approval covers the CURRENT dataset
    // version at generation; a run report's content/header
    // bind the source run's version. The approval never
    // certifies the source version, and the report says so.
    warnings.push("approval-source-version-differs");
  }
  return {
    reportType: parameters.reportType,
    language: parameters.language,
    orientation: parameters.orientation,
    header: header(snapshot, parameters, source),
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Coordinate table (D-151)
// ---------------------------------------------------------------------------

function pointRow(point: SurveyPoint): string[] {
  return [
    freeText(point.code),
    formatReportMetres(point.easting),
    formatReportMetres(point.northing),
    point.elevation === null ? "" : formatReportMetres(point.elevation),
    enumToken("heightKind", point.heightKind),
    enumToken("pointOrigin", point.origin),
    enumToken("pointStatus", point.status),
    freeText(point.description ?? ""),
  ];
}

function buildCoordinateModel(
  snapshot: ReportSnapshot,
  parameters: ReportParameters,
): ReportModel {
  const selected = snapshot.points
    .filter((p) => parameters.includeArchived || p.status === "active")
    .sort(byCodeThenId);
  const archivedCount = selected.filter((p) => p.status === "archived").length;
  const model = baseModel(snapshot, parameters, null);
  if (selected.length === 0) model.warnings.push("empty-report");
  const summary: ReportSummaryEntry[] = [
    { label: "pointCount", value: String(selected.length) },
    { label: "archivedCount", value: String(archivedCount) },
  ];
  return {
    ...model,
    summary,
    sections: [
      section(
        "coordinates",
        ["code", "easting", "northing", "elevation", "heightKind", "origin", "status", "description"],
        selected.map(pointRow),
      ),
    ],
    recordCount: selected.length,
    archivedCount,
  };
}

// ---------------------------------------------------------------------------
// QA report (D-151) — stored verdict, checks, issues as stored
// ---------------------------------------------------------------------------

function issueRow(issue: QaIssue): string[] {
  const affected = issue.affected
    .map((a) => a.code ?? a.id ?? a.kind)
    .join(", ");
  return [
    enumToken("qaCheck", issue.checkId),
    enumToken("qaSeverity", issue.severity),
    enumToken("qaIssueStatus", issue.status),
    freeText(affected),
    stableStringify(issue.measured),
    freeText(issue.resolutionNote ?? ""),
    // Resolution provenance as stored (P-07 minor omission).
    freeText(issue.resolvedBy ?? ""),
    issue.resolvedAt === undefined ? "" : isoTime(issue.resolvedAt),
  ];
}

function buildQaModel(
  snapshot: ReportSnapshot,
  parameters: ReportParameters,
  run: QaRun,
): ReportModel {
  const model = baseModel(snapshot, parameters, {
    name: run.name,
    datasetVersion: run.datasetVersion,
    crs: run.crs,
    computedAt: run.computedAt,
  });
  const storedIssues = snapshot.qaIssues.length;
  const exactIssues =
    run.issueCounts.error + run.issueCounts.warning + run.issueCounts.info;
  if (exactIssues > storedIssues) model.warnings.push("qa-issues-capped");
  const summary: ReportSummaryEntry[] = [
    { label: "verdict", value: enumToken("qaVerdict", run.verdict) },
    { label: "issueCounts", value: `${run.issueCounts.error} / ${run.issueCounts.warning} / ${run.issueCounts.info}` },
    { label: "examinedPoints", value: String(run.examined.points) },
    { label: "examinedObservations", value: String(run.examined.observations) },
    { label: "examinedTraverses", value: String(run.examined.traverseRuns) },
    { label: "examinedLeveling", value: String(run.examined.levelingRuns ?? 0) },
    { label: "parameters", value: stableStringify(run.parameters) },
    { label: "computedAt", value: isoTime(run.computedAt) },
    { label: "runCrs", value: run.crs ?? "" },
  ];
  const checkRows = run.checkResults.map((check) => [
    enumToken("qaCheck", check.checkId),
    enumToken("qaCheckStatus", check.status),
    String(check.issueCount),
    String(check.storedIssueCount),
    freeText(check.skipReason ?? (check.notes ?? []).join("; ")),
  ]);
  return {
    ...model,
    summary,
    sections: [
      section("qaChecks", ["check", "status", "issueCount", "storedIssueCount", "note"], checkRows),
      section(
        "qaIssues",
        ["check", "severity", "status", "affected", "measured", "resolutionNote", "resolvedBy", "resolvedAt"],
        snapshot.qaIssues.map(issueRow),
      ),
    ],
    recordCount: storedIssues,
    archivedCount: 0,
  };
}

// ---------------------------------------------------------------------------
// Traverse calculation report (D-151) — stored closure + stations
// ---------------------------------------------------------------------------

function buildTraverseModel(
  snapshot: ReportSnapshot,
  parameters: ReportParameters,
  run: TraverseRun,
): ReportModel {
  const model = baseModel(snapshot, parameters, {
    name: run.name,
    datasetVersion: run.datasetVersion,
    crs: run.crs,
    computedAt: run.computedAt,
  });
  if (run.exceedsTolerance) model.warnings.push("exceeds-tolerance");
  const summary: ReportSummaryEntry[] = [
    { label: "traverseType", value: enumToken("traverseType", run.type) },
    { label: "startPoint", value: freeText(run.startPointCode) },
    { label: "closingPoint", value: freeText(run.closingPointCode) },
    // Orientation provenance as stored (P-07 minor omission):
    // backsight point and/or azimuths exactly as recorded.
    { label: "backsightPoint", value: freeText(run.backsightPointCode ?? "") },
    {
      label: "startAzimuthDeg",
      value: run.startAzimuth === undefined ? "" : exact(run.startAzimuth),
    },
    {
      label: "closingAzimuthDeg",
      value: run.closingAzimuth === undefined ? "" : exact(run.closingAzimuth),
    },
    {
      label: "closingStationAngleDeg",
      value:
        run.closingStationAngleDeg === undefined
          ? ""
          : exact(run.closingStationAngleDeg),
    },
    {
      label: "angularMisclosureDeg",
      value: run.angularMisclosure === null ? "" : exact(run.angularMisclosure),
    },
    { label: "linearMisclosureM", value: exact(run.linearMisclosure) },
    { label: "linearMisclosureE", value: exact(run.linearMisclosureE) },
    { label: "linearMisclosureN", value: exact(run.linearMisclosureN) },
    {
      label: "relativePrecision",
      value: run.relativePrecision === null ? "1:∞" : `1:${exact(run.relativePrecision)}`,
    },
    { label: "adjustmentMethod", value: freeText(run.adjustmentMethod) },
    { label: "runStatus", value: enumToken("runStatus", run.status) },
    { label: "computedAt", value: isoTime(run.computedAt) },
    { label: "runCrs", value: run.crs },
  ];
  const legRows = run.legs.map((leg) => [
    freeText(leg.fromCode),
    freeText(leg.toCode),
    formatReportDegrees(leg.angleDeg),
    formatReportMetres(leg.horizontalDistance),
  ]);
  // Index-aligned, never code-keyed: a closed run's closing
  // station repeats the start code with a different correction.
  const stationRows = run.adjustedCoordinates.map((station, index) => {
    const correction = run.corrections[index];
    const unadjusted = run.unadjustedCoordinates[index];
    return [
      freeText(station.stationCode),
      unadjusted === undefined ? "" : formatReportMetres(unadjusted.easting),
      unadjusted === undefined ? "" : formatReportMetres(unadjusted.northing),
      correction === undefined ? "" : formatReportMetres(correction.dE),
      correction === undefined ? "" : formatReportMetres(correction.dN),
      formatReportMetres(station.easting),
      formatReportMetres(station.northing),
    ];
  });
  return {
    ...model,
    summary,
    sections: [
      section("traverseLegs", ["from", "to", "angleDeg", "distanceM"], legRows),
      section(
        "traverseStations",
        ["code", "unadjustedE", "unadjustedN", "correctionE", "correctionN", "easting", "northing"],
        stationRows,
      ),
    ],
    recordCount: stationRows.length,
    archivedCount: 0,
  };
}

// ---------------------------------------------------------------------------
// Leveling calculation report (D-151) — stored closure + stations
// ---------------------------------------------------------------------------

function buildLevelingModel(
  snapshot: ReportSnapshot,
  parameters: ReportParameters,
  run: LevelingRun,
): ReportModel {
  const model = baseModel(snapshot, parameters, {
    name: run.name,
    datasetVersion: run.datasetVersion,
    crs: run.crs,
    computedAt: run.computedAt,
  });
  if (run.exceedsTolerance) model.warnings.push("exceeds-tolerance");
  for (const warning of run.warnings) {
    model.warnings.push(`stored:${warning}`);
  }
  const summary: ReportSummaryEntry[] = [
    { label: "levelingType", value: enumToken("levelingType", run.type) },
    { label: "startPoint", value: freeText(run.startCode) },
    { label: "closingPoint", value: freeText(run.closingCode) },
    // Benchmark elevations as stored (P-07 minor omission).
    { label: "startElevationM", value: exact(run.startElevationM) },
    { label: "closingElevationM", value: exact(run.closingElevationM) },
    { label: "heightKind", value: enumToken("heightKind", run.heightKind) },
    { label: "misclosureM", value: exact(run.misclosureM) },
    { label: "toleranceM", value: exact(run.toleranceM) },
    {
      label: "totalDistanceM",
      value: run.totalDistanceM === null ? "" : exact(run.totalDistanceM),
    },
    { label: "distributionMethod", value: enumToken("distribution", run.distributionMethod) },
    { label: "runStatus", value: enumToken("runStatus", run.status) },
    { label: "computedAt", value: isoTime(run.computedAt) },
    { label: "runCrs", value: run.crs ?? "" },
  ];
  const setupRows = run.setups.map((setup) => [
    freeText(setup.fromCode),
    freeText(setup.toCode),
    formatReportMetres(setup.backsightM),
    formatReportMetres(setup.foresightM),
    setup.distanceM === undefined ? "" : formatReportMetres(setup.distanceM),
    freeText(
      setup.intermediates
        .map((i) => `${i.code}: ${formatReportMetres(i.readingM)}`)
        .join(", "),
    ),
  ]);
  // Index-aligned (closed run: closing code repeats the start).
  const stationRows = run.adjustedElevations.map((station, index) => {
    const correction = run.corrections[index];
    const unadjusted = run.unadjustedElevations[index];
    return [
      freeText(station.code),
      station.isTurningPoint ? enumToken("yesNo", "yes") : enumToken("yesNo", "no"),
      unadjusted === undefined ? "" : formatReportMetres(unadjusted.elevationM),
      correction === undefined ? "" : formatReportMetres(correction.correctionM),
      formatReportMetres(station.elevationM),
    ];
  });
  return {
    ...model,
    summary,
    sections: [
      section(
        "levelingSetups",
        ["from", "to", "backsightM", "foresightM", "distanceM", "intermediates"],
        setupRows,
      ),
      section(
        "levelingStations",
        ["code", "turningPoint", "unadjustedElevation", "correctionM", "elevation"],
        stationRows,
      ),
    ],
    recordCount: stationRows.length,
    archivedCount: 0,
  };
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Build the content model for normalized parameters from one
 * snapshot. A missing/foreign source run is a named refusal
 * (`report-source-not-found`), never an empty report.
 */
export function buildReportModel(
  snapshot: ReportSnapshot,
  parameters: ReportParameters,
): ReportModel {
  const missing = (what: string): never => {
    throw new ReportError(
      "report-source-not-found",
      `${what} ${parameters.sourceRecordId ?? ""} not found in this dataset`,
    );
  };
  switch (parameters.reportType) {
    case "coordinate-table":
      return buildCoordinateModel(snapshot, parameters);
    case "qa":
      return snapshot.qaRun === null
        ? missing("QA run")
        : buildQaModel(snapshot, parameters, snapshot.qaRun);
    case "traverse":
      return snapshot.traverseRun === null
        ? missing("traverse run")
        : buildTraverseModel(snapshot, parameters, snapshot.traverseRun);
    case "leveling":
      return snapshot.levelingRun === null
        ? missing("leveling run")
        : buildLevelingModel(snapshot, parameters, snapshot.levelingRun);
    case "stakeout":
      return !snapshot.stakeoutRun
        ? missing("stakeout run")
        : buildStakeoutReportModel(snapshot, parameters, snapshot.stakeoutRun);
    case "surface":
      return !snapshot.surface
        ? missing("surface")
        : buildSurfaceReportModel(snapshot, parameters, snapshot.surface);
    case "volume":
      return !snapshot.volume
        ? missing("volume")
        : buildVolumeReportModel(snapshot, parameters, snapshot.volume);
    case "field-day":
      return !snapshot.field
        ? missing("field day state")
        : buildFieldDayReportModel(snapshot, parameters, snapshot.field);
    case "point-cloud":
      return !snapshot.cloud
        ? missing("point cloud")
        : buildCloudReportModel(
            snapshot,
            parameters,
            snapshot.cloud.record,
            snapshot.cloud.products,
          );
  }
}
