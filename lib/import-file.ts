/**
 * Import file intake — SURVEM-PS-03 P-05 (§4.2, §4.5, §6.4).
 *
 * Split out of lib/import-store.ts (Baseline rule: split a module
 * before it crosses 500 lines): everything the wizard does with a
 * picked file BEFORE the data layer runs — format detection from
 * the extension, reading the bytes, the local parse for headers
 * and row count, and the mapping suggestion. No Dexie writes happen
 * here: `parseImportFile` is a pure function, and the preview (with
 * its session write) is a separate store action.
 *
 * The data layer re-parses the same bytes in `previewImport`, so
 * this local parse is only ever a preview of the real one — the
 * mapping step shows headers and the detected mapping; the counts
 * and errors the user finally confirms come from the preview.
 */

import { detectMapping, suggestXyzMapping } from "./import-mapping";
import {
  MAX_IMPORT_FILE_BYTES,
  parseImportFile,
  type ImportDelimiter,
} from "./import-parse";
import type {
  ImportFormat,
  ImportMapping,
  ImportPickedFile,
} from "./import-types";
import { failure, success, type ValidationResult } from "./validation";

/** Data rows shown in the mapping step's sample table (m3). */
const SAMPLE_ROW_COUNT = 5;

/** What the wizard holds for a picked file (bytes + parse result). */
export interface PickedImportFile {
  file: ImportPickedFile;
  /** Header cells when the file has one, else null (positional). */
  headers: string[] | null;
  /** Column count: headers.length, or the first row's field count. */
  fieldCount: number;
  /** Data rows in the file (header and blank lines excluded). */
  rowCount: number;
  /** The suggested mapping (auto-detected, user-correctable). */
  mapping: ImportMapping;
  /**
   * The delimiter the parse actually used (the override when one
   * was given, else the auto-detected one). Null when no
   * single-character delimiter applies (XYZ, or TXT split on
   * whitespace).
   */
  delimiter: string | null;
  /**
   * The first few data rows, for the mapping step's sample table
   * (m3): a headerless file shows them so the user can check the
   * positional mapping against real values before preview.
   */
  sampleRows: readonly (readonly string[])[];
}

/** Format from a file extension (D-13: tabular formats only). */
function formatFromFileName(fileName: string): ImportFormat | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".csv")) return "csv";
  if (lower.endsWith(".txt")) return "txt";
  if (lower.endsWith(".xyz")) return "xyz";
  return null;
}

/**
 * The initial mapping for a headerless file: positional, easting /
 * northing first, elevation third when the file has a third column,
 * codes rejected unless the user chooses generation (§4.4). A
 * headerless CSV with more columns keeps the same default — the user
 * corrects it in step 2, and wrong-count rows are rejected in the
 * preview either way (§4.5).
 */
function positionalMapping(fieldCount: number): ImportMapping {
  return {
    code: { kind: "reject" },
    easting: { by: "index", index: 0 },
    northing: { by: "index", index: 1 },
    ...(fieldCount >= 3
      ? { elevation: { by: "index", index: 2 } }
      : {}),
    ignoredColumns: [],
  };
}

/**
 * The mapping suggestion for a parsed file: header detection for
 * delimited files with a header, positional otherwise (§4.2,
 * §4.5). XYZ's shape is the mapping (suggestXyzMapping); a first
 * row with neither 3 nor 4 fields falls back to the 3-field shape
 * and the wrong-count rows are rejected in the preview. Shared by
 * `readPickedFile` and `reparseWithDelimiter`.
 */
function suggestMapping(
  format: ImportFormat,
  headers: string[] | null,
  rows: string[][],
): ImportMapping {
  const fieldCount =
    headers !== null ? headers.length : rows[0].length;
  return headers !== null
    ? detectMapping(headers).mapping
    : format === "xyz"
      ? suggestXyzMapping(rows[0].length === 4 ? 4 : 3)
      : positionalMapping(fieldCount);
}

/**
 * Read a picked file and suggest its mapping. The size is checked
 * before reading (D-21); an unknown extension, an unreadable file,
 * or a file-level parse failure returns an error with no file held.
 * Auto-detects the delimiter; `delimiter` overrides it (M3, §4.5 —
 * the wizard passes the user's choice, auto-detection when
 * omitted).
 */
export async function readPickedFile(
  file: File,
  delimiter?: ImportDelimiter,
): Promise<ValidationResult<PickedImportFile>> {
  const format = formatFromFileName(file.name);
  if (format === null) {
    return failure([
      `file "${file.name}" has an unknown extension — import .csv, .txt or .xyz files (D-13)`,
    ]);
  }
  if (file.size > MAX_IMPORT_FILE_BYTES) {
    return failure([
      `file "${file.name}" is ${file.size} bytes — over the 10 MB import limit (D-21)`,
    ]);
  }
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch (caught) {
    return failure([
      `could not read file "${file.name}": ${
        caught instanceof Error ? caught.message : String(caught)
      }`,
    ]);
  }
  const parsed = parseImportFile(
    { fileName: file.name, fileSizeBytes: file.size, bytes },
    format,
    delimiter,
  );
  if (!parsed.ok) {
    return parsed;
  }
  const { headers, rows } = parsed.value;
  const fieldCount = headers !== null ? headers.length : rows[0].length;
  return success({
    file: {
      fileName: file.name,
      fileSizeBytes: file.size,
      bytes,
      format,
      // The CRS is declared by the user in step 1, after picking.
      fileCrs: "",
    },
    headers,
    fieldCount,
    rowCount: rows.length,
    mapping: suggestMapping(format, headers, rows),
    delimiter: parsed.value.delimiter,
    sampleRows: rows.slice(0, SAMPLE_ROW_COUNT),
  });
}

/**
 * Re-parses a picked file with a different delimiter override
 * (M3): the stored bytes are parsed again, so the user can correct
 * a misdetection without re-picking the file. `delimiter` null
 * means "auto-detect". The file info — name, bytes, format, the
 * CRS the user already declared — is carried over unchanged.
 */
export function reparseWithDelimiter(
  picked: PickedImportFile,
  delimiter: ImportDelimiter | null,
): ValidationResult<PickedImportFile> {
  const parsed = parseImportFile(
    {
      fileName: picked.file.fileName,
      fileSizeBytes: picked.file.fileSizeBytes,
      bytes: picked.file.bytes,
    },
    picked.file.format,
    delimiter ?? undefined,
  );
  if (!parsed.ok) {
    return parsed;
  }
  const { headers, rows } = parsed.value;
  const fieldCount = headers !== null ? headers.length : rows[0].length;
  return success({
    file: picked.file,
    headers,
    fieldCount,
    rowCount: rows.length,
    mapping: suggestMapping(picked.file.format, headers, rows),
    delimiter: parsed.value.delimiter,
    sampleRows: rows.slice(0, SAMPLE_ROW_COUNT),
  });
}
