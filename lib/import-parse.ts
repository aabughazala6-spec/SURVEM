/**
 * Import file parsers — SURVEM-PS-03 P-04 (§4.5, §6.1, §6.3).
 *
 * Hand-written, NO parse library (§6.1): CSV / TXT / XYZ are read by
 * the small scanners below. The module is PURE (no Dexie, no store):
 * it turns file bytes into raw string cells; the row→point mapping
 * and validation live in lib/import-mapping.ts.
 *
 * Shared rules (§4.5), applied to every format:
 * - UTF-8 ONLY: decoded with `TextDecoder("utf-8", { fatal: true })`.
 *   A BOM is stripped when present; any other encoding is rejected
 *   with a clear error — never silently guessed.
 * - CRLF and LF line endings both accepted (a lone CR too).
 * - Blank lines are skipped and NOT counted as rows.
 * - Limits checked BEFORE the rows are processed: over 10 MB is
 *   rejected from the declared size / byte length before decoding;
 *   over 50,000 data rows is rejected right after parsing, before
 *   any mapping or validation work.
 * - An unreadable file (unknown delimiter, inconsistent column
 *   counts, 0 data rows) is a FILE-LEVEL error: the caller records
 *   the session `failed` and there is no preview and no write.
 *
 * Numbers are NOT parsed here — cells stay strings. `parseImportNumber`
 * (strict: `parseFloat` + `Number.isFinite` + a full-string shape
 * check, so "12abc" never silently becomes 12) is the shared guard
 * the mapping step uses. A comma decimal ("1,5") is NOT supported:
 * with a `,` delimiter it splits the row (column-count error), with
 * any other delimiter it fails the strict shape and surfaces as a
 * clear row error — never a silent wrong number.
 */

import type { ImportFormat } from "./import-types";
import type { ValidationResult } from "./validation";

/** File limit (D-21): 10 MB, checked before any reading. */
export const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024;

/** Row limit (D-21): 50,000 data rows, checked before processing. */
export const MAX_IMPORT_ROWS = 50_000;

/**
 * What the data layer receives: the file as the wizard read it.
 * `bytes` is authoritative for the size check; `fileSizeBytes` is
 * the size the wizard declared (they must agree — a mismatch is a
 * caller bug, and the byte length wins).
 */
export interface ImportFileInput {
  fileName: string;
  fileSizeBytes: number;
  bytes: ArrayBuffer;
}

/** A parsed file: raw string cells, data rows only. */
export interface ParsedFile {
  format: ImportFormat;
  /** Header cells when the file has one, else null (positional). */
  headers: string[] | null;
  /** True when `headers` came from the file's first non-empty line. */
  hasHeader: boolean;
  /** Data rows in file order (header and blank lines excluded). */
  rows: string[][];
}

/** SHA-256 fingerprint of the file content (P-02 `fileHash`, 64 hex). */
export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Strict decimal: the WHOLE cell must be one finite decimal number
 * (optional sign, optional fraction, optional exponent). `parseFloat`
 * alone would accept "12abc" as 12 — the shape check closes that.
 */
const STRICT_NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

export function parseImportNumber(cell: string): number | null {
  const trimmed = cell.trim();
  if (!STRICT_NUMBER.test(trimmed)) return null;
  const value = parseFloat(trimmed);
  return Number.isFinite(value) ? value : null;
}

/** True when every cell of the row is a strict number. */
function isPureNumberRow(row: string[]): boolean {
  return row.length > 0 && row.every((cell) => parseImportNumber(cell) !== null);
}

// ---------------------------------------------------------------------------
// Delimited text (CSV / TXT) — RFC 4180 quoted fields
// ---------------------------------------------------------------------------

interface ScannedRow {
  cells: string[];
  /** Any quote or delimiter seen — a line with neither is blank. */
  structured: boolean;
}

/**
 * Single-pass scanner for one delimiter. Quotes may span lines
 * (RFC 4180); a `""` inside quotes is one literal `"`. A row is
 * blank when it carries no content, no quotes and no delimiter —
 * so a "," line (two empty cells) is a DATA row, while an empty or
 * whitespace-only line is skipped. An unterminated quote is a
 * file-level error, not a silent truncation.
 */
