/**
 * Leveling result view — SURVEM-PS-12 P-04 (§5.4, §6.1).
 *
 * Shows one leveling result — a fresh evaluation or a saved
 * run — with its context (§4.2), the misclosure and declared
 * tolerance, the exceeds-tolerance flag (D-140: information,
 * never a block — the verdict belongs to QA, D-147), the
 * declared `unknown` height-kind warning (FR-06), and the
 * per-station corrections/elevations table (the user must see
 * what will be applied before confirming it). Display is
 * rounded per §5.4 (elevations 3 decimals); the full value
 * shows on request. The save form lives here, like the
 * traverse result view (PS-05 P-04).
 */

"use client";

import { formatDateTime } from "../lib/i18n";
import {
  HEIGHT_KIND_KEYS,
  LEVELING_DISTRIBUTION_KEYS,
  LEVELING_STATUS_KEYS,
  LEVELING_TYPE_KEYS,
} from "../lib/i18n/enum-keys";
import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import { formatLevelingElevation } from "../lib/leveling-result";
import {
  LEVELING_UNKNOWN_HEIGHT_KIND_WARNING,
  type ComputedLevelingRun,
} from "../lib/leveling-runs";
import type { LevelingRun } from "../lib/leveling-types";
import { Ltr } from "./Iso";

/** A fresh evaluation or a saved run — both carry the same results. */
export type LevelingResultDisplay = ComputedLevelingRun | LevelingRun;

function displayNumber(value: number, fullPrecision: boolean): string {
  if (fullPrecision) return String(value);
  return formatLevelingElevation(value).toFixed(3);
}

