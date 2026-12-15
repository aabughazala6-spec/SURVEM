/**
 * Export preview binding — SURVEM-PS-07 P-07 M1 (D-77).
 *
 * Split out of `lib/export-runs.ts` by the 500-line rule. The
 * binding is the exact identity of the file a preview promised;
 * generation refuses unless the file it would write matches it,
 * so the downloaded file is always the previewed file.
 */
import { normalizeExportParameters } from "./export-shared";
import type { ExportParameters } from "./export-types";
import { sha256Hex } from "./import-parse";

/**
 * The preview binding (P-07 M1, D-77): the exact identity of the
 * file the preview promised — normalized parameters, dataset
 * version, CRS, file name, counts, and the SHA-256 + size of the
 * would-be bytes. `generateExport` refuses with a named
 * re-preview error unless the file it would write matches this
 * binding exactly, so a data edit after preview (version-moving
 * or not — archive, QA resolve) can never silently change what
 * downloads. Null when the preview itself was refused.
 */
export interface ExportPreviewBinding {
  parameters: ExportParameters;
  datasetVersion: number;
  crs: string | null;
  fileName: string;
  recordCount: number;
  archivedCount: number;
  fileHash: string;
  fileSizeBytes: number;
}

/** Named refusal when generation no longer matches the preview. */
export const EXPORT_PREVIEW_STALE_MESSAGE =
  "the data changed since the preview — preview again before generating";

/**
 * Encode + SHA-256 the serialized content (the recorded hash).
 * Binary writers (XLSX, batch5) pass their exact bytes: hashing
 * a UTF-8 re-encode would record a hash of a file that never
 * existed.
 */
export async function encodeAndHash(
  content: string,
  binaryBytes?: Uint8Array,
): Promise<{ bytes: Uint8Array; fileHash: string }> {
  const bytes = binaryBytes ?? new TextEncoder().encode(content);
  const fileHash = await sha256Hex(
    bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer,
  );
  return { bytes, fileHash };
}

function parametersEqual(
  a: ExportParameters,
  b: ExportParameters,
): boolean {
  return (
    a.format === b.format &&
    a.kind === b.kind &&
    a.includeArchived === b.includeArchived &&
    a.includeLabels === b.includeLabels &&
    a.labelHeightM === b.labelHeightM &&
    a.runId === b.runId &&
    a.targetCrs === b.targetCrs
  );
}

/** True when the file about to be written IS the previewed file. */
export function bindingMatches(
  binding: ExportPreviewBinding,
  candidate: ExportPreviewBinding,
): boolean {
  return (
    parametersEqual(
      normalizeExportParameters(binding.parameters),
      candidate.parameters,
    ) &&
    binding.datasetVersion === candidate.datasetVersion &&
    binding.crs === candidate.crs &&
    binding.fileName === candidate.fileName &&
    binding.recordCount === candidate.recordCount &&
    binding.archivedCount === candidate.archivedCount &&
    binding.fileHash === candidate.fileHash &&
    binding.fileSizeBytes === candidate.fileSizeBytes
  );
}

