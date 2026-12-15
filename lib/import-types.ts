/**
 * Import types — SURVEM-PS-03 P-02 (§4.1, §4.2, decisions D-13–D-24,
 * approved 2026-12-05).
 *
 * Types only: no parsing, no Dexie, no UI in this step. The parsers
 * (P-04, `lib/import-parse.ts`) and the data layer (P-04, `lib/import.ts`)
 * consume these types; the Dexie schema for the `imports` table lands
 * in P-03.
 *
 * Kept out of `lib/types.ts` on purpose (spec §6.2): that file is at
 * 361 lines, and the import types would push it toward the 500-line
 * Baseline rule — same split pattern as `validation-points.ts` in PS-02.
 * Timestamps are epoch milliseconds, like the rest of the model.
 */

import type { HeightKind, SurveyPoint } from "./types";

// ---------------------------------------------------------------------------
// Import format & session status (§4.1, D-13)
// ---------------------------------------------------------------------------

/**
 * Tabular CSV / TXT / XYZ (D-13) plus batch5 structured points
 * interchange: LandXML (CgPoints), GeoJSON (Point features),
 * DXF (POINT entities). KML/KMZ import remains out of scope.
 */
export const IMPORT_FORMATS = [
  "csv",
  "txt",
  "xyz",
  "landxml",
  "geojson",
  "dxf",
] as const;
export type ImportFormat = (typeof IMPORT_FORMATS)[number];

/**
 * ImportSession lifecycle (§4.8). A session is born `preview` when the
 * dry-run is computed; `committed` after a successful commit; `failed`
 * when the file is unreadable or the commit fails; `cancelled` when the
 * user cancels at any step before commit. A `committed` session is
 * final — there is no re-commit of the same session (a second import
 * is a new session).
 */
export const IMPORT_STATUSES = [
  "preview",
  "committed",
  "failed",
  "cancelled",
] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

// ---------------------------------------------------------------------------
// Column references (§4.2)
// ---------------------------------------------------------------------------

/**
 * How one file column is addressed. Headerless files (XYZ, and CSV/TXT
 * whose first row is pure numbers — §4.5) bind positionally; files with
 * a header bind by name. The tagged form keeps the two unambiguous:
 * a header literally named "3" is not column index 3.
 */
export type ImportColumnRef =
  | { by: "header"; name: string }
  | { by: "index"; index: number };

/**
 * Where a row's point code comes from (§4.2, §4.4). Exactly one of the
 * three, decided in the mapping step before preview:
 *
 * - `column` — the file has a code column; codes are read (then
 *   trimmed) from it.
 * - `generated` — the file has no code column and the user chose
 *   prefix generation: codes are `prefix` + a zero-padded 4-digit
 *   data-row number (`IMP-0001`, `IMP-0002`, …), shown in the preview
 *   before anything is written. A generated code that collides with
 *   an existing code is rejected like any duplicate (D-16).
 * - `reject` — the file has no code column and the user chose nothing:
 *   rows without a code are rejected (§4.4 option 1, the default).
 */
export type ImportCodeSource =
  | { kind: "column"; column: ImportColumnRef }
  | { kind: "generated"; prefix: string }
  | { kind: "reject" };

/**
 * Where a row's height kind comes from (§4.2). Either a column, or one
 * constant value for the whole file. Omitted entirely means the
 * constant `"unknown"` (D-09 default).
 */
export type ImportHeightKindSource =
  | { kind: "column"; column: ImportColumnRef }
  | { kind: "constant"; value: HeightKind };

// ---------------------------------------------------------------------------
// ImportMapping (§4.2)
// ---------------------------------------------------------------------------

/**
 * Column mapping, fixed once in the mapping step and stored with the
 * session so the import report stays interpretable afterwards.
 *
 * Required bindings: `code` (one of the three sources above),
 * `easting`, `northing`. Everything else is optional: an unbound
 * optional field means "absent for every row" (null elevation for a
 * 2D file, no description, no accuracy).
 *
 * `ignoredColumns` records every column bound to NO field (§4.2): an
 * unbound column is ignored, reported as a warning ("column `X` was
 * ignored"), and never stops the import. It is a required (possibly
 * empty) list so the mapping always states what was ignored, not
 * just what was bound.
 */
export interface ImportMapping {
  /** Point code source — exactly one of column / generated / reject. */
  code: ImportCodeSource;
  /** X column — required. */
  easting: ImportColumnRef;
  /** Y column — required. */
  northing: ImportColumnRef;
  /** Z column — optional; absent means every point is 2D. */
  elevation?: ImportColumnRef;
  /** Height-kind source — optional; omitted means constant "unknown". */
  heightKind?: ImportHeightKindSource;
  /** Description column — optional. */
  description?: ImportColumnRef;
  /** Accuracy columns — each optional, independently bound. */
  accuracy?: {
    sigmaE?: ImportColumnRef;
    sigmaN?: ImportColumnRef;
    sigmaH?: ImportColumnRef;
    fix?: ImportColumnRef;
  };
  /** Columns bound to no field — recorded, warned about, ignored. */
  ignoredColumns: readonly ImportColumnRef[];
}

// ---------------------------------------------------------------------------
// ImportRowError (§4.1)
// ---------------------------------------------------------------------------

/**
 * One rejected row, as stored in the session report (§4.1, D-15).
 *
 * `rowNumber` is 1-based among DATA rows: the header (when present)
 * and blank lines do not count (§4.5 skips blank lines without
 * counting them as rows). `code` is a machine-readable error code
 * chosen by the preview step (e.g. "duplicate-code"); it is free-form
 * here because the spec does not close the code list. `reason` is the
 * human-readable cause shown in the report.
 */
