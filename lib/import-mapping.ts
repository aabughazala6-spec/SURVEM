/**
 * Import column mapping — SURVEM-PS-03 P-04 (§4.2, §4.3, §4.4, §6.3).
 *
 * Auto-detection by header name (D-20), mapping validation, and the
 * row→point conversion. The conversion is where the spec's row rules
 * live: empty required cell rejects the row, non-number text in a
 * numeric column rejects the row, every generated point passes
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
import type {
  ImportColumnRef,
  ImportFormat,
  ImportMapping,
  ImportRowError,
} from "./import-types";
import { validatePoint } from "./validation-points";
import type { ValidationResult } from "./validation";
import { now } from "./time";

/** Header-name normalization: case- and space-insensitive (§4.2). */
export function normalizeHeaderName(name: string): string {
  return name.trim().toLowerCase().replace(/[\s_]+/g, "");
}

/**
 * Header aliases (§4.2), in normalized form. The list itself is a
 * PS-03 interpretation — the Baseline pack does not define it.
 */
const HEADER_ALIASES: Record<string, readonly string[]> = {
  code: ["code", "point", "p", "name", "id", "no"],
  // longitude/latitude bind the geographic axis headers a
  // converted tabular export writes (PS-09 FR-10, P-08 m5);
  // sigmaE_source_metres binds by its sigmae word.
  easting: ["easting", "e", "x", "longitude", "lon"],
  northing: ["northing", "n", "y", "latitude", "lat"],
  elevation: ["elevation", "elev", "z", "h", "height"],
  description: ["description", "desc", "note", "comment"],
  sigmaE: ["sigmae"],
  sigmaN: ["sigman"],
  sigmaH: ["sigmah"],
  fix: ["fix"],
};

/**
 * One header matches a field when the whole normalized header
 * equals an alias, or when any single word of the header does —
 * so "Point No" matches the `point` alias and "Sigma_E" matches
 * `sigmae`, while "elevation" never matches the `e` alias of
 * easting (a word match is exact, never a prefix).
 */
function headerMatches(header: string, aliases: readonly string[]): boolean {
  if (aliases.includes(normalizeHeaderName(header))) return true;
  const words = header
    .trim()
    .toLowerCase()
    .split(/[\s_]+/)
    .filter((word) => word.length > 0);
  return words.some((word) => aliases.includes(word));
}

function findHeader(
  headers: readonly string[],
  aliases: readonly string[],
): ImportColumnRef | undefined {
  for (const header of headers) {
    if (headerMatches(header, aliases)) {
      return { by: "header", name: header };
    }
  }
  return undefined;
}

/** A ref that is deliberately unmapped: rejected by validateMapping. */
const UNMAPPED: ImportColumnRef = { by: "index", index: -1 };

export interface DetectedMapping {
  mapping: ImportMapping;
  /** Required fields no header matched — the wizard must ask for them. */
  missing: Array<"code" | "easting" | "northing">;
}

/**
 * Auto-detect a mapping from a header row (§4.2, D-20). Unbound
 * columns land in `ignoredColumns` (warned about, never blocking).
 * A required field with no matching header gets the UNMAPPED
 * sentinel and is listed in `missing` — the mapping is incomplete
 * until the user corrects it; `validateMapping` rejects it.
 */
