/**
 * QA/QC result view — SURVEM-PS-06 P-04 (§5.4, §6.4).
 *
 * Shows one QA evaluation — fresh or saved — with its context
 * (§4.1: CRS, dataset version + staleness D-61, examined counts),
 * the verdict (D-53), the per-check summary (status + exact
 * counts; skipped checks with their declared reason, never
 * counted as passed — invariant 6), the storage-cap declaration
 * (FR-07), and for a fresh evaluation its issues grouped by check.
 * Display is rounded per §5.4; the full value shows on request.
 * The save form lives here, like the traverse result view.
 */

"use client";

import {
  QA_CHECK_LABELS,
  QA_CHECK_STATUS_LABELS,
  QA_VERDICT_LABELS,
  qaStalenessText,
} from "../lib/qa-result";
import type { ComputedQaRun } from "../lib/qa-runs";
import { QA_CHECK_IDS, type QaRun } from "../lib/qa-types";
import QaIssueCard from "./QaIssueCard";

/** A fresh evaluation or a saved run — both carry the same summary. */
export type QaResultDisplay = ComputedQaRun | QaRun;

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
  const isSavedRun = "name" in run;
  const skipped = run.checkResults.filter(
    (result) => result.status === "skipped",
  );
  const capped = run.checkResults.filter(
    (result) => result.storedIssueCount < result.issueCount,
  );
  return (
    <div className="mt-4 rounded border border-neutral-700 p-3">
      <h3 className="text-base font-semibold">
        {isSavedRun
          ? `QA run ${run.name} — verdict: ${QA_VERDICT_LABELS[run.verdict]}`
          : `QA result — verdict: ${QA_VERDICT_LABELS[run.verdict]}`}
      </h3>
      <p className="mt-1 text-sm text-neutral-400">
        CRS {run.crs ?? "not declared"} •{" "}
        {qaStalenessText(run.datasetVersion, currentDatasetVersion)} •
        computed {new Date(run.computedAt).toLocaleString()}
      </p>
      <p className="mt-1 text-sm text-neutral-400">
        Examined: {run.examined.points} points,{" "}
        {run.examined.observations} observations,{" "}
        {run.examined.traverseRuns} traverse runs (
        {run.examined.archivedPoints} archived points,{" "}
        {run.examined.archivedObservations} archived observations not
        judged)
      </p>
      <p className="mt-1 text-sm">
        Issues: {run.issueCounts.error} error, {run.issueCounts.warning}{" "}
        warning, {run.issueCounts.info} info
      </p>
      {skipped.length > 0 && (
        <p className="mt-1 text-sm text-amber-300">
          {skipped.length} check(s) skipped — skipped checks were not
          counted as passed.
        </p>
      )}

      <table className="mt-3 w-full text-left text-sm">
        <caption className="mb-1 text-left text-sm font-medium text-neutral-300">
          Check results
        </caption>
        <thead>
          <tr className="text-neutral-400">
            <th className="pr-2 font-medium">Check</th>
            <th className="pr-2 font-medium">Status</th>
            <th className="font-medium">Issues</th>
          </tr>
        </thead>
        <tbody>
          {run.checkResults.map((result) => (
            <tr key={result.checkId} className="border-t border-neutral-800">
              <td className="py-1 pr-2">{QA_CHECK_LABELS[result.checkId]}</td>
              <td className="py-1 pr-2">
                {QA_CHECK_STATUS_LABELS[result.status]}
                {result.status === "skipped" &&
                result.skipReason !== undefined
                  ? ` — ${result.skipReason}`
                  : ""}
                {result.notes !== undefined &&
                  result.notes.map((note) => (
                    <span key={note} className="block text-neutral-400">
                      {note}
                    </span>
                  ))}
              </td>
              <td className="py-1">{result.issueCount}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {capped.map((result) => (
        <p key={result.checkId} className="mt-2 text-sm text-amber-300">
          {QA_CHECK_LABELS[result.checkId]}:{" "}
          {result.storedIssueCount.toLocaleString("en-US")} issues{" "}
          {isSavedRun ? "stored" : "will be stored"} of{" "}
          {result.issueCount.toLocaleString("en-US")} total — the total
          count is exact.
        </p>
      ))}

      <button
        type="button"
        className="mt-2 rounded border border-neutral-600 px-2 py-1 text-xs text-neutral-300"
        onClick={onTogglePrecision}
      >
        {fullPrecision ? "Show rounded values" : "Show full precision"}
      </button>

      {!isSavedRun &&
        QA_CHECK_IDS.map((checkId) => {
          const issues = run.issues.filter(
            (issue) => issue.checkId === checkId,
          );
          if (issues.length === 0) return null;
          return (
            <div key={checkId}>
              <h4 className="mt-4 text-sm font-semibold">
                {QA_CHECK_LABELS[checkId]} issues ({issues.length})
              </h4>
              <ul className="mt-2 space-y-2">
                {issues.map((issue, i) => (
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
        })}

      {showSave && canSave && !saveFrozen && (
        <div className="mt-4">
          <label
            htmlFor="qa-run-name"
            className="mb-1 block text-sm font-medium text-neutral-300"
          >
            QA run name
          </label>
          <input
            id="qa-run-name"
            className="block w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
            value={saveName}
            disabled={saving}
            placeholder="QA-01"
            onChange={(event) => onSaveNameChange(event.target.value)}
          />
          <button
            type="button"
            className="mt-2 rounded bg-sky-600 px-3 py-1 text-sm text-white disabled:opacity-50"
            disabled={saving}
            onClick={onSave}
          >
            Save QA run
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
          Only Admin or Engineer can save this QA run.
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
