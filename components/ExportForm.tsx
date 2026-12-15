/**
 * Export parameters form — SURVEM-PS-07 P-04 (§6.4).
 *
 * Split out of `components/ExportPanel.tsx` by the 500-line rule
 * (the QaParametersForm pattern). Content kind → format →
 * options (archived inclusion, source run, DXF labels): formats
 * ineligible for the dataset CRS or the chosen kind are shown
 * DISABLED with their reason, never hidden (§6.4) — the preview
 * assessment remains the authority (D-68/D-77), this only
 * explains the disabled option. Labels are deliberately
 * distinct from other panels' labels on the shared workspace
 * page (PS-06 P-04 lesson).
 */

"use client";

import { CRS_CATALOG, crsLabel } from "../lib/crs";
import { exportFormatBlockReason } from "../lib/export-request";
import type { ExportFormInputs } from "../lib/export-request";
import {
  EXPORT_FORMAT_KEYS,
  EXPORT_KIND_KEYS,
} from "../lib/i18n/enum-keys";
import { localizeMessage } from "../lib/i18n/errors";
import { isolateUser } from "../lib/i18n";
import { useT } from "../lib/i18n/provider";
import type { ExportSourceRunOption } from "../lib/export-state";
import {
  EXPORT_FORMATS,
  EXPORT_KINDS,
  type ExportFormat,
  type ExportKind,
} from "../lib/export-types";
import type { CrsDescriptor } from "../lib/types";

const RUN_KINDS: readonly ExportKind[] = [
  "traverse-runs",
  "qa-runs",
  "qa-issues",
  "leveling-runs",
  "stakeout-runs",
  "surface-triangles",
  "surface-contours",
  "volume-records",
];

