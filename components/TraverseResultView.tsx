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
import type { TraverseRun } from "../lib/traverse-types";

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
  const isSavedRun = "name" in run;
  const angularArcsec = formatAngularMisclosureArcsec(run.angularMisclosure);
  return (
    <div className="mt-4 rounded border border-neutral-700 p-3">
      <h3 className="text-base font-semibold">
        {isSavedRun
          ? `Run ${run.name} — traverse (${run.type}) • ${run.status}`
          : `Result — traverse (${run.type})`}
      </h3>
      <p className="mt-1 text-sm text-neutral-400">
        CRS {run.crs} • dataset v{run.datasetVersion} • compass
        adjustment • computed{" "}
        {new Date(run.computedAt).toLocaleString()}
      </p>

      <p className="mt-2 text-sm">
        Angular misclosure:{" "}
        {angularArcsec === null
          ? "not measurable (no closing azimuth)"
          : fullPrecision && run.angularMisclosure !== null
            ? `${String(run.angularMisclosure)}°`
            : `${angularArcsec.toFixed(1)}″`}
      </p>
      <p className="mt-1 text-sm">
        Linear misclosure:{" "}
        {displayNumber(run.linearMisclosure, fullPrecision, 3)} m (E{" "}
        {displayNumber(run.linearMisclosureE, fullPrecision, 3)} m, N{" "}
        {displayNumber(run.linearMisclosureN, fullPrecision, 3)} m)
      </p>
      <p className="mt-1 text-sm">
        Relative precision: {formatRelativePrecision(run.relativePrecision)}
      </p>
      {run.exceedsTolerance ? (
        <p className="mt-1 text-sm text-amber-300">
          Exceeds the default tolerances (angular 30″√n, linear
          1:5,000) — the pass/fail verdict belongs to QA/QC, not this
          panel (D-43).
        </p>
      ) : run.angularMisclosure === null ? (
        // Never claim a check that did not run (P-07 review m3):
        // without a closing azimuth the angular tolerance was not
        // measurable, so only the linear half was checked.
        <p className="mt-1 text-sm text-neutral-400">
          Linear misclosure within the default tolerance (1:5,000);
          angular misclosure not measurable, so the angular
          tolerance (30″√n) was not checked.
        </p>
      ) : (
        <p className="mt-1 text-sm text-neutral-400">
          Within the default tolerances (angular 30″√n, linear
          1:5,000).
        </p>
      )}

      <button
        type="button"
        className="mt-2 rounded border border-neutral-600 px-2 py-1 text-xs text-neutral-300"
        onClick={onTogglePrecision}
      >
        {fullPrecision ? "Show rounded values" : "Show full precision"}
      </button>

      <table className="mt-3 w-full text-left text-sm">
        <caption className="mb-1 text-left text-sm font-medium text-neutral-300">
          Corrections and adjusted coordinates
        </caption>
        <thead>
          <tr className="text-neutral-400">
            <th className="pr-2 font-medium">Station</th>
            <th className="pr-2 font-medium">dE (m)</th>
            <th className="pr-2 font-medium">dN (m)</th>
            <th className="pr-2 font-medium">Adjusted E (m)</th>
            <th className="font-medium">Adjusted N (m)</th>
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
                <td className="py-1 pr-2">{coordinate.stationCode}</td>
                <td className="py-1 pr-2">
                  {displayNumber(correction.dE, fullPrecision, 3)}
                </td>
                <td className="py-1 pr-2">
                  {displayNumber(correction.dN, fullPrecision, 3)}
                </td>
                <td className="py-1 pr-2">
                  {displayNumber(coordinate.easting, fullPrecision, 3)}
                </td>
                <td className="py-1">
                  {displayNumber(coordinate.northing, fullPrecision, 3)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {showSave && canSave && !saveFrozen && (
        <div className="mt-4">
          <label
            htmlFor="traverse-run-name"
            className="mb-1 block text-sm font-medium text-neutral-300"
          >
            Run name
          </label>
          <input
            id="traverse-run-name"
            className="block w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
            value={saveName}
            disabled={saving}
            placeholder="TR-01"
            onChange={(event) => onSaveNameChange(event.target.value)}
          />
          <button
            type="button"
            className="mt-2 rounded bg-sky-600 px-3 py-1 text-sm text-white disabled:opacity-50"
            disabled={saving}
            onClick={onSave}
          >
            Save run
          </button>
          {savedRun !== null && (
            <p className="mt-2 text-sm text-green-400">
              Saved as {savedRun.name}
            </p>
          )}
        </div>
      )}

      {showSave && !canSave && (
        <p className="mt-4 text-sm text-neutral-400">
          Only Admin or Engineer can save this run or apply adjusted
          points.
        </p>
      )}

      {showSave && canSave && saveFrozen && (
        <p className="mt-4 text-sm text-neutral-400">
          Saving is frozen while the project or dataset is archived.
        </p>
      )}
    </div>
  );
}
