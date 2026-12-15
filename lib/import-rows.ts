/**
 * Import row → point conversion — SURVEM-PS-03 P-04 (§4.3, §4.4, §6.3).
 *
 * Split out of lib/import-mapping.ts (Baseline rule: split a module
 * before it crosses 500 lines — the mapping module keeps detection
 * and validation; this module turns data rows into validated point
 * candidates). The conversion is where the spec's row rules live:
 * empty required cell rejects the row, non-number text in a numeric
 * column rejects the row, every generated point passes
 * `validatePoint`, and duplicates (in-file and against the dataset)
 * are rejected, never overwritten or renamed (D-16).
 *
 * Rows are processed in 1,000-row chunks (§6.3) with a macrotask
 * yield between chunks, so a 50k-row preview does not freeze the
 * UI thread for one long synchronous block.
 *
 * Duplicate-code enforcement here is SET-based, not
 * `validatePoint`'s `siblingCodes` list: passing a 50k-code list
 * into the validator for every one of 50k rows would be O(n²).
 * The Set lookup produces the validator's own error wording, so
 * the message stays the same; the atomic enforcement at commit
 * re-scans inside the transaction (F-01, lib/import.ts).
 */

import type { CrsFamily, HeightKind, SurveyPoint } from "./types";
import { parseImportNumber } from "./import-parse";
import { generateCode, resolveCell } from "./import-mapping";
import type {
  ImportColumnRef,
  ImportFormat,
  ImportMapping,
  ImportRowError,
} from "./import-types";
import { validatePoint } from "./validation-points";
import { now } from "./time";

/** Chunk size for parse/validate (§6.3): 1,000 rows. */
export const IMPORT_ROW_CHUNK_SIZE = 1000;
// ---------------------------------------------------------------------------
// Row → point conversion
// ---------------------------------------------------------------------------

export interface MapRowsInput {
  format: ImportFormat;
  rows: readonly (readonly string[])[];
  headers: readonly string[] | null;
  mapping: ImportMapping;
  datasetId: string;
  datasetCrsId: string;
  crsFamily?: CrsFamily;
  /** Normalized codes already in the dataset (trim + lowercase). */
  existingCodes: ReadonlySet<string>;
  sessionId: string;
  actor: string;
  /**
   * Per-row refusals known before mapping (batch5 structured
   * parsers): rowNumber -> reason. The row rejects with
   * exactly that reason; its code claims nothing.
   */
  preRejected?: ReadonlyMap<number, string>;
}

export interface MapRowsResult {
  points: SurveyPoint[];
  /** ALL row errors (uncapped — the caller stores the first 500). */
  rowErrors: ImportRowError[];
  /** Rows with a row-level warning (empty description cell, §4.3). */
  warningRows: number;
  /** Session-level warnings: one per ignored column. */
  warnings: string[];
}

function normalizeCode(code: string): string {
  return code.trim().toLowerCase();
}

/**
 * Convert data rows to validated point candidates (§4.3). NO writes
 * here — the returned points are candidates for `commitImport`.
 * A row that fails any rule is rejected with its row number and
 * reason (D-15); the reason strings are the same wording
 * `validatePoint` uses, so the report reads like the validator.
 */
