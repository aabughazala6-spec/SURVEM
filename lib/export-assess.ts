/**
 * Export assessment — SURVEM-PS-07 P-02 (§5.6, D-68/D-75/D-77).
 * Eligibility, representability, warnings, exact counts for one
 * snapshot + parameters, without generating anything: the pure
 * half of `previewExport`. `requireExportable` is the writer
 * gate — first problem thrown as a named `ExportError`.
 */
import type { SurveyPoint } from "./types";
import {
  dxfEscape,
  hasControlChars,
  hasInvalidXmlChars,
  isFormulaLikeText,
  isValidTimestamp,
} from "./export-format";
import {
  contentBoundTextCells,
  countLoneSurrogateCells,
  normalizeExportParameters,
  selectExportRecords,
  selectionArchivedCount,
  selectionRecordCount,
  parameterProblems,
  type ExportSelection,
} from "./export-shared";
import {
  EXPORT_CONVERSION_BLOCKED_MESSAGE,
  conversionFailureProblems,
  resolveExportConversion,
} from "./export-convert";
import {
  ExportError,
  type ExportAssessment,
  type ExportParameters,
  type ExportProblem,
  type ExportSnapshot,
  type ExportWarning,
} from "./export-types";

// Assessment (§5.6, D-68/D-75/D-77): eligibility, representability, warnings

function eligibilityProblems(
  snapshot: ExportSnapshot,
  parameters: ExportParameters,
): ExportProblem[] {
  const problems: ExportProblem[] = [];
  const crs = snapshot.crs;
  // Converted export (PS-09 D-95/D-99): the Egypt 1907 block
  // and the undeclared-source refusal are eligibility, judged
  // before representability detail.
  const conversion = resolveExportConversion(snapshot, parameters);
  if (conversion.kind === "blocked") {
    problems.push({
      code: "export-conversion-blocked",
      message: EXPORT_CONVERSION_BLOCKED_MESSAGE,
    });
    return problems;
  }
  if (conversion.kind === "unknown-source") {
    problems.push({ code: "export-crs-ineligible", message: `converted export to ${conversion.targetCrs} refused: the dataset CRS "${conversion.sourceCrs}" is unknown or corrupt — the catalog is EPSG:4326, EPSG:32636, EPSG:22992 and no CRS is guessed from coordinate magnitude` });
    return problems;
  }
  if (conversion.kind === "unknown-target") {
    problems.push({ code: "invalid-export-parameter", message: `unknown target CRS "${conversion.targetCrs}" — the catalog is EPSG:4326, EPSG:32636, EPSG:22992` });
    return problems;
  }
  if (conversion.kind === "undeclared-source") {
    problems.push({
      code: "export-crs-ineligible",
      message: `converted export to ${conversion.targetCrs} requires a declared dataset CRS; this dataset has no declared CRS and no CRS is guessed from coordinate magnitude`,
    });
    return problems;
  }
  const effectiveCrs = parameters.targetCrs ?? crs?.id;
  if (parameters.format === "kml" && effectiveCrs !== "EPSG:4326") {
    problems.push({
      code: "export-crs-ineligible",
      message:
        crs === null
          ? "KML export requires WGS84 geographic coordinates (EPSG:4326); this dataset has no declared CRS, so there is nothing to convert from"
          : `KML export requires WGS84 geographic coordinates (EPSG:4326); this dataset is ${crs.id} — choose target CRS EPSG:4326 for an explicit converted export`,
    });
  }
  if (
    parameters.format === "dxf" &&
    (crs === null || crs.family === "wgs84-geographic")
  ) {
    problems.push({
      code: "export-crs-ineligible",
      message:
        crs === null
          ? "DXF export requires a declared projected CRS in metres; this dataset has no declared CRS"
          : `DXF export requires a projected CRS in metres; this dataset is geographic (${crs.id})`,
    });
  }
  if (parameters.runId !== undefined) {
    const pool =
      parameters.kind === "traverse-runs"
        ? snapshot.traverseRuns
        : snapshot.qaRuns;
    if (!pool.some((run) => run.id === parameters.runId)) {
      problems.push({
        code: "export-source-run-not-found",
        message: `source run ${parameters.runId} was not found in this dataset`,
      });
    }
  }
  return problems;
}

function problem(
  message: string,
  offenders: string[],
): ExportProblem | null {
  if (offenders.length === 0) return null;
  return {
    code: "export-unrepresentable",
    message: `${message}: ${offenders.length} record(s), first: ${offenders
      .slice(0, 3)
      .join(", ")}`,
    count: offenders.length,
    examples: offenders.slice(0, 3),
  };
}

