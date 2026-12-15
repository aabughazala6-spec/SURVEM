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

import { exportParameters } from "../lib/i18n/display";
import { VALIDATION_STATUS_KEYS } from "../lib/i18n/enum-keys";
import { localizeNamed } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import type { ExportPreview } from "../lib/export-runs";

export default function ExportPreviewView({
  preview,
}: {
  preview: ExportPreview;
}) {
  const { t } = useT();
  const { assessment } = preview;
  const eligible = assessment.errors.length === 0;
  return (
    <div className="mt-4 rounded-xl border border-neutral-800 bg-neutral-900/60 p-4 text-sm">
      <p className="font-medium">
        {eligible ? t("export.previewReady") : t("export.previewRefused")}
      </p>
      <p className="mt-1 text-neutral-400">
        {t("export.previewMeta", {
          parameters: exportParameters(t, preview.parameters),
          count: assessment.recordCount,
          archived:
            assessment.archivedCount > 0
              ? t("export.previewArchivedSuffix", {
                  count: assessment.archivedCount,
                })
              : "",
          crs: preview.crs ?? t("qa.notDeclared"),
          units: t(
            preview.units === "metres"
              ? "cogo.unit.metres"
              : "cogo.unit.degrees",
          ),
          version: preview.datasetVersion,
        })}
      </p>
      <p className="mt-1 text-neutral-400">
        {t("export.fileName", { file: preview.fileName })}
      </p>
      {preview.conversion !== null && (
        <p className="mt-1 text-neutral-300">
          {t("export.convertedLine", {
            source: preview.conversion.sourceCrs,
            target: preview.conversion.targetCrs,
            version: preview.conversion.parameterSetVersion,
            status: t(VALIDATION_STATUS_KEYS[preview.conversion.validationStatus]),
          })}
        </p>
      )}
      {preview.conversionIdentity && (
        <p className="mt-1 text-neutral-300">
          {t("export.identityNote")}
          {preview.crs === "EPSG:22992"
            ? t("export.identityEgyptSuffix")
            : ""}
        </p>
      )}
      {/* Identity warning is shown once as the localized note
          above; the warnings list must not repeat it (M2). */}
      {assessment.warnings
        .filter(
          (warning) =>
            !preview.conversionIdentity ||
            warning.code !== "conversion-identity",
        )
        .map((warning) => (
        <p
          key={warning.code}
          className="mt-2 rounded border border-amber-900 bg-amber-950 px-2 py-1 text-amber-200"
        >
          {t("export.warning", {
            message: localizeNamed(t, warning.code, warning.message),
          })}
        </p>
      ))}
      {assessment.errors.map((error) => (
        <p
          key={`${error.code}-${error.message}`}
          role="alert"
          className="mt-2 rounded border border-red-900 bg-red-950 px-2 py-1 text-red-200"
        >
          {t("export.cannot", {
            message: localizeNamed(t, error.code, error.message),
          })}
        </p>
      ))}
    </div>
  );
}
