/**
 * Leveling apply form — SURVEM-PS-12 P-04 (D-143, §6.1).
 *
 * For one saved run: one code input per non-benchmark station
 * (prefilled with the `<station>-ADJ` suggestion, user-editable),
 * the shared description, and the confirm button. The form
 * declares the D-143 semantics before confirming: applying
 * creates NEW adjusted points copying E/N from each station's
 * existing point (no existing point is edited), benchmarks are
 * never applied, and a station without an existing point is
 * not applied and is declared by name in the result. The data
 * layer re-checks every code in-transaction (clashes, freeze,
 * membership); a failure leaves zero points and zero version
 * bump (AC-06).
 */

"use client";

import { useT } from "../lib/i18n/provider";
import { applicableLevelingStations } from "../lib/leveling-result";
import type { ApplyLevelingResult } from "../lib/leveling-runs";
import type { LevelingRun } from "../lib/leveling-types";

export default function LevelingApplyForm({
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
  run: LevelingRun;
  codes: Record<string, string>;
  description: string;
  onCodeChange: (stationCode: string, code: string) => void;
  onDescriptionChange: (description: string) => void;
  onApply: () => void;
  applying: boolean;
  appliedResult: ApplyLevelingResult | null;
  onClose: () => void;
}) {
  const { t } = useT();
  const stations = applicableLevelingStations(run);
  return (
    <div className="mt-4 rounded-xl border border-neutral-800 bg-neutral-900/60 p-4">
      <h3 className="text-base font-semibold">
        {t("level.applyTitle", { name: run.name })}
      </h3>
      <p className="mt-1 text-sm text-neutral-400">{t("level.applyNote")}</p>
      <p className="mt-1 text-sm text-neutral-400">
        {t(
          stations.length === 1
            ? "level.applyStationsOne"
            : "level.applyStationsMany",
          { count: stations.length },
        )}
      </p>
      {run.exceedsTolerance && (
        <p className="mt-1 text-sm text-amber-300">
          {t("level.exceedsNote")}
        </p>
      )}
      {run.heightKind === "unknown" && (
        <p className="mt-1 text-sm text-amber-300">
          {t("level.unknownHeightKindWarning")}
        </p>
      )}

      {stations.map((stationCode) => (
        <div key={stationCode} className="mt-3">
          <label
            htmlFor={`leveling-apply-code-${stationCode}`}
            className="mb-1 block text-sm font-medium text-neutral-300"
          >
            {t("level.codeForStation", { code: stationCode })}
          </label>
          <input
            id={`leveling-apply-code-${stationCode}`}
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
        htmlFor="leveling-apply-description"
        className="mb-1 mt-3 block text-sm font-medium text-neutral-300"
      >
        {t("level.adjustedDescription")}
      </label>
      <input
        id="leveling-apply-description"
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
          {t("level.applyAdjusted")}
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
        <>
          <p className="mt-2 text-sm text-green-400">
            {t(
              appliedResult.points.length === 1
                ? "level.appliedOne"
                : "level.appliedMany",
              {
                count: appliedResult.points.length,
                codes: appliedResult.points
                  .map((point) => point.code)
                  .join(", "),
                version: appliedResult.datasetVersion,
              },
            )}
          </p>
          {appliedResult.notApplied.length > 0 && (
            <p className="mt-1 text-sm text-amber-300">
              {t("level.notAppliedNote", {
                codes: appliedResult.notApplied.join(", "),
              })}
            </p>
          )}
        </>
      )}
    </div>
  );
}