function pointProblems(
  points: SurveyPoint[],
  parameters: ExportParameters,
): ExportProblem[] {
  const nonFinite: string[] = [];
  const xyzMissingElevation: string[] = [];
  const xyzSpaceCode: string[] = [];
  const kmlOutOfRange: string[] = [];
  const kmlInvalidText: string[] = [];
  const dxfInvalidText: string[] = [];
  for (const point of points) {
    const sigmaBad = [point.accuracy?.sigmaE, point.accuracy?.sigmaN, point.accuracy?.sigmaH]
      .some((sigma) => sigma !== undefined && !Number.isFinite(sigma));
    if (
      !Number.isFinite(point.easting) ||
      !Number.isFinite(point.northing) ||
      (point.elevation !== null && !Number.isFinite(point.elevation)) ||
      sigmaBad ||
      !isValidTimestamp(point.createdAt) ||
      !isValidTimestamp(point.updatedAt)
    ) {
      nonFinite.push(point.code);
    }
    if (parameters.format === "xyz") {
      if (point.elevation === null) xyzMissingElevation.push(point.code);
      if (/\s/.test(point.code)) xyzSpaceCode.push(point.code);
    }
    if (parameters.format === "kml") {
      // Range is judged on the coordinates the file will carry:
      // stored values when unconverted; converted values are
      // in-range by engine validity (PS-09 §5.5) and their
      // failures are conversion problems, not range problems.
      if (
        parameters.targetCrs === undefined &&
        (point.easting < -180 ||
          point.easting > 180 ||
          point.northing < -90 ||
          point.northing > 90)
      ) {
        kmlOutOfRange.push(point.code);
      }
      if (
        hasInvalidXmlChars(point.code) ||
        hasInvalidXmlChars(point.description ?? "") ||
        hasInvalidXmlChars(point.accuracy?.fix ?? "")
      ) {
        kmlInvalidText.push(point.code);
      }
    }
    if (parameters.format === "dxf") {
      // XDATA strings cap at 255 bytes (§5.3): an escaped code past
      // the cap cannot be carried honestly, so it is declared
      // unrepresentable rather than truncated.
      if (hasControlChars(point.code) || dxfEscape(point.code).length > 250) {
        dxfInvalidText.push(point.code);
      }
    }
  }
  return [
    problem("points with non-finite values cannot be exported", nonFinite),
    problem("XYZ requires an elevation on every point", xyzMissingElevation),
    problem("XYZ cannot carry a point code containing whitespace", xyzSpaceCode),
    problem("coordinates outside longitude/latitude range cannot be written to KML", kmlOutOfRange),
    problem("text with characters XML cannot carry cannot be written to KML", kmlInvalidText),
    problem("point codes DXF text/XDATA cannot carry", dxfInvalidText),
  ].filter((entry): entry is ExportProblem => entry !== null);
}

function hasNonFiniteNumber(value: unknown): boolean {
  if (typeof value === "number") return !Number.isFinite(value);
  if (Array.isArray(value)) return value.some(hasNonFiniteNumber);
  if (value !== null && typeof value === "object") {
    return Object.values(value).some(hasNonFiniteNumber);
  }
  return false;
}

function textProblems(
  snapshot: ExportSnapshot,
  selection: ExportSelection,
  parameters: ExportParameters,
): ExportProblem[] {
  const problems: ExportProblem[] = [];
  // The dataset name rides in the KML Document (P-07 m1): control
  // characters there would make the whole file invalid XML, so
  // they refuse by name exactly like point text (D-75).
  if (
    parameters.format === "kml" &&
    hasInvalidXmlChars(snapshot.datasetName)
  ) {
    problems.push({
      code: "export-unrepresentable",
      message:
        "the dataset name contains characters XML cannot carry and cannot be written to KML",
      count: 1,
    });
  }
  const lone = countLoneSurrogateCells(snapshot, selection, parameters);
  if (lone > 0) {
    problems.push({
      code: "export-unrepresentable",
      message: `text with lone surrogate characters cannot be exported: ${lone} cell(s)`,
      count: lone,
    });
  }
  return problems;
}

