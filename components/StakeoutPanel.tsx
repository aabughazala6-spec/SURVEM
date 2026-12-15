/**
 * Stakeout panel — SURVEM-PS-15 P-04 (D-179–D-192).
 *
 * Lives in the dataset workspace after the Review panel,
 * LAZY (P-07 M1): collapsed until opened, so mounting the
 * workspace never competes with its Dexie reads — no
 * loadStakeout runs until the operator opens the panel.
 * Choose the design + as-built pair and per-run tolerances,
 * preview the code-matched deviations (largest first,
 * out-of-tolerance marked, ΔH-unavailable declared), save
 * the immutable run, and read the saved history with stale /
 * archived / unapproved-design marks. Role gating is
 * display-only; the data layer is the guard (D-187).
 */

"use client";

import { useEffect, useState } from "react";
import { formatDateTime } from "../lib/i18n";
import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import { canSaveStakeout } from "../lib/stakeout-store";
import { useSurvemStore } from "../lib/store";
import { Bidi, Ltr } from "./Iso";

const inputClass =
  "mt-1 block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm text-neutral-100 disabled:opacity-50";
const buttonClass =
  "rounded bg-neutral-100 px-3 py-1 text-sm font-semibold text-neutral-900 disabled:opacity-50";
const RESULTS_SHOWN = 100;
/** P-07 M3: unmatched codes shown in the DOM; the declared
 *  total rides beside the capped list, never a silent cut. */
const UNMATCHED_SHOWN = 100;

function metres(value: number): string {
  const text = value.toFixed(3);
  return text === "-0.000" ? "0.000" : text;
}

