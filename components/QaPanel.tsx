/**
 * QA/QC panel — SURVEM-PS-06 P-04 (§6.4, §6.5).
 *
 * Lives in the dataset workspace after the Traverse panel (no
 * separate QA route — a run without an explicit `datasetId` is
 * forbidden, §6.1). Parameters (enabled checks + limits, §4.4) →
 * evaluate → verdict with per-check summary (skipped checks shown
 * with their declared reason, never counted as passed) and issues
 * grouped by check → save the run by name → saved runs with
 * staleness (D-61) → a run's stored issues with severity/status
 * filters and resolve controls (D-59).
 *
 * Role gating is display-only: the data layer is the real guard
 * (a Field member's save/resolve fails there, a non-member gets
 * exactly the dataset not-found error, AC-07). Evaluating stays
 * available on archived datasets (§5.1 invariant 4: the freeze
 * gates writes, not reads); saving and resolving are frozen while
 * the project or dataset is archived.
 *
 * Any failure shows a clear message and the panel exits its
 * "working" state (PS-01 P-07 lesson).
 */

"use client";

import { useEffect, useState } from "react";
import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import { canWriteQa } from "../lib/qa-store";
import { selectActiveDataset, useSurvemStore } from "../lib/store";
import QaIssuesList from "./QaIssuesList";
import QaParametersForm from "./QaParametersForm";
import QaResultView from "./QaResultView";
import QaRunsList from "./QaRunsList";

