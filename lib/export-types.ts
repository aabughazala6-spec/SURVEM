/**
 * Export types — SURVEM-PS-07 P-02 (§4, decisions D-65–D-78 approved
 * 2026-12-13).
 *
 * Pure types only: no Dexie, no data layer, no store. The pure
 * writers in `lib/export-tabular.ts`, `lib/export-dxf.ts`, and
 * `lib/export-kml.ts` take read records + context + parameters and
 * return file content — they never see a `projectId` or `datasetId`
 * (§6.3). The stored record `ExportRecord` (§4.2) is defined here
 * for the application layer (`previewExport` / `generateExport`,
 * P-03) to fill in; the Dexie table itself lands in P-03 (schema v8).
 *
 * Conventions (D-70/D-73, §5.5): values are full IEEE-754 double
 * precision in a canonical round-trip decimal form — display
 * rounding never applies to a delivered file. The writers are
 * deterministic: same snapshot + same parameters = identical
 * content, byte for byte once UTF-8 encoded, with no timestamp and
 * no random id inside the content. Ineligible format/CRS pairs and
 * unrepresentable records are named `ExportError`s, never a silent
 * skip or an invented value (D-68/D-75, invariant 9).
 */
import type { CrsDescriptor, Observation, SurveyPoint } from "./types";
import type { CrsId, CrsValidationStatus } from "./crs-types";
import type { LevelingRun } from "./leveling-types";
import type { TraverseRun } from "./traverse-types";
import type { QaIssue, QaRun } from "./qa-types";
import type { ApprovalMark } from "./review-types";
import type { StakeoutRun } from "./stakeout-types";
import type { SurfaceRecord } from "./surface-types";
import type { VolumeRecord } from "./volume-types";
import type { TaskRecord, TaskStatus } from "./task-types";

// ---------------------------------------------------------------------------
// Format / content-kind enums — §4.2/§4.3 (D-65/D-66), closed
// ---------------------------------------------------------------------------

/**
 * Export formats (D-65): tabular CSV/TXT/XYZ, DXF, KML; batch5
 * adds LandXML / GeoJSON / XLSX points interchange. KMZ is
 * deferred. Extension is by spec revision only (D-02 pattern).
 */
export const EXPORT_FORMATS = [
  "csv",
  "txt",
  "xyz",
  "dxf",
  "kml",
  "landxml",
  "geojson",
  "xlsx",
] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/**
 * Content kinds (D-66): points in all three families; observations,
 * traverse stations, and QA runs/issues tabular only (CSV/TXT);
 * leveling stations tabular CSV/TXT/XYZ (PS-12 D-148). One kind
 * per export operation.
 */
export const EXPORT_KINDS = [
  "points",
  "observations",
  "traverse-runs",
  "qa-runs",
  "qa-issues",
  "leveling-runs",
  // PS-15 D-189: stakeout deviations, tabular CSV/TXT only.
  "stakeout-runs",
  // PS-16 D-207: surface triangles tabular CSV/TXT; contours DXF.
  "surface-triangles",
  "surface-contours",
  // PS-17 D-224: volume records tabular CSV/TXT.
  "volume-records",
  // PS-18 D-243: tasks tabular CSV/TXT.
  "tasks",
  // PS-20 D-287: decimated cloud XYZ / section CSV.
  // MIGRATION NOTE (0012): the cloud exports CHECK must
  // include 'cloud-xyz'/'cloud-section' before sync.
  "cloud-xyz",
  "cloud-section",
] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];

// ---------------------------------------------------------------------------
// Parameters — §4.3: recorded in full with every export record
// ---------------------------------------------------------------------------

/**
 * Export parameters (§4.3). Every choice that affected the content
 * — a file without its parameters is not reproducible or auditable
 * (§4.1). Defaults are the spec's proposed defaults.
 */
export interface ExportParameters {
  format: ExportFormat;
  kind: ExportKind;
  /**
   * Include archived points/observations (D-67). Default false;
   * included archived records are always distinguished (status
   * column / `*_ARCHIVED` layers / `Archived` folder). No effect on
   * traverse/QA records, which have no archive state.
   */
  includeArchived: boolean;
  /**
   * One source traverse/QA/leveling run for station/issue export;
   * absent = every run in the dataset (D-66). Only valid for the
   * run kinds — and, PS-20 M8, the cloud kinds, where it is the
   * source record id (cloud id / section product id), always set.
   */
  runId?: string;
  /** DXF TEXT code labels (D-69). Default true; no effect elsewhere. */
  includeLabels: boolean;
  /** DXF label text height in drawing units (metres). Default 1. */
  labelHeightM: number;
  /**
   * Converted-export target CRS (SURVEM-PS-09 §4.3, D-95):
   * points kind only, KML/tabular only. Absent = export in the
   * dataset CRS exactly as PS-07 (no conversion). A target
   * equal to the dataset CRS is identity — declared, not a
   * conversion (§5.3). A non-identity conversion touching
   * Egypt 1907 is blocked before ground-truth validation
   * (FR-05, D-99).
   */
  targetCrs?: CrsId;
  /**
   * Conversion context recorded with the export (PS-09 §4.3),
   * filled by the application layer at generation from the
   * parameters that actually produced the file. Absent on
   * unconverted and identity exports. Callers never set this:
   * a supplied value is overwritten by the computed context,
   * so the record can never claim parameters that did not
   * produce the file.
   */
  conversion?: ExportConversionContext;
  /**
   * Approval context recorded with the export (PS-14 D-171),
   * filled by the application layer from the decision records
   * at snapshot time — the conversion-context pattern: callers
   * never set this, normalization strips any supplied value,
   * and the stored record proves whether the file left
   * approved or marked unapproved. Absent on pre-PS-14 records.
   */
  approval?: ApprovalMark;
  /**
   * Contour interval in metres (PS-16 D-201/D-207):
   * surface-contours kind only, default 1. Normalization
   * removes it for every other kind and forces the default
   * when absent, so the recorded parameters always name the
   * interval that drew the file.
   */
  contourIntervalM?: number;
}