function representabilityProblems(
  snapshot: ExportSnapshot,
  selection: ExportSelection,
  parameters: ExportParameters,
): ExportProblem[] {
  const text = textProblems(snapshot, selection, parameters);
  const specific = ((): ExportProblem[] => {
  switch (selection.kind) {
    case "points":
      return [
        ...conversionFailureProblems(snapshot, selection.points, parameters),
        ...pointProblems(selection.points, parameters),
      ];
    case "observations": {
      const bad = selection.observations
        .filter(
          (o) =>
            hasNonFiniteNumber(o.values) ||
            !isValidTimestamp(o.measuredAt) ||
            !isValidTimestamp(o.createdAt),
        )
        .map((o) => o.targetCode);
      const found = problem(
        "observations with non-finite values cannot be exported",
        bad,
      );
      return found === null ? [] : [found];
    }
    case "traverse-runs": {
      const bad: string[] = [];
      for (const run of selection.runs) {
        const lengthsMatch =
          run.adjustedCoordinates.length === run.unadjustedCoordinates.length &&
          run.adjustedCoordinates.length === run.corrections.length &&
          run.adjustedCoordinates.every(
            (station, i) =>
              station.stationCode ===
                run.unadjustedCoordinates[i]?.stationCode &&
              station.stationCode === run.corrections[i]?.stationCode,
          );
        const numbersBad =
          hasNonFiniteNumber(run.adjustedCoordinates) ||
          hasNonFiniteNumber(run.unadjustedCoordinates) ||
          hasNonFiniteNumber(run.corrections) ||
          !Number.isFinite(run.linearMisclosure) ||
          (run.angularMisclosure !== null &&
            !Number.isFinite(run.angularMisclosure)) ||
          (run.relativePrecision !== null &&
            !Number.isFinite(run.relativePrecision));
        if (!lengthsMatch || numbersBad) bad.push(run.name);
      }
      const found = problem(
        "traverse runs with inconsistent or non-finite station data cannot be exported",
        bad,
      );
      return found === null ? [] : [found];
    }
    case "qa-runs": {
      const bad = selection.runs
        .filter(
          (run) =>
            hasNonFiniteNumber(run.issueCounts) ||
            hasNonFiniteNumber(run.checkResults) ||
            !Number.isFinite(run.datasetVersion),
        )
        .map((run) => run.name);
      const found = problem(
        "QA runs with non-finite counts cannot be exported",
        bad,
      );
      return found === null ? [] : [found];
    }
    case "qa-issues": {
      const problems: ExportProblem[] = [];
      const orphan = problem(
        "QA issues whose source run is missing cannot be exported",
        selection.orphans.map((issue) => issue.id),
      );
      if (orphan !== null) problems.push(orphan);
      const bad: string[] = [];
      for (const group of selection.groups) {
        for (const issue of group.issues) {
          if (
            hasNonFiniteNumber(issue.measured) ||
            !isValidTimestamp(issue.createdAt) ||
            (issue.resolvedAt !== undefined &&
              !isValidTimestamp(issue.resolvedAt))
          ) {
            bad.push(`${group.run.name}/${issue.checkId}`);
          }
        }
      }
      const found = problem(
        "QA issues with non-finite measured values cannot be exported",
        bad,
      );
      if (found !== null) problems.push(found);
      return problems;
    }
  }
  })();
  return [...text, ...specific];
}

