/**
 * Volume panel — SURVEM-PS-17 P-06 (D-212–D-228).
 *
 * Lives in the dataset workspace after the Surface panel,
 * LAZY: collapsed until opened. Choose method (two saved
 * surfaces / surface vs horizontal datum level), purpose,
 * base surface (this dataset) and comparison surface (any
 * dataset of the project), compute a preview (cut/fill/net
 * + declared boundary areas + marks), save the immutable
 * volume (Admin/Engineer; Field computes and reads only,
 * D-222), and read saved history with stale / archived /
 * unapproved / unknown-basis marks. Numbers only, no map
 * (D-228). The hull-intersection limitation (D-214) and
 * the in-situ declaration (D-218) are declared here and in
 * the report. Role gating is display-only; the data layer
 * is the guard.
 */

"use client";

import { useEffect, useState } from "react";
import { formatDateTime } from "../lib/i18n";
import {
  HEIGHT_KIND_KEYS,
  VOLUME_METHOD_KEYS,
  VOLUME_PURPOSE_KEYS,
} from "../lib/i18n/enum-keys";
import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import {
  selectActiveDataset,
  selectActiveProject,
  useSurvemStore,
} from "../lib/store";
import {
  canSaveVolume,
  parseVolumeDatumLevelText,
} from "../lib/volume-store";
import {
  VOLUME_METHODS,
  VOLUME_PURPOSES,
  type VolumeMethod,
  type VolumePurpose,
} from "../lib/volume-types";
import { Ltr } from "./Iso";

const inputClass =
  "mt-1 block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm text-neutral-100 disabled:opacity-50";
const buttonClass =
  "rounded bg-neutral-100 px-3 py-1 text-sm font-semibold text-neutral-900 disabled:opacity-50";
const labelClass = "block text-sm text-neutral-300";

function fixed(value: number, digits = 2): string {
  const text = value.toFixed(digits);
  return text.startsWith("-0.") && Number(text) === 0
    ? text.slice(1)
    : text;
}