export interface ImportRowError {
  /** 1-based data-row number (header and blank lines excluded). */
  rowNumber: number;
  /** Machine-readable error code, e.g. "duplicate-code". */
  code?: string;
  /** Human-readable cause, e.g. "code \"P-001\" already exists". */
  reason: string;
}

/**
 * Report cap (§4.1, §10.2): only the first 500 row errors are stored.
 * The count stays exact in `ImportSession.rejectedRows` even when the
 * list is truncated — the list is evidence, the counter is the truth.
 */
export const MAX_STORED_ROW_ERRORS = 500;

// ---------------------------------------------------------------------------
// ImportSession (§4.1)
// ---------------------------------------------------------------------------

/**
 * ImportSession — the proof record of one import (§4.1). Stored in
 * Dexie (table `imports`, schema v5 — P-03). The session is what makes
 * an import auditable after it finishes ("which file, where, with
 * what mapping, what was rejected and why").
 *
 * The file CONTENT itself is never stored (D-22): a file can be
 * 10 MB and the local copy is a working replica, not a file store.
 * `fileName` + `fileHash` are the source reference — the source
 * artifact stays distinguishable from derived data (PS-01 §4.3).
 *
 * Counters: `acceptedRows` counts rows written after commit (in
 * preview: rows expected to be accepted); `rejectedRows` is always
 * exact even when `rowErrors` is capped at 500; `warningRows` counts
 * accepted-with-warning rows (e.g. an unbound optional column, or an
 * empty description cell) — warnings never block a commit.
 */
export interface ImportSession {
  /** Stable identity, never changes. */
  id: string; // UUID
  /** Parent link — an import without a Dataset is invalid (PS-01 FR-09). */
  datasetId: string; // Dataset id, required
  /** File name as chosen by the user. */
  fileName: string;
  /**
   * SHA-256 fingerprint of the file content (64 hex chars) — detects
   * re-imports of the same file (D-22). A re-import is warned about,
   * not blocked.
   */
  fileHash: string;
  /** File size in bytes — over 10 MB is rejected before reading (D-21). */
  fileSizeBytes: number;
  /** Format as determined (D-13). */
  format: ImportFormat;
  /**
   * CRS id of the file as declared by the user (or auto-filled from
   * the format) — must equal the Dataset's `crs` id (D-18).
   */
  fileCrs: string;
  /** Column mapping as confirmed by the user (§4.2). */
  mapping: ImportMapping;
  /** Lifecycle state (§4.8). */
  status: ImportStatus;
  /** Data rows read (excluding blank lines and header). */
  totalRows: number;
  /** Rows accepted (written after commit; expected in preview). */
  acceptedRows: number;
  /** Rows rejected — always exact, even when rowErrors is capped. */
  rejectedRows: number;
  /** Rows accepted with a warning. */
  warningRows: number;
  /** First 500 row errors at most (see MAX_STORED_ROW_ERRORS). */
  rowErrors: ImportRowError[];
  /** User id of the session creator (the acting user at import time). */
  createdBy: string;
  /** Epoch milliseconds, set on every change. */
  createdAt: number;
  updatedAt: number;
}

// ---------------------------------------------------------------------------
// ImportPreview (§6.3) — the dry-run result
// ---------------------------------------------------------------------------

/**
 * The result of `previewImport` (lib/import.ts): the recorded
 * `preview` session plus the validated point candidates in data-row
 * order — NOT yet written — plus the human-readable warnings
 * (ignored columns, re-import notice). The candidates are transient
 * state held by the caller (the store, §6.4) and passed back to
 * `commitImport`; the session itself is a proof record, not a
 * staging area — it never holds the points (D-22 spirit: the file
 * is not stored, and neither is a 50k-row staging copy).
 */
export interface ImportPreview {
  /** The recorded `preview` session (counters + first 500 errors). */
  session: ImportSession;
  /** Validated point candidates — written only by `commitImport`. */
  points: SurveyPoint[];
  /** Warnings: ignored columns, re-import notice (§4.1, §4.2). */
  warnings: string[];
}

/** The picked file, held in memory only — never persisted. */
export interface ImportPickedFile {
  fileName: string;
  fileSizeBytes: number;
  bytes: ArrayBuffer;
  format: ImportFormat;
  /** The file CRS the user declared in step 1 ("" = not yet chosen). */
  fileCrs: string;
}

/**
 * A structured-format parse (batch5): the file's points as
 * synthetic tabular rows under declared headers, so the SAME
 * mapping step, dry-run preview, duplicate rules, session
 * record and commit path judge them as a CSV — no second
 * import pipeline. `preRejected` carries per-row refusals the
 * parser already knows (a non-Point GeoJSON feature, a GeoJSON
 * coordinate outside the target UTM validity): those rows stay
 * in `rows` (row numbers and generated codes stay aligned) and
 * the row mapper rejects them with exactly that reason.
 * `declaredCrs` is the CRS the file itself declares (LandXML
 * CoordinateSystem epsgCode, GeoJSON legacy crs member, DXF
 * SURVEM header comment) or null — it auto-fills the wizard
 * declaration, never silently overrides a user declaration.
 */
export interface StructuredImportParse {
  format: ImportFormat;
  headers: string[];
  rows: string[][];
  warnings: string[];
  declaredCrs: string | null;
  preRejected: ReadonlyMap<number, string>;
}
