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

import { qaStaleness } from "../lib/i18n/display";
import { QA_VERDICT_KEYS } from "../lib/i18n/enum-keys";
import { useT } from "../lib/i18n/provider";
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
  const { t } = useT();
  return (
    <>
      <h3 className="mt-6 text-base font-semibold">{t("qa.savedRuns")}</h3>
      {!loaded && (
        <p className="mt-2 text-sm text-neutral-400">{t("qa.loadingRuns")}</p>
      )}
      {loaded && runs.length === 0 && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("qa.noRuns")}
        </p>
      )}
      {runs.length > 0 && (
        <ul className="mt-2 space-y-2">
          {runs.map((run) => (
            <li
              key={run.id}
              className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-4 text-sm"
            >
              <p className="font-medium">
                {t("qa.runVerdict", {
                  name: run.name,
                  verdict: t(QA_VERDICT_KEYS[run.verdict]),
                })}
              </p>
              <p className="mt-1 text-neutral-400">
                {t("qa.runCounts", {
                  error: run.issueCounts.error,
                  warning: run.issueCounts.warning,
                  info: run.issueCounts.info,
                  staleness: qaStaleness(
                    t,
                    run.datasetVersion,
                    currentDatasetVersion,
                  ),
                })}
              </p>
              <div className="mt-2">
                <button
                  type="button"
                  className="rounded-lg border border-neutral-600 px-2.5 py-1 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-xs text-neutral-300"
                  onClick={() => onView(run)}
                >
                  {t("qa.viewRun")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {hasMore && (
        <button
          type="button"
          className="mt-3 rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-sm text-neutral-300"
          disabled={working}
          onClick={onLoadMore}
        >
          {t("qa.showOlderRuns")}
        </button>
      )}
    </>
  );
}