export default function VolumePanel() {
  const { t, locale } = useT();
  const [open, setOpen] = useState(false);
  const activeProjectId = useSurvemStore((s) => s.activeProjectId);
  const activeDatasetId = useSurvemStore((s) => s.activeDatasetId);
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const method = useSurvemStore((s) => s.volumeMethod);
  const purpose = useSurvemStore((s) => s.volumePurpose);
  const baseSurfaceId = useSurvemStore((s) => s.volumeBaseSurfaceId);
  const comparisonSurfaceId = useSurvemStore(
    (s) => s.volumeComparisonSurfaceId,
  );
  const datumLevelText = useSurvemStore((s) => s.volumeDatumLevelText);
  const preview = useSurvemStore((s) => s.volumePreview);
  const history = useSurvemStore((s) => s.volumeHistory);
  const historyLoaded = useSurvemStore((s) => s.volumeHistoryLoaded);
  const historyHasMore = useSurvemStore((s) => s.volumeHistoryHasMore);
  const historyError = useSurvemStore((s) => s.volumeHistoryError);
  const options = useSurvemStore((s) => s.volumeSurfaceOptions);
  const optionsTruncated = useSurvemStore(
    (s) => s.volumeSurfaceOptionsTruncated,
  );
  const working = useSurvemStore((s) => s.volumeWorking);
  const error = useSurvemStore((s) => s.volumeError);
  const role = useSurvemStore((s) => s.volumeRole);
  const roleLoaded = useSurvemStore((s) => s.volumeRoleLoaded);
  const setMethod = useSurvemStore((s) => s.setVolumeMethod);
  const setPurpose = useSurvemStore((s) => s.setVolumePurpose);
  const setBaseSurfaceId = useSurvemStore(
    (s) => s.setVolumeBaseSurfaceId,
  );
  const setComparisonSurfaceId = useSurvemStore(
    (s) => s.setVolumeComparisonSurfaceId,
  );
  const setDatumLevelText = useSurvemStore(
    (s) => s.setVolumeDatumLevelText,
  );
  const loadVolume = useSurvemStore((s) => s.loadVolume);
  const loadMore = useSurvemStore((s) => s.loadMoreVolumeHistory);
  const compute = useSurvemStore((s) => s.computeVolumeAction);
  const save = useSurvemStore((s) => s.saveVolumeAction);

  useEffect(() => {
    if (!open) return;
    if (activeProjectId === null || activeDatasetId === null) return;
    void loadVolume();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeProjectId, activeDatasetId, actingUserId]);

  const canSave = canSaveVolume(role);
  // M1: datum-plane needs an explicit finite decimal; an
  // empty field is a required-state, never level 0.
  const datumInvalid =
    method === "datum-plane" &&
    parseVolumeDatumLevelText(datumLevelText) === null;
  const activeDataset = useSurvemStore((s) => selectActiveDataset(s));
  const activeProject = useSurvemStore((s) => selectActiveProject(s));
  const archived =
    activeDataset?.status === "archived" ||
    activeProject?.status === "archived";
  const baseOptions = options.filter(
    (option) => option.datasetId === activeDatasetId,
  );
  const results = preview?.computation.results ?? null;
  const unapproved =
    preview !== null &&
    (preview.baseApproval.status !== "approved" ||
      (preview.comparisonApproval !== null &&
        preview.comparisonApproval.status !== "approved"));

  const optionLabel = (option: (typeof options)[number]): string =>
    `${option.datasetName} • v${option.datasetVersion} • ${t("volume.optionPoints", { count: option.usedCount })} • ${t(HEIGHT_KIND_KEYS[option.heightKind])} • ${formatDateTime(locale, option.createdAt)}`;

  return (
    <section
      aria-label={t("volume.title")}
      className="rounded-xl border border-neutral-800 bg-neutral-900 p-5 shadow-sm"
    >
      <h2 className="text-base font-semibold text-neutral-100">
        {t("volume.title")}
      </h2>
      <button
        type="button"
        className={`${buttonClass} mt-2`}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? t("volume.closePanel") : t("volume.openPanel")}
      </button>
      {!open ? null : !roleLoaded ? (
        <p className="mt-2 text-sm text-neutral-400">{t("volume.loading")}</p>
      ) : role === null ? (
        <p className="mt-2 text-sm text-neutral-400">{t("import.notMember")}</p>
      ) : (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-amber-300">{t("volume.boundaryNote")}</p>
          <p className="text-sm text-neutral-400">{t("volume.inSituNote")}</p>
          {role === "field" && (
            <p className="text-sm text-neutral-400">{t("volume.fieldNote")}</p>
          )}
          {error !== null && (
            <p role="alert" className="text-sm text-red-400">
              {localizeMessage(t, error)}
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={labelClass}>
              {t("volume.method")}
              <select
                className={inputClass}
                value={method}
                disabled={working}
                onChange={(event) =>
                  setMethod(event.target.value as VolumeMethod)
                }
              >
                {VOLUME_METHODS.map((value) => (
                  <option key={value} value={value}>
                    {t(VOLUME_METHOD_KEYS[value])}
                  </option>
                ))}
              </select>
            </label>
            <label className={labelClass}>
              {t("volume.purpose")}
              <select
                className={inputClass}
                value={purpose}
                disabled={working}
                onChange={(event) =>
                  setPurpose(event.target.value as VolumePurpose)
                }
              >
                {VOLUME_PURPOSES.map((value) => (
                  <option key={value} value={value}>
                    {t(VOLUME_PURPOSE_KEYS[value])}
                  </option>
                ))}
              </select>
            </label>
            <label className={labelClass}>
              {t("volume.baseSurface")}
              <select
                className={inputClass}
                value={baseSurfaceId}
                disabled={working}
                onChange={(event) => setBaseSurfaceId(event.target.value)}
              >
                <option value="">{t("volume.chooseSurface")}</option>
                {baseOptions.map((option) => (
                  <option key={option.surfaceId} value={option.surfaceId}>
                    {optionLabel(option)}
                  </option>
                ))}
              </select>
            </label>
            {method === "two-surface" ? (
              <label className={labelClass}>
                {t("volume.comparisonSurface")}
                <select
                  className={inputClass}
                  value={comparisonSurfaceId}
                  disabled={working}
                  onChange={(event) =>
                    setComparisonSurfaceId(event.target.value)
                  }
                >
                  <option value="">{t("volume.chooseSurface")}</option>
                  {options.map((option) => (
                    <option key={option.surfaceId} value={option.surfaceId}>
                      {optionLabel(option)}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className={labelClass}>
                {t("volume.datumLevel")}
                <input
                  className={inputClass}
                  value={datumLevelText}
                  disabled={working}
                  inputMode="decimal"
                  dir="ltr"
                  required
                  aria-required="true"
                  aria-invalid={datumInvalid}
                  onChange={(event) =>
                    setDatumLevelText(event.target.value)
                  }
                />
                {datumInvalid && (
                  <span className="mt-1 block text-amber-300">
                    {t("volume.datumLevelRequired")}
                  </span>
                )}
              </label>
            )}
          </div>
          {optionsTruncated && (
            <p className="text-sm text-neutral-400">
              {t("volume.optionsTruncated")}
            </p>
          )}
          {archived && (
            <p className="text-sm text-neutral-400">
              {t("volume.archivedMark")}
            </p>
          )}
          <div className="flex gap-2">
            {!archived && (
              <button
                type="button"
                className={buttonClass}
                disabled={working || datumInvalid}
                onClick={() => void compute()}
              >
                {t("volume.compute")}
              </button>
            )}
            {canSave && !archived && (
              <button
                type="button"
                className={buttonClass}
                disabled={working || datumInvalid}
                onClick={() => void save()}
              >
                {t("volume.save")}
              </button>
            )}
          </div>
          {working && (
            <p role="status" className="text-sm text-neutral-300">
              {t("volume.working")}
            </p>
          )}
          {results !== null && preview !== null && (
            <div className="text-sm text-neutral-300">
              <p>
                <Ltr>
                  {t("volume.resultLine", {
                    cut: fixed(results.cutM3),
                    fill: fixed(results.fillM3),
                    net: fixed(results.netM3),
                  })}
                </Ltr>
              </p>
              {preview.computation.datumLevelM !== null && (
                <p>
                  <Ltr>
                    {t("volume.datumLine", {
                      level: fixed(preview.computation.datumLevelM),
                    })}
                  </Ltr>
                </p>
              )}
              <p>
                <Ltr>
                  {t("volume.areaLine", {
                    intersection: fixed(results.intersectionAreaM2),
                    baseHull: fixed(results.baseHullAreaM2),
                    comparisonHull:
                      results.comparisonHullAreaM2 === null
                        ? "—"
                        : fixed(results.comparisonHullAreaM2),
                    outsideBase: fixed(results.outsideBaseAreaM2),
                    outsideComparison:
                      results.outsideComparisonAreaM2 === null
                        ? "—"
                        : fixed(results.outsideComparisonAreaM2),
                    fragments: results.fragmentCount,
                  })}
                </Ltr>
              </p>
              {preview.computation.unknownHeightBasis && (
                <p className="text-amber-300">
                  {t("volume.unknownHeightMark")}
                </p>
              )}
              {unapproved && (
                <p className="text-amber-300">
                  {t("volume.unapprovedMark")}
                </p>
              )}
            </div>
          )}
          <div>
            <h3 className="text-sm font-semibold text-neutral-200">
              {t("volume.history")}
            </h3>
            {historyError !== null && (
              <p role="alert" className="mt-1 text-sm text-red-400">
                {localizeMessage(t, historyError)}
              </p>
            )}
            {historyLoaded && history.length === 0 && (
              <p className="mt-1 text-sm text-neutral-400">
                {t("volume.historyEmpty")}
              </p>
            )}
            <ul className="mt-1 space-y-1">
              {history.map((view) =>
                view.problems.length > 0 ? (
                  <li
                    key={String(view.volume.id)}
                    className="text-sm text-red-400"
                  >
                    {t("volume.invalidRecord", {
                      problems: view.problems.join("; "),
                    })}
                  </li>
                ) : (
                <li key={view.volume.id} className="text-sm text-neutral-300">
                  <Ltr>
                    {formatDateTime(locale, view.volume.createdAt)}
                  </Ltr>{" "}
                  {t("volume.historyLine", {
                    method: t(VOLUME_METHOD_KEYS[view.volume.method]),
                    purpose: t(VOLUME_PURPOSE_KEYS[view.volume.purpose]),
                    cut: fixed(view.volume.results.cutM3),
                    fill: fixed(view.volume.results.fillM3),
                    net: fixed(view.volume.results.netM3),
                  })}
                  {view.volume.datumLevelM !== null && (
                    <span>
                      {" "}
                      <Ltr>
                        {t("volume.datumLine", {
                          level: fixed(view.volume.datumLevelM),
                        })}
                      </Ltr>
                    </span>
                  )}
                  {view.stale && (
                    <span className="text-amber-300">
                      {" "}
                      {t("volume.staleMark")}
                    </span>
                  )}
                  {view.volume.unknownHeightBasis && (
                    <span className="text-amber-300">
                      {" "}
                      {t("volume.unknownHeightMark")}
                    </span>
                  )}
                  {(view.volume.baseApproval.status !== "approved" ||
                    (view.volume.comparisonApproval !== null &&
                      view.volume.comparisonApproval.status !==
                        "approved")) && (
                    <span className="text-amber-300">
                      {" "}
                      {t("volume.unapprovedMark")}
                    </span>
                  )}
                  {view.archived && (
                    <span className="text-neutral-400">
                      {" "}
                      {t("volume.archivedMark")}
                    </span>
                  )}
                </li>
                ),
              )}
            </ul>
            {historyHasMore && (
              <button
                type="button"
                className={`${buttonClass} mt-2`}
                onClick={() => void loadMore()}
              >
                {t("volume.loadMore")}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