function scanDelimited(text: string, delimiter: string): ScannedRow[] {
  const rows: ScannedRow[] = [];
  let cells: string[] = [];
  let cell = "";
  let inQuotes = false;
  let structured = false;

  const endCell = (): void => {
    cells.push(cell);
    cell = "";
  };
  const endRow = (): void => {
    endCell();
    rows.push({ cells, structured });
    cells = [];
    structured = false;
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      // A quote opens a quoted field only at the start of a cell;
      // mid-cell it is a literal (lenient — never a silent drop).
      if (cell.length === 0) {
        inQuotes = true;
        structured = true;
      } else {
        cell += ch;
      }
    } else if (ch === delimiter) {
      structured = true;
      endCell();
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      endRow();
    } else {
      cell += ch;
    }
  }
  if (inQuotes) {
    throw new Error("unterminated quoted field");
  }
  // Flush the last row when the text did not end with a newline.
  if (cell.length > 0 || cells.length > 0) {
    endRow();
  }
  return rows;
}

/**
 * Delimiter auto-detection (§4.5): the whole text is scanned once
 * per candidate (multi-line quoted fields make line-by-line
 * scanning wrong), and the first two non-blank ROWS must agree on
 * a column count ≥ 2. On a tie the highest count wins, then the
 * earliest candidate. When no candidate agrees across two rows but
 * one yields ≥ 2 columns on the FIRST row, that candidate is
 * returned — the column-count check below then reports the
 * inconsistency precisely, instead of mislabeling it "unknown
 * delimiter". No candidate scoring ≥ 2 means "unknown delimiter";
 * an unterminated quote in every candidate surfaces as that
 * error instead of a misleading delimiter message.
 */
function detectDelimiter(
  text: string,
  candidates: readonly string[],
): string | null {
  let best: { delimiter: string; count: number } | null = null;
  let firstRowBest: { delimiter: string; count: number } | null = null;
  let quoteError: Error | null = null;
  for (const delimiter of candidates) {
    let rows: ScannedRow[];
    try {
      rows = scanDelimited(text, delimiter);
    } catch (caught) {
      if (
        caught instanceof Error &&
        caught.message === "unterminated quoted field"
      ) {
        quoteError = caught;
      }
      continue;
    }
    const sample = rows
      .filter(
        (row) =>
          row.structured || row.cells.some((cell) => cell.trim().length > 0),
      )
      .slice(0, 2);
    if (sample.length === 0) continue;
    const firstCount = sample[0].cells.length;
    if (
      firstCount >= 2 &&
      (firstRowBest === null || firstCount > firstRowBest.count)
    ) {
      firstRowBest = { delimiter, count: firstCount };
    }
    const counts = sample.map((row) => row.cells.length);
    const consistent =
      counts.length > 0 && counts.every((count) => count === counts[0]);
    if (consistent && counts[0] >= 2) {
      if (best === null || counts[0] > best.count) {
        best = { delimiter, count: counts[0] };
      }
    }
  }
  if (best !== null) return best.delimiter;
  if (firstRowBest !== null) return firstRowBest.delimiter;
  if (quoteError !== null) throw quoteError;
  return null;
}

