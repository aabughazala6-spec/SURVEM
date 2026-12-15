/**
 * QA/QC result view — SURVEM-PS-06 P-04 (§5.4, §6.4).
 *
 * Shows one QA evaluation — fresh or saved — with its context
 * (§4.1: CRS, dataset version + staleness D-61, examined counts),
 * the verdict (D-53), the per-check summary (status + exact
 * counts; skipped checks with their declared reason, never
 * counted as passed — invariant 6), the storage-cap declaration
 * (FR-07), the parameters that produced the verdict (§4.1 audit
 * context, P-07 m2), and for a fresh evaluation its issues
 * grouped by check — rendered one bounded page at a time with
 * an honest declaration (P-07 M3: 50,000 fresh issues must not
 * become 50,000 DOM subtrees after a passing evaluation).
 * Display is rounded per §5.4; the full value shows on request.
 * The save form lives here, like the traverse result view; once
 * saved it disarms — the same result cannot be saved again
 * under a changed name (P-07 m6).
 */

"use client";

import { useEffect, useState } from "react";
import { formatDateTime } from "../lib/i18n";
import { qaParameters, qaStaleness } from "../lib/i18n/display";
import {
  QA_CHECK_KEYS,
  QA_CHECK_STATUS_KEYS,
  QA_VERDICT_KEYS,
} from "../lib/i18n/enum-keys";
import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import type { ComputedQaRun } from "../lib/qa-runs";
import { QA_CHECK_IDS, type QaRun } from "../lib/qa-types";
import QaIssueCard from "./QaIssueCard";

/** A fresh evaluation or a saved run — both carry the same summary. */
export type QaResultDisplay = ComputedQaRun | QaRun;

/** Fresh-issue render page (M3) — same 100/page as stored issues. */
export const QA_FRESH_ISSUES_PAGE_SIZE = 100;

