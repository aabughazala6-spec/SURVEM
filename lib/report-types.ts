/**
 * Report types — SURVEM-PS-13 P-02 (§4, decisions D-151–D-164
 * approved 2026-12-15).
 *
 * Pure types only: no Dexie, no data layer, no store. The pure
 * builders in `lib/report-model.ts` take stored records + context +
 * parameters and return a deterministic content model (D-152/D-162)
 * — they never recompute a stored result (D-153) and never see a
 * `projectId` (§6). The stored record `ReportRecord` (§4) is defined
 * here for the application layer (P-03) to fill in; the Dexie table
 * itself lands in P-03 (schema v11).
 *
 * Conventions: the model carries formatted text rows (D-29 display
 * rounding: metres 3 dp, angles 4 dp) plus canonical full-precision
 * summary values; the SHA-256 content hash is over the canonical
 * serialization of the model (lib/report-serialize.ts), with the
 * generation time OUTSIDE the hashed content (D-162) — the time is
 * shown in the printed header and stored on the record.
 */
import type { LevelingRun } from "./leveling-types";
import type { QaIssue, QaRun } from "./qa-types";
import type { ApprovalMark } from "./review-types";
import type { StakeoutRun } from "./stakeout-types";
import type { SurfaceRecord } from "./surface-types";
import type { VolumeRecord } from "./volume-types";
import type { FieldCheckRecord, FieldNoteRecord } from "./field-types";
import type {
  CloudProductRecord,
  PointCloudRecord,
} from "./cloud-types";
import type { TaskStatus } from "./task-types";
import type { TraverseRun } from "./traverse-types";
import type { DatasetStatus, DatasetType, SurveyPoint } from "./types";

// ---------------------------------------------------------------------------
// Report kinds — §4 (D-151), closed enum
// ---------------------------------------------------------------------------

/**
 * Generated report types (D-151): coordinate table, QA report, and
 * calculation reports (traverse / leveling). The delivery register
 * is the fourth surface but a VIEW over `ReportRecord`s, not a
 * generated type (§4) — it produces no record of its own.
 * Extension is by spec revision only (D-02 pattern).
 */
export const REPORT_TYPES = [
  "coordinate-table",
  "qa",
  "traverse",
  "leveling",
  // PS-15 D-188: as-built deviations from a saved stakeout run.
  "stakeout",
  // PS-16 D-207: surface summary from a saved surface.
  "surface",
  // PS-17 D-224: quantities from a saved volume.
  "volume",
  // PS-18 D-243: field day / handoff summary.
  "field-day",
  // PS-20 D-287: point-cloud metadata/stats/products.
  // MIGRATION NOTE (0012): the cloud reports CHECK must
  // include 'point-cloud' before sync of such a record.
  "point-cloud",
] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

/** Report language, chosen per generation (D-154), default = UI. */
export const REPORT_LANGUAGES = ["ar", "en"] as const;
export type ReportLanguage = (typeof REPORT_LANGUAGES)[number];

/** Page orientation (D-158): A4 portrait default; wide coordinate
 * tables may opt into landscape. Other types are portrait-only —
 * normalization forces it, so a record never claims a layout the
 * print view did not use. */
export const REPORT_ORIENTATIONS = ["portrait", "landscape"] as const;
export type ReportOrientation = (typeof REPORT_ORIENTATIONS)[number];

// ---------------------------------------------------------------------------
// Parameters — §4: recorded in full with every report record
// ---------------------------------------------------------------------------

/**
 * Report parameters. Every choice that affected the content model —
 * a report without its parameters is not reproducible (D-156).
 * `organizationName` is the optional letterhead name (D-157): the
 * typed value is remembered on this device (localStorage) as a
 * convenience, but once used it is copied into the parameters,
 * stored on the synced register record, and visible to every
 * project member who can read the register — it is NOT private
 * to this device (PS-13 P-07 minor: label honesty).
 */
export interface ReportParameters {
  reportType: ReportType;
  /** Source run id for qa/traverse/leveling; null for coordinate. */
  sourceRecordId: string | null;
  language: ReportLanguage;
  /** Coordinate table only: include archived points, marked (D-161
   * pattern / D-67). Normalized to false for other types. */
  includeArchived: boolean;
  orientation: ReportOrientation;
  /** Optional letterhead organization name (D-157), ≤120 chars. */
  organizationName?: string;
  /** Surface report only: contour interval, metres (PS-16
   *  D-201/D-207). Normalized to the 1.0 m default for the
   *  surface type, removed for every other type. */
  contourIntervalM?: number;
}