export function detectMapping(headers: readonly string[]): DetectedMapping {
  const missing: DetectedMapping["missing"] = [];
  const codeRef = findHeader(headers, HEADER_ALIASES.code);
  if (codeRef === undefined) missing.push("code");
  const eastingRef = findHeader(headers, HEADER_ALIASES.easting);
  if (eastingRef === undefined) missing.push("easting");
  const northingRef = findHeader(headers, HEADER_ALIASES.northing);
  if (northingRef === undefined) missing.push("northing");

  const bound = new Set<string>();
  const refs: ImportColumnRef[] = [];
  const take = (ref: ImportColumnRef | undefined): void => {
    if (ref !== undefined) {
      refs.push(ref);
      bound.add(refKey(ref));
    }
  };
  take(codeRef);
  take(eastingRef);
  take(northingRef);
  const elevationRef = findHeader(headers, HEADER_ALIASES.elevation);
  take(elevationRef);
  const descriptionRef = findHeader(headers, HEADER_ALIASES.description);
  take(descriptionRef);
  const sigmaERef = findHeader(headers, HEADER_ALIASES.sigmaE);
  take(sigmaERef);
  const sigmaNRef = findHeader(headers, HEADER_ALIASES.sigmaN);
  take(sigmaNRef);
  const sigmaHRef = findHeader(headers, HEADER_ALIASES.sigmaH);
  take(sigmaHRef);
  const fixRef = findHeader(headers, HEADER_ALIASES.fix);
  take(fixRef);

  const ignoredColumns: ImportColumnRef[] = headers
    .filter((header) => !bound.has(refKey({ by: "header", name: header })))
    .map((header) => ({ by: "header", name: header }));

  return {
    mapping: {
      code:
        codeRef !== undefined
          ? { kind: "column", column: codeRef }
          : { kind: "reject" },
      easting: eastingRef ?? UNMAPPED,
      northing: northingRef ?? UNMAPPED,
      ...(elevationRef !== undefined ? { elevation: elevationRef } : {}),
      ...(descriptionRef !== undefined
        ? { description: descriptionRef }
        : {}),
      ...(sigmaERef !== undefined ||
      sigmaNRef !== undefined ||
      sigmaHRef !== undefined ||
      fixRef !== undefined
        ? {
            accuracy: {
              ...(sigmaERef !== undefined ? { sigmaE: sigmaERef } : {}),
              ...(sigmaNRef !== undefined ? { sigmaN: sigmaNRef } : {}),
              ...(sigmaHRef !== undefined ? { sigmaH: sigmaHRef } : {}),
              ...(fixRef !== undefined ? { fix: fixRef } : {}),
            },
          }
        : {}),
      ignoredColumns,
    },
    missing,
  };
}

/**
 * Positional mapping for XYZ (§4.5): 3 fields = E, N, Z (no code);
 * 4 fields = code + E + N + Z. No header exists to detect from,
 * so the shape itself is the mapping.
 */
export function suggestXyzMapping(fieldCount: 3 | 4): ImportMapping {
  if (fieldCount === 4) {
    return {
      code: { kind: "column", column: { by: "index", index: 0 } },
      easting: { by: "index", index: 1 },
      northing: { by: "index", index: 2 },
      elevation: { by: "index", index: 3 },
      ignoredColumns: [],
    };
  }
  return {
    code: { kind: "reject" },
    easting: { by: "index", index: 0 },
    northing: { by: "index", index: 1 },
    elevation: { by: "index", index: 2 },
    ignoredColumns: [],
  };
}

function refKey(ref: ImportColumnRef): string {
  return ref.by === "header" ? `header:${ref.name}` : `index:${ref.index}`;
}

/** Every column ref the mapping binds, with the field that binds it. */
function boundRefs(mapping: ImportMapping): Array<[string, ImportColumnRef]> {
  const refs: Array<[string, ImportColumnRef]> = [];
  if (mapping.code.kind === "column") refs.push(["code", mapping.code.column]);
  refs.push(["easting", mapping.easting]);
  refs.push(["northing", mapping.northing]);
  if (mapping.elevation !== undefined) refs.push(["elevation", mapping.elevation]);
  if (mapping.heightKind !== undefined && mapping.heightKind.kind === "column") {
    refs.push(["heightKind", mapping.heightKind.column]);
  }
  if (mapping.description !== undefined) {
    refs.push(["description", mapping.description]);
  }
  if (mapping.accuracy !== undefined) {
    if (mapping.accuracy.sigmaE !== undefined) refs.push(["accuracy.sigmaE", mapping.accuracy.sigmaE]);
    if (mapping.accuracy.sigmaN !== undefined) refs.push(["accuracy.sigmaN", mapping.accuracy.sigmaN]);
    if (mapping.accuracy.sigmaH !== undefined) refs.push(["accuracy.sigmaH", mapping.accuracy.sigmaH]);
    if (mapping.accuracy.fix !== undefined) refs.push(["accuracy.fix", mapping.accuracy.fix]);
  }
  return refs;
}

/** Resolve one ref against a row (header name or position). */
export function resolveCell(
  row: readonly string[],
  ref: ImportColumnRef,
  headers: readonly string[] | null,
): string | undefined {
  if (ref.by === "header") {
    if (headers === null) return undefined;
    const index = headers.indexOf(ref.name);
    return index === -1 ? undefined : row[index];
  }
  return row[ref.index];
}

