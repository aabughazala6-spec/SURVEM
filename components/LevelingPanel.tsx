/**
 * Leveling panel — SURVEM-PS-12 P-04 (§6.1, D-137–D-150).
 *
 * Lives in the dataset workspace after the Traverse panel and
 * before QA/QC (no separate leveling route — a run without an
 * explicit `datasetId` is forbidden). Type → start/closing
 * benchmarks (existing point or typed elevation, D-142) →
 * setups in walk order (backsight/foresight, optional distance,
 * intermediate sights, optional linked `level` observation) →
 * evaluate the closure → the result with its context and the
 * per-station corrections table → save the run by name → apply
 * a saved run as NEW adjusted points copying E/N (D-143).
 *
 * Role gating is display-only: the data layer is the real
 * guard (a Field member's save/apply fails there, a non-member
 * gets exactly the dataset not-found error, AC-04). Field
 * members compute only. Evaluating stays available on archived
 * datasets (the freeze gates writes, not reads); saving and
 * applying are frozen while the project or dataset is
 * archived. Compute/save require no CRS (FR-07); only apply
 * does, because it creates points.
 *
 * Any failure shows a clear message and the panel exits its
 * "working" state (PS-01 P-07 lesson).
 */

"use client";

import { useEffect, useState } from "react";
import {
  HEIGHT_KIND_KEYS,
} from "../lib/i18n/enum-keys";
import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import { canWriteLeveling } from "../lib/leveling-store";
import type { LevelingType } from "../lib/leveling-types";
import { LEVELING_TYPES } from "../lib/leveling-types";
import { useSurvemStore } from "../lib/store";
import { HEIGHT_KINDS, type HeightKind } from "../lib/types";
import LevelingApplyForm from "./LevelingApplyForm";
import LevelingResultView from "./LevelingResultView";
import LevelingRunsList from "./LevelingRunsList";
import LevelingSetupForm from "./LevelingSetupForm";

const INPUT_CLASS =
  "block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm";
const LABEL_CLASS =
  "mb-1 mt-4 block text-sm font-medium text-neutral-300";