/**
 * Recorded conversion context (PS-09 §4.3): source, target,
 * parameter-set version, validation status at generation, and
 * the failed-point count (zero documented, never absent — a
 * converted export with any failure is refused whole in the
 * preview, D-103, so a stored record always carries 0).
 */
export interface ExportConversionContext {
  sourceCrs: CrsId;
  targetCrs: CrsId;
  parameterSetVersion: string;
  validationStatus: CrsValidationStatus;
  failedCount: number;
}

/** Default parameters (§4.3). */
export const DEFAULT_EXPORT_PARAMETERS: ExportParameters = {
  format: "csv",
  kind: "points",
  includeArchived: false,
  includeLabels: true,
  labelHeightM: 1,
};

/**
 * Declared parameter bounds (§4.3, §5.6): a parameter outside its
 * bounds is a named error before any generation. The spec declares
 * `labelHeightM` "> 0, with a cap" without naming the cap; 1,000 m
 * is a PS-07 P-02 interpretation — a label taller than a kilometre
 * in drawing units is a typo, not a drawing choice.
 */
export const EXPORT_PARAMETER_BOUNDS = {
  labelHeightM: { minExclusive: 0, max: 1000 },
} as const;

// ---------------------------------------------------------------------------
// Pure writer input — §5, §6.3
// ---------------------------------------------------------------------------

/**
 * What the pure writers serialize: one dataset's records, read by
 * the application layer (P-03) in one consistent snapshot (FR-08),
 * plus the export context (§4.1). The snapshot carries ALL records
 * of each kind, archived included; the writers apply
 * `includeArchived` / `runId` selection themselves so the preview
 * assessment and the generated file can never disagree about what
 * was selected.
 *
 * Contract: `qaIssues` arrive in their stored order within each run
 * (§5.5 — issues keep stored order; every other kind is sorted by
 * the writers, so its input order does not affect the bytes).
 * `crs` is the dataset CRS descriptor at snapshot time, or null
 * when undeclared (D-68/D-75) — the descriptor, not just the id,
 * because eligibility turns on the CRS family.
 */
/** One task row for kind `tasks` (PS-18 D-243). */
export interface ExportTaskRow {
  task: TaskRecord;
  status: TaskStatus;
  assigneeId: string | null;
  checkedCount: number;
}

export interface ExportSnapshot {
  /** Dataset name — KML Document name / DXF header context (§4.1). */
  datasetName: string;
  /** Dataset version at snapshot time (§4.1, D-73). */
  datasetVersion: number;
  /** Dataset CRS descriptor at snapshot time; null when undeclared. */
  crs: CrsDescriptor | null;
  /** All points, active and archived (selection per D-67). */
  points: readonly SurveyPoint[];
  /** All observations, active and archived (selection per D-67). */
  observations: readonly Observation[];
  /** All traverse runs in the dataset (D-66). */
  traverseRuns: readonly TraverseRun[];
  /** All QA runs in the dataset (D-66; also names issue sources). */
  qaRuns: readonly QaRun[];
  /** All stored QA issues, in stored order within each run (§5.5). */
  qaIssues: readonly QaIssue[];
  /** All leveling runs in the dataset (PS-12 D-148). */
  levelingRuns: readonly LevelingRun[];
  /** All stakeout runs in the dataset (PS-15 D-189). Absent on
   *  pre-PS-15 snapshot constructors — read as empty. */
  stakeoutRuns?: readonly StakeoutRun[];
  /** All surfaces in the dataset (PS-16 D-207). Absent on
   *  pre-PS-16 snapshot constructors — read as empty. */
  surfaces?: readonly SurfaceRecord[];
  /** All volumes of the dataset, base side (PS-17 D-224).
   *  Absent on pre-PS-17 snapshot constructors — empty. */
  volumes?: readonly VolumeRecord[];
  /** Tasks linked to the dataset (PS-18 D-243). Absent on
   *  pre-PS-18 snapshot constructors — empty. */
  tasks?: readonly ExportTaskRow[];
  /**
   * Approval mark at snapshot time (PS-14 D-171). The
   * application layer always sets it, so generated files carry
   * the approval/unapproved header line. Absent only for
   * direct pure-writer calls (declared legacy shape: no header
   * line, PS-07 bytes) — never for a file that leaves through
   * generateExport.
   */
  approval?: ApprovalMark;
}