/** Declared parameter bounds (§5): outside = named error. */
export const REPORT_PARAMETER_BOUNDS = {
  organizationNameMaxLength: 120,
} as const;

/**
 * Declared print-render cap (D-163): the model and its hash always
 * cover EVERY row (50k coordinate rows included), but the print DOM
 * renders at most this many rows of one table, with a declared
 * truncation notice carrying the exact total — a frozen browser tab
 * is not a deliverable. The preview warns before generation.
 */
export const REPORT_PRINT_ROW_CAP = 5000;

// ---------------------------------------------------------------------------
// Content model — §5.2 (pure, deterministic, hashable)
// ---------------------------------------------------------------------------

/**
 * Unified header context (D-157), minus the generation time and the
 * generator, which live outside the hashed model (D-162) and are
 * supplied by the record at print time.
 *
 * Binding rule (PS-13 P-07 M4 + regenerate minor): for a RUN
 * report, `datasetVersion`/`crs` are the RUN's stored compute-time
 * version/CRS — the context the numbers were actually computed
 * against — never the dataset's current values. The current
 * dataset version/CRS/status at generation (and at reprint) are
 * shown secondarily from OUTSIDE the hashed model
 * (`GeneratedReport.current*`), so later dataset movement does
 * not by itself break regeneration of a run report. For a
 * coordinate table the header version/CRS are the snapshot's.
 * Dataset status / archived-at-generation likewise live outside
 * the model (record `archivedDataset`, D-161) for the same
 * reason: archiving later must not falsify an earlier report.
 */
export interface ReportHeader {
  projectName: string;
  datasetName: string;
  datasetType: DatasetType;
  /** Effective version: run compute version, or snapshot version
   *  for a coordinate table (D-156, M4). */
  datasetVersion: number;
  /** Effective CRS id (run CRS for run reports); null undeclared. */
  crs: string | null;
  organizationName: string | null;
  /** Source run name (qa/traverse/leveling); null for coordinate. */
  sourceName: string | null;
  /** Source run compute time (epoch ms, stored); null coordinate. */
  sourceComputedAt: number | null;
  /**
   * Approval mark at generation (PS-14 D-171/D-173), inside
   * the hashed model: the system approval proof (actor/time/
   * version/QA verdict) or the declared unapproved state.
   * Judged against the dataset's current version at
   * generation, shown with its version explicitly (a run
   * report's content version may differ — M4).
   */
  approval: ApprovalMark;
}

/** One label/value line. `label` is a stable key the print view
 * translates in the report language (`report.summary.*`); `value`
 * is final text (engineering values pre-formatted, Western digits). */
export interface ReportSummaryEntry {
  label: string;
  value: string;
}

/**
 * One table section. `title` and `columns` are stable keys
 * (`report.section.*` / `report.col.*`) translated at print time in
 * the report language; rows are final formatted text. Enum cell
 * values that need translation (status, severity, verdict…) are
 * carried as `enum:<group>:<value>` tokens the print view resolves
 * through the dictionary — the model itself stays language-neutral
 * apart from the recorded `language`, which is part of the hash.
 */
export interface ReportSection {
  title: string;
  columns: string[];
  rows: string[][];
  /** Exact row total when `rows` is print-capped at render time;
   * the model always carries all rows, so this equals rows.length
   * in the model and exists for the print view's notice. */
  totalRows: number;
}

/** The deterministic content model (D-152/D-162). */
export interface ReportModel {
  reportType: ReportType;
  language: ReportLanguage;
  orientation: ReportOrientation;
  header: ReportHeader;
  summary: ReportSummaryEntry[];
  sections: ReportSection[];
  /** Declared warning codes (`report.warning.*`), never silent. */
  warnings: string[];
  /** Rows/elements the report carries (§4 `recordCount`): points,
   * issues, stations — the main table's row count. */
  recordCount: number;
  /** Archived rows included in that count (coordinate, D-161). */
  archivedCount: number;
}

// ---------------------------------------------------------------------------
// Pure builder input — §5.2, §6
// ---------------------------------------------------------------------------

/**
 * What the pure builders serialize: one consistent snapshot read by
 * the application layer (P-03). Only the chosen type's records are
 * populated; the rest stay empty. `qaIssues` arrive in stored order
 * within the run (the export contract). Points arrive all (active +
 * archived); the builder applies `includeArchived` itself so preview
 * and generation can never disagree about the selection.
 */