export default function LevelingPanel({
  disabled = false,
}: {
  /** Saving/applying is frozen while the project or dataset is archived. */
  disabled?: boolean;
}) {
  const { t } = useT();
  const activeProjectId = useSurvemStore((s) => s.activeProjectId);
  const activeDatasetId = useSurvemStore((s) => s.activeDatasetId);
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const points = useSurvemStore((s) => s.points);
  const observations = useSurvemStore((s) => s.observations);
  const levelingInputs = useSurvemStore((s) => s.levelingInputs);
  const levelingResult = useSurvemStore((s) => s.levelingResult);
  const levelingWorking = useSurvemStore((s) => s.levelingWorking);
  const levelingError = useSurvemStore((s) => s.levelingError);
  const levelingRole = useSurvemStore((s) => s.levelingRole);
  const levelingRoleLoaded = useSurvemStore((s) => s.levelingRoleLoaded);
  const levelingRuns = useSurvemStore((s) => s.levelingRuns);
  const levelingRunsLoaded = useSurvemStore((s) => s.levelingRunsLoaded);
  const levelingRunsHasMore = useSurvemStore((s) => s.levelingRunsHasMore);
  const levelingSaveName = useSurvemStore((s) => s.levelingSaveName);
  const levelingSavedRun = useSurvemStore((s) => s.levelingSavedRun);
  const levelingSelectedRun = useSurvemStore((s) => s.levelingSelectedRun);
  const levelingApplyRunId = useSurvemStore((s) => s.levelingApplyRunId);
  const levelingApplyCodes = useSurvemStore((s) => s.levelingApplyCodes);
  const levelingApplyDescription = useSurvemStore(
    (s) => s.levelingApplyDescription,
  );
  const levelingAppliedResult = useSurvemStore(
    (s) => s.levelingAppliedResult,
  );
  const setLevelingType = useSurvemStore((s) => s.setLevelingType);
  const setLevelingInput = useSurvemStore((s) => s.setLevelingInput);
  const setLevelingHeightKind = useSurvemStore(
    (s) => s.setLevelingHeightKind,
  );
  const setLevelingSetup = useSurvemStore((s) => s.setLevelingSetup);
  const addLevelingSetup = useSurvemStore((s) => s.addLevelingSetup);
  const removeLevelingSetup = useSurvemStore((s) => s.removeLevelingSetup);
  const addLevelingIntermediate = useSurvemStore(
    (s) => s.addLevelingIntermediate,
  );
  const setLevelingIntermediate = useSurvemStore(
    (s) => s.setLevelingIntermediate,
  );
  const removeLevelingIntermediate = useSurvemStore(
    (s) => s.removeLevelingIntermediate,
  );
  const loadLevelingRole = useSurvemStore((s) => s.loadLevelingRole);
  const loadLevelingRuns = useSurvemStore((s) => s.loadLevelingRuns);
  const loadMoreLevelingRuns = useSurvemStore(
    (s) => s.loadMoreLevelingRuns,
  );
  const computeLevelingOperation = useSurvemStore(
    (s) => s.computeLevelingOperation,
  );
  const setLevelingSaveName = useSurvemStore((s) => s.setLevelingSaveName);
  const saveLevelingRunAction = useSurvemStore(
    (s) => s.saveLevelingRunAction,
  );
  const selectLevelingRun = useSurvemStore((s) => s.selectLevelingRun);
  const openLevelingApply = useSurvemStore((s) => s.openLevelingApply);
  const closeLevelingApply = useSurvemStore((s) => s.closeLevelingApply);
  const setLevelingApplyCode = useSurvemStore((s) => s.setLevelingApplyCode);
  const setLevelingApplyDescription = useSurvemStore(
    (s) => s.setLevelingApplyDescription,
  );
  const applyLevelingRun = useSurvemStore((s) => s.applyLevelingRun);
  const [fullPrecision, setFullPrecision] = useState(false);

  useEffect(() => {
    if (activeProjectId === null || activeDatasetId === null) return;
    void loadLevelingRole();
    void loadLevelingRuns();
    // Reload the role and runs when the dataset or the acting
    // user changes; the store actions read the ids themselves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProjectId, activeDatasetId, actingUserId]);

  // Reset the precision toggle when a new result arrives: a new
  // result is shown rounded first (§5.4).
  useEffect(() => {
    setFullPrecision(false);
  }, [levelingResult, levelingSelectedRun]);

  const mayWrite = canWriteLeveling(levelingRole);
  // Active points on the loaded page, for the code datalist.
  const pointCodes = points
    .filter((point) => point.status === "active")
    .map((point) => point.code);
  // Level observations on the loaded page, for the setup link.
  const levelObservations = observations.filter(
    (observation) => observation.method === "level",
  );
  const applyRun =
    levelingApplyRunId === null
      ? null
      : (levelingRuns.find((run) => run.id === levelingApplyRunId) ?? null);
  const closed = levelingInputs.type === "closed";

  return (
    <section aria-label={t("level.title")}>
      <h2 className="text-lg font-semibold tracking-tight text-neutral-100">{t("level.title")}</h2>

      {!levelingRoleLoaded && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("level.loadingAccess")}
        </p>
      )}

      {levelingRoleLoaded && levelingRole === null && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("import.notMember")}
        </p>
      )}

      {levelingRoleLoaded && levelingRole === "field" && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("level.fieldNote")}
        </p>
      )}

      {levelingError !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {localizeMessage(t, levelingError)}
        </p>
      )}

      {levelingWorking && (
        <p role="status" className="mt-2 text-sm text-neutral-300">
          {t("level.working")}
        </p>
      )}

      <label htmlFor="leveling-type" className={LABEL_CLASS}>
        {t("level.type")}
      </label>
      <select
        id="leveling-type"
        dir="ltr"
        className={INPUT_CLASS}
        value={levelingInputs.type}
        disabled={levelingWorking}
        onChange={(event) =>
          setLevelingType(event.target.value as LevelingType)
        }
      >
        {LEVELING_TYPES.map((type) => (
          <option key={type} value={type}>
            {t(type === "closed" ? "level.type.closed" : "level.type.link")}
          </option>
        ))}
      </select>

      <label htmlFor="leveling-start-benchmark" className={LABEL_CLASS}>
        {t("level.startBenchmark")}
      </label>
      <input
        id="leveling-start-benchmark"
        dir="ltr"
        className={INPUT_CLASS}
        list="leveling-point-codes"
        value={levelingInputs.startCode}
        disabled={levelingWorking}
        onChange={(event) =>
          setLevelingInput("startCode", event.target.value)
        }
      />
      <label htmlFor="leveling-start-elevation" className={LABEL_CLASS}>
        {t("level.startElevation")}
      </label>
      <input
        id="leveling-start-elevation"
        inputMode="decimal"
        dir="ltr"
        className={INPUT_CLASS}
        value={levelingInputs.startElevation}
        disabled={levelingWorking}
        onChange={(event) =>
          setLevelingInput("startElevation", event.target.value)
        }
      />

      <label htmlFor="leveling-closing-benchmark" className={LABEL_CLASS}>
        {t("level.closingBenchmark")}
      </label>
      {closed && (
        <p className="mt-1 text-sm text-neutral-400">
          {t("level.closingSameNote")}
        </p>
      )}
      <input
        id="leveling-closing-benchmark"
        dir="ltr"
        className={INPUT_CLASS}
        list="leveling-point-codes"
        value={levelingInputs.closingCode}
        disabled={levelingWorking || closed}
        onChange={(event) =>
          setLevelingInput("closingCode", event.target.value)
        }
      />
      <label htmlFor="leveling-closing-elevation" className={LABEL_CLASS}>
        {t("level.closingElevation")}
      </label>
      <input
        id="leveling-closing-elevation"
        inputMode="decimal"
        dir="ltr"
        className={INPUT_CLASS}
        value={levelingInputs.closingElevation}
        disabled={levelingWorking || closed}
        onChange={(event) =>
          setLevelingInput("closingElevation", event.target.value)
        }
      />
      <p className="mt-1 text-sm text-neutral-400">
        {t("level.benchmarkNote")}
      </p>

      <label htmlFor="leveling-height-kind" className={LABEL_CLASS}>
        {t("level.heightKind")}
      </label>
      <select
        id="leveling-height-kind"
        dir="ltr"
        className={INPUT_CLASS}
        value={levelingInputs.heightKind}
        disabled={levelingWorking}
        onChange={(event) =>
          setLevelingHeightKind(event.target.value as HeightKind | "")
        }
      >
        <option value="">{t("level.heightKindUndeclared")}</option>
        {HEIGHT_KINDS.map((kind) => (
          <option key={kind} value={kind}>
            {t(HEIGHT_KIND_KEYS[kind])}
          </option>
        ))}
      </select>
      <p className="mt-1 text-sm text-neutral-400">
        {t("level.heightKindNote")}
      </p>

      <datalist id="leveling-point-codes">
        {pointCodes.map((code) => (
          <option key={code} value={code} />
        ))}
      </datalist>
      <datalist id="leveling-observation-ids">
        {levelObservations.map((observation) => (
          <option key={observation.id} value={observation.id}>
            {t("level.observationOption", { code: observation.targetCode })}
          </option>
        ))}
      </datalist>

      <h3 className="mt-4 text-base font-semibold">{t("level.setups")}</h3>
      {levelingInputs.setups.map((setup, index) => (
        <LevelingSetupForm
          key={index}
          index={index}
          setup={setup}
          disabled={levelingWorking}
          canRemove={levelingInputs.setups.length > 1}
          onField={(field, value) => setLevelingSetup(index, field, value)}
          onRemove={() => removeLevelingSetup(index)}
          onAddIntermediate={() => addLevelingIntermediate(index)}
          onIntermediateField={(intermediateIndex, field, value) =>
            setLevelingIntermediate(index, intermediateIndex, field, value)
          }
          onRemoveIntermediate={(intermediateIndex) =>
            removeLevelingIntermediate(index, intermediateIndex)
          }
        />
      ))}

      <button
        type="button"
        className="mt-3 rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-sm text-neutral-300"
        disabled={levelingWorking}
        onClick={() => addLevelingSetup()}
      >
        {t("level.addSetup")}
      </button>

      <button
        type="button"
        className="mt-4 block rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-sm text-white disabled:opacity-50"
        disabled={levelingWorking}
        onClick={() => void computeLevelingOperation()}
      >
        {t("level.evaluate")}
      </button>

      {levelingResult !== null && (
        <LevelingResultView
          run={levelingResult}
          fullPrecision={fullPrecision}
          onTogglePrecision={() => setFullPrecision((v) => !v)}
          showSave
          canSave={mayWrite}
          saveFrozen={disabled}
          saveName={levelingSaveName}
          onSaveNameChange={setLevelingSaveName}
          onSave={() => void saveLevelingRunAction()}
          saving={levelingWorking}
          savedRun={levelingSavedRun}
        />
      )}

      <LevelingRunsList
        runs={levelingRuns}
        loaded={levelingRunsLoaded}
        hasMore={levelingRunsHasMore}
        mayWrite={mayWrite}
        frozen={disabled}
        working={levelingWorking}
        onView={selectLevelingRun}
        onApply={(run) =>
          openLevelingApply(
            run,
            t("level.applyDescriptionSuggestion", { name: run.name }),
          )
        }
        onLoadMore={() => void loadMoreLevelingRuns()}
      />

      {levelingSelectedRun !== null && (
        <LevelingResultView
          run={levelingSelectedRun}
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
        <LevelingApplyForm
          run={applyRun}
          codes={levelingApplyCodes}
          description={levelingApplyDescription}
          onCodeChange={setLevelingApplyCode}
          onDescriptionChange={setLevelingApplyDescription}
          onApply={() => void applyLevelingRun()}
          applying={levelingWorking}
          appliedResult={levelingAppliedResult}
          onClose={closeLevelingApply}
        />
      )}
    </section>
  );
}
