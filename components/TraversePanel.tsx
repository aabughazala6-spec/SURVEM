/**
 * Traverse panel — SURVEM-PS-05 P-04 (§6.4, §6.5).
 *
 * Lives in the dataset workspace (no separate traverse route — a
 * traverse without an explicit `datasetId` is forbidden, §6.1).
 * Type → start point + backsight (or typed azimuth) → closing
 * point → legs in walk order (manual angle + distance, or linked
 * to a `total-station` observation) → evaluate the closure → the
 * result with its context and the per-station corrections table →
 * save the run by name → apply a saved run as adjusted points.
 *
 * Role gating is display-only: the data layer is the real guard
 * (a Field member's save/apply fails there, a non-member gets
 * exactly the dataset not-found error, AC-07). Evaluating stays
 * available on archived datasets (§5.1 invariant 4: the freeze
 * gates writes, not reads); saving and applying are frozen while
 * the project or dataset is archived.
 *
 * Any failure shows a clear message and the panel exits its
 * "working" state (PS-01 P-07 lesson).
 */

"use client";

import { useEffect, useState } from "react";
import { canWriteTraverse } from "../lib/traverse-store";
import { selectActiveDataset, useSurvemStore } from "../lib/store";
import { TRAVERSE_TYPES, type TraverseType } from "../lib/traverse-types";
import {
  formatAngularMisclosureArcsec,
  formatRelativePrecision,
} from "../lib/traverse-result";
import TraverseApplyForm from "./TraverseApplyForm";
import TraverseLegForm from "./TraverseLegForm";
import TraverseResultView from "./TraverseResultView";

function typeLabel(type: TraverseType): string {
  return type === "closed" ? "Closed loop" : "Link (connected)";
}