export async function mapRowsToPoints(
  input: MapRowsInput,
): Promise<MapRowsResult> {
  const points: SurveyPoint[] = [];
  const rowErrors: ImportRowError[] = [];
  const seenCodes = new Set<string>();
  let warningRows = 0;
  const warnings: string[] = input.mapping.ignoredColumns.map((ref) =>
    ref.by === "header"
      ? `column "${ref.name}" was ignored (§4.2)`
      : `column #${ref.index} was ignored (§4.2)`,
  );

  for (
    let chunkStart = 0;
    chunkStart < input.rows.length;
    chunkStart += IMPORT_ROW_CHUNK_SIZE
  ) {
    const chunk = input.rows.slice(chunkStart, chunkStart + IMPORT_ROW_CHUNK_SIZE);
    for (let i = 0; i < chunk.length; i += 1) {
      const row = chunk[i];
      const rowNumber = chunkStart + i + 1;
      const reject = (reason: string): void => {
        rowErrors.push({ rowNumber, reason });
      };
      const preRejected = input.preRejected?.get(rowNumber);
      if (preRejected !== undefined) {
        reject(preRejected);
        continue;
      }

      // XYZ shape: the code source fixes the expected field count
      // (§4.5) — a row with the wrong count is rejected, not the file.
      if (input.format === "xyz") {
        const expected = input.mapping.code.kind === "column" ? 4 : 3;
        if (row.length !== expected) {
          reject(
            `row ${rowNumber} has ${row.length} fields — XYZ rows need ${expected} fields (§4.5)`,
          );
          continue;
        }
      }

      // Code (§4.2, §4.4): column, generated, or reject (default).
      let code: string | undefined;
      if (input.mapping.code.kind === "column") {
        const cell = resolveCell(row, input.mapping.code.column, input.headers);
        if (cell === undefined || cell.trim().length === 0) {
          reject(`row ${rowNumber}: code is empty`);
          continue;
        }
        code = cell.trim();
      } else if (input.mapping.code.kind === "generated") {
        code = generateCode(input.mapping.code.prefix, rowNumber);
      } else {
        reject(
          `row ${rowNumber}: no code column — the row is rejected; choose prefix generation to import codeless rows (§4.4)`,
        );
        continue;
      }

      // Duplicates (D-16, D-07): against the dataset AND in-file.
      // Only an ACCEPTED row claims its code — a row rejected for
      // another reason leaves the code free for a later row.
      const normalized = normalizeCode(code);
      if (input.existingCodes.has(normalized) || seenCodes.has(normalized)) {
        reject(
          `code "${code}" already exists in this Dataset (codes must be unique within a Dataset, D-07)`,
        );
        continue;
      }

      const cellOrError = (
        field: string,
        ref: ImportColumnRef,
      ): string | null => {
        const cell = resolveCell(row, ref, input.headers);
        if (cell === undefined) {
          reject(`row ${rowNumber}: ${field} column is missing`);
          return null;
        }
        return cell;
      };

      const eastingCell = cellOrError("easting", input.mapping.easting);
      if (eastingCell === null) continue;
      const northingCell = cellOrError("northing", input.mapping.northing);
      if (northingCell === null) continue;
      if (eastingCell.trim().length === 0) {
        reject(`row ${rowNumber}: easting is empty`);
        continue;
      }
      if (northingCell.trim().length === 0) {
        reject(`row ${rowNumber}: northing is empty`);
        continue;
      }
      const easting = parseImportNumber(eastingCell);
      if (easting === null) {
        reject(`row ${rowNumber}: easting "${eastingCell.trim()}" is not a number`);
        continue;
      }
      const northing = parseImportNumber(northingCell);
      if (northing === null) {
        reject(`row ${rowNumber}: northing "${northingCell.trim()}" is not a number`);
        continue;
      }

      let elevation: number | null = null;
      if (input.mapping.elevation !== undefined) {
        const cell = cellOrError("elevation", input.mapping.elevation);
        if (cell === null) continue;
        if (cell.trim().length > 0) {
          const value = parseImportNumber(cell);
          if (value === null) {
            reject(`row ${rowNumber}: elevation "${cell.trim()}" is not a number`);
            continue;
          }
          elevation = value;
        }
      }

      let heightKind: HeightKind = "unknown";
      if (input.mapping.heightKind !== undefined) {
        if (input.mapping.heightKind.kind === "constant") {
          heightKind = input.mapping.heightKind.value;
        } else {
          const cell = cellOrError("heightKind", input.mapping.heightKind.column);
          if (cell === null) continue;
          if (cell.trim().length > 0) {
            // An unknown value is rejected by validatePoint below.
            heightKind = cell.trim() as HeightKind;
          }
        }
      }

      let description: string | undefined;
      let descriptionEmpty = false;
      if (input.mapping.description !== undefined) {
        const cell = cellOrError("description", input.mapping.description);
        if (cell === null) continue;
        if (cell.trim().length === 0) {
          descriptionEmpty = true;
        } else {
          description = cell.trim();
        }
      }

      let accuracy: SurveyPoint["accuracy"];
      if (input.mapping.accuracy !== undefined) {
        const acc = input.mapping.accuracy;
        let sigmaE: number | undefined;
        let sigmaN: number | undefined;
        let sigmaH: number | undefined;
        let fix: string | undefined;
        let bad = false;
        const readSigma = (
          field: string,
          ref: ImportColumnRef | undefined,
        ): number | undefined => {
          if (ref === undefined) return undefined;
          const cell = cellOrError(field, ref);
          if (cell === null) {
            bad = true;
            return undefined;
          }
          if (cell.trim().length === 0) return undefined;
          const value = parseImportNumber(cell);
          if (value === null) {
            reject(`row ${rowNumber}: ${field} "${cell.trim()}" is not a number`);
            bad = true;
            return undefined;
          }
          return value;
        };
        sigmaE = readSigma("accuracy.sigmaE", acc.sigmaE);
        if (bad) continue;
        sigmaN = readSigma("accuracy.sigmaN", acc.sigmaN);
        if (bad) continue;
        sigmaH = readSigma("accuracy.sigmaH", acc.sigmaH);
        if (bad) continue;
        if (acc.fix !== undefined) {
          const cell = cellOrError("accuracy.fix", acc.fix);
          if (cell === null) continue;
          if (cell.trim().length > 0) fix = cell.trim();
        }
        if (
          sigmaE !== undefined ||
          sigmaN !== undefined ||
          sigmaH !== undefined ||
          fix !== undefined
        ) {
          accuracy = {
            ...(sigmaE !== undefined ? { sigmaE } : {}),
            ...(sigmaN !== undefined ? { sigmaN } : {}),
            ...(sigmaH !== undefined ? { sigmaH } : {}),
            ...(fix !== undefined ? { fix } : {}),
          };
        }
      }

      const stamp = now();
      const candidate: SurveyPoint = {
        id: crypto.randomUUID(),
        datasetId: input.datasetId,
        code,
        easting,
        northing,
        elevation,
        heightKind,
        crs: input.datasetCrsId,
        ...(description !== undefined ? { description } : {}),
        ...(accuracy !== undefined ? { accuracy } : {}),
        origin: "imported",
        status: "active",
        sourceRecordId: input.sessionId,
        createdBy: input.actor,
        createdAt: stamp,
        updatedAt: stamp,
      };
      // Defense in depth (§5.1.6): every generated point passes
      // validatePoint here AND again at commit. Sibling codes are
      // NOT passed — duplicates were already checked against the
      // Set above (passing a 50k list per row would be O(n²)).
      const validated = validatePoint(candidate, {
        crsFamily: input.crsFamily,
        siblingCodes: [],
      });
      if (!validated.ok) {
        reject(`row ${rowNumber}: ${validated.errors.join("; ")}`);
        continue;
      }
      points.push(validated.value);
      seenCodes.add(normalized);
      // `warningRows` counts ROW-level warnings only (an empty
      // description cell, §4.3). Ignored columns are session-level
      // warnings — they are already recorded once in `warnings`
      // above, so they must not inflate this counter (P-08 m4:
      // before this fix any ignored column made
      // `warningRows == acceptedRows`).
      if (descriptionEmpty) warningRows += 1;
    }
    // Yield between chunks so a large preview does not hold the
    // UI thread for one long synchronous block (§6.3).
    if (chunkStart + IMPORT_ROW_CHUNK_SIZE < input.rows.length) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  return { points, rowErrors, warningRows, warnings };
}