/** Split one line on runs of whitespace (TXT / XYZ, no quoting). */
function splitWhitespace(line: string): string[] {
  return line.trim().split(/\s+/);
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

function fail(message: string): { ok: false; errors: string[] } {
  return { ok: false, errors: [message] };
}

/**
 * Parse file bytes into raw cells. Pure except for the UTF-8 decode
 * (fatal) — no storage access, no side effects. File-level problems
 * return `{ ok: false }` with a message the caller surfaces and
 * records as a `failed` session (§4.5).
 */
export function parseImportFile(
  input: ImportFileInput,
  format: ImportFormat,
): ValidationResult<ParsedFile> {
  if (input.fileSizeBytes > MAX_IMPORT_FILE_BYTES) {
    return fail(
      `file "${input.fileName}" is ${input.fileSizeBytes} bytes — over the 10 MB import limit (D-21)`,
    );
  }
  if (input.bytes.byteLength > MAX_IMPORT_FILE_BYTES) {
    return fail(
      `file "${input.fileName}" is ${input.bytes.byteLength} bytes — over the 10 MB import limit (D-21)`,
    );
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(input.bytes);
  } catch {
    return fail(
      `file "${input.fileName}" is not valid UTF-8 — only UTF-8 files can be imported (§4.5)`,
    );
  }
  // A leading BOM is stripped when present (§4.5); anything else
  // about the encoding is already rejected above.
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }

  let scanned: ScannedRow[];
  try {
    if (format === "xyz") {
      // Whitespace only, no header, no quoting (§4.5).
      scanned = text
        .split(/\r\n|\n|\r/)
        .map((line) => ({
          cells: splitWhitespace(line),
          structured: line.trim().length > 0,
        }))
        .filter((row) => row.structured);
    } else {
      const lines = text.split(/\r\n|\n|\r/);
      if (format === "txt") {
        // TXT may also be pipe- or whitespace-delimited (§4.5).
        const pipe = detectDelimiter(text, ["|"]);
        if (pipe !== null) {
          scanned = scanDelimited(text, pipe).filter(
            (row) =>
              row.structured ||
              row.cells.some((cell) => cell.trim().length > 0),
          );
        } else {
          const whitespaceCounts = lines
            .filter((line) => line.trim().length > 0)
            .slice(0, 2)
            .map((line) => splitWhitespace(line).length);
          const whitespaceOk =
            whitespaceCounts.length > 0 &&
            whitespaceCounts.every(
              (count) => count === whitespaceCounts[0] && count >= 2,
            );
          if (whitespaceOk) {
            scanned = lines
              .filter((line) => line.trim().length > 0)
              .map((line) => ({
                cells: splitWhitespace(line),
                structured: true,
              }));
          } else {
            const delimiter = detectDelimiter(text, [",", ";", "\t"]);
            if (delimiter === null) {
              return fail(
                `could not detect a delimiter in "${input.fileName}" — expected ",", ";" or Tab (CSV) or "|"/whitespace (TXT) (§4.5)`,
              );
            }
            scanned = scanDelimited(text, delimiter).filter(
              (row) =>
                row.structured ||
                row.cells.some((cell) => cell.trim().length > 0),
            );
          }
        }
      } else {
        const delimiter = detectDelimiter(text, [",", ";", "\t"]);
        if (delimiter === null) {
          return fail(
            `could not detect a delimiter in "${input.fileName}" — expected ",", ";" or Tab (§4.5)`,
          );
        }
        scanned = scanDelimited(text, delimiter).filter(
          (row) =>
            row.structured ||
            row.cells.some((cell) => cell.trim().length > 0),
        );
      }
    }
  } catch (caught) {
    const detail = caught instanceof Error ? caught.message : String(caught);
    return fail(`file "${input.fileName}" is unreadable: ${detail} (§4.5)`);
  }

  if (scanned.length === 0) {
    return fail(
      `file "${input.fileName}" has no data rows — an import needs at least one row (§4.5)`,
    );
  }

  // CSV / TXT: every row must carry the same column count as the
  // first row — inconsistent columns make the file unreadable
  // (§4.5). XYZ rows are checked per-row in the mapping step (§4.5:
  // a row with the wrong field count is rejected, not the file).
  if (format !== "xyz") {
    const columnCount = scanned[0].cells.length;
    const bad = scanned.findIndex(
      (row) => row.cells.length !== columnCount,
    );
    if (bad !== -1) {
      return fail(
        `file "${input.fileName}" has inconsistent column counts — row ${bad + 1} has ${scanned[bad].cells.length} columns, expected ${columnCount} (§4.5)`,
      );
    }
  }

  // Header auto-detection (§4.5): the first non-empty line is the
  // header unless it is pure numbers — then it is a data row and
  // the mapping is positional. XYZ never has a header.
  let headers: string[] | null = null;
  let hasHeader = false;
  let dataRows = scanned.map((row) => row.cells);
  if (format !== "xyz" && !isPureNumberRow(dataRows[0])) {
    headers = dataRows[0];
    hasHeader = true;
    dataRows = dataRows.slice(1);
  }

  if (dataRows.length === 0) {
    return fail(
      `file "${input.fileName}" has no data rows — an import needs at least one row (§4.5)`,
    );
  }
  if (dataRows.length > MAX_IMPORT_ROWS) {
    return fail(
      `file "${input.fileName}" has ${dataRows.length} data rows — over the 50,000-row import limit (D-21)`,
    );
  }

  return {
    ok: true,
    value: { format, headers, hasHeader, rows: dataRows },
  };
}
