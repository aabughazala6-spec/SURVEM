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
import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import { canWriteTraverse } from "../lib/traverse-store";
import { selectActiveDataset, useSurvemStore } from "../lib/store";
import { TRAVERSE_TYPES, type TraverseType } from "../lib/traverse-types";
import TraverseApplyForm from "./TraverseApplyForm";
import TraverseLegForm from "./TraverseLegForm";
import TraverseMethodForm from "./TraverseMethodForm";
import TraverseResultView from "./TraverseResultView";
import TraverseRunsList from "./TraverseRunsList";


export default function TraversePanel({
  disabled = false,
}: {
  /** F-03/F-08: saving/applying is frozen while the project or dataset is archived. */
  disabled?: boolean;
}) {
  const { t } = useT();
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
  const traverseRunsHasMore = useSurvemStore((s) => s.traverseRunsHasMore);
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
  const setTraverseAdjustmentMethod = useSurvemStore(
    (s) => s.setTraverseAdjustmentMethod,
  );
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
  const loadMoreTraverseRuns = useSurvemStore(
    (s) => s.loadMoreTraverseRuns,
  );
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
    <section aria-label={t("trav.title")}>
      <h2 className="text-lg font-semibold tracking-tight text-neutral-100">{t("trav.title")}</h2>

      {!traverseRoleLoaded && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("trav.loadingAccess")}
        </p>
      )}

      {traverseRoleLoaded && traverseRole === null && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("import.notMember")}
        </p>
      )}

      {traverseRoleLoaded && traverseRole === "field" && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("trav.fieldNote")}
        </p>
      )}

      {datasetHasNoCrs && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("trav.noCrsNote")}
        </p>
      )}

      {datasetCrsGeographic && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("trav.geographicNote")}
        </p>
      )}

      {traverseError !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {localizeMessage(t, traverseError)}
        </p>
      )}

      {traverseWorking && (
        <p role="status" className="mt-2 text-sm text-neutral-300">
          {t("trav.working")}
        </p>
      )}

      <label
        htmlFor="traverse-type"
        className="mb-1 mt-4 block text-sm font-medium text-neutral-300"
      >
        {t("trav.type")}
      </label>
      <select
        id="traverse-type"
        dir="ltr"
        className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
        value={traverseInputs.type}
        disabled={traverseWorking}
        onChange={(event) =>
          setTraverseType(event.target.value as TraverseType)
        }
      >
        {TRAVERSE_TYPES.map((type) => (
          <option key={type} value={type}>
            {t(type === "closed" ? "trav.type.closed" : "trav.type.link")}
          </option>
        ))}
      </select>

      <TraverseMethodForm
        inputs={traverseInputs}
        disabled={traverseWorking}
        onMethod={setTraverseAdjustmentMethod}
        onSigma={setTraverseInput}
      />

      <label
        htmlFor="traverse-start-point"
        className="mb-1 mt-4 block text-sm font-medium text-neutral-300"
      >
        {t("trav.startPoint")}
      </label>
      <input
        id="traverse-start-point"
        dir="ltr"
        className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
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
        {t("trav.startDirection")}
      </label>
      <select
        id="traverse-start-mode"
        dir="ltr"
        className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
        value={traverseInputs.startMode}
        disabled={traverseWorking}
        onChange={(event) =>
          setTraverseStartMode(
            event.target.value as "backsight" | "azimuth",
          )
        }
      >
        <option value="backsight">{t("trav.backsightPoint")}</option>
        <option value="azimuth">{t("trav.typedAzimuth")}</option>
      </select>

      {traverseInputs.startMode === "backsight" ? (
        <>
          <label
            htmlFor="traverse-backsight-point"
            className="mb-1 mt-3 block text-sm font-medium text-neutral-300"
          >
            {t("trav.backsightCode")}
          </label>
          <input
            id="traverse-backsight-point"
            dir="ltr"
        className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
            list="traverse-point-codes"
            value={traverseInputs.backsightPointCode}
            disabled={traverseWorking}
            onChange={(event) =>
              setTraverseInput("backsightPointCode", event.target.value)
            }
          />
          <p className="mt-1 text-sm text-neutral-400">
            {t("trav.backsightNote")}
          </p>
        </>
      ) : (
        <>
          <label
            htmlFor="traverse-start-azimuth"
            className="mb-1 mt-3 block text-sm font-medium text-neutral-300"
          >
            {t("trav.startAzimuth")}
          </label>
          <input
            id="traverse-start-azimuth"
            inputMode="decimal"
            dir="ltr"
        className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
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
        {t("trav.closingPoint")}
      </label>
      {traverseInputs.type === "closed" && (
        <p className="mt-1 text-sm text-neutral-400">
          {t("trav.closingSameNote")}
        </p>
      )}
      <input
        id="traverse-closing-point"
        dir="ltr"
        className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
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
            {t("trav.closingAzimuth")}
          </label>
          <input
            id="traverse-closing-azimuth"
            inputMode="decimal"
            dir="ltr"
        className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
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
            {t("trav.closingStationAngle")}
          </label>
          <input
            id="traverse-closing-station-angle"
            inputMode="decimal"
            dir="ltr"
        className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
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
            {t("trav.observationOption", { code: observation.targetCode })}
          </option>
        ))}
      </datalist>

      <h3 className="mt-4 text-base font-semibold">{t("trav.legs")}</h3>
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
        className="mt-3 rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-sm text-neutral-300"
        disabled={traverseWorking}
        onClick={() => addTraverseLeg()}
      >
        {t("trav.addLeg")}
      </button>

      <button
        type="button"
        className="mt-4 block rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-sm text-white disabled:opacity-50"
        disabled={traverseWorking}
        onClick={() => void computeTraverseOperation()}
      >
        {t("trav.evaluate")}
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

      <TraverseRunsList
        runs={traverseRuns}
        loaded={traverseRunsLoaded}
        hasMore={traverseRunsHasMore}
        mayWrite={mayWrite}
        frozen={disabled}
        working={traverseWorking}
        onView={selectTraverseRun}
        onApply={openTraverseApply}
        onLoadMore={() => void loadMoreTraverseRuns()}
      />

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