function exportWarnings(
  snapshot: ExportSnapshot,
  parameters: ExportParameters,
  selection: ExportSelection,
  recordCount: number,
): ExportWarning[] {
  const warnings: ExportWarning[] = [];
  if (recordCount === 0) {
    warnings.push({
      code: "empty-export",
      message: `no ${parameters.kind} records to export; the file will be valid and empty`,
      count: 0,
    });
  }
  const tabular =
    parameters.format === "csv" ||
    parameters.format === "txt" ||
    parameters.format === "xyz";
  if (tabular && snapshot.crs === null && parameters.targetCrs === undefined) {
    warnings.push({
      code: "undeclared-crs",
      message:
        "dataset CRS is undeclared; the file carries an empty crs context",
    });
  }
  const conversion = resolveExportConversion(snapshot, parameters);
  if (conversion.kind === "identity") {
    warnings.push({
      code: "conversion-identity",
      message:
        `target CRS ${conversion.crs} is the dataset CRS — same system, ` +
        `no conversion and no parameters applied; the file carries ` +
        `stored coordinates` +
        (conversion.crs === "EPSG:22992"
          ? "; identity is not a converted export, so the Egypt 1907 ground-truth block (D-99) does not apply"
          : ""),
    });
  }
  if (parameters.format === "dxf" && selection.kind === "points") {
    const missing = selection.points.filter(
      (p) => p.elevation === null,
    ).length;
    if (missing > 0) {
      warnings.push({
        code: "dxf-missing-elevation",
        message: `${missing} point(s) have no elevation; DXF writes Z=0 with an explicit elevation-missing flag in XDATA`,
        count: missing,
      });
    }
    const described = selection.points.filter(
      (p) => (p.description ?? "") !== "",
    ).length;
    if (described > 0) {
      warnings.push({
        code: "dxf-description-omitted",
        message: `free descriptions are not carried in DXF (${described} point(s) have one); export tabular for full descriptions`,
        count: described,
      });
    }
  }
  if (parameters.format === "kml" && selection.kind === "points") {
    const nonOrthometric = selection.points.filter(
      (p) => p.elevation !== null && p.heightKind !== "orthometric",
    ).length;
    if (nonOrthometric > 0) {
      warnings.push({
        code: "kml-height-kind",
        message: `${nonOrthometric} elevated point(s) are not orthometric; KML altitude is written as recorded with heightKind declared, no geoid conversion`,
        count: nonOrthometric,
      });
    }
  }
  if (parameters.format === "csv" || parameters.format === "txt") {
    const formulaCells = contentBoundTextCells(
      snapshot,
      selection,
      parameters,
    ).filter(isFormulaLikeText).length;
    if (formulaCells > 0) {
      warnings.push({
        code: "tabular-formula-sanitized",
        message: `${formulaCells} text cell(s) look like spreadsheet formulas and will be neutralized with a leading apostrophe; those cells will not round-trip byte-exact on re-import`,
        count: formulaCells,
      });
    }
  }
  if (selection.kind === "qa-issues") {
    let cappedTotal = 0;
    let cappedStored = 0;
    for (const group of selection.groups) {
      const total =
        group.run.issueCounts.error +
        group.run.issueCounts.warning +
        group.run.issueCounts.info;
      if (total > group.issues.length) {
        cappedTotal += total;
        cappedStored += group.issues.length;
      }
    }
    if (cappedTotal > cappedStored) {
      warnings.push({
        code: "qa-issues-capped",
        message: `stored issues are capped per check (D-52): exporting ${cappedStored} stored issue(s) of ${cappedTotal} total; exact totals are in the qa-runs export`,
        count: cappedTotal - cappedStored,
      });
    }
  }
  return warnings;
}

/**
 * Assess an export without generating it (§5.6, D-77): parameter
 * and combination problems, CRS eligibility (D-68), source-run
 * existence, representability (D-75), declared warnings, and exact
 * counts. Never throws for data/parameter problems — the preview
 * displays them; the writers throw the first error instead.
 */
export function assessExport(
  snapshot: ExportSnapshot,
  rawParameters: ExportParameters,
): ExportAssessment {
  // Irrelevant choices reset before validation (P-07 m7), so the
  // assessment, the writers, and the recorded parameters agree.
  const parameters = normalizeExportParameters(rawParameters);
  const paramProblems = parameterProblems(parameters);
  if (paramProblems.length > 0) {
    return { errors: paramProblems, warnings: [], recordCount: 0, archivedCount: 0 };
  }
  const selection = selectExportRecords(snapshot, parameters);
  const recordCount = selectionRecordCount(selection);
  // Eligibility first: when the format cannot carry this CRS at
  // all, representability detail (e.g. projected coordinates out
  // of longitude range) is noise on top of the blocking reason.
  const eligibility = eligibilityProblems(snapshot, parameters);
  const errors =
    eligibility.length > 0
      ? eligibility
      : representabilityProblems(snapshot, selection, parameters);
  return {
    errors,
    warnings: exportWarnings(snapshot, parameters, selection, recordCount),
    recordCount,
    archivedCount: selectionArchivedCount(selection),
  };
}

/**
 * Writer gate: assess, then throw the first problem as a named
 * `ExportError` (FR-10 — whole generation refused, no partial
 * file). Returns the assessment + selection the writer serializes.
 */
export function requireExportable(
  snapshot: ExportSnapshot,
  parameters: ExportParameters,
): { assessment: ExportAssessment; selection: ExportSelection } {
  const assessment = assessExport(snapshot, parameters);
  const first = assessment.errors[0];
  if (first !== undefined) throw new ExportError(first.code, first.message);
  return { assessment, selection: selectExportRecords(snapshot, parameters) };
}