export interface ReportSnapshot {
  projectName: string;
  datasetName: string;
  datasetType: DatasetType;
  datasetStatus: DatasetStatus;
  datasetVersion: number;
  crs: string | null;
  points: readonly SurveyPoint[];
  qaRun: QaRun | null;
  qaIssues: readonly QaIssue[];
  traverseRun: TraverseRun | null;
  levelingRun: LevelingRun | null;
  /** Saved stakeout run (PS-15 D-188). Absent/null otherwise. */
  stakeoutRun?: StakeoutRun | null;
  /** Saved surface (PS-16 D-207). Absent/null otherwise. */
  surface?: SurfaceRecord | null;
  /** Saved volume (PS-17 D-224). Absent/null otherwise. */
  volume?: VolumeRecord | null;
  /** Volume staleness at snapshot time (review m2): a
   *  bound dataset version (either side) has moved.
   *  Judged by the snapshot reader, which can see both
   *  datasets; absent = not judged (pure layer falls back
   *  to the base side against datasetVersion). */
  volumeStale?: boolean;
  /** Approval mark at snapshot time (PS-14 D-171); the app
   *  layer always sets it. Absent = unapproved (pure layer). */
  approval?: ApprovalMark;
  /** Field day state (PS-18 D-243); absent otherwise. */
  field?: ReportFieldSnapshot | null;
  /** Saved point cloud + products (PS-20 D-287/M9).
   *  Absent/null otherwise. */
  cloud?: {
    record: PointCloudRecord;
    products: readonly CloudProductRecord[];
  } | null;
}

/** Field day snapshot (PS-18 D-243), dataset-scoped. */
export interface ReportFieldSnapshot {
  tasks: readonly {
    id: string;
    title: string;
    status: TaskStatus;
    assigneeId: string | null;
    checkedCount: number;
    checklistCount: number;
    dueAt: number | null;
    createdAt: number;
  }[];
  checks: readonly FieldCheckRecord[];
  notes: readonly FieldNoteRecord[];
  /** Local-only photos on the GENERATING device (D-239) —
   *  declared device-dependent in the model warnings. */
  localPhotoCount: number;
  phoneGpsPointCount: number;
}

// ---------------------------------------------------------------------------
// Stored record — §4 (Dexie table `reports`, P-03)
// ---------------------------------------------------------------------------

/**
 * A stored delivery-register record (§4, D-155): proof that a report
 * with this content hash was generated from this dataset version
 * with these parameters, in this language. The report itself is
 * never stored (D-71 pattern); regeneration from the same snapshot
 * is deterministic (D-162). The record never edits and never
 * deletes; creating it does not bump the dataset version (D-73
 * pattern) and is allowed from an archived dataset (D-161).
 */
export interface ReportRecord {
  id: string;
  datasetId: string;
  reportType: ReportType;
  /** Source run id; null for coordinate tables. */
  sourceRecordId: string | null;
  /** Parameters exactly as used (D-156). */
  parameters: ReportParameters;
  language: ReportLanguage;
  /** Dataset version at generation snapshot time (D-156). For a
   *  run report the header additionally binds the run's own
   *  compute version inside the hashed model (M4). */
  datasetVersion: number;
  /** Effective CRS of the report content: the run's stored CRS
   *  for run reports, the dataset CRS for coordinate tables;
   *  null when undeclared (M4). */
  crs: string | null;
  /** True when generated from an archived dataset (D-161,
   *  PS-13 P-07 M3): stored on the record itself so the
   *  register can mark it forever, even after unarchiving. */
  archivedDataset: boolean;
  /**
   * Approval mark at generation (PS-14 D-171), stored on the
   * register record so the register proves approved/unapproved
   * forever. Absent on pre-PS-14 records (generated before
   * approval existed — shown as such, never as approved).
   */
  approval?: ApprovalMark;
  /** SHA-256 of the canonical content model, 64 hex (D-162). */
  contentHash: string;
  recordCount: number;
  createdBy: string;
  /** Epoch ms of generation. No `updatedAt` — never edited. */
  createdAt: number;
}

// ---------------------------------------------------------------------------
// Named errors (§5, §6) — pure-layer subset
// ---------------------------------------------------------------------------

export const REPORT_ERROR_CODES = [
  "invalid-report-parameter",
  "report-source-not-found",
  "report-unrepresentable",
] as const;
export type ReportErrorCode = (typeof REPORT_ERROR_CODES)[number];

export class ReportError extends Error {
  readonly code: ReportErrorCode;

  constructor(code: ReportErrorCode, message: string) {
    super(message);
    this.name = "ReportError";
    this.code = code;
  }
}
