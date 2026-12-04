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

import { useSurvemStore } from "../lib/store";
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
  const archivePoint = useSurvemStore((s) => s.archivePoint);
  const unarchivePoint = useSurvemStore((s) => s.unarchivePoint);

  return (
    <section
      aria-label="Points"
      className="rounded border border-neutral-800 bg-neutral-900 p-4"
    >
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-lg font-semibold">Points</h2>
        <label className="flex items-center gap-2 text-sm text-neutral-300">
          <input
            type="checkbox"
            checked={pointsIncludeArchived}
            onChange={(event) => {
              void setShowArchivedPoints(event.target.checked);
            }}
          />
          Show archived
        </label>
      </div>
      {disabled && (
        <p className="mt-2 text-sm text-neutral-400">
          This project or dataset is archived — point changes are frozen
          until it is unarchived.
        </p>
      )}
      {points.length === 0 ? (
        <p className="mt-3 text-sm text-neutral-400">
          {loading ? "Loading points…" : "No points yet in this dataset."}
        </p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-neutral-400">
                <th className="px-2 py-1">Code</th>
                <th className="px-2 py-1">Easting</th>
                <th className="px-2 py-1">Northing</th>
                <th className="px-2 py-1">Elevation (m)</th>
                <th className="px-2 py-1">Height kind</th>
                <th className="px-2 py-1">Accuracy</th>
                <th className="px-2 py-1">Origin</th>
                <th className="px-2 py-1">Status</th>
                <th className="px-2 py-1">Actions</th>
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
                      {point.code}
                      {selected && (
                        <span className="ml-2 rounded bg-sky-700 px-1.5 py-0.5 text-xs">
                          Selected
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-1">{point.easting}</td>
                    <td className="px-2 py-1">{point.northing}</td>
                    <td className="px-2 py-1">
                      {point.elevation === null ? "—" : point.elevation}
                    </td>
                    <td className="px-2 py-1">{point.heightKind}</td>
                    <td className="px-2 py-1">{accuracyLabel(point)}</td>
                    <td className="px-2 py-1">{point.origin}</td>
                    <td className="px-2 py-1">{point.status}</td>
                    <td className="px-2 py-1">
                      <span className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          aria-label={`Select point ${point.code}`}
                          disabled={disabled || archived || loading}
                          onClick={() => {
                            void selectPoint(point.id);
                          }}
                          className="rounded border border-neutral-700 px-2 py-1 text-xs disabled:opacity-50"
                        >
                          Select
                        </button>
                        <button
                          type="button"
                          aria-label={`Edit point ${point.code}`}
                          disabled={disabled || archived || loading}
                          onClick={() => onEdit(point)}
                          className="rounded border border-neutral-700 px-2 py-1 text-xs disabled:opacity-50"
                        >
                          Edit
                        </button>
                        {archived ? (
                          <button
                            type="button"
                            aria-label={`Unarchive point ${point.code}`}
                            disabled={disabled || loading}
                            onClick={() => {
                              void unarchivePoint(point.id);
                            }}
                            className="rounded border border-neutral-700 px-2 py-1 text-xs disabled:opacity-50"
                          >
                            Unarchive
                          </button>
                        ) : (
                          <button
                            type="button"
                            aria-label={`Archive point ${point.code}`}
                            disabled={disabled || loading}
                            onClick={() => {
                              void archivePoint(point.id);
                            }}
                            className="rounded border border-neutral-700 px-2 py-1 text-xs disabled:opacity-50"
                          >
                            Archive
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
          className="rounded border border-neutral-700 px-3 py-1.5 disabled:opacity-50"
        >
          Previous
        </button>
        <span className="text-neutral-400">
          Page {pointsPage + 1} — {POINTS_PAGE_SIZE} per page
        </span>
        <button
          type="button"
          disabled={!hasMorePoints || loading}
          onClick={() => {
            void loadPoints(pointsPage + 1);
          }}
          className="rounded border border-neutral-700 px-3 py-1.5 disabled:opacity-50"
        >
          Next
        </button>
      </div>
      {error !== null && (
        <p role="alert" className="mt-3 text-sm text-red-400">
          {error}
        </p>
      )}
    </section>
  );
}
