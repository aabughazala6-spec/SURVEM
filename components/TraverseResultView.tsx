/**
 * Traverse result view — SURVEM-PS-05 P-04 (§5.4, §6.4).
 *
 * Shows one traverse result — a fresh evaluation or a saved run —
 * with its context (§4.1), the misclosures and relative precision,
 * the exceeds-tolerance flag (D-43: information, never a block),
 * and the per-station corrections table (§6.4: the user must see
 * what will be applied before confirming it). Display is rounded
 * per §5.4 (azimuths 4 decimals, distances/coordinates 3, angular
 * misclosure in arc-seconds with one decimal, relative precision as
 * an integer); the full value shows on request. The save form lives
 * here, like the COGO result view (PS-04 P-04).
 */

"use client";

import {
  formatAngularMisclosureArcsec,
  formatRelativePrecision,
  formatTraverseAzimuth,
  formatTraverseDistance,
} from "../lib/traverse-result";
import type { ComputedTraverseRun } from "../lib/traverse-runs";
import { formatDateTime } from "../lib/i18n";
import {
  TRAVERSE_STATUS_KEYS,
  TRAVERSE_TYPE_KEYS,
} from "../lib/i18n/enum-keys";
import { useT } from "../lib/i18n/provider";
import type { TraverseRun } from "../lib/traverse-types";
import { Ltr } from "./Iso";

/** A fresh evaluation or a saved run — both carry the same results. */
export type TraverseResultDisplay = ComputedTraverseRun | TraverseRun;

/** A formatted number: rounded display, or the full value on request. */
function displayNumber(
  value: number,
  fullPrecision: boolean,
  decimals: number,
): string {
  if (fullPrecision) return String(value);
  const rounded =
    decimals === 4
      ? formatTraverseAzimuth(value)
      : formatTraverseDistance(value);
  return rounded.toFixed(decimals);
}

