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
  isValidTimestamp,
} from "./export-format";
import { levelingRepresentabilityProblems } from "./export-leveling";
import { stakeoutRepresentabilityProblems } from "./export-stakeout";
import {
  surfaceContourCount,
  surfaceRepresentabilityProblems,
} from "./export-surface";
import { volumeRepresentabilityProblems } from "./export-volume";
import { taskRepresentabilityProblems } from "./export-tasks";
import { exportWarnings } from "./export-warnings";
import {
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
    problems.push({ code: "export-crs-ineligible", message: `converted export to ${conversion.targetCrs} refused: the dataset CRS "${conversion.sourceCrs}" is unknown or corrupt — the catalog is EPSG:4326, EPSG:32635, EPSG:32636, EPSG:22992 and no CRS is guessed from coordinate magnitude` });
    return problems;
  }
  if (conversion.kind === "unknown-target") {
    problems.push({ code: "invalid-export-parameter", message: `unknown target CRS "${conversion.targetCrs}" — the catalog is EPSG:4326, EPSG:32635, EPSG:32636, EPSG:22992` });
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
  if (
    (parameters.format === "kml" || parameters.format === "geojson") &&
    effectiveCrs !== "EPSG:4326"
  ) {
    const name = parameters.format === "kml" ? "KML" : "GeoJSON";
    problems.push({
      code: "export-crs-ineligible",
      message:
        crs === null
          ? `${name} export requires WGS84 geographic coordinates (EPSG:4326); this dataset has no declared CRS, so there is nothing to convert from`
          : `${name} export requires WGS84 geographic coordinates (EPSG:4326); this dataset is ${crs.id} — choose target CRS EPSG:4326 for an explicit converted export`,
    });
  }
  if (
    (parameters.format === "dxf" || parameters.format === "landxml") &&
    (crs === null || crs.family === "wgs84-geographic")
  ) {
    const name = parameters.format === "dxf" ? "DXF" : "LandXML";
    problems.push({
      code: "export-crs-ineligible",
      message:
        crs === null
          ? `${name} export requires a declared projected CRS in metres; this dataset has no declared CRS`
          : `${name} export requires a projected CRS in metres; this dataset is geographic (${crs.id})`,
    });
  }
  if (parameters.runId !== undefined) {
    const pool =
      parameters.kind === "traverse-runs"
        ? snapshot.traverseRuns
        : parameters.kind === "leveling-runs"
          ? snapshot.levelingRuns
          : parameters.kind === "stakeout-runs"
            ? (snapshot.stakeoutRuns ?? [])
            : parameters.kind === "surface-triangles" ||
                parameters.kind === "surface-contours"
              ? (snapshot.surfaces ?? [])
              : parameters.kind === "volume-records"
                ? (snapshot.volumes ?? [])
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
  const xlsxLongText: string[] = [];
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
    if (parameters.format === "kml" || parameters.format === "geojson") {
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
    if (
      parameters.format === "landxml" ||
      parameters.format === "xlsx"
    ) {
      if (
        hasInvalidXmlChars(point.code) ||
        hasInvalidXmlChars(point.description ?? "") ||
        hasInvalidXmlChars(point.accuracy?.fix ?? "")
      ) {
        kmlInvalidText.push(point.code);
      }
      // Excel caps a cell at 32,767 characters; a longer text
      // cell is declared unrepresentable, never truncated.
      if (
        parameters.format === "xlsx" &&
        [point.code, point.description ?? "", point.accuracy?.fix ?? ""].some(
          (value) => value.length > 32767,
        )
      ) {
        xlsxLongText.push(point.code);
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
    problem(
      `coordinates outside longitude/latitude range cannot be written to ${parameters.format === "geojson" ? "GeoJSON" : "KML"}`,
      kmlOutOfRange,
    ),
    problem(
      `text with characters XML cannot carry cannot be written to ${parameters.format === "landxml" ? "LandXML" : parameters.format === "xlsx" ? "XLSX" : "KML"}`,
      kmlInvalidText,
    ),
    problem(
      "text longer than the XLSX cell limit of 32767 characters cannot be written to XLSX",
      xlsxLongText,
    ),
    // Excel sheet cap: header + points must fit 1,048,576 rows.
    parameters.format === "xlsx" && points.length > 1_048_575
      ? {
          code: "export-unrepresentable" as const,
          message: `points exceed the XLSX sheet row limit of 1048576 rows: ${points.length} record(s)`,
          count: points.length,
        }
      : null,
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
    (parameters.format === "kml" ||
      parameters.format === "landxml" ||
      parameters.format === "xlsx") &&
    hasInvalidXmlChars(snapshot.datasetName)
  ) {
    const name =
      parameters.format === "kml"
        ? "KML"
        : parameters.format === "landxml"
          ? "LandXML"
          : "XLSX";
    problems.push({
      code: "export-unrepresentable",
      message: `the dataset name contains characters XML cannot carry and cannot be written to ${name}`,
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
    case "leveling-runs":
      return levelingRepresentabilityProblems(
        selection.runs,
        parameters.format,
      );
    case "stakeout-runs":
      return stakeoutRepresentabilityProblems(selection.runs);
    case "surface-triangles":
    case "surface-contours":
      return surfaceRepresentabilityProblems(
        selection.surfaces,
        parameters.contourIntervalM,
        selection.kind,
      );
    case "volume-records":
      return volumeRepresentabilityProblems(selection.volumes);
    case "tasks":
      return taskRepresentabilityProblems(selection.tasks);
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
  // PS-20 M8: cloud kinds are valid recorded parameters but
  // generate only through the gated CloudPanel path
  // (lib/export-cloud.ts) — the generic snapshot rails
  // refuse them here by name instead of throwing in
  // selection (assessment never throws, §5.6).
  if (
    parameters.kind === "cloud-xyz" ||
    parameters.kind === "cloud-section"
  ) {
    paramProblems.push({
      code: "invalid-export-combination",
      message: `${parameters.kind} is generated from the point-cloud panel (PS-20), not the generic export rails`,
    });
  }
  if (paramProblems.length > 0) {
    return { errors: paramProblems, warnings: [], recordCount: 0, archivedCount: 0 };
  }
  const selection = selectExportRecords(snapshot, parameters);
  // Contour record count = computed polylines (D-201/D-207);
  // an invalid interval already refused above, a level-cap
  // refusal surfaces as representability, count stays 0 then.
  let recordCount = selectionRecordCount(selection);
  if (selection.kind === "surface-contours") {
    try {
      recordCount = surfaceContourCount(
        selection.surfaces,
        parameters.contourIntervalM,
      );
    } catch {
      recordCount = 0;
    }
  }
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

