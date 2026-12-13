/**
 * Export display helpers — SURVEM-PS-07 P-04 (§6.4).
 *
 * Labels and one-line summaries for the Export panel, plus the
 * browser download trigger (D-76: one file, deterministic name,
 * Blob + `URL.createObjectURL` — the first download pattern in
 * the app, §6.1). Display only: the bytes handed here are the
 * exact recorded bytes from `generateExport` (D-77), and the
 * record is already written before this runs — cancelling the
 * browser download leaves the record as proof of generation
 * (§4.2), never a file without a trace.
 */

import type { GeneratedExport } from "./export-runs";
import type {
  ExportFormat,
  ExportKind,
  ExportParameters,
  ExportRecord,
} from "./export-types";

export const EXPORT_KIND_LABELS: Record<ExportKind, string> = {
  points: "Points",
  observations: "Observations",
  "traverse-runs": "Traverse stations",
  "qa-runs": "QA runs",
  "qa-issues": "QA issues",
};

export const EXPORT_FORMAT_LABELS: Record<ExportFormat, string> = {
  csv: "CSV",
  txt: "TXT",
  xyz: "XYZ",
  dxf: "DXF",
  kml: "KML",
};

const EXPORT_MIME_TYPES: Record<ExportFormat, string> = {
  csv: "text/csv;charset=utf-8",
  txt: "text/plain;charset=utf-8",
  xyz: "text/plain;charset=utf-8",
  dxf: "text/plain;charset=utf-8",
  kml: "application/vnd.google-earth.kml+xml;charset=utf-8",
};

/** Short hash for the records list (§6.4: بصمة مختصرة). */
export function shortExportHash(fileHash: string): string {
  return fileHash.slice(0, 12);
}

/**
 * The parameters that produced a file, as one audit line (§4.1:
 * a file without its parameters is not reproducible). Only the
 * choices that affected the content are named.
 */
export function formatExportParameters(
  parameters: ExportParameters,
): string {
  const parts = [
    EXPORT_KIND_LABELS[parameters.kind],
    EXPORT_FORMAT_LABELS[parameters.format],
  ];
  if (parameters.includeArchived) parts.push("archived included");
  if (parameters.runId !== undefined) {
    parts.push(`source run ${parameters.runId}`);
  }
  if (parameters.format === "dxf") {
    parts.push(
      parameters.includeLabels
        ? `labels ${parameters.labelHeightM} m`
        : "no labels",
    );
  }
  return parts.join(" • ");
}

/** One records-list line: file, count, version, hash, who/when. */
export function exportRecordSummary(record: ExportRecord): string {
  const when = new Date(record.createdAt).toISOString();
  return (
    `${record.recordCount} record(s) • dataset v${record.datasetVersion} • ` +
    `${record.crs ?? "no declared CRS"} • ${record.fileSizeBytes} bytes • ` +
    `SHA-256 ${shortExportHash(record.fileHash)}… • ` +
    `${record.createdBy} • ${when}`
  );
}

/**
 * Download the generated file in the browser (D-76): a Blob of
 * the exact recorded bytes under the deterministic file name.
 * The object URL is revoked after the click so no blob leaks.
 */
export function triggerExportDownload(generated: GeneratedExport): void {
  const blob = new Blob([generated.bytes as BlobPart], {
    type: EXPORT_MIME_TYPES[generated.record.format],
  });
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = generated.record.fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}