export default function TraversePanel({
  disabled = false,
}: {
  /** F-03/F-08: saving/applying is frozen while the project or dataset is archived. */
  disabled?: boolean;
}) {
  const activeProjectId = useSurvemStore((s) => s.activeProjectId);
  const activeDatasetId = useSurvemStore((s) => s.activeDatasetId);
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const dataset = useSurvemStore((s) => selectActiveDataset(s));
  const points = useSurvemStore((s) => s.points);
  const observations = useSurvemStore((s) => s.observations);
  const traverseInputs = useSurvemStore((s) => s.traverseInputs);
  const traverseResult = useSurvemStore((s) => s.traverseResult);
  const traverseWorking = useSurvemStore((s) => s.traverseWorking);
  const traverseError = useSurvemStore((s) => s.traverseError);
  const traverseRole = useSurvemStore((s) => s.traverseRole);
  const traverseRoleLoaded = useSurvemStore((s) => s.traverseRoleLoaded);
  const traverseRuns = useSurvemStore((s) => s.traverseRuns);
  const traverseRunsLoaded = useSurvemStore((s) => s.traverseRunsLoaded);
  const traverseSaveName = useSurvemStore((s) => s.traverseSaveName);
  const traverseSavedRun = useSurvemStore((s) => s.traverseSavedRun);
  const traverseSelectedRun = useSurvemStore((s) => s.traverseSelectedRun);
  const traverseApplyRunId = useSurvemStore((s) => s.traverseApplyRunId);
  const traverseApplyCodes = useSurvemStore((s) => s.traverseApplyCodes);
  const traverseApplyDescription = useSurvemStore(
    (s) => s.traverseApplyDescription,
  );
  const traverseAppliedResult = useSurvemStore(
    (s) => s.traverseAppliedResult,
  );
  const setTraverseType = useSurvemStore((s) => s.setTraverseType);
  const setTraverseInput = useSurvemStore((s) => s.setTraverseInput);
  const setTraverseStartMode = useSurvemStore((s) => s.setTraverseStartMode);
  const setTraverseLeg = useSurvemStore((s) => s.setTraverseLeg);
  const setTraverseLegRawReading = useSurvemStore(
    (s) => s.setTraverseLegRawReading,
  );
  const convertTraverseLegRawReading = useSurvemStore(
    (s) => s.convertTraverseLegRawReading,
  );
  const addTraverseLeg = useSurvemStore((s) => s.addTraverseLeg);
  const removeTraverseLeg = useSurvemStore((s) => s.removeTraverseLeg);
  const loadTraverseRole = useSurvemStore((s) => s.loadTraverseRole);
  const loadTraverseRuns = useSurvemStore((s) => s.loadTraverseRuns);
  const computeTraverseOperation = useSurvemStore(
    (s) => s.computeTraverseOperation,
  );
  const setTraverseSaveName = useSurvemStore((s) => s.setTraverseSaveName);
  const saveTraverseRunAction = useSurvemStore(
    (s) => s.saveTraverseRunAction,
  );
  const selectTraverseRun = useSurvemStore((s) => s.selectTraverseRun);
  const openTraverseApply = useSurvemStore((s) => s.openTraverseApply);
  const closeTraverseApply = useSurvemStore((s) => s.closeTraverseApply);
  const setTraverseApplyCode = useSurvemStore((s) => s.setTraverseApplyCode);
  const setTraverseApplyDescription = useSurvemStore(
    (s) => s.setTraverseApplyDescription,
  );
  const applyTraverseRun = useSurvemStore((s) => s.applyTraverseRun);
  const [fullPrecision, setFullPrecision] = useState(false);

  useEffect(() => {
    if (activeProjectId === null || activeDatasetId === null) return;
    void loadTraverseRole();
    void loadTraverseRuns();
    // Reload the role and runs when the dataset or the acting user
    // changes; the store actions read the ids themselves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProjectId, activeDatasetId, actingUserId]);

  // Reset the precision toggle when a new result arrives: a new
  // result is shown rounded first (§5.4).
  useEffect(() => {
    setFullPrecision(false);
  }, [traverseResult, traverseSelectedRun]);

  const mayWrite = canWriteTraverse(traverseRole);
  const datasetHasNoCrs = dataset !== null && dataset.crs === undefined;
  const datasetCrsGeographic =
    dataset !== null && dataset.crs?.family === "wgs84-geographic";
  // Active points on the loaded page, for the code datalist.
  const pointCodes = points
    .filter((point) => point.status === "active")
    .map((point) => point.code);
  // Total-station observations on the loaded page, for the leg link.
  const totalStationObservations = observations.filter(
    (observation) => observation.method === "total-station",
  );
  const applyRun =
    traverseApplyRunId === null
      ? null
      : (traverseRuns.find((run) => run.id === traverseApplyRunId) ?? null);

  return (
    <section aria-label="Traverse">
      <h2 className="text-xl font-semibold">Traverse</h2>

      {!traverseRoleLoaded && (
        <p className="mt-2 text-sm text-neutral-400">
          Loading traverse access…
        </p>
      )}

      {traverseRoleLoaded && traverseRole === null && (
        <p className="mt-2 text-sm text-neutral-400">
          You are not a member of this project.
        </p>
      )}

      {traverseRoleLoaded && traverseRole === "field" && (
        <p className="mt-2 text-sm text-neutral-400">
          You can evaluate traverse closures. Saving a run or applying
          adjusted points requires Admin or Engineer.
        </p>
      )}

      {datasetHasNoCrs && (
        <p className="mt-2 text-sm text-neutral-400">
          This dataset declares no CRS — traverse needs a projected CRS
          (§4.5).
        </p>
      )}

      {datasetCrsGeographic && (
        <p className="mt-2 text-sm text-neutral-400">
          This dataset uses a geographic CRS — traverse needs a
          projected CRS (degrees are not metres, D-30).
        </p>
      )}

      {traverseError !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {traverseError}
        </p>
      )}

      {traverseWorking && (
        <p role="status" className="mt-2 text-sm text-neutral-300">
          Working on traverse…
        </p>
      )}

      <label
        htmlFor="traverse-type"
        className="mb-1 mt-4 block text-sm font-medium text-neutral-300"
      >
        Traverse type
      </label>
      <select
        id="traverse-type"
        className="block w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
        value={traverseInputs.type}
        disabled={traverseWorking}
        onChange={(event) =>
          setTraverseType(event.target.value as TraverseType)
        }
      >
        {TRAVERSE_TYPES.map((type) => (
          <option key={type} value={type}>
            {typeLabel(type)}
          </option>
        ))}
      </select>

      <label
        htmlFor="traverse-start-point"
        className="mb-1 mt-4 block text-sm font-medium text-neutral-300"
      >
        Start point
      </label>
      <input
        id="traverse-start-point"
        className="block w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
        list="traverse-point-codes"
        value={traverseInputs.startPointCode}
        disabled={traverseWorking}
        onChange={(event) =>
          setTraverseInput("startPointCode", event.target.value)
        }
      />

      <label
        htmlFor="traverse-start-mode"
        className="mb-1 mt-4 block text-sm font-medium text-neutral-300"
      >
        Start direction
      </label>
      <select
        id="traverse-start-mode"
        className="block w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
        value={traverseInputs.startMode}
        disabled={traverseWorking}
        onChange={(event) =>
          setTraverseStartMode(
            event.target.value as "backsight" | "azimuth",
          )
        }
      >
        <option value="backsight">Backsight point</option>
        <option value="azimuth">Typed azimuth</option>
      </select>

      {traverseInputs.startMode === "backsight" ? (
        <>
          <label
            htmlFor="traverse-backsight-point"
            className="mb-1 mt-3 block text-sm font-medium text-neutral-300"
          >
            Backsight point code
          </label>
          <input
            id="traverse-backsight-point"
            className="block w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
            list="traverse-point-codes"
            value={traverseInputs.backsightPointCode}
            disabled={traverseWorking}
            onChange={(event) =>
              setTraverseInput("backsightPointCode", event.target.value)
            }
          />
        </>
      ) : (
        <>
          <label
            htmlFor="traverse-start-azimuth"
            className="mb-1 mt-3 block text-sm font-medium text-neutral-300"
          >
            Start azimuth (°)
          </label>
          <input
            id="traverse-start-azimuth"
            className="block w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
            value={traverseInputs.startAzimuth}
            disabled={traverseWorking}
            onChange={(event) =>
              setTraverseInput("startAzimuth", event.target.value)
            }
          />
        </>
      )}

      <label
        htmlFor="traverse-closing-point"
        className="mb-1 mt-4 block text-sm font-medium text-neutral-300"
      >
        Closing point
      </label>
      {traverseInputs.type === "closed" && (
        <p className="mt-1 text-sm text-neutral-400">
          Same as the start point in a closed traverse.
        </p>
      )}
      <input
        id="traverse-closing-point"
        className="block w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
        list="traverse-point-codes"
        value={traverseInputs.closingPointCode}
        disabled={traverseWorking || traverseInputs.type === "closed"}
        onChange={(event) =>
          setTraverseInput("closingPointCode", event.target.value)
        }
      />

      {traverseInputs.type === "link" && (
        <>
          <label
            htmlFor="traverse-closing-azimuth"
            className="mb-1 mt-3 block text-sm font-medium text-neutral-300"
          >
            Closing azimuth (°) — optional
          </label>
          <input
            id="traverse-closing-azimuth"
            className="block w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
            value={traverseInputs.closingAzimuth}
            disabled={traverseWorking}
            onChange={(event) =>
              setTraverseInput("closingAzimuth", event.target.value)
            }
          />
          <label
            htmlFor="traverse-closing-station-angle"
            className="mb-1 mt-3 block text-sm font-medium text-neutral-300"
          >
            Closing station angle (°) — optional
          </label>
          <input
            id="traverse-closing-station-angle"
            className="block w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
            value={traverseInputs.closingStationAngle}
            disabled={traverseWorking}
            onChange={(event) =>
              setTraverseInput("closingStationAngle", event.target.value)
            }
          />
        </>
      )}

      <datalist id="traverse-point-codes">
        {pointCodes.map((code) => (
          <option key={code} value={code} />
        ))}
      </datalist>
      <datalist id="traverse-observation-ids">
        {totalStationObservations.map((observation) => (
          <option key={observation.id} value={observation.id}>
            {observation.targetCode} — total-station
          </option>
        ))}
      </datalist>

      <h3 className="mt-4 text-base font-semibold">Legs</h3>
      {traverseInputs.legs.map((leg, index) => (
        <TraverseLegForm
          key={index}
          index={index}
          leg={leg}
          disabled={traverseWorking}
          canRemove={traverseInputs.legs.length > 2}
          onField={(field, value) => setTraverseLeg(index, field, value)}
          onRawReading={(value) => setTraverseLegRawReading(index, value)}
          onBlurRawReading={() => convertTraverseLegRawReading(index)}
          onRemove={() => removeTraverseLeg(index)}
        />
      ))}

      <button
        type="button"
        className="mt-3 rounded border border-neutral-600 px-3 py-1 text-sm text-neutral-300"
        disabled={traverseWorking}
        onClick={() => addTraverseLeg()}
      >
        Add leg
      </button>

      <button
        type="button"
        className="mt-4 block rounded bg-sky-600 px-3 py-1 text-sm text-white disabled:opacity-50"
        disabled={traverseWorking}
        onClick={() => void computeTraverseOperation()}
      >
        Evaluate closure
      </button>

      {traverseResult !== null && (
        <TraverseResultView
          run={traverseResult}
          fullPrecision={fullPrecision}
          onTogglePrecision={() => setFullPrecision((v) => !v)}
          showSave
          canSave={mayWrite}
          saveFrozen={disabled}
          saveName={traverseSaveName}
          onSaveNameChange={setTraverseSaveName}
          onSave={() => void saveTraverseRunAction()}
          saving={traverseWorking}
          savedRun={traverseSavedRun}
        />
      )}

      <h3 className="mt-6 text-base font-semibold">Saved runs</h3>
      {!traverseRunsLoaded && (
        <p className="mt-2 text-sm text-neutral-400">
          Loading traverse runs…
        </p>
      )}
      {traverseRunsLoaded && traverseRuns.length === 0 && (
        <p className="mt-2 text-sm text-neutral-400">No saved runs yet.</p>
      )}
      {traverseRuns.length > 0 && (
        <ul className="mt-2 space-y-2">
          {traverseRuns.map((run) => {
            const angularArcsec = formatAngularMisclosureArcsec(
              run.angularMisclosure,
            );
            return (
              <li
                key={run.id}
                className="rounded border border-neutral-800 p-3 text-sm"
              >
                <p className="font-medium">
                  {run.name} — traverse ({run.type}) • {run.status}
                </p>
                <p className="mt-1 text-neutral-400">
                  Linear misclosure: {run.linearMisclosure.toFixed(3)} m •
                  Relative precision:{" "}
                  {formatRelativePrecision(run.relativePrecision)}
                  {angularArcsec !== null
                    ? ` • Angular misclosure: ${angularArcsec.toFixed(1)}″`
                    : ""}
                  {run.exceedsTolerance
                    ? " • Exceeds the default tolerances"
                    : ""}
                </p>
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    className="rounded border border-neutral-600 px-2 py-1 text-xs text-neutral-300"
                    onClick={() => selectTraverseRun(run)}
                  >
                    View
                  </button>
                  {run.status === "computed" && mayWrite && !disabled && (
                    <button
                      type="button"
                      className="rounded bg-sky-600 px-2 py-1 text-xs text-white disabled:opacity-50"
                      disabled={traverseWorking}
                      onClick={() => openTraverseApply(run)}
                    >
                      Apply
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {traverseSelectedRun !== null && (
        <TraverseResultView
          run={traverseSelectedRun}
          fullPrecision={fullPrecision}
          onTogglePrecision={() => setFullPrecision((v) => !v)}
          showSave={false}
          canSave={mayWrite}
          saveFrozen={disabled}
          saveName=""
          onSaveNameChange={() => undefined}
          onSave={() => undefined}
          saving={false}
          savedRun={null}
        />
      )}

      {applyRun !== null && (
        <TraverseApplyForm
          run={applyRun}
          codes={traverseApplyCodes}
          description={traverseApplyDescription}
          onCodeChange={setTraverseApplyCode}
          onDescriptionChange={setTraverseApplyDescription}
          onApply={() => void applyTraverseRun()}
          applying={traverseWorking}
          appliedResult={traverseAppliedResult}
          onClose={closeTraverseApply}
        />
      )}
    </section>
  );
}