export default function StakeoutPanel() {
  const { t, locale } = useT();
  const [open, setOpen] = useState(false);
  const activeProjectId = useSurvemStore((s) => s.activeProjectId);
  const activeDatasetId = useSurvemStore((s) => s.activeDatasetId);
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const datasets = useSurvemStore((s) => s.datasets);
  const designId = useSurvemStore((s) => s.stakeoutDesignDatasetId);
  const asBuiltId = useSurvemStore((s) => s.stakeoutAsBuiltDatasetId);
  const toleranceH = useSurvemStore(
    (s) => s.stakeoutToleranceHorizontal,
  );
  const toleranceV = useSurvemStore(
    (s) => s.stakeoutToleranceVertical,
  );
  const preview = useSurvemStore((s) => s.stakeoutPreview);
  const runs = useSurvemStore((s) => s.stakeoutRuns);
  const runsLoaded = useSurvemStore((s) => s.stakeoutRunsLoaded);
  const runsHasMore = useSurvemStore((s) => s.stakeoutRunsHasMore);
  const runsError = useSurvemStore((s) => s.stakeoutRunsError);
  const working = useSurvemStore((s) => s.stakeoutWorking);
  const error = useSurvemStore((s) => s.stakeoutError);
  const role = useSurvemStore((s) => s.stakeoutRole);
  const roleLoaded = useSurvemStore((s) => s.stakeoutRoleLoaded);
  const setDesignId = useSurvemStore(
    (s) => s.setStakeoutDesignDatasetId,
  );
  const setAsBuiltId = useSurvemStore(
    (s) => s.setStakeoutAsBuiltDatasetId,
  );
  const setToleranceH = useSurvemStore(
    (s) => s.setStakeoutToleranceHorizontal,
  );
  const setToleranceV = useSurvemStore(
    (s) => s.setStakeoutToleranceVertical,
  );
  const loadStakeout = useSurvemStore((s) => s.loadStakeout);
  const loadMore = useSurvemStore((s) => s.loadMoreStakeoutRuns);
  const compute = useSurvemStore((s) => s.computeStakeoutAction);
  const save = useSurvemStore((s) => s.saveStakeoutAction);

  useEffect(() => {
    // P-07 M1: deferred load — nothing reads Dexie for
    // stakeout until the panel is opened.
    if (!open) return;
    if (activeProjectId === null || activeDatasetId === null) return;
    void loadStakeout();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeProjectId, activeDatasetId, actingUserId]);

  const designDatasets = datasets.filter((d) => d.type === "design");
  const asBuiltDatasets = datasets.filter(
    (d) => d.type === "as-built",
  );
  const canSave = canSaveStakeout(role);
  const pairChosen = designId !== "" && asBuiltId !== "";
  const summary = preview?.computation.summary;
  const unmatchedTotal = Math.max(
    preview?.computation.unmatchedDesignCodes.length ?? 0,
    preview?.computation.unmatchedAsBuiltCodes.length ?? 0,
  );

  return (
    <section
      aria-label={t("stakeout.title")}
      className="rounded-xl border border-neutral-800 bg-neutral-900 p-5 shadow-sm"
    >
      <h2 className="text-base font-semibold text-neutral-100">
        {t("stakeout.title")}
      </h2>
      <button
        type="button"
        className={`${buttonClass} mt-2`}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? t("stakeout.closePanel") : t("stakeout.openPanel")}
      </button>
      {!open ? null : !roleLoaded ? (
        <p className="mt-2 text-sm text-neutral-400">
          {t("stakeout.loading")}
        </p>
      ) : (
        <>
          {!canSave && (
            <p className="mt-2 text-sm text-neutral-400">
              {t("stakeout.fieldNote")}
            </p>
          )}
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-sm text-neutral-300">
              {t("stakeout.designDataset")}
              <select
                className={inputClass}
                value={designId}
                disabled={working}
                onChange={(event) => setDesignId(event.target.value)}
              >
                <option value="">{t("stakeout.selectDataset")}</option>
                {designDatasets.map((dataset) => (
                  <option key={dataset.id} value={dataset.id}>
                    {dataset.name} (v{dataset.version})
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm text-neutral-300">
              {t("stakeout.asBuiltDataset")}
              <select
                className={inputClass}
                value={asBuiltId}
                disabled={working}
                onChange={(event) => setAsBuiltId(event.target.value)}
              >
                <option value="">{t("stakeout.selectDataset")}</option>
                {asBuiltDatasets.map((dataset) => (
                  <option key={dataset.id} value={dataset.id}>
                    {dataset.name} (v{dataset.version})
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm text-neutral-300">
              {t("stakeout.toleranceHorizontal")}
              <input
                className={inputClass}
                inputMode="decimal"
                dir="ltr"
                value={toleranceH}
                disabled={working}
                onChange={(event) =>
                  setToleranceH(event.target.value)
                }
              />
            </label>
            <label className="text-sm text-neutral-300">
              {t("stakeout.toleranceVertical")}
              <input
                className={inputClass}
                inputMode="decimal"
                dir="ltr"
                value={toleranceV}
                disabled={working}
                onChange={(event) =>
                  setToleranceV(event.target.value)
                }
              />
            </label>
          </div>
          {designDatasets.length === 0 && (
            <p className="mt-2 text-sm text-amber-300">
              {t("stakeout.noDesignDatasets")}
            </p>
          )}
          {asBuiltDatasets.length === 0 && (
            <p className="mt-2 text-sm text-amber-300">
              {t("stakeout.noAsBuiltDatasets")}
            </p>
          )}
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              className={buttonClass}
              disabled={working || !pairChosen}
              onClick={() => void compute()}
            >
              {working ? t("stakeout.working") : t("stakeout.compute")}
            </button>
            {canSave && (
              <button
                type="button"
                className={buttonClass}
                disabled={working || !pairChosen}
                onClick={() => void save()}
              >
                {t("stakeout.save")}
              </button>
            )}
          </div>
          {error !== null && (
            <p className="mt-2 text-sm text-red-300" role="alert">
              {localizeMessage(t, error)}
            </p>
          )}

          {preview !== null && summary !== undefined && (
            <div className="mt-4 text-sm text-neutral-200">
              <h3 className="font-semibold">
                {t("stakeout.previewTitle")} —{" "}
                {t(`stakeout.verdict.${summary.verdict}`)}
              </h3>
              <p className="mt-1">
                {t("stakeout.summary", {
                  matched: summary.matchedCount,
                  within: summary.withinCount,
                  outside: summary.outsideCount,
                  unmatchedDesign: summary.unmatchedDesignCount,
                  unmatchedAsBuilt: summary.unmatchedAsBuiltCount,
                })}
              </p>
              <p className="mt-1 text-neutral-400">
                {t("stakeout.archivedExcluded", {
                  design: summary.archivedDesignCount,
                  asBuilt: summary.archivedAsBuiltCount,
                })}
              </p>
              {preview.designApproval?.status === "approved" ? (
                <p className="mt-1">
                  {t("stakeout.designApproved", {
                    version:
                      preview.designApproval?.datasetVersion ?? "",
                  })}
                </p>
              ) : (
                <p className="mt-1 text-amber-300">
                  {t("stakeout.designUnapproved")}
                </p>
              )}
              {preview.computation.results.length > 0 && (
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full text-start text-xs">
                    <thead>
                      <tr className="text-neutral-400">
                        <th className="px-2 py-1">{t("stakeout.col.code")}</th>
                        <th className="px-2 py-1">{t("stakeout.col.deltaE")}</th>
                        <th className="px-2 py-1">{t("stakeout.col.deltaN")}</th>
                        <th className="px-2 py-1">{t("stakeout.col.horizontal")}</th>
                        <th className="px-2 py-1">{t("stakeout.col.deltaH")}</th>
                        <th className="px-2 py-1">{t("stakeout.col.verdict")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.computation.results
                        .slice(0, RESULTS_SHOWN)
                        .map((result) => (
                          <tr
                            key={result.code}
                            className={
                              result.verdict === "outside"
                                ? "text-red-300"
                                : undefined
                            }
                          >
                            <td className="px-2 py-1">
                              <Bidi>{result.code}</Bidi>
                            </td>
                            <td className="px-2 py-1">
                              <Ltr>{metres(result.deltaE)}</Ltr>
                            </td>
                            <td className="px-2 py-1">
                              <Ltr>{metres(result.deltaN)}</Ltr>
                            </td>
                            <td className="px-2 py-1">
                              <Ltr>{metres(result.horizontalM)}</Ltr>
                            </td>
                            <td className="px-2 py-1">
                              {result.deltaH === null ? (
                                <span className="text-amber-300">
                                  {result.deltaHUnavailableReason ===
                                  null
                                    ? ""
                                    : t(
                                        `stakeout.deltaHUnavailable.${result.deltaHUnavailableReason}`,
                                      )}
                                </span>
                              ) : (
                                <Ltr>{metres(result.deltaH)}</Ltr>
                              )}
                            </td>
                            <td className="px-2 py-1">
                              {t(
                                `stakeout.pointVerdict.${result.verdict}`,
                              )}
                              {result.horizontalOnly &&
                                ` (${t("stakeout.horizontalOnlyMark")})`}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}
              {preview.computation.results.length > RESULTS_SHOWN && (
                <p className="mt-1 text-neutral-400">
                  {t("stakeout.resultsCapped", {
                    shown: RESULTS_SHOWN,
                    total: preview.computation.results.length,
                  })}
                </p>
              )}
              {preview.computation.unmatchedDesignCodes.length >
                0 && (
                <p className="mt-1 text-neutral-400">
                  {t("stakeout.unmatchedDesign", {
                    codes: preview.computation.unmatchedDesignCodes
                      .slice(0, UNMATCHED_SHOWN)
                      .join(", "),
                  })}
                </p>
              )}
              {unmatchedTotal > UNMATCHED_SHOWN && (
                <p className="mt-1 text-neutral-400">
                  {t("stakeout.unmatchedCapped", {
                    shown: UNMATCHED_SHOWN,
                    total: unmatchedTotal,
                  })}
                </p>
              )}
              {preview.computation.unmatchedAsBuiltCodes.length >
                0 && (
                <p className="mt-1 text-neutral-400">
                  {t("stakeout.unmatchedAsBuilt", {
                    codes: preview.computation.unmatchedAsBuiltCodes
                      .slice(0, UNMATCHED_SHOWN)
                      .join(", "),
                  })}
                </p>
              )}
            </div>
          )}

          <div className="mt-5">
            <h3 className="text-sm font-semibold text-neutral-100">
              {t("stakeout.historyTitle")}
            </h3>
            {runsError !== null ? (
              <p className="mt-1 text-sm text-red-300">
                {t("stakeout.historyError", {
                  error: localizeMessage(t, runsError),
                })}
              </p>
            ) : !runsLoaded ? (
              <p className="mt-1 text-sm text-neutral-400">
                {t("stakeout.loading")}
              </p>
            ) : runs.length === 0 ? (
              <p className="mt-1 text-sm text-neutral-400">
                {t("stakeout.historyEmpty")}
              </p>
            ) : (
              <ul className="mt-2 space-y-2 text-sm text-neutral-200">
                {runs.map((view) => (
                  <li key={view.run.id}>
                    {t("stakeout.runSummary", {
                      when: formatDateTime(
                        locale,
                        view.run.createdAt,
                      ),
                      verdict: t(
                        `stakeout.verdict.${view.run.summary?.verdict ?? "no-matches"}`,
                      ),
                      matched: view.run.summary?.matchedCount ?? 0,
                      outside: view.run.summary?.outsideCount ?? 0,
                      designVersion: view.run.designDatasetVersion,
                      asBuiltVersion: view.run.datasetVersion,
                      by: view.run.createdBy,
                    })}
                    {view.run.designApproval?.status !==
                      "approved" && (
                      <span className="text-amber-300">
                        {" "}
                        • {t("stakeout.unapprovedMark")}
                      </span>
                    )}
                    {view.stale && (
                      <span className="text-amber-300">
                        {" "}
                        •{" "}
                        {t("stakeout.staleMark", {
                          designVersion:
                            view.currentDesignVersion ?? "",
                          asBuiltVersion:
                            view.currentAsBuiltVersion ?? "",
                        })}
                      </span>
                    )}
                    {view.archived && (
                      <span className="text-amber-300">
                        {" "}
                        • {t("stakeout.archivedMark")}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {runsHasMore && (
              <button
                type="button"
                className={`${buttonClass} mt-2`}
                onClick={() => void loadMore()}
              >
                {t("stakeout.loadMore")}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
