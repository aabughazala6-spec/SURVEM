/**
 * COGO panel — SURVEM-PS-04 P-04 (§6.1, §6.4, §6.5).
 *
 * Lives in the dataset workspace (no separate COGO route — a COGO
 * operation without an explicit `datasetId` is forbidden, §6.1).
 * Function picker → source-point / value inputs → run → result with
 * context → save as derived point (for the functions that produce a
 * coordinate). The result is computed on demand and never stored
 * (D-27); only a saved derived point writes anything (D-28).
 *
 * Role gating is display-only: the data layer is the real guard
 * (a Field member's save fails there, a non-member gets exactly the
 * dataset not-found error, AC-07). Running stays available on
 * archived datasets (FR-12: the freeze gates writes, not reads);
 * saving is frozen while the project or dataset is archived.
 *
 * Any failure shows a clear message and the panel exits its
 * "working" state (PS-01 P-07 lesson).
 */

"use client";

import { useEffect, useState } from "react";
import { COGO_FUNCTIONS, type CogoFunction } from "../lib/cogo-types";
import {
  cogoResultSavable,
  extractChainableCoordinate,
} from "../lib/cogo-result";
import { canSaveCogo } from "../lib/cogo-store";
import type { TranslateFn } from "../lib/i18n";
import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import { selectActiveDataset, useSurvemStore } from "../lib/store";
import CogoInputs from "./CogoInputs";
import CogoResultView from "./CogoResultView";

/** Display label for a COGO function. */
function functionLabel(t: TranslateFn, fn: CogoFunction): string {
  switch (fn) {
    case "inverse":
      return t("cogo.fn.inverse");
    case "forward":
      return t("cogo.fn.forward");
    case "angle":
      return t("cogo.fn.angle");
    case "bearingBearing":
      return t("cogo.fn.bearingBearing");
    case "distanceDistance":
      return t("cogo.fn.distanceDistance");
    case "offset":
      return t("cogo.fn.offset");
    case "polygon":
      return t("cogo.fn.polygon");
  }
}

