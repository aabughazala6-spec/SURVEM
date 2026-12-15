/**
 * Traverse apply form — SURVEM-PS-05 P-04 (§4.4, §6.4).
 *
 * For one saved run: one code input per intermediate station
 * (prefilled with the `<station>-ADJ` suggestion, user-editable),
 * the shared description, and the confirm button. Control points
 * are never listed here — they are never applied (D-46). The data
 * layer re-checks every code in-transaction (clashes, freeze,
 * membership); a failure leaves zero points and zero version bump
 * (AC-08).
 */

"use client";

import { useT } from "../lib/i18n/provider";
import { intermediateStations } from "../lib/traverse-result";
import type { ApplyTraverseResult } from "../lib/traverse-runs";
import type { TraverseRun } from "../lib/traverse-types";

export default function TraverseApplyForm({
  run,
  codes,
  description,
  onCodeChange,
  onDescriptionChange,
  onApply,
  applying,
  appliedResult,
  onClose,
}: {
  run: TraverseRun;
  codes: Record<string, string>;
  description: string;
  onCodeChange: (stationCode: string, code: string) => void;
  onDescriptionChange: (description: string) => void;
  onApply: () => void;
  applying: boolean;
  appliedResult: ApplyTraverseResult | null;
  onClose: () => void;
}) {
  const { t } = useT();
  const stations = intermediateStations(run);
  return (
    <div className="mt-4 rounded-xl border border-neutral-800 bg-neutral-900/60 p-4">
      <h3 className="text-base font-semibold">
        {t("trav.applyTitle", { name: run.name })}
      </h3>
      <p className="mt-1 text-sm text-neutral-400">
        {t(
          stations.length === 1
            ? "trav.intermediateOne"
            : "trav.intermediateMany",
          { count: stations.length },
        )}
      </p>

      {stations.map((stationCode) => (
        <div key={stationCode} className="mt-3">
          <label
            htmlFor={`traverse-apply-code-${stationCode}`}
            className="mb-1 block text-sm font-medium text-neutral-300"
          >
            {t("trav.codeForStation", { code: stationCode })}
          </label>
          <input
            id={`traverse-apply-code-${stationCode}`}
            dir="ltr"
            className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
            value={codes[stationCode] ?? ""}
            disabled={applying}
            onChange={(event) =>
              onCodeChange(stationCode, event.target.value)
            }
          />
        </div>
      ))}

      <label
        htmlFor="traverse-apply-description"
        className="mb-1 mt-3 block text-sm font-medium text-neutral-300"
      >
        {t("trav.adjustedDescription")}
      </label>
      <input
        id="traverse-apply-description"
        className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
        value={description}
        disabled={applying}
        onChange={(event) => onDescriptionChange(event.target.value)}
      />

      <div className="mt-3 flex gap-2">
        <button
          type="button"
          className="rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-sm text-white disabled:opacity-50"
          disabled={applying}
          onClick={onApply}
        >
          {t("trav.applyAdjusted")}
        </button>
        <button
          type="button"
          className="rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-sm text-neutral-300"
          disabled={applying}
          onClick={onClose}
        >
          {t("common.cancel")}
        </button>
      </div>

      {appliedResult !== null && (
        <p className="mt-2 text-sm text-green-400">
          {t(
            appliedResult.points.length === 1
              ? "trav.appliedOne"
              : "trav.appliedMany",
            {
              count: appliedResult.points.length,
              codes: appliedResult.points
                .map((point) => point.code)
                .join(", "),
              version: appliedResult.datasetVersion,
            },
          )}
        </p>
      )}
    </div>
  );
}
