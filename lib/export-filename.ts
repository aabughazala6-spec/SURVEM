/**
 * Deterministic export file name — SURVEM-PS-07 (D-76, P-07 m8).
 *
 * Split out of `lib/export-runs.ts` by the 500-line rule.
 * `<dataset-slug>-<kind>-v<datasetVersion>[-to-epsgNNNN].<ext>`:
 * an explicit target CRS is named in the file name (PS-09
 * P-08 M1) so a converted file never collides with the
 * unconverted export of the same dataset version, and two
 * targets never collide with each other. No timestamp,
 * no randomness (D-73), capped at 200 UTF-8 bytes so a long
 * dataset name cannot produce a file name the recipient's
 * filesystem refuses.
 */
import type { ExportParameters } from "./export-types";

/**
 * Dataset-name slug for the file name (D-76): Arabic letters are
 * preserved; path/control characters and whitespace runs become
 * single hyphens, edge hyphens are trimmed, and a name with
 * nothing left falls back to "dataset" — the name is always
 * usable and deterministic (no timestamp).
 */
export function exportDatasetSlug(datasetName: string): string {
  const slug = datasetName
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f\ud800-\udfff]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.length > 0 ? slug : "dataset";
}

/** UTF-8 byte length without allocating the encoded copy. */
function utf8Length(value: string): number {
  let bytes = 0;
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** Deterministic FNV-1a hash (8 hex chars) of the full slug. */
function slugHash(slug: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < slug.length; i += 1) {
    hash ^= slug.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * `<dataset-slug>-<kind>-v<datasetVersion>[-to-epsgNNNN].<ext>`
 * (D-76, target suffix PS-09 P-08 M1), capped
 * at 200 UTF-8 bytes (P-07 m8): dataset names have no length cap
 * and a long Arabic name otherwise crosses the common 255-byte
 * filesystem limit at the recipient's save. Truncation cuts the
 * slug by codepoint (never mid-character), preserves the
 * kind/version/format suffix exactly, and appends a short
 * deterministic hash of the FULL slug so two long names that
 * share a prefix still produce different file names.
 */
export function exportFileName(
  datasetName: string,
  parameters: ExportParameters,
  datasetVersion: number,
): string {
  const slug = exportDatasetSlug(datasetName);
  const target =
    parameters.targetCrs === undefined
      ? ""
      : `-to-${parameters.targetCrs.toLowerCase().replace(":", "")}`;
  const suffix =
    `-${parameters.kind}-v${datasetVersion}${target}.${parameters.format}`;
  const maxBytes = 200;
  if (utf8Length(slug) + utf8Length(suffix) <= maxBytes) {
    return `${slug}${suffix}`;
  }
  const marker = `-${slugHash(slug)}`;
  const budget = maxBytes - utf8Length(suffix) - utf8Length(marker);
  let cut = "";
  let used = 0;
  for (const char of slug) {
    const width = utf8Length(char);
    if (used + width > budget) break;
    cut += char;
    used += width;
  }
  cut = cut.replace(/-+$/g, "");
  return `${cut.length > 0 ? cut : "dataset"}${marker}${suffix}`;
}

