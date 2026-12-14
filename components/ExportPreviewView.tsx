/**
 * Export preview display — SURVEM-PS-07 P-04 (§6.4, D-77).
 *
 * Split out of `components/ExportPanel.tsx` by the 500-line
 * rule. Shows what generation would produce BEFORE any file
 * exists: exact counts (archived inclusion declared, D-67),
 * CRS, units, dataset version, deterministic file name, every
 * declared warning (empty file, undeclared CRS, description
 * omitted from DXF, …) and every eligibility/representability
 * error with its exact reason (D-68/D-75) — an ineligible
 * export is refused here, honestly, never silently adjusted.
 * The file content itself is never displayed (§6.4).
 */

"use client";

import { formatExportParameters } from "../lib/export-result";
import type { ExportPreview } from "../lib/export-runs";

export default function ExportPreviewView({
  preview,
}: {
  preview: ExportPreview;
}) {
  const { assessment } = preview;
  const eligible = assessment.errors.length === 0;
  return (
    <div className="mt-4 rounded border border-neutral-800 p-3 text-sm">
      <p className="font-medium">
        Export preview — {eligible ? "ready to generate" : "refused"}
      </p>
      <p className="mt-1 text-neutral-400">
        {formatExportParameters(preview.parameters)} •{" "}
        {assessment.recordCount} record(s)
        {assessment.archivedCount > 0
          ? ` (including ${assessment.archivedCount} archived)`
          : ""}{" "}
        • CRS {preview.crs ?? "not declared"} • units {preview.units}{" "}
        • dataset v{preview.datasetVersion}
      </p>
      <p className="mt-1 text-neutral-400">
        File name: {preview.fileName}
      </p>
      {preview.conversion !== null && (
        <p className="mt-1 text-neutral-300">
          Converted export: {preview.conversion.sourceCrs} →{" "}
          {preview.conversion.targetCrs} • parameters{" "}
          {preview.conversion.parameterSetVersion} •{" "}
          {preview.conversion.validationStatus}
        </p>
      )}
      {preview.conversionIdentity && (
        <p className="mt-1 text-neutral-300">
          Target CRS is the dataset CRS — same system, no conversion
          and no parameters applied; the file carries stored
          coordinates.
          {preview.crs === "EPSG:22992"
            ? " Identity is not a converted export, so the Egypt 1907 ground-truth block (D-99) does not apply."
            : ""}
        </p>
      )}
      {assessment.warnings.map((warning) => (
        <p
          key={warning.code}
          className="mt-2 rounded border border-amber-900 bg-amber-950 px-2 py-1 text-amber-200"
        >
          Warning: {warning.message}
        </p>
      ))}
      {assessment.errors.map((error) => (
        <p
          key={`${error.code}-${error.message}`}
          role="alert"
          className="mt-2 rounded border border-red-900 bg-red-950 px-2 py-1 text-red-200"
        >
          Cannot export: {error.message}
        </p>
      ))}
    </div>
  );
}
