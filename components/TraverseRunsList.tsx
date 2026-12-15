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
import {
  TRAVERSE_STATUS_KEYS,
  TRAVERSE_TYPE_KEYS,
} from "../lib/i18n/enum-keys";
import { useT } from "../lib/i18n/provider";
import type { TraverseRun } from "../lib/traverse-types";
import { Ltr } from "./Iso";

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
  const { t } = useT();
  return (
    <>
      <h3 className="mt-6 text-base font-semibold">{t("trav.savedRuns")}</h3>
      {!loaded && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("trav.loadingRuns")}
        </p>
      )}
      {loaded && runs.length === 0 && (
        <p className="mt-2 text-sm text-neutral-400">{t("trav.noRuns")}</p>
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
                className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-4 text-sm"
              >
                <p className="font-medium">
                  {t("trav.runMeta", {
                    name: run.name,
                    type: t(TRAVERSE_TYPE_KEYS[run.type]),
                    status: t(TRAVERSE_STATUS_KEYS[run.status]),
                  })}
                </p>
                <p className="mt-1 text-neutral-400">
                  {t("trav.runSummary", {
                    linear: run.linearMisclosure.toFixed(3),
                    precision: formatRelativePrecision(
                      run.relativePrecision,
                    ),
                  })}
                  {angularArcsec !== null
                    ? t("trav.angularSuffix", {
                        value: angularArcsec.toFixed(1),
                      })
                    : ""}
                  {run.exceedsTolerance ? t("trav.exceedsSuffix") : ""}
                </p>
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    className="rounded-lg border border-neutral-600 px-2.5 py-1 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-xs text-neutral-300"
                    onClick={() => onView(run)}
                  >
                    {t("trav.view")}
                  </button>
                  {run.status === "computed" && mayWrite && !frozen && (
                    <button
                      type="button"
                      className="rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-2 py-1 text-xs text-white disabled:opacity-50"
                      disabled={working}
                      onClick={() => onApply(run)}
                    >
                      {t("trav.apply")}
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
          className="mt-3 rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-sm text-neutral-300"
          disabled={working}
          onClick={onLoadMore}
        >
          {t("trav.showOlder")}
        </button>
      )}
    </>
  );
}