export default function LevelingResultView({
  run,
  fullPrecision,
  onTogglePrecision,
  showSave,
  canSave,
  saveFrozen,
  saveName,
  onSaveNameChange,
  onSave,
  saving,
  savedRun,
}: {
  run: LevelingResultDisplay;
  fullPrecision: boolean;
  onTogglePrecision: () => void;
  /** False when viewing an already-saved run (nothing to save). */
  showSave: boolean;
  canSave: boolean;
  saveFrozen: boolean;
  saveName: string;
  onSaveNameChange: (name: string) => void;
  onSave: () => void;
  saving: boolean;
  savedRun: LevelingRun | null;
}) {
  const { t, locale } = useT();
  const isSavedRun = "name" in run;
  return (
    <div className="mt-4 rounded-xl border border-neutral-800 bg-neutral-900/60 p-4">
      <h3 className="text-base font-semibold">
        {isSavedRun ? (
          <>
            {t("level.resultSaved", {
              name: run.name,
              type: t(LEVELING_TYPE_KEYS[run.type]),
              status: t(LEVELING_STATUS_KEYS[run.status]),
            })}
          </>
        ) : (
          t("level.resultFresh", { type: t(LEVELING_TYPE_KEYS[run.type]) })
        )}
      </h3>
      <p className="mt-1 text-sm text-neutral-400">
        {t("level.resultMeta", {
          crs: run.crs ?? t("level.noCrs"),
          version: run.datasetVersion,
          distribution: t(LEVELING_DISTRIBUTION_KEYS[run.distributionMethod]),
          heightKind: t(HEIGHT_KIND_KEYS[run.heightKind]),
          time: formatDateTime(locale, run.computedAt),
        })}
      </p>

      <p className="mt-2 text-sm">
        {t("level.misclosure", {
          value: displayNumber(run.misclosureM, fullPrecision),
        })}
      </p>
      <p className="mt-1 text-sm">
        {t("level.tolerance", {
          value: displayNumber(run.toleranceM, fullPrecision),
        })}
      </p>
      {run.totalDistanceM !== null && (
        <p className="mt-1 text-sm">
          {t("level.totalDistance", {
            value: displayNumber(run.totalDistanceM, fullPrecision),
          })}
        </p>
      )}
      {run.exceedsTolerance ? (
        <p className="mt-1 text-sm text-amber-300">
          {t("level.exceedsNote")}
        </p>
      ) : (
        <p className="mt-1 text-sm text-neutral-400">
          {t("level.withinNote")}
        </p>
      )}
      {run.heightKind === "unknown" && (
        <p className="mt-1 text-sm text-amber-300">
          {t("level.unknownHeightKindWarning")}
        </p>
      )}
      {run.warnings
        .filter(
          (warning) => warning !== LEVELING_UNKNOWN_HEIGHT_KIND_WARNING,
        )
        .map((warning) => (
          <p key={warning} className="mt-1 text-sm text-amber-300">
            {localizeMessage(t, warning)}
          </p>
        ))}

      <button
        type="button"
        className="mt-2 rounded-lg border border-neutral-600 px-2.5 py-1 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-xs text-neutral-300"
        onClick={onTogglePrecision}
      >
        {fullPrecision ? t("cogo.showRounded") : t("cogo.showFull")}
      </button>

      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-start text-sm">
          <caption className="mb-1 text-start text-sm font-medium text-neutral-300">
            {t("level.correctionsCaption")}
          </caption>
          <thead>
            <tr className="text-neutral-400">
              <th className="pe-2 font-medium">{t("level.station")}</th>
              <th className="pe-2 font-medium">{t("level.stationKind")}</th>
              <th className="pe-2 font-medium">
                {t("level.unadjustedElevation")}
              </th>
              <th className="pe-2 font-medium">{t("level.correction")}</th>
              <th className="font-medium">{t("level.adjustedElevation")}</th>
            </tr>
          </thead>
          <tbody>
            {run.adjustedElevations.map((station, i) => {
              const unadjusted = run.unadjustedElevations[i];
              const correction = run.corrections[i];
              return (
                // Index + code: a closed run repeats the start
                // code as its last row, so the code alone is not
                // a unique key (PS-05 P-07 m2 pattern).
                <tr
                  key={`${i}-${station.code}`}
                  className="border-t border-neutral-800"
                >
                  <td className="py-1 pe-2">
                    <Ltr>{station.code}</Ltr>
                  </td>
                  <td className="py-1 pe-2">
                    {station.isTurningPoint
                      ? t("level.turningPoint")
                      : t("level.intermediateStation")}
                  </td>
                  <td className="py-1 pe-2">
                    <Ltr>
                      {unadjusted === undefined
                        ? "—"
                        : displayNumber(unadjusted.elevationM, fullPrecision)}
                    </Ltr>
                  </td>
                  <td className="py-1 pe-2">
                    <Ltr>
                      {correction === undefined
                        ? "—"
                        : displayNumber(correction.correctionM, fullPrecision)}
                    </Ltr>
                  </td>
                  <td className="py-1">
                    <Ltr>
                      {displayNumber(station.elevationM, fullPrecision)}
                    </Ltr>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {showSave && canSave && !saveFrozen && (
        <div className="mt-4">
          <label
            htmlFor="leveling-run-name"
            className="mb-1 block text-sm font-medium text-neutral-300"
          >
            {t("level.runName")}
          </label>
          <input
            id="leveling-run-name"
            className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
            value={saveName}
            disabled={saving}
            placeholder={t("level.runNamePlaceholder")}
            onChange={(event) => onSaveNameChange(event.target.value)}
          />
          <button
            type="button"
            className="mt-2 rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-sm text-white disabled:opacity-50"
            disabled={saving}
            onClick={onSave}
          >
            {t("level.saveRun")}
          </button>
          {savedRun !== null && (
            <p className="mt-2 text-sm text-green-400">
              {t("level.savedAs", { name: savedRun.name })}
            </p>
          )}
        </div>
      )}

      {showSave && !canSave && (
        <p className="mt-4 text-sm text-neutral-400">
          {t("level.saveRoleNote")}
        </p>
      )}

      {showSave && canSave && saveFrozen && (
        <p className="mt-4 text-sm text-neutral-400">
          {t("cogo.saveFrozenNote")}
        </p>
      )}
    </div>
  );
}
