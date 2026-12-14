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
  EXPORT_FORMAT_LABELS,
  EXPORT_KIND_LABELS,
} from "../lib/export-result";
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
];

export default function ExportForm({
  inputs,
  crs,
  traverseRuns,
  qaRuns,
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
}: {
  inputs: ExportFormInputs;
  /** Active dataset CRS descriptor; null when undeclared (D-68). */
  crs: CrsDescriptor | null;
  traverseRuns: ExportSourceRunOption[];
  qaRuns: ExportSourceRunOption[];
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
}) {
  const sourceRuns =
    inputs.kind === "traverse-runs" ? traverseRuns : qaRuns;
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
          Export content
        </label>
        <select
          id="export-kind"
          className="mt-1 rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
          value={inputs.kind}
          disabled={disabled}
          onChange={(event) =>
            onKind(event.target.value as ExportKind)
          }
        >
          {EXPORT_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {EXPORT_KIND_LABELS[kind]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label
          htmlFor="export-format"
          className="block text-sm text-neutral-300"
        >
          Export format
        </label>
        <select
          id="export-format"
          className="mt-1 rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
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
              {EXPORT_FORMAT_LABELS[format]}
            </option>
          ))}
        </select>
        {blocked.map((entry) => (
          <p
            key={entry.format}
            className="mt-1 text-xs text-neutral-500"
          >
            {EXPORT_FORMAT_LABELS[entry.format]} unavailable:{" "}
            {entry.reason}
          </p>
        ))}
      </div>

      {inputs.kind === "points" && inputs.format !== "dxf" && (
        <div>
          <label
            htmlFor="export-target-crs"
            className="block text-sm text-neutral-300"
          >
            Export target CRS
          </label>
          <select
            id="export-target-crs"
            className="mt-1 rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
            value={inputs.targetCrs}
            disabled={disabled}
            onChange={(event) => onTargetCrs(event.target.value)}
          >
            <option value="">
              Dataset CRS{crs === null ? " (not declared)" : ` (${crs.id})`} — no
              conversion
            </option>
            {CRS_CATALOG.map((descriptor) => (
              <option key={descriptor.id} value={descriptor.id}>
                Convert to {crsLabel(descriptor)}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-neutral-500">
            Converted export is explicit and recorded with its
            parameters. Egypt 1907 conversion is blocked until
            ground-truth validation is approved (D-99).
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
          Include archived records in export
        </label>
      )}

      {RUN_KINDS.includes(inputs.kind) && (
        <div>
          <label
            htmlFor="export-source-run"
            className="block text-sm text-neutral-300"
          >
            Export source run
          </label>
          <select
            id="export-source-run"
            className="mt-1 rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
            value={inputs.runId}
            disabled={disabled}
            onChange={(event) => onRunId(event.target.value)}
          >
            <option value="">All runs in this dataset</option>
            {sourceRuns.map((run) => (
              <option key={run.id} value={run.id}>
                {run.name}
              </option>
            ))}
          </select>
          {!sourceRunsLoaded && (
            <p className="mt-1 text-xs text-neutral-500">
              Loading source runs…
            </p>
          )}
          {sourceRunsHasMore && (
            <button
              type="button"
              className="mt-2 block rounded border border-neutral-600 px-3 py-1 text-sm text-neutral-300 disabled:opacity-50"
              disabled={disabled}
              onClick={onLoadMoreSourceRuns}
            >
              Show older source runs
            </button>
          )}
        </div>
      )}

      {inputs.format === "dxf" && (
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
            Include DXF code labels
          </label>
          {inputs.includeLabels && (
            <div>
              <label
                htmlFor="export-label-height"
                className="block text-sm text-neutral-300"
              >
                DXF label height (m)
              </label>
              <input
                id="export-label-height"
                type="text"
                inputMode="decimal"
                className="mt-1 w-32 rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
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