export default function QaResultView({
  run,
  currentDatasetVersion,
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
  run: QaResultDisplay;
  /** The dataset's current version, for the staleness line (D-61). */
  currentDatasetVersion: number | null;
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
  savedRun: QaRun | null;
}) {
  const { t, locale } = useT();
  const isSavedRun = "name" in run;
  const skipped = run.checkResults.filter(
    (result) => result.status === "skipped",
  );
  const capped = run.checkResults.filter(
    (result) => result.storedIssueCount < result.issueCount,
  );
  // Fresh issues render one bounded page at a time (M3), grouped
  // by check in catalogue order; the declaration below the list
  // states exactly how many of how many are shown.
  const [freshVisible, setFreshVisible] = useState(
    QA_FRESH_ISSUES_PAGE_SIZE,
  );
  useEffect(() => {
    setFreshVisible(QA_FRESH_ISSUES_PAGE_SIZE);
  }, [run]);
  const freshTotal = isSavedRun ? 0 : run.issues.length;
  return (
    <div className="mt-4 rounded-xl border border-neutral-800 bg-neutral-900/60 p-4">
      <h3 className="text-base font-semibold">
        {isSavedRun
          ? t("qa.runTitle", {
              name: run.name,
              verdict: t(QA_VERDICT_KEYS[run.verdict]),
            })
          : t("qa.resultTitle", {
              verdict: t(QA_VERDICT_KEYS[run.verdict]),
            })}
      </h3>
      <p className="mt-1 text-sm text-neutral-400">
        {t("qa.resultMeta", {
          crs: run.crs ?? t("qa.notDeclared"),
          staleness: qaStaleness(t, run.datasetVersion, currentDatasetVersion),
          time: formatDateTime(locale, run.computedAt),
        })}
      </p>
      <p className="mt-1 text-sm text-neutral-400">
        {t("qa.examined", {
          points: run.examined.points,
          observations: run.examined.observations,
          runs: run.examined.traverseRuns,
          // Pre-PS-12 runs examined no leveling runs (AC-10).
          levelingRuns: run.examined.levelingRuns ?? 0,
          stakeoutRuns: run.examined.stakeoutRuns ?? 0,
          surfaces: run.examined.surfaces ?? 0,
          volumes: run.examined.volumes ?? 0,
          archivedPoints: run.examined.archivedPoints,
          archivedObservations: run.examined.archivedObservations,
        })}
      </p>
      <p className="mt-1 text-sm text-neutral-400">
        {t("qa.parametersLine", {
          parameters: qaParameters(t, run.parameters),
        })}
      </p>
      <p className="mt-1 text-sm">
        {t("qa.issueCounts", {
          error: run.issueCounts.error,
          warning: run.issueCounts.warning,
          info: run.issueCounts.info,
        })}
      </p>
      {skipped.length > 0 && (
        <p className="mt-1 text-sm text-amber-300">
          {t("qa.skippedNote", { count: skipped.length })}
        </p>
      )}

      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-start text-sm">
        <caption className="mb-1 text-start text-sm font-medium text-neutral-300">
          {t("qa.checkResults")}
        </caption>
        <thead>
          <tr className="text-neutral-400">
            <th className="pe-2 font-medium">{t("qa.check")}</th>
            <th className="pe-2 font-medium">{t("common.status")}</th>
            <th className="font-medium">{t("qa.issues")}</th>
          </tr>
        </thead>
        <tbody>
          {run.checkResults.map((result) => (
            <tr key={result.checkId} className="border-t border-neutral-800">
              <td className="py-1 pe-2">{t(QA_CHECK_KEYS[result.checkId])}</td>
              <td className="py-1 pe-2">
                {t(QA_CHECK_STATUS_KEYS[result.status])}
                {result.status === "skipped" &&
                result.skipReason !== undefined
                  ? ` — ${localizeMessage(t, result.skipReason)}`
                  : ""}
                {result.notes !== undefined &&
                  result.notes.map((note) => (
                    <span key={note} className="block text-neutral-400">
                      {localizeMessage(t, note)}
                    </span>
                  ))}
              </td>
              <td className="py-1">{result.issueCount}</td>
            </tr>
          ))}
        </tbody>
        </table>
      </div>

      {capped.map((result) => (
        <p key={result.checkId} className="mt-2 text-sm text-amber-300">
          {t(isSavedRun ? "qa.cappedStored" : "qa.cappedWillStore", {
            check: t(QA_CHECK_KEYS[result.checkId]),
            stored: result.storedIssueCount.toLocaleString("en-US"),
            total: result.issueCount.toLocaleString("en-US"),
          })}
        </p>
      ))}

      <button
        type="button"
        className="mt-2 rounded-lg border border-neutral-600 px-2.5 py-1 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-xs text-neutral-300"
        onClick={onTogglePrecision}
      >
        {fullPrecision ? t("cogo.showRounded") : t("cogo.showFull")}
      </button>

      {!isSavedRun &&
        (() => {
          let remaining = freshVisible;
          return QA_CHECK_IDS.map((checkId) => {
            const issues = run.issues.filter(
              (issue) => issue.checkId === checkId,
            );
            if (issues.length === 0 || remaining <= 0) return null;
            const shown = issues.slice(0, remaining);
            remaining -= shown.length;
            return (
              <div key={checkId}>
                <h4 className="mt-4 text-sm font-semibold">
                  {t("qa.checkIssues", {
                    check: t(QA_CHECK_KEYS[checkId]),
                    count: issues.length,
                  })}
                </h4>
                <ul className="mt-2 space-y-2">
                  {shown.map((issue, i) => (
                    <QaIssueCard
                      key={`${i}-${issue.severity}`}
                      checkId={issue.checkId}
                      severity={issue.severity}
                      affected={issue.affected}
                      measured={issue.measured}
                      fullPrecision={fullPrecision}
                    />
                  ))}
                </ul>
              </div>
            );
          });
        })()}

      {!isSavedRun && freshTotal > freshVisible && (
        <>
          <p className="mt-3 text-sm text-amber-300">
            {t("qa.showingFresh", {
              shown: freshVisible.toLocaleString("en-US"),
              total: freshTotal.toLocaleString("en-US"),
            })}
          </p>
          <button
            type="button"
            className="mt-2 rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-sm text-neutral-300"
            onClick={() =>
              setFreshVisible((count) => count + QA_FRESH_ISSUES_PAGE_SIZE)
            }
          >
            {t("qa.showMoreFresh")}
          </button>
        </>
      )}

      {showSave && canSave && !saveFrozen && savedRun !== null && (
        <p className="mt-4 text-sm text-green-400">
          {t("qa.savedEvaluateAgain", { name: savedRun.name })}
        </p>
      )}

      {showSave && canSave && !saveFrozen && savedRun === null && (
        <div className="mt-4">
          <label
            htmlFor="qa-run-name"
            className="mb-1 block text-sm font-medium text-neutral-300"
          >
            {t("qa.runName")}
          </label>
          <input
            id="qa-run-name"
            className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
            value={saveName}
            disabled={saving}
            placeholder={t("qa.runNamePlaceholder")}
            onChange={(event) => onSaveNameChange(event.target.value)}
          />
          <button
            type="button"
            className="mt-2 rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-sm text-white disabled:opacity-50"
            disabled={saving}
            onClick={onSave}
          >
            {t("qa.saveRun")}
          </button>
        </div>
      )}

      {showSave && !canSave && (
        <p className="mt-4 text-sm text-neutral-400">
          {t("qa.saveRoleNote")}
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
