/**
 * Surface panel — SURVEM-PS-16 P-06 (D-195–D-211).
 *
 * Lives in the dataset workspace after the Stakeout panel,
 * LAZY: collapsed until opened, so mounting the workspace
 * never competes with its Dexie reads. Choose the height
 * kind + optional max edge length, compute a preview (used /
 * excluded-by-reason declared), save the immutable surface
 * (Admin/Engineer; Field computes and queries only, D-205),
 * generate contours at a chosen interval, query height /
 * slope / aspect, toggle the map overlay, and read saved
 * history with stale / archived marks. The convex-hull
 * limitation (no breaklines/boundary, D-200) is declared
 * here and in the report. Role gating is display-only; the
 * data layer is the guard.
 */

"use client";

import { useEffect, useMemo, useState } from "react";
import { formatDateTime } from "../lib/i18n";
import { HEIGHT_KIND_KEYS } from "../lib/i18n/enum-keys";
import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import {
  selectActiveDataset,
  selectActiveProject,
  useSurvemStore,
} from "../lib/store";
import {
  canSaveSurface,
  surfaceContoursForState,
} from "../lib/surface-store";
import { SURFACE_CONTOUR_INTERVAL_CHOICES } from "../lib/surface-types";
import { HEIGHT_KINDS, type HeightKind } from "../lib/types";
import { Ltr } from "./Iso";

const inputClass =
  "mt-1 block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm text-neutral-100 disabled:opacity-50";
const buttonClass =
  "rounded bg-neutral-100 px-3 py-1 text-sm font-semibold text-neutral-900 disabled:opacity-50";
const labelClass = "block text-sm text-neutral-300";

function metres(value: number, digits = 3): string {
  const text = value.toFixed(digits);
  return text.startsWith("-0.") && Number(text) === 0
    ? text.slice(1)
    : text;
}

