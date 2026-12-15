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
import { levelingTextCells } from "./export-leveling";
import { stakeoutTextCells } from "./export-stakeout";
import type { StakeoutRun } from "./stakeout-types";
import type { LevelingRun } from "./leveling-types";
import type { TraverseRun } from "./traverse-types";
import { QA_CHECK_IDS, type QaIssue, type QaRun } from "./qa-types";
import {
  byNameThenId,
  compareText,
  hasLoneSurrogate,
  stableStringify,
} from "./export-format";
import { isCrsId } from "./crs-types";
import {
  DEFAULT_EXPORT_PARAMETERS,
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
  | { kind: "leveling-runs"; runs: LevelingRun[] }
  | { kind: "stakeout-runs"; runs: StakeoutRun[] }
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
      // Decorate-sort-undecorate (P-08 m4): each code is
      // lower-cased once instead of on every comparison.
      // Ordering is exactly byCodeThenId's — case-insensitive
      // code, then id — so the bytes are unchanged.
      const points = snapshot.points
        .filter((p) => parameters.includeArchived || p.status === "active")
        .map((point) => ({ point, key: point.code.toLowerCase() }))
        .sort((a, b) =>
          a.key < b.key
            ? -1
            : a.key > b.key
              ? 1
              : a.point.id < b.point.id
                ? -1
                : a.point.id > b.point.id
                  ? 1
                  : 0,
        )
        .map((entry) => entry.point);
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
    case "leveling-runs": {
      const runs = snapshot.levelingRuns
        .filter((r) => parameters.runId === undefined || r.id === parameters.runId)
        .sort(byNameThenId);
      return { kind: "leveling-runs", runs };
    }
    case "stakeout-runs": {
      // No name on a stakeout run: file order is (createdAt, id).
      const runs = [...(snapshot.stakeoutRuns ?? [])]
        .filter((r) => parameters.runId === undefined || r.id === parameters.runId)
        .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      return { kind: "stakeout-runs", runs };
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
    case "leveling-runs":
      return selection.runs.reduce(
        (sum, run) => sum + run.adjustedElevations.length,
        0,
      );
    case "stakeout-runs":
      return selection.runs.reduce(
        (sum, run) => sum + run.results.length,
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
// Parameter normalization + validation (§4.3, §5.6, P-07 m7)
// ---------------------------------------------------------------------------

/**
 * Normalize parameters to the choices that actually affect the
 * content for this format/kind (P-07 m7): `includeArchived` only
 * applies to points/observations, DXF label choices only to DXF
 * (and label height only when labels are on). Irrelevant choices
 * reset to the §4.3 defaults BEFORE validation, recording, and
 * the audit line, so an invalid-but-irrelevant value (a label
 * height typed, then format switched to CSV) is never an
 * invisible trap and the record describes only choices that
 * affected the file (§4.1). `runId` on a non-run kind stays an
 * invalid combination — silently dropping a source selection
 * would mask a caller bug, unlike a display option.
 */
export function normalizeExportParameters(
  parameters: ExportParameters,
): ExportParameters {
  const archivedApplies =
    parameters.kind === "points" || parameters.kind === "observations";
  const labelsApply = parameters.format === "dxf";
  // The recorded conversion context (PS-09 §4.3) is computed by
  // the application layer from the file actually produced; a
  // caller-supplied value never survives normalization, so a
  // record cannot claim parameters that did not produce it.
  // Same for the approval mark (PS-14 D-171): computed by the
  // application layer from the decision records, never caller-set.
  const { conversion: _supplied, approval: _approval, ...rest } = parameters;
  return {
    ...rest,
    includeArchived: archivedApplies ? parameters.includeArchived : false,
    includeLabels: labelsApply
      ? parameters.includeLabels
      : DEFAULT_EXPORT_PARAMETERS.includeLabels,
    labelHeightM:
      labelsApply && parameters.includeLabels
        ? parameters.labelHeightM
        : DEFAULT_EXPORT_PARAMETERS.labelHeightM,
  };
}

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
  // Bounds apply only where the height affects content (DXF with
  // labels on, P-07 m7); normalization has already reset it
  // elsewhere, this guard keeps direct callers honest too.
  if (
    parameters.format === "dxf" &&
    parameters.includeLabels &&
    (!Number.isFinite(parameters.labelHeightM) ||
      parameters.labelHeightM <= bounds.minExclusive ||
      parameters.labelHeightM > bounds.max)
  ) {
    problems.push({
      code: "invalid-export-parameter",
      message: `labelHeightM must be > ${bounds.minExclusive} and <= ${bounds.max} metres`,
    });
  }
  if (problems.length > 0) return problems;
  const { format, kind } = parameters;
  // DXF/KML carry points only (D-66). XYZ carries points and —
  // since PS-12 D-148 — leveling stations; every other kind is
  // CSV/TXT only. The refusal wording is unchanged for the
  // kinds it already covered.
  if (
    ((format === "dxf" || format === "kml") && kind !== "points") ||
    (format === "xyz" && kind !== "points" && kind !== "leveling-runs")
  ) {
    problems.push({
      code: "invalid-export-combination",
      // Leveling's refusal names its real format set (D-148);
      // every other kind keeps the original wording.
      message:
        kind === "leveling-runs"
          ? `${format.toUpperCase()} export carries points only; leveling-runs exports tabular (CSV/TXT/XYZ) only`
          : `${format.toUpperCase()} export carries points only; ${kind} exports tabular (CSV/TXT) only`,
    });
  }
  // Converted export (PS-09 D-95): points only, KML/tabular
  // only. DXF stays in the dataset CRS and non-point kinds
  // carry no coordinates to convert — an explicit target there
  // is a named invalid combination, never silently dropped.
  if (parameters.targetCrs !== undefined) {
    if (!isCrsId(parameters.targetCrs)) {
      problems.push({
        code: "invalid-export-parameter",
        message: `unknown target CRS "${String(parameters.targetCrs)}" — the catalog is EPSG:4326, EPSG:32636, EPSG:22992`,
      });
    }
    if (kind !== "points") {
      problems.push({
        code: "invalid-export-combination",
        message: `converted export carries points only; ${kind} has no coordinates to convert`,
      });
    }
    if (format === "dxf") {
      problems.push({
        code: "invalid-export-combination",
        message:
          "DXF export stays in the dataset CRS; choose KML or tabular (CSV/TXT/XYZ) for a converted export",
      });
    }
  }
  const runKind =
    kind === "traverse-runs" ||
    kind === "qa-runs" ||
    kind === "qa-issues" ||
    kind === "leveling-runs" ||
    kind === "stakeout-runs";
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
  const normalized = normalizeExportParameters(parameters);
  const problems = parameterProblems(normalized);
  const first = problems[0];
  if (first !== undefined) throw new ExportError(first.code, first.message);
  return normalized;
}

/** Catalogue order index for QA check rows (§5.5). */
export function qaCheckOrder(checkId: string): number {
  const index = QA_CHECK_IDS.indexOf(checkId as (typeof QA_CHECK_IDS)[number]);
  return index === -1 ? QA_CHECK_IDS.length : index;
}

/**
 * Every text cell/string the chosen format would actually carry
 * for this selection (P-07 m1/m2): the assessment scans exactly
 * these for lone surrogates (unrepresentable in any format) and,
 * for CSV/TXT, formula-like cells the writer will sanitize.
 * Fields a format omits (free description in DXF, everything but
 * the code in XYZ) are excluded, so an omitted field can never
 * refuse or warn on an export that would not carry it. JSON
 * cells (`affected`/`measured`) are included as whole cells:
 * JSON escaping carries nested strings safely, and a cell
 * starting `{`/`[` is never formula-like.
 */
export function contentBoundTextCells(
  snapshot: ExportSnapshot,
  selection: ExportSelection,
  parameters: ExportParameters,
): string[] {
  const cells: string[] = [];
  const push = (...values: Array<string | undefined | null>): void => {
    for (const value of values) {
      if (value !== undefined && value !== null) cells.push(value);
    }
  };
  switch (selection.kind) {
    case "points": {
      if (parameters.format === "dxf") push(snapshot.datasetName);
      for (const point of selection.points) {
        push(point.code);
        if (
          parameters.format === "csv" ||
          parameters.format === "txt" ||
          parameters.format === "kml"
        ) {
          push(point.description, point.accuracy?.fix);
        }
        if (parameters.format === "csv" || parameters.format === "txt") {
          push(
            point.heightKind,
            point.origin,
            point.status,
            parameters.targetCrs ?? snapshot.crs?.id,
          );
        }
      }
      return cells;
    }
    case "observations": {
      const keys = new Set<string>();
      for (const observation of selection.observations) {
        push(
          observation.targetCode,
          observation.pointId,
          observation.method,
          observation.instrument,
          observation.status,
          observation.notes,
          observation.sourceRecordId,
          observation.createdBy,
        );
        for (const key of Object.keys(observation.values)) keys.add(key);
      }
      keys.forEach((key) => push(`value.${key}`));
      return cells;
    }
    case "traverse-runs": {
      for (const run of selection.runs) {
        push(run.name, run.type, run.status, run.crs);
        for (const station of run.adjustedCoordinates) {
          push(station.stationCode);
        }
      }
      return cells;
    }
    case "leveling-runs": {
      return levelingTextCells(selection.runs);
    }
    case "stakeout-runs": {
      return stakeoutTextCells(selection.runs);
    }
    case "qa-runs": {
      for (const run of selection.runs) {
        push(run.name, run.crs, run.verdict);
        for (const check of run.checkResults) {
          push(check.checkId, check.status, check.skipReason);
        }
      }
      return cells;
    }
    case "qa-issues": {
      for (const group of selection.groups) {
        for (const issue of group.issues) {
          push(
            group.run.name,
            issue.checkId,
            issue.severity,
            issue.status,
            issue.affected
              .map((record) => record.code)
              .filter((code): code is string => code !== undefined)
              .join(";"),
            stableStringify(issue.affected),
            stableStringify(issue.measured),
            issue.resolutionNote,
            issue.resolvedBy,
          );
        }
      }
      return cells;
    }
  }
}

/**
 * Count of content-bound cells carrying a lone surrogate,
 * without materializing the cell array (P-08 m4: at 50,000
 * KML points the array was ~150,000 strings built only to be
 * scanned and discarded). Counts exactly the cells
 * `contentBoundTextCells` would return.
 */
export function countLoneSurrogateCells(
  snapshot: ExportSnapshot,
  selection: ExportSelection,
  parameters: ExportParameters,
): number {
  if (selection.kind !== "points") {
    return contentBoundTextCells(snapshot, selection, parameters).filter(
      hasLoneSurrogate,
    ).length;
  }
  let count = 0;
  const scan = (value: string | undefined | null): void => {
    if (value !== undefined && value !== null && hasLoneSurrogate(value)) {
      count += 1;
    }
  };
  if (parameters.format === "dxf") scan(snapshot.datasetName);
  for (const point of selection.points) {
    scan(point.code);
    if (
      parameters.format === "csv" ||
      parameters.format === "txt" ||
      parameters.format === "kml"
    ) {
      scan(point.description);
      scan(point.accuracy?.fix);
    }
    if (parameters.format === "csv" || parameters.format === "txt") {
      scan(point.heightKind);
      scan(point.origin);
      scan(point.status);
      scan(parameters.targetCrs ?? snapshot.crs?.id);
    }
  }
  return count;
}
