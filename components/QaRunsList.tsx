/**
 * QA/QC saved-runs list — SURVEM-PS-06 P-04 (§6.4).
 *
 * Split out of `components/QaPanel.tsx` by the 500-line rule (the
 * TraverseRunsList pattern). Lists the active dataset's saved QA
 * runs, newest first, one page at a time: "Show older QA runs"
 * appends the next page, so runs beyond the first page stay
 * reachable. Each run shows its verdict, exact issue counts and
 * staleness (D-61). View is display-gated here; the data layer is
 * the real guard (§6.5).
 */

"use client";

import { QA_VERDICT_LABELS, qaStalenessText } from "../lib/qa-result";
import type { QaRun } from "../lib/qa-types";

export default function QaRunsList({
  runs,
  loaded,
  hasMore,
  currentDatasetVersion,
  working,
  onView,
  onLoadMore,
}: {
  runs: QaRun[];
  loaded: boolean;
  /** An older page exists beyond the loaded runs. */
  hasMore: boolean;
  /** The dataset's current version, for staleness lines (D-61). */
  currentDatasetVersion: number | null;
  working: boolean;
  onView: (run: QaRun) => void;
  onLoadMore: () => void;
}) {
  return (
    <>
      <h3 className="mt-6 text-base font-semibold">Saved QA runs</h3>
      {!loaded && (
        <p className="mt-2 text-sm text-neutral-400">Loading QA runs…</p>
      )}
      {loaded && runs.length === 0 && (
        <p className="mt-2 text-sm text-neutral-400">
          No saved QA runs yet.
        </p>
      )}
      {runs.length > 0 && (
        <ul className="mt-2 space-y-2">
          {runs.map((run) => (
            <li
              key={run.id}
              className="rounded border border-neutral-800 p-3 text-sm"
            >
              <p className="font-medium">
                {run.name} — verdict: {QA_VERDICT_LABELS[run.verdict]}
              </p>
              <p className="mt-1 text-neutral-400">
                {run.issueCounts.error} error, {run.issueCounts.warning}{" "}
                warning, {run.issueCounts.info} info •{" "}
                {qaStalenessText(run.datasetVersion, currentDatasetVersion)}
              </p>
              <div className="mt-2">
                <button
                  type="button"
                  className="rounded border border-neutral-600 px-2 py-1 text-xs text-neutral-300"
                  onClick={() => onView(run)}
                >
                  View QA run
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {hasMore && (
        <button
          type="button"
          className="mt-3 rounded border border-neutral-600 px-3 py-1 text-sm text-neutral-300"
          disabled={working}
          onClick={onLoadMore}
        >
          Show older QA runs
        </button>
      )}
    </>
  );
}