export default function QaPanel({
  disabled = false,
}: {
  /** F-03/F-08: saving/resolving frozen while project/dataset archived. */
  disabled?: boolean;
}) {
  const { t } = useT();
  const activeProjectId = useSurvemStore((s) => s.activeProjectId);
  const activeDatasetId = useSurvemStore((s) => s.activeDatasetId);
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const dataset = useSurvemStore((s) => selectActiveDataset(s));
  const qaInputs = useSurvemStore((s) => s.qaInputs);
  const qaResult = useSurvemStore((s) => s.qaResult);
  const qaWorking = useSurvemStore((s) => s.qaWorking);
  const qaError = useSurvemStore((s) => s.qaError);
  const qaRole = useSurvemStore((s) => s.qaRole);
  const qaRoleLoaded = useSurvemStore((s) => s.qaRoleLoaded);
  const qaRuns = useSurvemStore((s) => s.qaRuns);
  const qaRunsLoaded = useSurvemStore((s) => s.qaRunsLoaded);
  const qaRunsHasMore = useSurvemStore((s) => s.qaRunsHasMore);
  const qaSaveName = useSurvemStore((s) => s.qaSaveName);
  const qaSavedRun = useSurvemStore((s) => s.qaSavedRun);
  const qaSelectedRun = useSurvemStore((s) => s.qaSelectedRun);
  const qaIssues = useSurvemStore((s) => s.qaIssues);
  const qaIssuesLoaded = useSurvemStore((s) => s.qaIssuesLoaded);
  const qaIssuesHasMore = useSurvemStore((s) => s.qaIssuesHasMore);
  const qaIssueSeverityFilter = useSurvemStore(
    (s) => s.qaIssueSeverityFilter,
  );
  const qaIssueStatusFilter = useSurvemStore((s) => s.qaIssueStatusFilter);
  const qaResolveIssueId = useSurvemStore((s) => s.qaResolveIssueId);
  const qaResolveStatus = useSurvemStore((s) => s.qaResolveStatus);
  const qaResolveNote = useSurvemStore((s) => s.qaResolveNote);
  const setQaCheckEnabled = useSurvemStore((s) => s.setQaCheckEnabled);
  const setQaParameter = useSurvemStore((s) => s.setQaParameter);
  const resetQaParameters = useSurvemStore((s) => s.resetQaParameters);
  const loadQaRole = useSurvemStore((s) => s.loadQaRole);
  const loadQaRuns = useSurvemStore((s) => s.loadQaRuns);
  const loadMoreQaRuns = useSurvemStore((s) => s.loadMoreQaRuns);
  const evaluateQa = useSurvemStore((s) => s.evaluateQa);
  const setQaSaveName = useSurvemStore((s) => s.setQaSaveName);
  const saveQaRunAction = useSurvemStore((s) => s.saveQaRunAction);
  const selectQaRun = useSurvemStore((s) => s.selectQaRun);
  const setQaIssueSeverityFilter = useSurvemStore(
    (s) => s.setQaIssueSeverityFilter,
  );
  const setQaIssueStatusFilter = useSurvemStore(
    (s) => s.setQaIssueStatusFilter,
  );
  const loadMoreQaIssues = useSurvemStore((s) => s.loadMoreQaIssues);
  const openQaResolve = useSurvemStore((s) => s.openQaResolve);
  const closeQaResolve = useSurvemStore((s) => s.closeQaResolve);
  const setQaResolveStatus = useSurvemStore((s) => s.setQaResolveStatus);
  const setQaResolveNote = useSurvemStore((s) => s.setQaResolveNote);
  const resolveQaIssueAction = useSurvemStore(
    (s) => s.resolveQaIssueAction,
  );
  const [fullPrecision, setFullPrecision] = useState(false);

  useEffect(() => {
    if (activeProjectId === null || activeDatasetId === null) return;
    void loadQaRole();
    void loadQaRuns();
    // Reload the role and runs when the dataset or the acting user
    // changes; the store actions read the ids themselves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProjectId, activeDatasetId, actingUserId]);

  // Reset the precision toggle when a new result arrives: a new
  // result is shown rounded first (§5.4).
  useEffect(() => {
    setFullPrecision(false);
  }, [qaResult, qaSelectedRun]);

  const mayWrite = canWriteQa(qaRole);
  const currentDatasetVersion = dataset?.version ?? null;

  return (
    <section aria-label={t("qa.title")}>
      <h2 className="text-lg font-semibold tracking-tight text-neutral-100">{t("qa.title")}</h2>

      {!qaRoleLoaded && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("qa.loadingAccess")}
        </p>
      )}

      {qaRoleLoaded && qaRole === null && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("import.notMember")}
        </p>
      )}

      {qaRoleLoaded && qaRole === "field" && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("qa.fieldNote")}
        </p>
      )}

      {qaError !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {localizeMessage(t, qaError)}
        </p>
      )}

      {qaWorking && (
        <p role="status" className="mt-2 text-sm text-neutral-300">
          {t("qa.working")}
        </p>
      )}

      <QaParametersForm
        inputs={qaInputs}
        disabled={qaWorking}
        onCheckEnabled={setQaCheckEnabled}
        onParameter={setQaParameter}
        onReset={resetQaParameters}
      />

      <button
        type="button"
        className="mt-4 block rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-sm text-white disabled:opacity-50"
        disabled={qaWorking}
        onClick={() => void evaluateQa()}
      >
        {t("qa.evaluate")}
      </button>

      {qaResult !== null && (
        <QaResultView
          run={qaResult}
          currentDatasetVersion={currentDatasetVersion}
          fullPrecision={fullPrecision}
          onTogglePrecision={() => setFullPrecision((v) => !v)}
          showSave
          canSave={mayWrite}
          saveFrozen={disabled}
          saveName={qaSaveName}
          onSaveNameChange={setQaSaveName}
          onSave={() => void saveQaRunAction()}
          saving={qaWorking}
          savedRun={qaSavedRun}
        />
      )}

      <QaRunsList
        runs={qaRuns}
        loaded={qaRunsLoaded}
        hasMore={qaRunsHasMore}
        currentDatasetVersion={currentDatasetVersion}
        working={qaWorking}
        onView={(run) => void selectQaRun(run)}
        onLoadMore={() => void loadMoreQaRuns()}
      />

      {qaSelectedRun !== null && (
        <>
          <QaResultView
            run={qaSelectedRun}
            currentDatasetVersion={currentDatasetVersion}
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
          <QaIssuesList
            issues={qaIssues}
            loaded={qaIssuesLoaded}
            hasMore={qaIssuesHasMore}
            fullPrecision={fullPrecision}
            mayWrite={mayWrite}
            frozen={disabled}
            working={qaWorking}
            severityFilter={qaIssueSeverityFilter}
            statusFilter={qaIssueStatusFilter}
            resolveIssueId={qaResolveIssueId}
            resolveStatus={qaResolveStatus}
            resolveNote={qaResolveNote}
            onSeverityFilter={(filter) =>
              void setQaIssueSeverityFilter(filter)
            }
            onStatusFilter={(filter) =>
              void setQaIssueStatusFilter(filter)
            }
            onLoadMore={() => void loadMoreQaIssues()}
            onOpenResolve={openQaResolve}
            onCloseResolve={closeQaResolve}
            onResolveStatus={setQaResolveStatus}
            onResolveNote={setQaResolveNote}
            onResolve={() => void resolveQaIssueAction()}
          />
        </>
      )}
    </section>
  );
}