export default function SurfacePanel() {
  const { t, locale } = useT();
  const [open, setOpen] = useState(false);
  const activeProjectId = useSurvemStore((s) => s.activeProjectId);
  const activeDatasetId = useSurvemStore((s) => s.activeDatasetId);
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const heightKind = useSurvemStore((s) => s.surfaceHeightKind);
  const maxEdgeText = useSurvemStore((s) => s.surfaceMaxEdgeText);
  const preview = useSurvemStore((s) => s.surfacePreview);
  const history = useSurvemStore((s) => s.surfaceHistory);
  const historyLoaded = useSurvemStore((s) => s.surfaceHistoryLoaded);
  const historyHasMore = useSurvemStore((s) => s.surfaceHistoryHasMore);
  const historyError = useSurvemStore((s) => s.surfaceHistoryError);
  const selected = useSurvemStore((s) => s.surfaceSelected);
  const intervalText = useSurvemStore((s) => s.surfaceContourIntervalText);
  const queryEasting = useSurvemStore((s) => s.surfaceQueryEastingText);
  const queryNorthing = useSurvemStore((s) => s.surfaceQueryNorthingText);
  const queryResult = useSurvemStore((s) => s.surfaceQueryResult);
  const showContours = useSurvemStore((s) => s.surfaceShowContoursOnMap);
  const showTriangles = useSurvemStore((s) => s.surfaceShowTrianglesOnMap);
  const working = useSurvemStore((s) => s.surfaceWorking);
  const error = useSurvemStore((s) => s.surfaceError);
  const role = useSurvemStore((s) => s.surfaceRole);
  const roleLoaded = useSurvemStore((s) => s.surfaceRoleLoaded);
  const setHeightKind = useSurvemStore((s) => s.setSurfaceHeightKind);
  const setMaxEdgeText = useSurvemStore((s) => s.setSurfaceMaxEdgeText);
  const setIntervalText = useSurvemStore(
    (s) => s.setSurfaceContourIntervalText,
  );
  const setQueryEasting = useSurvemStore((s) => s.setSurfaceQueryEastingText);
  const setQueryNorthing = useSurvemStore(
    (s) => s.setSurfaceQueryNorthingText,
  );
  const setShowContours = useSurvemStore((s) => s.setSurfaceShowContoursOnMap);
  const setShowTriangles = useSurvemStore(
    (s) => s.setSurfaceShowTrianglesOnMap,
  );
  const loadSurface = useSurvemStore((s) => s.loadSurface);
  const loadMore = useSurvemStore((s) => s.loadMoreSurfaceHistory);
  const compute = useSurvemStore((s) => s.computeSurfaceAction);
  const save = useSurvemStore((s) => s.saveSurfaceAction);
  const select = useSurvemStore((s) => s.selectSurfaceAction);
  const query = useSurvemStore((s) => s.querySurfaceAction);

  useEffect(() => {
    if (!open) return;
    if (activeProjectId === null || activeDatasetId === null) return;
    void loadSurface();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeProjectId, activeDatasetId, actingUserId]);

  const summary =
    selected?.surface.summary ?? preview?.computation.summary ?? null;
  const contours = useMemo(
    () =>
      surfaceContoursForState({
        surfaceSelected: selected,
        surfacePreview: preview,
        surfaceContourIntervalText: intervalText,
      }),
    [selected, preview, intervalText],
  );
  const canSave = canSaveSurface(role);
  const activeDataset = useSurvemStore((s) => selectActiveDataset(s));
  const activeProject = useSurvemStore((s) => selectActiveProject(s));
  // Archived freeze (D-208 pattern, review minor): compute /
  // save are hidden with a declared note instead of refusing
  // by name after the click; history/query stay readable.
  const archived =
    activeDataset?.status === "archived" ||
    activeProject?.status === "archived";

  return (
    <section
      aria-label={t("surface.title")}
      className="rounded-xl border border-neutral-800 bg-neutral-900 p-5 shadow-sm"
    >
      <h2 className="text-base font-semibold text-neutral-100">
        {t("surface.title")}
      </h2>
      <button
        type="button"
        className={`${buttonClass} mt-2`}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? t("surface.closePanel") : t("surface.openPanel")}
      </button>
      {!open ? null : !roleLoaded ? (
        <p className="mt-2 text-sm text-neutral-400">{t("surface.loading")}</p>
      ) : role === null ? (
        <p className="mt-2 text-sm text-neutral-400">{t("import.notMember")}</p>
      ) : (
        <div className="mt-3 space-y-3">
          <p className="text-sm text-amber-300">{t("surface.convexHullNote")}</p>
          {role === "field" && (
            <p className="text-sm text-neutral-400">{t("surface.fieldNote")}</p>
          )}
          {error !== null && (
            <p role="alert" className="text-sm text-red-400">
              {localizeMessage(t, error)}
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={labelClass}>
              {t("surface.heightKind")}
              <select
                className={inputClass}
                value={heightKind}
                disabled={working}
                onChange={(event) =>
                  setHeightKind(event.target.value as HeightKind)
                }
              >
                {HEIGHT_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {t(HEIGHT_KIND_KEYS[kind])}
                  </option>
                ))}
              </select>
            </label>
            <label className={labelClass}>
              {t("surface.maxEdge")}
              <input
                className={inputClass}
                value={maxEdgeText}
                disabled={working}
                inputMode="decimal"
                dir="ltr"
                placeholder={t("surface.maxEdgeHint")}
                onChange={(event) => setMaxEdgeText(event.target.value)}
              />
            </label>
          </div>
          {archived && (
            <p className="text-sm text-neutral-400">
              {t("surface.archivedMark")}
            </p>
          )}
          <div className="flex gap-2">
            {!archived && (
              <button
                type="button"
                className={buttonClass}
                disabled={working}
                onClick={() => void compute()}
              >
                {t("surface.compute")}
              </button>
            )}
            {canSave && !archived && (
              <button
                type="button"
                className={buttonClass}
                disabled={working}
                onClick={() => void save()}
              >
                {t("surface.save")}
              </button>
            )}
          </div>
          {working && (
            <p role="status" className="text-sm text-neutral-300">
              {t("surface.working")}
            </p>
          )}
          {summary !== null && (
            <div className="text-sm text-neutral-300">
              <p>
                {t("surface.summaryLine", {
                  used: summary.usedCount,
                  excluded: summary.excludedCount,
                  triangles: summary.triangleCount,
                })}
              </p>
              <p>
                {t("surface.excludedByReason", {
                  archived: summary.excludedByReason.archived,
                  noElevation: summary.excludedByReason["no-elevation"],
                  heightKindMismatch:
                    summary.excludedByReason["height-kind-mismatch"],
                  duplicate: summary.excludedByReason["duplicate-location"],
                })}
              </p>
              <p>
                <Ltr>
                  {t("surface.areaLine", {
                    min: metres(summary.minElevation),
                    max: metres(summary.maxElevation),
                    planArea: metres(summary.planAreaM2, 2),
                    surfaceArea: metres(summary.surfaceAreaM2, 2),
                    hull: summary.hullPointCount,
                    removed: summary.removedByMaxEdgeCount,
                  })}
                </Ltr>
              </p>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={labelClass}>
              {t("surface.contourInterval")}
              <input
                className={inputClass}
                value={intervalText}
                inputMode="decimal"
                dir="ltr"
                onChange={(event) => setIntervalText(event.target.value)}
              />
            </label>
            <div className="flex flex-wrap items-end gap-1">
              {SURFACE_CONTOUR_INTERVAL_CHOICES.map((choice) => (
                <button
                  key={choice}
                  type="button"
                  className="rounded-lg border border-neutral-600 px-2.5 py-1 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-sm text-neutral-200"
                  onClick={() => setIntervalText(String(choice))}
                >
                  <Ltr>{String(choice)}</Ltr>
                </button>
              ))}
            </div>
          </div>
          {summary !== null && (
            <p className="text-sm text-neutral-300">
              {contours.error !== null
                ? localizeMessage(t, contours.error)
                : t("surface.contourSummary", {
                    count: contours.polylines.length,
                    major: contours.polylines.filter((line) => line.major)
                      .length,
                  })}
            </p>
          )}
          <div className="flex gap-4 text-sm text-neutral-300">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={showContours}
                onChange={(event) => setShowContours(event.target.checked)}
              />
              {t("surface.showContoursOnMap")}
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={showTriangles}
                onChange={(event) => setShowTriangles(event.target.checked)}
              />
              {t("surface.showTrianglesOnMap")}
            </label>
          </div>
          <div>
            <h3 className="text-sm font-semibold text-neutral-200">
              {t("surface.queryTitle")}
            </h3>
            <p className="mt-1 text-sm text-neutral-400">
              {t("surface.queryMapClickHint")}
            </p>
            <div className="mt-1 grid gap-3 sm:grid-cols-3">
              <label className={labelClass}>
                {t("surface.queryEasting")}
                <input
                  className={inputClass}
                  value={queryEasting}
                  inputMode="decimal"
                  dir="ltr"
                  onChange={(event) => setQueryEasting(event.target.value)}
                />
              </label>
              <label className={labelClass}>
                {t("surface.queryNorthing")}
                <input
                  className={inputClass}
                  value={queryNorthing}
                  inputMode="decimal"
                  dir="ltr"
                  onChange={(event) => setQueryNorthing(event.target.value)}
                />
              </label>
              <div className="flex items-end">
                <button
                  type="button"
                  className={buttonClass}
                  disabled={summary === null}
                  onClick={() => query()}
                >
                  {t("surface.queryButton")}
                </button>
              </div>
            </div>
            {queryResult !== null && (
              <p role="status" className="mt-2 text-sm text-neutral-200">
                {!queryResult.inside ? (
                  t("surface.queryOutside")
                ) : (
                  <Ltr>
                    {t("surface.queryInside", {
                      elevation: metres(queryResult.elevation),
                      slopeDegrees: metres(queryResult.slopeDegrees, 2),
                      slopePercent: metres(queryResult.slopePercent, 2),
                      aspect:
                        queryResult.aspectDegrees === null
                          ? t("surface.queryFlat")
                          : metres(queryResult.aspectDegrees, 1),
                    })}
                  </Ltr>
                )}
              </p>
            )}
          </div>
          <div>
            <h3 className="text-sm font-semibold text-neutral-200">
              {t("surface.history")}
            </h3>
            {historyError !== null && (
              <p role="alert" className="mt-1 text-sm text-red-400">
                {localizeMessage(t, historyError)}
              </p>
            )}
            {historyLoaded && history.length === 0 && (
              <p className="mt-1 text-sm text-neutral-400">
                {t("surface.historyEmpty")}
              </p>
            )}
            <ul className="mt-1 space-y-1">
              {history.map((view) => (
                <li key={view.surface.id} className="text-sm text-neutral-300">
                  <button
                    type="button"
                    className="text-sky-300 underline"
                    onClick={() => void select(view.surface.id)}
                  >
                    <Ltr>
                      {formatDateTime(locale, view.surface.createdAt)}
                    </Ltr>
                  </button>{" "}
                  {t("surface.historyLine", {
                    version: view.surface.datasetVersion,
                    used: view.surface.summary.usedCount,
                    triangles: view.surface.summary.triangleCount,
                    heightKind: t(HEIGHT_KIND_KEYS[view.surface.heightKind]),
                  })}
                  {view.stale && (
                    <span className="text-amber-300">
                      {" "}
                      {t("surface.staleMark", {
                        current: view.currentDatasetVersion ?? 0,
                      })}
                    </span>
                  )}
                  {view.archived && (
                    <span className="text-neutral-400">
                      {" "}
                      {t("surface.archivedMark")}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {historyHasMore && (
              <button
                type="button"
                className={`${buttonClass} mt-2`}
                onClick={() => void loadMore()}
              >
                {t("surface.loadMore")}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
