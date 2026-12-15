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
import type { SurfaceRecord } from "./surface-types";
import type { VolumeRecord } from "./volume-types";
import type { StakeoutRun } from "./stakeout-types";
import type { LevelingRun } from "./leveling-types";
import type { TraverseRun } from "./traverse-types";
import { QA_CHECK_IDS, type QaIssue, type QaRun } from "./qa-types";
import {
  byNameThenId,
  compareText,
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
  type ExportTaskRow,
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
  | { kind: "surface-triangles"; surfaces: SurfaceRecord[] }
  | { kind: "surface-contours"; surfaces: SurfaceRecord[] }
  | { kind: "volume-records"; volumes: VolumeRecord[] }
  | { kind: "tasks"; tasks: ExportTaskRow[] }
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
    case "surface-triangles":
    case "surface-contours": {
      // No name on a surface: file order is (createdAt, id).
      const surfaces = [...(snapshot.surfaces ?? [])]
        .filter((s) => parameters.runId === undefined || s.id === parameters.runId)
        .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      return parameters.kind === "surface-triangles"
        ? { kind: "surface-triangles", surfaces }
        : { kind: "surface-contours", surfaces };
    }
    case "volume-records": {
      // No name on a volume: file order is (createdAt, id).
      const volumes = [...(snapshot.volumes ?? [])]
        .filter((v) => parameters.runId === undefined || v.id === parameters.runId)
        .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      return { kind: "volume-records", volumes };
    }
    case "tasks": {
      const tasks = [...(snapshot.tasks ?? [])].sort(
        (a, b) =>
          a.task.createdAt - b.task.createdAt ||
          (a.task.id < b.task.id ? -1 : a.task.id > b.task.id ? 1 : 0),
      );
      return { kind: "tasks", tasks };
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
    case "cloud-xyz":
    case "cloud-section":
      // PS-20 D-287/M8: generated gated+recorded by
      // lib/export-cloud.ts from the CloudPanel; generic
      // snapshot rails refuse (assessment names it first).
      throw new ExportError(
        "invalid-export-combination",
        `${parameters.kind} is generated from the point-cloud panel (PS-20), not the generic export rails`,
      );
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
    case "surface-triangles":
      return selection.surfaces.reduce(
        (sum, surface) => sum + surface.triangles.length,
        0,
      );
    case "volume-records":
      return selection.volumes.length;
    case "tasks":
      return selection.tasks.length;
    case "surface-contours":
      // Contour polylines are computed, not stored (D-201):
      // the assessment fills the exact count after generating
      // them; the selection alone cannot know it.
      return 0;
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
  const {
    conversion: _supplied,
    approval: _approval,
    contourIntervalM: _contour,
    ...rest
  } = parameters;
  const contourApplies = parameters.kind === "surface-contours";
  return {
    ...rest,
    // Omit (not undefined) when inapplicable: an undefined
    // key survives Dexie and fails sync parameter validation
    // as an unknown key (PS-20 M8 minor).
    ...(contourApplies
      ? { contourIntervalM: parameters.contourIntervalM ?? 1 }
      : {}),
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
  // PS-16 D-207: surface-triangles is tabular CSV/TXT only;
  // surface-contours is DXF only.
  if (
    kind === "surface-triangles" &&
    format !== "csv" &&
    format !== "txt"
  ) {
    problems.push({
      code: "invalid-export-combination",
      message: `${format.toUpperCase()} export cannot carry surface triangles; surface-triangles exports tabular (CSV/TXT) only`,
    });
  }
  if (kind === "surface-contours" && format !== "dxf") {
    problems.push({
      code: "invalid-export-combination",
      message: `${format.toUpperCase()} export cannot carry surface contours; surface-contours exports DXF only`,
    });
  }
  if (
    kind === "surface-contours" &&
    (!Number.isFinite(parameters.contourIntervalM ?? 1) ||
      (parameters.contourIntervalM ?? 1) <= 0)
  ) {
    problems.push({
      code: "invalid-export-parameter",
      message: "contourIntervalM must be a finite number > 0 metres",
    });
  }
  // PS-20 D-287/M8: cloud-xyz is XYZ only, cloud-section is
  // CSV only — the recorded parameters of a gated cloud
  // export must validate (incl. sync conversion), while
  // every other pairing refuses by name.
  if (kind === "cloud-xyz" && format !== "xyz") {
    problems.push({
      code: "invalid-export-combination",
      message: `${format.toUpperCase()} export cannot carry a point cloud; cloud-xyz exports XYZ only`,
    });
  }
  if (kind === "cloud-section" && format !== "csv") {
    problems.push({
      code: "invalid-export-combination",
      message: `${format.toUpperCase()} export cannot carry a cloud section; cloud-section exports CSV only`,
    });
  }
  if (
    ((format === "dxf" ||
      format === "kml" ||
      format === "landxml" ||
      format === "geojson" ||
      format === "xlsx") &&
      kind !== "points" &&
      kind !== "surface-contours" &&
      kind !== "cloud-xyz" &&
      kind !== "cloud-section") ||
    (format === "xyz" &&
      kind !== "points" &&
      kind !== "leveling-runs" &&
      kind !== "cloud-xyz" &&
      kind !== "cloud-section")
  ) {
    problems.push({
      code: "invalid-export-combination",
      // Leveling's refusal names its real format set (D-148);
      // every other kind keeps the original wording.
      message:
        kind === "leveling-runs"
          ? `${format.toUpperCase()} export carries points only; leveling-runs exports tabular (CSV/TXT/XYZ) only`
          : kind === "surface-contours"
            ? `${format.toUpperCase()} export cannot carry surface contours; surface-contours exports DXF only`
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
        message: `unknown target CRS "${String(parameters.targetCrs)}" — the catalog is EPSG:4326, EPSG:32635, EPSG:32636, EPSG:22992`,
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
    // Batch5: LandXML likewise carries the dataset CRS as-is
    // (identity only, declared); GeoJSON coordinates are
    // longitude/latitude by definition (RFC 7946), so its only
    // converted target is EPSG:4326 — projected coordinates are
    // never written into a GeoJSON file under a lon/lat claim.
    if (format === "landxml") {
      problems.push({
        code: "invalid-export-combination",
        message:
          "LandXML export stays in the dataset CRS; choose GeoJSON, KML or tabular (CSV/TXT/XYZ) for a converted export",
      });
    }
    if (format === "geojson" && parameters.targetCrs !== "EPSG:4326") {
      problems.push({
        code: "invalid-export-combination",
        message:
          "GeoJSON coordinates are longitude/latitude (EPSG:4326); choose target CRS EPSG:4326 for a converted export",
      });
    }
  }
  const runKind =
    kind === "traverse-runs" ||
    kind === "qa-runs" ||
    kind === "qa-issues" ||
    kind === "leveling-runs" ||
    kind === "stakeout-runs" ||
    kind === "surface-triangles" ||
    kind === "surface-contours" ||
    kind === "volume-records" ||
    // PS-20 M8: runId = source cloud/product record id.
    kind === "cloud-xyz" ||
    kind === "cloud-section";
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

export {
  contentBoundTextCells,
  countLoneSurrogateCells,
} from "./export-text-cells";