/**
 * A declared export warning (§5.6): context the file cannot carry
 * honestly is declared, never silent. `count` is the number of
 * affected records when the warning is about records.
 */
export interface ExportWarning {
  code: ExportWarningCode;
  message: string;
  count?: number;
}

export const EXPORT_WARNING_CODES = [
  "empty-export",
  "undeclared-crs",
  "dxf-missing-elevation",
  "dxf-description-omitted",
  "kml-height-kind",
  "geojson-height-kind",
  "qa-issues-capped",
  "tabular-formula-sanitized",
  "conversion-identity",
] as const;
export type ExportWarningCode = (typeof EXPORT_WARNING_CODES)[number];

/** One eligibility / representability problem (§5.6). */
export interface ExportProblem {
  code: ExportErrorCode;
  message: string;
  /** Affected record count, when the problem is about records. */
  count?: number;
  /** First affected codes/names, for the preview message (§5.6). */
  examples?: string[];
}

/**
 * What an export would contain, without generating it — the pure
 * half of `previewExport` (D-77, P-03 adds scope/role gating).
 * `errors` non-empty means generation is refused; `warnings` are
 * declared context gaps the export proceeds with (§5.6).
 */
export interface ExportAssessment {
  errors: ExportProblem[];
  warnings: ExportWarning[];
  /** Rows/entities the file would carry (§4.2 `recordCount`). */
  recordCount: number;
  /** Archived records included in that count (D-67). */
  archivedCount: number;
}

/**
 * Output of a pure writer: the file content as a string (UTF-8
 * encoding is the application layer's step; the CSV/TXT BOM is the
 * U+FEFF character at the start, DXF is pure ASCII, KML is UTF-8
 * without BOM — §5.2–§5.4), plus the declared warnings and counts
 * the export record is built from (§4.2).
 */
export interface ExportContent {
  /**
   * Text content; empty for the binary XLSX writer, whose exact
   * bytes ride in `bytes` (batch5) — hashing/download use the
   * bytes verbatim, never a UTF-8 re-encode of a lossy string.
   */
  content: string;
  /** Binary content (XLSX zip); absent for text formats. */
  bytes?: Uint8Array;
  warnings: ExportWarning[];
  recordCount: number;
  archivedCount: number;
}

// ---------------------------------------------------------------------------
// Stored record — §4.2 (Dexie table `exports`, P-03)
// ---------------------------------------------------------------------------

/**
 * A stored export record (§4.1 context + §4.2 fields): proof that a
 * file with this hash was generated from this dataset version with
 * these parameters. The file itself is never stored (D-71). The
 * record never edits and never deletes; creating it does not bump
 * the dataset version (D-73) and is allowed from an archived
 * dataset/project as an audit trace (D-71).
 */
export interface ExportRecord {
  id: string;
  datasetId: string;
  format: ExportFormat;
  kind: ExportKind;
  /** Parameters exactly as used (§4.3). */
  parameters: ExportParameters;
  /** Dataset version at snapshot time (§4.1). */
  datasetVersion: number;
  /** Dataset CRS id at snapshot time; null when undeclared. */
  crs: string | null;
  /** Deterministic file name (D-76) — not unique by design. */
  fileName: string;
  /** SHA-256 of the generated bytes, 64 hex chars (D-71). */
  fileHash: string;
  fileSizeBytes: number;
  /** Rows/entities exported (§4.4). */
  recordCount: number;
  createdBy: string;
  /** Epoch ms of generation. No `updatedAt` — never edited. */
  createdAt: number;
}

// ---------------------------------------------------------------------------
// Named errors (§5.6, §6.3) — pure-layer subset
// ---------------------------------------------------------------------------

/**
 * Named pure-layer errors. The writers throw `ExportError`; the
 * application layer converts it to a `Result` error (P-03). The
 * assessment (`assessExport`) reports the same codes without
 * throwing, so the preview can show them (D-77).
 */
export const EXPORT_ERROR_CODES = [
  "invalid-export-parameter",
  "invalid-export-combination",
  "export-crs-ineligible",
  "export-source-run-not-found",
  "export-unrepresentable",
  "export-conversion-blocked",
  "export-conversion-failed",
] as const;
export type ExportErrorCode = (typeof EXPORT_ERROR_CODES)[number];

export class ExportError extends Error {
  readonly code: ExportErrorCode;

  constructor(code: ExportErrorCode, message: string) {
    super(message);
    this.name = "ExportError";
    this.code = code;
  }
}
