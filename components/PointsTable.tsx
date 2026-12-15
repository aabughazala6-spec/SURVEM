/**
 * Points table — SURVEM-PS-02 P-05 (§6.4, FR-02, FR-12).
 *
 * The active dataset's points in creation order (code, easting,
 * northing, elevation, height kind, accuracy as recorded, origin,
 * status), 100 rows per page with Previous/Next paging (FR-02 — the
 * UI never renders 50k rows at once). Active points only by default;
 * the "Show archived" toggle lists everything.
 *
 * A row's Select button sets `selectedPointId` in the store (the
 * shared table/map selection, FR-12) — the selected row is marked and
 * the observations section switches to that point. Edit opens the
 * edit form (via `onEdit`); Archive/Unarchive change the status.
 * Archived points cannot be selected or edited (FR-12, F-08): their
 * Select/Edit buttons are disabled and only Unarchive is offered.
 *
 * The table enforces no roles itself (P-06's job): it passes the
 * acting user through the store and surfaces data-layer errors
 * inline. All write controls are disabled while the parent project
 * or the dataset is archived (F-03/F-08) — the data layer is the real
 * guard; the disabled state just explains why nothing happens.
 */

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { PointSortKey } from "../lib/points-query";

import {
  HEIGHT_KIND_RAW_KEYS,
  POINT_ORIGIN_KEYS,
  POINT_STATUS_KEYS,
} from "../lib/i18n/enum-keys";
import { useT } from "../lib/i18n/provider";
import { localizeMessage } from "../lib/i18n/errors";
import { useSurvemStore } from "../lib/store";
import { Ltr } from "./Iso";
import type { SurveyPoint } from "../lib/types";
import { POINTS_PAGE_SIZE } from "../lib/points-store";

function accuracyLabel(point: SurveyPoint): string {
  const accuracy = point.accuracy;
  if (accuracy === undefined) {
    return "—";
  }
  const parts: string[] = [];
  if (accuracy.sigmaE !== undefined) {
    parts.push(`σE ${accuracy.sigmaE}`);
  }
  if (accuracy.sigmaN !== undefined) {
    parts.push(`σN ${accuracy.sigmaN}`);
  }
  if (accuracy.sigmaH !== undefined) {
    parts.push(`σH ${accuracy.sigmaH}`);
  }
  if (accuracy.fix !== undefined) {
    parts.push(accuracy.fix);
  }
  return parts.length > 0 ? parts.join(" · ") : "—";
}

