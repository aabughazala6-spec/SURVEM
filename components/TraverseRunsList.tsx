/**
 * Traverse saved-runs list — SURVEM-PS-05 P-04 (§6.4).
 *
 * Split out of `components/TraversePanel.tsx` by the 500-line rule
 * (P-07 fix round). Lists the active dataset's saved runs, newest
 * first, one page at a time (P-07 review m5): "Show older runs"
 * appends the next page, so runs beyond the first page stay
 * reachable in the UI. View/Apply are display-gated here; the data
 * layer is the real guard (§6.5).
 */

"use client";

import {
  formatAngularMisclosureArcsec,
  formatRelativePrecision,
} from "../lib/traverse-result";
import type { TraverseRun } from "../lib/traverse-types";

export default function TraverseRunsList({
  runs,
  loaded,
  hasMore,
  mayWrite,
  frozen,
  working,
  onView,
  onApply,
  onLoadMore,
}: {
  runs: TraverseRun[];
  loaded: boolean;
  /** An older page exists beyond the loaded runs (m5). */
  hasMore: boolean;
  mayWrite: boolean;
  /** Saving/applying frozen while project/dataset is archived. */
  frozen: boolean;
  working: boolean;
  onView: (run: TraverseRun) => void;
  onApply: (run: TraverseRun) => void;
  onLoadMore: () => void;
}) {
  return (
    <>
      <h3 className="mt-6 text-base font-semibold">Saved runs</h3>
      {!loaded && (
        <p className="mt-2 text-sm text-neutral-400">
          Loading traverse runs…
        </p>
      )}
      {loaded && runs.length === 0 && (
        <p className="mt-2 text-sm text-neutral-400">No saved runs yet.</p>
      )}
      {runs.length > 0 && (
        <ul className="mt-2 space-y-2">
          {runs.map((run) => {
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
                    onClick={() => onView(run)}
                  >
                    View
                  </button>
                  {run.status === "computed" && mayWrite && !frozen && (
                    <button
                      type="button"
                      className="rounded bg-sky-600 px-2 py-1 text-xs text-white disabled:opacity-50"
                      disabled={working}
                      onClick={() => onApply(run)}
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
      {hasMore && (
        <button
          type="button"
          className="mt-3 rounded border border-neutral-600 px-3 py-1 text-sm text-neutral-300"
          disabled={working}
          onClick={onLoadMore}
        >
          Show older runs
        </button>
      )}
    </>
  );
}