export default function CogoPanel({
  disabled = false,
}: {
  /** F-03/F-08: saving is frozen while the project or dataset is archived. */
  disabled?: boolean;
}) {
  const { t } = useT();
  const activeProjectId = useSurvemStore((s) => s.activeProjectId);
  const activeDatasetId = useSurvemStore((s) => s.activeDatasetId);
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const dataset = useSurvemStore((s) => selectActiveDataset(s));
  const points = useSurvemStore((s) => s.points);
  const cogoFunction = useSurvemStore((s) => s.cogoFunction);
  const cogoInputs = useSurvemStore((s) => s.cogoInputs);
  const cogoResult = useSurvemStore((s) => s.cogoResult);
  const cogoWorking = useSurvemStore((s) => s.cogoWorking);
  const cogoError = useSurvemStore((s) => s.cogoError);
  const cogoRole = useSurvemStore((s) => s.cogoRole);
  const cogoRoleLoaded = useSurvemStore((s) => s.cogoRoleLoaded);
  const cogoSaveCode = useSurvemStore((s) => s.cogoSaveCode);
  const cogoSaveDescription = useSurvemStore((s) => s.cogoSaveDescription);
  const cogoSolutionIndex = useSurvemStore((s) => s.cogoSolutionIndex);
  const cogoTransientFrom = useSurvemStore((s) => s.cogoTransientFrom);
  const cogoSavedPoint = useSurvemStore((s) => s.cogoSavedPoint);
  const setCogoFunction = useSurvemStore((s) => s.setCogoFunction);
  const setCogoInput = useSurvemStore((s) => s.setCogoInput);
  const setCogoVertex = useSurvemStore((s) => s.setCogoVertex);
  const addCogoVertex = useSurvemStore((s) => s.addCogoVertex);
  const removeCogoVertex = useSurvemStore((s) => s.removeCogoVertex);
  const loadCogoRole = useSurvemStore((s) => s.loadCogoRole);
  const setCogoSolutionIndex = useSurvemStore((s) => s.setCogoSolutionIndex);
  const useLastResultAsFrom = useSurvemStore((s) => s.useLastResultAsFrom);
  const clearCogoTransientFrom = useSurvemStore(
    (s) => s.clearCogoTransientFrom,
  );
  const setCogoSaveCode = useSurvemStore((s) => s.setCogoSaveCode);
  const setCogoSaveDescription = useSurvemStore(
    (s) => s.setCogoSaveDescription,
  );
  const runCogoOperation = useSurvemStore((s) => s.runCogoOperation);
  const saveCogoResult = useSurvemStore((s) => s.saveCogoResult);
  const [fullPrecision, setFullPrecision] = useState(false);

  useEffect(() => {
    if (activeProjectId === null || activeDatasetId === null) return;
    void loadCogoRole();
    // Reload the role when the dataset or the acting user changes;
    // the store action reads the ids itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProjectId, activeDatasetId, actingUserId]);

  // Reset the precision toggle when a new result arrives: a new
  // result is shown rounded first (§5.4).
  useEffect(() => {
    setFullPrecision(false);
  }, [cogoResult]);

  const maySave = canSaveCogo(cogoRole);
  const chainable =
    cogoResult !== null &&
    extractChainableCoordinate(cogoResult, cogoSolutionIndex) !== null;
  const datasetHasNoCrs = dataset !== null && dataset.crs === undefined;
  const datasetCrsGeographic =
    dataset !== null && dataset.crs?.family === "wgs84-geographic";
  // Active points on the loaded page, for the code datalist.
  const pointCodes = points
    .filter((point) => point.status === "active")
    .map((point) => point.code);

  return (
    <section aria-label={t("cogo.title")}>
      <h2 className="text-lg font-semibold tracking-tight text-neutral-100">{t("cogo.title")}</h2>

      {!cogoRoleLoaded && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("cogo.loadingAccess")}
        </p>
      )}

      {cogoRoleLoaded && cogoRole === null && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("import.notMember")}
        </p>
      )}

      {cogoRoleLoaded && cogoRole === "field" && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("cogo.fieldNote")}
        </p>
      )}

      {datasetHasNoCrs && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("cogo.noCrsNote")}
        </p>
      )}

      {datasetCrsGeographic && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("cogo.geographicNote")}
        </p>
      )}

      {cogoError !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {localizeMessage(t, cogoError)}
        </p>
      )}

      {cogoWorking && (
        <p role="status" className="mt-2 text-sm text-neutral-300">
          {t("cogo.running")}
        </p>
      )}

      <label
        htmlFor="cogo-function"
        className="mb-1 mt-4 block text-sm font-medium text-neutral-300"
      >
        {t("cogo.function")}
      </label>
      <select
        id="cogo-function"
        className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
        value={cogoFunction}
        disabled={cogoWorking}
        onChange={(event) =>
          setCogoFunction(event.target.value as CogoFunction)
        }
      >
        {COGO_FUNCTIONS.map((fn) => (
          <option key={fn} value={fn}>
            {functionLabel(t, fn)}
          </option>
        ))}
      </select>

      <CogoInputs
        fn={cogoFunction}
        inputs={cogoInputs}
        pointCodes={pointCodes}
        disabled={cogoWorking}
        transientFrom={cogoTransientFrom}
        onClearTransientFrom={clearCogoTransientFrom}
        onInput={setCogoInput}
        onVertex={setCogoVertex}
        onAddVertex={addCogoVertex}
        onRemoveVertex={removeCogoVertex}
      />

      <button
        type="button"
        className="mt-4 rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-sm text-white disabled:opacity-50"
        disabled={cogoWorking}
        onClick={() => void runCogoOperation()}
      >
        {t("cogo.run")}
      </button>

      {cogoResult !== null && (
        <CogoResultView
          result={cogoResult}
          fullPrecision={fullPrecision}
          onTogglePrecision={() => setFullPrecision((v) => !v)}
          solutionIndex={cogoSolutionIndex}
          onSolutionChange={setCogoSolutionIndex}
          savable={cogoResultSavable(cogoResult)}
          canSave={maySave}
          saveFrozen={disabled}
          saveCode={cogoSaveCode}
          saveDescription={cogoSaveDescription}
          onSaveCodeChange={setCogoSaveCode}
          onSaveDescriptionChange={setCogoSaveDescription}
          onSave={() => void saveCogoResult()}
          saving={cogoWorking}
          savedPoint={cogoSavedPoint}
          chainable={chainable}
          onUseAsFrom={useLastResultAsFrom}
        />
      )}
    </section>
  );
}