export default function PointsTable({
  disabled = false,
  onEdit,
}: {
  /** F-03/F-08: writes are frozen while the project or dataset is archived. */
  disabled?: boolean;
  /** Open the edit form for this point (FR-03). */
  onEdit: (point: SurveyPoint) => void;
}) {
  const points = useSurvemStore((s) => s.points);
  const selectedPointId = useSurvemStore((s) => s.selectedPointId);
  const pointsPage = useSurvemStore((s) => s.pointsPage);
  const hasMorePoints = useSurvemStore((s) => s.hasMorePoints);
  const pointsIncludeArchived = useSurvemStore((s) =>
    s.pointsIncludeArchived,
  );
  const loading = useSurvemStore((s) => s.loading);
  const error = useSurvemStore((s) => s.error);
  const selectPoint = useSurvemStore((s) => s.selectPoint);
  const loadPoints = useSurvemStore((s) => s.loadPoints);
  const setShowArchivedPoints = useSurvemStore((s) =>
    s.setShowArchivedPoints,
  );
  const { t } = useT();
  const archivePoint = useSurvemStore((s) => s.archivePoint);
  const unarchivePoint = useSurvemStore((s) => s.unarchivePoint);
  // Batch6 search/sort: local input state, debounced into the
  // store query so typing never scans per keystroke; the store
  // reloads page 0 of the filtered order (capped page render).
  const pointsQuery = useSurvemStore((s) => s.pointsQuery);
  const pointsTotal = useSurvemStore((s) => s.pointsTotal);
  const setPointsQuery = useSurvemStore((s) => s.setPointsQuery);
  const [searchInput, setSearchInput] = useState(pointsQuery.search);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    setSearchInput(pointsQuery.search);
  }, [pointsQuery.search]);
  useEffect(
    () => () => {
      if (searchTimer.current !== null) clearTimeout(searchTimer.current);
    },
    [],
  );
  const sortIndicator = useMemo(
    () => (key: PointSortKey) =>
      pointsQuery.sortKey === key
        ? pointsQuery.sortDir === "asc"
          ? " ▲"
          : " ▼"
        : "",
    [pointsQuery.sortKey, pointsQuery.sortDir],
  );
  function toggleSort(key: PointSortKey) {
    const sortDir =
      pointsQuery.sortKey === key && pointsQuery.sortDir === "asc"
        ? "desc"
        : "asc";
    void setPointsQuery({ sortKey: key, sortDir });
  }
  function sortHeader(key: PointSortKey, label: string) {
    const active = pointsQuery.sortKey === key;
    return (
      <th
        className="px-2 py-1"
        aria-sort={
          active
            ? pointsQuery.sortDir === "asc"
              ? "ascending"
              : "descending"
            : undefined
        }
      >
        <button
          type="button"
          aria-label={t("points.sortBy", { column: label })}
          onClick={() => toggleSort(key)}
          className="font-semibold hover:text-sky-300"
        >
          {label}
          <span aria-hidden="true">{sortIndicator(key)}</span>
        </button>
      </th>
    );
  }

  return (
    <section
      aria-label={t("points.title")}
      className="rounded-xl border border-neutral-800 bg-neutral-900 p-5 shadow-sm"
    >
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-lg font-semibold">{t("points.title")}</h2>
        <label className="flex items-center gap-2 text-sm text-neutral-300">
          <input
            type="checkbox"
            checked={pointsIncludeArchived}
            onChange={(event) => {
              void setShowArchivedPoints(event.target.checked);
            }}
          />
          {t("points.showArchived")}
        </label>
      </div>
      {disabled && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("common.pointsFrozenNote")}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm text-neutral-300">
          {t("points.search")}
          <input
            type="search"
            value={searchInput}
            placeholder={t("points.searchPlaceholder")}
            onChange={(event) => {
              const value = event.target.value;
              setSearchInput(value);
              if (searchTimer.current !== null) {
                clearTimeout(searchTimer.current);
              }
              searchTimer.current = setTimeout(() => {
                void setPointsQuery({ search: value });
              }, 250);
            }}
            className="rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-1.5 text-sm text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
          />
        </label>
        {pointsTotal !== null && (
          <span className="text-sm text-neutral-400" role="status">
            {t("points.matching", { count: pointsTotal })}
          </span>
        )}
      </div>
      {points.length === 0 ? (
        <p className="mt-3 text-sm text-neutral-400">
          {loading
            ? t("points.loading")
            : pointsQuery.search.trim().length > 0
              ? t("points.noMatches")
              : t("points.empty")}
        </p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-start text-sm">
            <thead>
              <tr className="text-neutral-400">
                {sortHeader("code", t("common.code"))}
                {sortHeader("easting", t("common.easting"))}
                {sortHeader("northing", t("common.northing"))}
                {sortHeader("elevation", t("common.elevationM"))}
                <th className="px-2 py-1">{t("common.heightKind")}</th>
                <th className="px-2 py-1">{t("common.accuracy")}</th>
                <th className="px-2 py-1">{t("common.origin")}</th>
                <th className="px-2 py-1">{t("common.status")}</th>
                <th className="px-2 py-1">{t("common.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {points.map((point) => {
                const selected = point.id === selectedPointId;
                const archived = point.status === "archived";
                return (
                  <tr
                    key={point.id}
                    className={selected ? "bg-neutral-800" : undefined}
                  >
                    <td className="px-2 py-1 font-medium">
                      <Ltr>{point.code}</Ltr>
                      {selected && (
                        <span className="ms-2 rounded bg-sky-700 px-1.5 py-0.5 text-xs">
                          {t("points.selected")}
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-1">
                      <Ltr>{point.easting}</Ltr>
                    </td>
                    <td className="px-2 py-1">
                      <Ltr>{point.northing}</Ltr>
                    </td>
                    <td className="px-2 py-1">
                      <Ltr>
                        {point.elevation === null ? "—" : point.elevation}
                      </Ltr>
                    </td>
                    <td className="px-2 py-1">
                      {t(HEIGHT_KIND_RAW_KEYS[point.heightKind])}
                    </td>
                    <td className="px-2 py-1">
                      <Ltr>{accuracyLabel(point)}</Ltr>
                    </td>
                    <td className="px-2 py-1">
                      {t(POINT_ORIGIN_KEYS[point.origin])}
                      {point.gps !== undefined && (
                        <span className="ms-1 rounded bg-amber-900 px-1 text-xs text-amber-200">
                          {t("field.gpsMark")} ±
                          <Ltr>{`${point.gps.accuracyM.toFixed(1)} m`}</Ltr>
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-1">
                      {t(POINT_STATUS_KEYS[point.status])}
                    </td>
                    <td className="px-2 py-1">
                      <span className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          aria-label={t("points.selectAria", { code: point.code })}
                          disabled={disabled || archived || loading}
                          onClick={() => {
                            void selectPoint(point.id);
                          }}
                          className="rounded-lg border border-neutral-600 px-2.5 py-1 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-xs disabled:opacity-50"
                        >
                          {t("points.select")}
                        </button>
                        <button
                          type="button"
                          aria-label={t("points.editAria", { code: point.code })}
                          disabled={disabled || archived || loading}
                          onClick={() => onEdit(point)}
                          className="rounded-lg border border-neutral-600 px-2.5 py-1 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-xs disabled:opacity-50"
                        >
                          {t("common.edit")}
                        </button>
                        {archived ? (
                          <button
                            type="button"
                            aria-label={t("points.unarchiveAria", { code: point.code })}
                            disabled={disabled || loading}
                            onClick={() => {
                              void unarchivePoint(point.id);
                            }}
                            className="rounded-lg border border-neutral-600 px-2.5 py-1 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-xs disabled:opacity-50"
                          >
                            {t("common.unarchive")}
                          </button>
                        ) : (
                          <button
                            type="button"
                            aria-label={t("points.archiveAria", { code: point.code })}
                            disabled={disabled || loading}
                            onClick={() => {
                              void archivePoint(point.id);
                            }}
                            className="rounded-lg border border-neutral-600 px-2.5 py-1 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-xs disabled:opacity-50"
                          >
                            {t("common.archive")}
                          </button>
                        )}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="mt-3 flex items-center gap-3 text-sm">
        <button
          type="button"
          disabled={pointsPage === 0 || loading}
          onClick={() => {
            void loadPoints(pointsPage - 1);
          }}
          className="rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {t("points.previous")}
        </button>
        <span className="text-neutral-400">
          {t("points.page", {
            page: pointsPage + 1,
            size: POINTS_PAGE_SIZE,
          })}
        </span>
        <button
          type="button"
          disabled={!hasMorePoints || loading}
          onClick={() => {
            void loadPoints(pointsPage + 1);
          }}
          className="rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {t("points.next")}
        </button>
      </div>
      {error !== null && (
        <p role="alert" className="mt-3 text-sm text-red-400">
          {localizeMessage(t, error)}
        </p>
      )}
    </section>
  );
}
