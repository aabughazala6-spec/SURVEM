/**
 * Leveling saved-runs list — SURVEM-PS-12 P-04 (§6.1).
 *
 * Lists the active dataset's saved runs, newest first, one
 * page at a time: "Show older runs" appends the next page, so
 * runs beyond the first page stay reachable in the UI.
 * View/Apply are display-gated here; the data layer is the
 * real guard (D-146). The exceeds-tolerance flag is shown as
 * information, never a block (D-140).
 */

"use client";

import {
  LEVELING_STATUS_KEYS,
  LEVELING_TYPE_KEYS,
} from "../lib/i18n/enum-keys";
import { useT } from "../lib/i18n/provider";
import { formatLevelingElevation } from "../lib/leveling-result";
import type { LevelingRun } from "../lib/leveling-types";
import { Bidi } from "./Iso";

export default function LevelingRunsList({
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
  runs: LevelingRun[];
  loaded: boolean;
  /** An older page exists beyond the loaded runs. */
  hasMore: boolean;
  mayWrite: boolean;
  /** Saving/applying frozen while project/dataset is archived. */
  frozen: boolean;
  working: boolean;
  onView: (run: LevelingRun) => void;
  onApply: (run: LevelingRun) => void;
  onLoadMore: () => void;
}) {
  const { t } = useT();
  return (
    <>
      <h3 className="mt-6 text-base font-semibold">{t("level.savedRuns")}</h3>
      {!loaded && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("level.loadingRuns")}
        </p>
      )}
      {loaded && runs.length === 0 && (
        <p className="mt-2 text-sm text-neutral-400">{t("level.noRuns")}</p>
      )}
      {runs.length > 0 && (
        <ul className="mt-2 space-y-2">
          {runs.map((run) => (
            <li
              key={run.id}
              className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-4 text-sm"
            >
              <p className="font-medium">
                <Bidi>{run.name}</Bidi>
                {" — "}
                {t("level.runMetaTail", {
                  type: t(LEVELING_TYPE_KEYS[run.type]),
                  status: t(LEVELING_STATUS_KEYS[run.status]),
                })}
              </p>
              <p className="mt-1 text-neutral-400">
                {t("level.runSummary", {
                  misclosure: formatLevelingElevation(run.misclosureM).toFixed(3),
                  tolerance: formatLevelingElevation(run.toleranceM).toFixed(3),
                })}
                {run.exceedsTolerance ? t("level.exceedsSuffix") : ""}
              </p>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  className="rounded-lg border border-neutral-600 px-2.5 py-1 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-xs text-neutral-300"
                  onClick={() => onView(run)}
                >
                  {t("level.view")}
                </button>
                {run.status === "computed" && mayWrite && !frozen && (
                  <button
                    type="button"
                    className="rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-2 py-1 text-xs text-white disabled:opacity-50"
                    disabled={working}
                    onClick={() => onApply(run)}
                  >
                    {t("level.apply")}
                  </button>
                )}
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
          {t("level.showOlder")}
        </button>
      )}
    </>
  );
}
