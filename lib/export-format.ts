/**
 * Export formatting primitives — SURVEM-PS-07 P-02 (§5.2–§5.5).
 *
 * Canonical round-trip numbers, ISO timestamps, canonical JSON,
 * per-format escaping (RFC 4180 tabular, XML, DXF ASCII), and the
 * deterministic codepoint ordering every writer shares. Pure and
 * dependency-free; selection/assessment live in
 * `lib/export-shared.ts`.
 */
import { ExportError } from "./export-types";

// ---------------------------------------------------------------------------
// Canonical numbers (§5.5, D-70): full precision, round-trip, plain decimal
// ---------------------------------------------------------------------------

/**
 * The one numeric form every format uses: the shortest decimal that
 * parses back to the exact same double (round-trip), `-0` written
 * as `0`, no thousands separators, and never exponent notation —
 * `String(n)` exponent form is expanded to plain decimal with the
 * same digits, so the value is unchanged and XYZ/DXF/KML readers
 * that dislike exponents still read it. Non-finite input is a
 * named error, never a written `NaN` (FR-10); the assessment scans
 * for it first, this is the writer-side guard.
 */
export function formatExportNumber(value: number): string {
  if (!Number.isFinite(value)) {
    throw new ExportError(
      "export-unrepresentable",
      `non-finite value ${String(value)} cannot be exported`,
    );
  }
  if (value === 0) return "0"; // also normalizes -0 (§5.5)
  const text = String(value);
  const eIndex = text.indexOf("e");
  if (eIndex === -1) return text;
  const mantissa = text.slice(0, eIndex);
  const exponent = Number(text.slice(eIndex + 1));
  const sign = mantissa.startsWith("-") ? "-" : "";
  const digits = mantissa.replace("-", "").replace(".", "");
  const dotAt = mantissa.replace("-", "").indexOf(".");
  const integerDigits = dotAt === -1 ? digits.length : dotAt;
  const pointAt = integerDigits + exponent;
  if (pointAt <= 0) return `${sign}0.${"0".repeat(-pointAt)}${digits}`;
  if (pointAt >= digits.length) {
    return `${sign}${digits}${"0".repeat(pointAt - digits.length)}`;
  }
  return `${sign}${digits.slice(0, pointAt)}.${digits.slice(pointAt)}`;
}

/** ISO 8601 UTC from epoch ms (§5.2). Invalid input is named, not `Invalid Date`. */
export function formatExportTimestamp(epochMs: number): string {
  if (!Number.isFinite(epochMs) || Math.abs(epochMs) > 8.64e15) {
    throw new ExportError(
      "export-unrepresentable",
      `invalid timestamp ${String(epochMs)} cannot be exported`,
    );
  }
  return new Date(epochMs).toISOString();
}

export function isValidTimestamp(epochMs: number): boolean {
  return Number.isFinite(epochMs) && Math.abs(epochMs) <= 8.64e15;
}

/**
 * JSON with recursively sorted object keys — the canonical form for
 * the `affected` / `measured` columns (§5.2), so stored key order
 * can never change the bytes (D-73). Non-finite numbers are the
 * assessment's job to reject before this is called; JSON.stringify
 * would silently write them as `null`, which is exactly the silent
 * value invariant 9 forbids.
 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const parts = keys.map(
    (key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`,
  );
  return `{${parts.join(",")}}`;
}

// ---------------------------------------------------------------------------
// Escaping (§5.2–§5.4)
// ---------------------------------------------------------------------------

/**
 * True when a TEXT cell would be read as a spreadsheet formula
 * (P-07 m2): a leading `=`, `+`, `-`, or `@`, optionally preceded
 * by spaces/tabs/CR/LF that spreadsheet readers skip. Numeric
 * cells never pass through here — the tabular writer sanitizes
 * only its text fields, so a negative coordinate stays numeric
 * and exact (D-70).
 */
export function isFormulaLikeText(value: string): boolean {
  return /^[ \t\r\n]*[=+\-@]/.test(value);
}

/**
 * Neutralize a formula-like text cell with a leading apostrophe
 * (the spreadsheet text marker), so a description or code that
 * leaves the system in CSV/TXT cannot execute as a formula for
 * an external recipient (P-07 m2). Declared trade-off (§5.2,
 * §10.4): such a cell no longer round-trips byte-exact through
 * re-import — safety for the recipient wins over exactness for
 * the rare formula-shaped text value.
 */
export function sanitizeTabularText(value: string): string {
  return isFormulaLikeText(value) ? `'${value}` : value;
}

/** RFC 4180 cell quoting for the given delimiter (§5.2). */
export function tabularCell(value: string, delimiter: "," | "\t"): string {
  if (
    value.includes(delimiter) ||
    value.includes('"') ||
    value.includes("\n") ||
    value.includes("\r")
  ) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

const XML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

/** Full XML text escaping (§5.4); Arabic stays UTF-8 as recorded. */
export function xmlEscape(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => XML_ESCAPES[ch] ?? ch);
}

/**
 * True when the string carries a lone UTF-16 surrogate (P-07 m1):
 * not a Unicode scalar, so UTF-8 encoding would silently
 * substitute U+FFFD in the file bytes and DXF `\U+XXXX` escaping
 * would write an invalid code point. Content-bound lone
 * surrogates are unrepresentable in every format (D-75).
 */
export function hasLoneSurrogate(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

/**
 * Characters XML 1.0 cannot carry at all (control chars other than
 * tab/LF/CR, U+FFFE/U+FFFF, lone surrogates). Their presence in
 * any KML-bound text — point code/description/fix AND the dataset
 * name in the Document (P-07 m1) — makes KML unrepresentable:
 * declared, never stripped silently (D-75).
 */
export function hasInvalidXmlChars(value: string): boolean {
  if (hasLoneSurrogate(value)) return true;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
      return true;
    }
    if (code === 0xfffe || code === 0xffff) return true;
  }
  return false;
}

/**
 * DXF text form (§5.3): pure ASCII, every non-ASCII UTF-16 code
 * unit written as the standard `\U+XXXX` escape, so Arabic codes
 * survive in old and new CAD tools. A literal backslash is doubled
 * first so an original `\U+` sequence can never be misread as an
 * escape on the way back.
 */
export function dxfEscape(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code === 0x5c) {
      out += "\\\\";
    } else if (code >= 0x20 && code <= 0x7e) {
      out += value[i];
    } else {
      out += `\\U+${code.toString(16).toUpperCase().padStart(4, "0")}`;
    }
  }
  return out;
}

/** Control characters DXF single-line text cannot carry. */
export function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) < 0x20) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Deterministic ordering (§5.5): codepoint compares, never locale
// ---------------------------------------------------------------------------

/**
 * Case-insensitive codepoint comparison. `localeCompare` is banned
 * here: its result depends on the runtime locale, which would make
 * the same snapshot serialize differently on different machines
 * (D-73).
 */
export function compareText(a: string, b: string): number {
  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  if (la < lb) return -1;
  if (la > lb) return 1;
  return 0;
}

export function byCodeThenId(
  a: { code: string; id: string },
  b: { code: string; id: string },
): number {
  const byCode = compareText(a.code, b.code);
  if (byCode !== 0) return byCode;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function byNameThenId(
  a: { name: string; id: string },
  b: { name: string; id: string },
): number {
  const byName = compareText(a.name, b.name);
  if (byName !== 0) return byName;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