/**
 * Validate a mapping before preview (§4.2, D-20): required fields
 * must be bound to a resolvable column, one column may not be
 * bound twice, and a bound header name must occur exactly once in
 * the file (a duplicated header is ambiguous). When headers are
 * known, `ignoredColumns` is recomputed from them — one source of
 * truth for what was ignored. A mapping that fails here never
 * reaches the preview, and no session is recorded for it.
 */
export function validateMapping(
  mapping: ImportMapping,
  headers: readonly string[] | null,
): ValidationResult<ImportMapping> {
  const errors: string[] = [];
  const checkRef = (field: string, ref: ImportColumnRef): void => {
    if (ref.by === "index") {
      if (ref.index < 0) {
        errors.push(`${field} is not mapped to any column — bind it before preview (§4.2)`);
      } else if (headers !== null && ref.index >= headers.length) {
        errors.push(
          `${field} maps to column index ${ref.index}, but the file has only ${headers.length} columns`,
        );
      }
      return;
    }
    if (headers === null) {
      errors.push(`${field} maps to header "${ref.name}", but the file has no header row`);
      return;
    }
    const occurrences = headers.filter((header) => header === ref.name).length;
    if (occurrences === 0) {
      errors.push(`${field} maps to header "${ref.name}", which the file does not have`);
    } else if (occurrences > 1) {
      errors.push(
        `header "${ref.name}" appears ${occurrences} times in the file — a bound header must be unique (§4.2)`,
      );
    }
  };

  if (mapping.code.kind === "column") {
    checkRef("code", mapping.code.column);
  } else if (mapping.code.kind === "generated") {
    if (mapping.code.prefix.trim().length === 0) {
      errors.push("code generation needs a non-empty prefix (§4.4)");
    }
  }
  checkRef("easting", mapping.easting);
  checkRef("northing", mapping.northing);
  if (mapping.elevation !== undefined) checkRef("elevation", mapping.elevation);
  if (mapping.heightKind !== undefined && mapping.heightKind.kind === "column") {
    checkRef("heightKind", mapping.heightKind.column);
  }
  if (mapping.description !== undefined) {
    checkRef("description", mapping.description);
  }
  if (mapping.accuracy !== undefined) {
    if (mapping.accuracy.sigmaE !== undefined) checkRef("accuracy.sigmaE", mapping.accuracy.sigmaE);
    if (mapping.accuracy.sigmaN !== undefined) checkRef("accuracy.sigmaN", mapping.accuracy.sigmaN);
    if (mapping.accuracy.sigmaH !== undefined) checkRef("accuracy.sigmaH", mapping.accuracy.sigmaH);
    if (mapping.accuracy.fix !== undefined) checkRef("accuracy.fix", mapping.accuracy.fix);
  }

  const seen = new Map<string, string>();
  for (const [field, ref] of boundRefs(mapping)) {
    const key = refKey(ref);
    const first = seen.get(key);
    if (first !== undefined) {
      errors.push(
        `column ${ref.by === "header" ? `"${ref.name}"` : `#${ref.index}`} is bound twice — to "${first}" and "${field}" (§4.2)`,
      );
    } else {
      seen.set(key, field);
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  // Recompute the ignored list from the headers when they are
  // known, so the report always states what was ignored (§4.2).
  if (headers !== null) {
    // A header is bound when it is referenced by name OR by its
    // position — an index-bound column is not ignored.
    const ignoredColumns: ImportColumnRef[] = headers
      .filter(
        (header, index) =>
          !seen.has(refKey({ by: "header", name: header })) &&
          !seen.has(refKey({ by: "index", index })),
      )
      .map((header) => ({ by: "header", name: header }));
    return { ok: true, value: { ...mapping, ignoredColumns } };
  }
  return { ok: true, value: mapping };
}

/** Prefix generation (§4.4): `IMP-0001`, `IMP-0002`, … — 4-digit zero-padded data-row numbers. */
export function generateCode(prefix: string, dataRowNumber: number): string {
  return `${prefix}${String(dataRowNumber).padStart(4, "0")}`;
}