export default function ExportForm({
  inputs,
  crs,
  traverseRuns,
  qaRuns,
  levelingRuns,
  stakeoutRuns,
  surfaces,
  volumes,
  sourceRunsLoaded,
  sourceRunsHasMore,
  onLoadMoreSourceRuns,
  disabled,
  onFormat,
  onKind,
  onIncludeArchived,
  onRunId,
  onIncludeLabels,
  onLabelHeight,
  onTargetCrs,
  onContourInterval,
}: {
  inputs: ExportFormInputs;
  /** Active dataset CRS descriptor; null when undeclared (D-68). */
  crs: CrsDescriptor | null;
  traverseRuns: ExportSourceRunOption[];
  qaRuns: ExportSourceRunOption[];
  levelingRuns: ExportSourceRunOption[];
  stakeoutRuns: ExportSourceRunOption[];
  surfaces: ExportSourceRunOption[];
  volumes: ExportSourceRunOption[];
  sourceRunsLoaded: boolean;
  /** Older source runs exist beyond the loaded page (P-07 m6). */
  sourceRunsHasMore: boolean;
  onLoadMoreSourceRuns: () => void;
  disabled: boolean;
  onFormat: (format: ExportFormat) => void;
  onKind: (kind: ExportKind) => void;
  onIncludeArchived: (include: boolean) => void;
  onRunId: (runId: string) => void;
  onIncludeLabels: (include: boolean) => void;
  onLabelHeight: (value: string) => void;
  onTargetCrs: (targetCrs: string) => void;
  onContourInterval: (value: string) => void;
}) {
  const { t, locale } = useT();
  const sourceRuns =
    inputs.kind === "traverse-runs"
      ? traverseRuns
      : inputs.kind === "leveling-runs"
        ? levelingRuns
        : inputs.kind === "stakeout-runs"
          ? stakeoutRuns
          : inputs.kind === "surface-triangles" ||
              inputs.kind === "surface-contours"
            ? surfaces
            : inputs.kind === "volume-records"
              ? volumes
              : qaRuns;
  const blocked = EXPORT_FORMATS.map((format) => ({
    format,
    reason: exportFormatBlockReason(format, inputs.kind, crs, inputs.targetCrs),
  })).filter((entry) => entry.reason !== null);

  return (
    <div className="mt-4 space-y-3">
      <div>
        <label
          htmlFor="export-kind"
          className="block text-sm text-neutral-300"
        >
          {t("export.content")}
        </label>
        <select
          id="export-kind"
          className="mt-1 rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
          value={inputs.kind}
          disabled={disabled}
          onChange={(event) =>
            onKind(event.target.value as ExportKind)
          }
        >
          {/* PS-20 cloud kinds generate gated+recorded from CloudPanel (lib/export-cloud.ts, M8). */}
          {EXPORT_KINDS.filter((kind) => kind !== "cloud-xyz" && kind !== "cloud-section").map((kind) => (
            <option key={kind} value={kind}>
              {t(EXPORT_KIND_KEYS[kind])}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label
          htmlFor="export-format"
          className="block text-sm text-neutral-300"
        >
          {t("export.format")}
        </label>
        <select
          id="export-format"
          className="mt-1 rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
          value={inputs.format}
          disabled={disabled}
          onChange={(event) =>
            onFormat(event.target.value as ExportFormat)
          }
        >
          {EXPORT_FORMATS.map((format) => (
            <option
              key={format}
              value={format}
              disabled={
                exportFormatBlockReason(
                  format,
                  inputs.kind,
                  crs,
                  inputs.targetCrs,
                ) !== null
              }
            >
              {t(EXPORT_FORMAT_KEYS[format])}
            </option>
          ))}
        </select>
        {blocked.map((entry) => (
          <p
            key={entry.format}
            className="mt-1 text-xs text-neutral-500"
          >
            {t("export.unavailable", {
              format: t(EXPORT_FORMAT_KEYS[entry.format]),
              reason: localizeMessage(t, entry.reason ?? ""),
            })}
          </p>
        ))}
      </div>

      {inputs.kind === "points" && inputs.format !== "dxf" && inputs.format !== "landxml" && (
        <div>
          <label
            htmlFor="export-target-crs"
            className="block text-sm text-neutral-300"
          >
            {t("export.targetCrs")}
          </label>
          <select
            id="export-target-crs"
            className="mt-1 rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
            value={inputs.targetCrs}
            disabled={disabled}
            onChange={(event) => onTargetCrs(event.target.value)}
          >
            <option value="">
              {t("export.datasetCrsNoConversion", {
                suffix:
                  crs === null
                    ? t("export.datasetCrsNotDeclaredSuffix")
                    : ` (${crs.id})`,
              })}
            </option>
            {CRS_CATALOG.map((descriptor) => (
              <option key={descriptor.id} value={descriptor.id}>
                {t("export.convertTo", { crs: crsLabel(descriptor) })}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-neutral-500">
            {t("export.convertedNote")}
          </p>
        </div>
      )}

      {(inputs.kind === "points" || inputs.kind === "observations") && (
        <label className="flex items-center gap-2 text-sm text-neutral-300">
          <input
            type="checkbox"
            checked={inputs.includeArchived}
            disabled={disabled}
            onChange={(event) =>
              onIncludeArchived(event.target.checked)
            }
          />
          {t("export.includeArchived")}
        </label>
      )}

      {RUN_KINDS.includes(inputs.kind) && (
        <div>
          <label
            htmlFor="export-source-run"
            className="block text-sm text-neutral-300"
          >
            {t("export.sourceRun")}
          </label>
          <select
            id="export-source-run"
            className="mt-1 rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
            value={inputs.runId}
            disabled={disabled}
            onChange={(event) => onRunId(event.target.value)}
          >
            <option value="">{t("export.allRuns")}</option>
            {sourceRuns.map((run) => (
              <option key={run.id} value={run.id}>
                {locale === "ar" ? isolateUser(run.name) : run.name}
              </option>
            ))}
          </select>
          {!sourceRunsLoaded && (
            <p className="mt-1 text-xs text-neutral-500">
              {t("export.loadingSourceRuns")}
            </p>
          )}
          {sourceRunsHasMore && (
            <button
              type="button"
              className="mt-2 block rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-sm text-neutral-300 disabled:opacity-50"
              disabled={disabled}
              onClick={onLoadMoreSourceRuns}
            >
              {t("export.showOlderSourceRuns")}
            </button>
          )}
        </div>
      )}

      {inputs.kind === "surface-contours" && (
        <div>
          <label
            htmlFor="export-contour-interval"
            className="block text-sm text-neutral-300"
          >
            {t("surface.contourInterval")}
          </label>
          <input
            id="export-contour-interval"
            type="text"
            dir="ltr"
            inputMode="decimal"
            className="mt-1 w-32 rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
            value={inputs.contourIntervalM}
            disabled={disabled}
            onChange={(event) => onContourInterval(event.target.value)}
          />
        </div>
      )}

      {inputs.format === "dxf" && inputs.kind === "points" && (
        <>
          <label className="flex items-center gap-2 text-sm text-neutral-300">
            <input
              type="checkbox"
              checked={inputs.includeLabels}
              disabled={disabled}
              onChange={(event) =>
                onIncludeLabels(event.target.checked)
              }
            />
            {t("export.includeDxfLabels")}
          </label>
          {inputs.includeLabels && (
            <div>
              <label
                htmlFor="export-label-height"
                className="block text-sm text-neutral-300"
              >
                {t("export.dxfLabelHeight")}
              </label>
              <input
                id="export-label-height"
                type="text"
                dir="ltr"
                inputMode="decimal"
                className="mt-1 w-32 rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
                value={inputs.labelHeightM}
                disabled={disabled}
                onChange={(event) => onLabelHeight(event.target.value)}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}
