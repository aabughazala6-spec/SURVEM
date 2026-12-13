/**
 * Export shared pure helpers — SURVEM-PS-07 P-02 (§5.5, §5.6, §6.3).
 *
 * Canonical number formatting, per-format escaping, deterministic
 * record selection/ordering, parameter validation, and the export
 * assessment (eligibility + representability + declared warnings +
 * counts) that the preview shows (D-77) and the writers enforce.
 * No Dexie, no data layer: records + context + parameters in,
 * verdicts out. The family writers (`lib/export-tabular.ts`,
 * `lib/export-dxf.ts`, `lib/export-kml.ts`) serialize only what
 * this module selected and assessed, so preview and file can never
 * disagree.
 */
import type { Observation, SurveyPoint } from "./types";
import type { TraverseRun } from "./traverse-types";
import { QA_CHECK_IDS, type QaIssue, type QaRun } from "./qa-types";
import { byCodeThenId, byNameThenId, compareText } from "./export-format";
import {
  EXPORT_FORMATS,
  EXPORT_KINDS,
  EXPORT_PARAMETER_BOUNDS,
  ExportError,
  type ExportAssessment,
  type ExportParameters,
  type ExportProblem,
  type ExportSnapshot,
  type ExportWarning,
} from "./export-types";

// ---------------------------------------------------------------------------
// Selection (D-66/D-67): what the file carries, in file order
// ---------------------------------------------------------------------------

export type ExportSelection =
  | { kind: "points"; points: SurveyPoint[] }
  | { kind: "observations"; observations: Observation[] }
  | { kind: "traverse-runs"; runs: TraverseRun[] }
  | { kind: "qa-runs"; runs: QaRun[] }
  | {
      kind: "qa-issues";
      /** Runs in file order, each with its issues in stored order. */
      groups: Array<{ run: QaRun; issues: QaIssue[] }>;
      /** Issues whose run is absent from the snapshot (corrupt scope). */
      orphans: QaIssue[];
    };

export function selectExportRecords(
  snapshot: ExportSnapshot,
  parameters: ExportParameters,
): ExportSelection {
  switch (parameters.kind) {
    case "points": {
      const points = snapshot.points
        .filter((p) => parameters.includeArchived || p.status === "active")
        .sort(byCodeThenId);
      return { kind: "points", points };
    }
    case "observations": {
      const observations = snapshot.observations
        .filter((o) => parameters.includeArchived || o.status === "active")
        .sort((a, b) => {
          if (a.measuredAt !== b.measuredAt) {
            return a.measuredAt - b.measuredAt;
          }
          const byTarget = compareText(a.targetCode, b.targetCode);
          if (byTarget !== 0) return byTarget;
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        });
      return { kind: "observations", observations };
    }
    case "traverse-runs": {
      const runs = snapshot.traverseRuns
        .filter((r) => parameters.runId === undefined || r.id === parameters.runId)
        .sort(byNameThenId);
      return { kind: "traverse-runs", runs };
    }
    case "qa-runs": {
      const runs = snapshot.qaRuns
        .filter((r) => parameters.runId === undefined || r.id === parameters.runId)
        .sort(byNameThenId);
      return { kind: "qa-runs", runs };
    }
    case "qa-issues": {
      const runs = snapshot.qaRuns
        .filter((r) => parameters.runId === undefined || r.id === parameters.runId)
        .sort(byNameThenId);
      const known = new Set(snapshot.qaRuns.map((r) => r.id));
      const groups = runs.map((run) => ({
        run,
        // Stored order within the run (§5.5): input order preserved.
        issues: snapshot.qaIssues.filter((issue) => issue.runId === run.id),
      }));
      const orphans =
        parameters.runId === undefined
          ? snapshot.qaIssues.filter((issue) => !known.has(issue.runId))
          : [];
      return { kind: "qa-issues", groups, orphans };
    }
  }
}

/** Rows/entities a selection carries (§4.2 `recordCount`, §4.4). */
export function selectionRecordCount(selection: ExportSelection): number {
  switch (selection.kind) {
    case "points":
      return selection.points.length;
    case "observations":
      return selection.observations.length;
    case "traverse-runs":
      return selection.runs.reduce(
        (sum, run) => sum + run.adjustedCoordinates.length,
        0,
      );
    case "qa-runs":
      return selection.runs.reduce(
        (sum, run) => sum + run.checkResults.length,
        0,
      );
    case "qa-issues":
      return selection.groups.reduce(
        (sum, group) => sum + group.issues.length,
        0,
      );
  }
}

export function selectionArchivedCount(selection: ExportSelection): number {
  if (selection.kind === "points") {
    return selection.points.filter((p) => p.status === "archived").length;
  }
  if (selection.kind === "observations") {
    return selection.observations.filter((o) => o.status === "archived")
      .length;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// Parameter validation (§4.3, §5.6)
// ---------------------------------------------------------------------------

export function parameterProblems(parameters: ExportParameters): ExportProblem[] {
  const problems: ExportProblem[] = [];
  if (!EXPORT_FORMATS.includes(parameters.format)) {
    problems.push({
      code: "invalid-export-parameter",
      message: `unknown export format "${String(parameters.format)}"`,
    });
  }
  if (!EXPORT_KINDS.includes(parameters.kind)) {
    problems.push({
      code: "invalid-export-parameter",
      message: `unknown export kind "${String(parameters.kind)}"`,
    });
  }
  const bounds = EXPORT_PARAMETER_BOUNDS.labelHeightM;
  if (
    !Number.isFinite(parameters.labelHeightM) ||
    parameters.labelHeightM <= bounds.minExclusive ||
    parameters.labelHeightM > bounds.max
  ) {
    problems.push({
      code: "invalid-export-parameter",
      message: `labelHeightM must be > ${bounds.minExclusive} and <= ${bounds.max} metres`,
    });
  }
  if (problems.length > 0) return problems;
  const { format, kind } = parameters;
  const tabularOnly = kind !== "points";
  if ((format === "dxf" || format === "kml" || format === "xyz") && tabularOnly) {
    problems.push({
      code: "invalid-export-combination",
      message: `${format.toUpperCase()} export carries points only; ${kind} exports tabular (CSV/TXT) only`,
    });
  }
  const runKind =
    kind === "traverse-runs" || kind === "qa-runs" || kind === "qa-issues";
  if (parameters.runId !== undefined && !runKind) {
    problems.push({
      code: "invalid-export-combination",
      message: `runId selects a source run and does not apply to ${kind} export`,
    });
  }
  return problems;
}

/**
 * Validate parameters, throwing the first named problem (§5.6).
 * The assessment reports the same problems without throwing.
 */
export function validateExportParameters(
  parameters: ExportParameters,
): ExportParameters {
  const problems = parameterProblems(parameters);
  const first = problems[0];
  if (first !== undefined) throw new ExportError(first.code, first.message);
  return { ...parameters };
}

/** Catalogue order index for QA check rows (§5.5). */
export function qaCheckOrder(checkId: string): number {
  const index = QA_CHECK_IDS.indexOf(checkId as (typeof QA_CHECK_IDS)[number]);
  return index === -1 ? QA_CHECK_IDS.length : index;
}