export default function TraverseResultView({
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
  run: TraverseResultDisplay;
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
  savedRun: TraverseRun | null;
}) {
  const { t, locale } = useT();
  const isSavedRun = "name" in run;
  const angularArcsec = formatAngularMisclosureArcsec(run.angularMisclosure);
  return (
    <div className="mt-4 rounded-xl border border-neutral-800 bg-neutral-900/60 p-4">
      <h3 className="text-base font-semibold">
        {isSavedRun
          ? t("trav.resultSaved", {
              name: run.name,
              type: t(TRAVERSE_TYPE_KEYS[run.type]),
              status: t(TRAVERSE_STATUS_KEYS[run.status]),
            })
          : t("trav.resultFresh", {
              type: t(TRAVERSE_TYPE_KEYS[run.type]),
            })}
      </h3>
      <p className="mt-1 text-sm text-neutral-400">
        {t(
          run.adjustmentMethod === "least-squares"
            ? "trav.resultMetaLsq"
            : "trav.resultMeta",
          {
            crs: run.crs,
            version: run.datasetVersion,
            time: formatDateTime(locale, run.computedAt),
          },
        )}
      </p>

      <p className="mt-2 text-sm">
        {angularArcsec === null
          ? `${t("trav.angularMisclosure")} ${t("trav.notMeasurable")}`
          : t("trav.angularValue", {
              value:
                fullPrecision && run.angularMisclosure !== null
                  ? `${String(run.angularMisclosure)}°`
                  : `${angularArcsec.toFixed(1)}″`,
            })}
      </p>
      <p className="mt-1 text-sm">
        {t("trav.linearMisclosure", {
          value: displayNumber(run.linearMisclosure, fullPrecision, 3),
          e: displayNumber(run.linearMisclosureE, fullPrecision, 3),
          n: displayNumber(run.linearMisclosureN, fullPrecision, 3),
        })}
      </p>
      <p className="mt-1 text-sm">
        {t("trav.relativePrecision", {
          value: formatRelativePrecision(run.relativePrecision),
        })}
      </p>
      {run.exceedsTolerance ? (
        <p className="mt-1 text-sm text-amber-300">
          {t("trav.exceedsNote")}
        </p>
      ) : run.angularMisclosure === null ? (
        // Never claim a check that did not run (P-07 review m3):
        // without a closing azimuth the angular tolerance was not
        // measurable, so only the linear half was checked.
        <p className="mt-1 text-sm text-neutral-400">
          {t("trav.linearWithinNote")}
        </p>
      ) : (
        <p className="mt-1 text-sm text-neutral-400">
          {t("trav.withinNote")}
        </p>
      )}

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
          {t("trav.correctionsCaption")}
        </caption>
        <thead>
          <tr className="text-neutral-400">
            <th className="pe-2 font-medium">{t("trav.station")}</th>
            <th className="pe-2 font-medium">{t("trav.dE")}</th>
            <th className="pe-2 font-medium">{t("trav.dN")}</th>
            <th className="pe-2 font-medium">{t("trav.adjustedE")}</th>
            <th className="font-medium">{t("trav.adjustedN")}</th>
          </tr>
        </thead>
        <tbody>
          {run.adjustedCoordinates.map((coordinate, i) => {
            const correction = run.corrections[i];
            return (
              // Index + code: a closed traverse repeats the start
              // code as its last row, so the code alone is not a
              // unique key (P-07 review m2).
              <tr
                key={`${i}-${coordinate.stationCode}`}
                className="border-t border-neutral-800"
              >
                <td className="py-1 pe-2"><Ltr>{coordinate.stationCode}</Ltr></td>
                <td className="py-1 pe-2">
                  <Ltr>{displayNumber(correction.dE, fullPrecision, 3)}</Ltr>
                </td>
                <td className="py-1 pe-2">
                  <Ltr>{displayNumber(correction.dN, fullPrecision, 3)}</Ltr>
                </td>
                <td className="py-1 pe-2">
                  <Ltr>
                    {displayNumber(coordinate.easting, fullPrecision, 3)}
                  </Ltr>
                </td>
                <td className="py-1">
                  <Ltr>
                    {displayNumber(coordinate.northing, fullPrecision, 3)}
                  </Ltr>
                </td>
              </tr>
            );
          })}
        </tbody>
        </table>
      </div>

      {run.leastSquares !== undefined && (
        <div className="mt-4">
          <h4 className="text-sm font-semibold">{t("trav.lsqTitle")}</h4>
          <p className="mt-1 text-sm">
            {t("trav.lsqChiSquare", {
              value: run.leastSquares.chiSquare.toFixed(3),
              critical: run.leastSquares.chiSquareCritical95.toFixed(3),
              dof: run.leastSquares.degreesOfFreedom,
            })}
          </p>
          <p
            className={
              run.leastSquares.chiSquarePass
                ? "mt-1 text-sm text-neutral-400"
                : "mt-1 text-sm text-amber-300"
            }
          >
            {t(run.leastSquares.chiSquarePass ? "trav.lsqPass" : "trav.lsqFail")}
          </p>
          <p className="mt-1 text-sm text-neutral-400">
            {t("trav.lsqSigma0", {
              value: run.leastSquares.sigma0Hat.toFixed(3),
              p: run.leastSquares.pValue.toFixed(4),
              observations: run.leastSquares.observationCount,
              unknowns: run.leastSquares.unknownCount,
            })}
          </p>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-start text-sm">
              <caption className="mb-1 text-start text-sm font-medium text-neutral-300">
                {t("trav.lsqResidualsCaption")}
              </caption>
              <thead>
                <tr className="text-neutral-400">
                  <th className="pe-2 font-medium">{t("trav.lsqObservation")}</th>
                  <th className="pe-2 font-medium">{t("trav.lsqResidual")}</th>
                  <th className="pe-2 font-medium">{t("trav.lsqSigma")}</th>
                  <th className="font-medium">{t("trav.lsqStandardized")}</th>
                </tr>
              </thead>
              <tbody>
                {run.leastSquares.residuals.map((residual, i) => (
                  <tr
                    key={`${i}-${residual.kind}-${residual.stationCode}`}
                    className="border-t border-neutral-800"
                  >
                    <td className="py-1 pe-2">
                      {residual.kind === "angle"
                        ? t("trav.lsqKind.angle", {
                            station: residual.stationCode,
                          })
                        : t(
                            residual.kind === "azimuth"
                              ? "trav.lsqKind.azimuth"
                              : "trav.lsqKind.distance",
                            {
                              station: residual.stationCode,
                              to: residual.toCode ?? "",
                            },
                          )}
                      {residual.outlier && (
                        <span className="ms-2 text-amber-300">
                          {t("trav.lsqOutlier")}
                        </span>
                      )}
                    </td>
                    <td className="py-1 pe-2">
                      <Ltr>
                        {residual.kind === "distance"
                          ? `${displayNumber(residual.residual, fullPrecision, 3)} m`
                          : `${residual.residual.toFixed(2)}″`}
                      </Ltr>
                    </td>
                    <td className="py-1 pe-2">
                      <Ltr>
                        {residual.kind === "distance"
                          ? `${displayNumber(residual.sigma, fullPrecision, 3)} m`
                          : `${residual.sigma.toFixed(2)}″`}
                      </Ltr>
                    </td>
                    <td className="py-1">
                      <Ltr>{residual.standardizedResidual.toFixed(2)}</Ltr>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showSave && canSave && !saveFrozen && (
        <div className="mt-4">
          <label
            htmlFor="traverse-run-name"
            className="mb-1 block text-sm font-medium text-neutral-300"
          >
            {t("trav.runName")}
          </label>
          <input
            id="traverse-run-name"
            className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
            value={saveName}
            disabled={saving}
            placeholder={t("trav.runNamePlaceholder")}
            onChange={(event) => onSaveNameChange(event.target.value)}
          />
          <button
            type="button"
            className="mt-2 rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-sm text-white disabled:opacity-50"
            disabled={saving}
            onClick={onSave}
          >
            {t("trav.saveRun")}
          </button>
          {savedRun !== null && (
            <p className="mt-2 text-sm text-green-400">
              {t("trav.savedAs", { name: savedRun.name })}
            </p>
          )}
        </div>
      )}

      {showSave && !canSave && (
        <p className="mt-4 text-sm text-neutral-400">
          {t("trav.saveRoleNote")}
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
