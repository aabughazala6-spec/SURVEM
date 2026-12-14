/**
 * Map inspector card — SURVEM-PS-08 P-04 (§3.2, §6.4, D-83).
 *
 * Text inspection of the selected/inspected point: the full
 * record read via `getPoint` (§4.2), shown read-only — editing
 * stays in the point form (D-82). Coincident alternatives from
 * the hit-test are declared with buttons to inspect each
 * (§5.6: overlap is never silently resolved). This card is
 * also the text alternative to the canvas pick (D-90).
 */

"use client";

import type { MapPoint } from "../lib/map-types";
import type { SurveyPoint } from "../lib/types";

export interface MapInspectorProps {
  point: SurveyPoint;
  /** Other displayed points within the capture radius (§5.6), capped. */
  alternatives: MapPoint[];
  /**
   * Total displayed points within the capture radius including
   * this one (P-07 M3) — uncapped, so the overlap declaration
   * stays honest above the alternatives cap.
   */
  candidateCount: number;
  /** True when this is a panel-local archived inspection. */
  archivedInspection: boolean;
  onInspectAlternative: (pointId: string) => void;
  onClose: () => void;
}

function accuracyText(point: SurveyPoint): string {
  const accuracy = point.accuracy;
  if (accuracy === undefined) return "not recorded";
  const parts: string[] = [];
  if (accuracy.sigmaE !== undefined) parts.push(`σE ${accuracy.sigmaE} m`);
  if (accuracy.sigmaN !== undefined) parts.push(`σN ${accuracy.sigmaN} m`);
  if (accuracy.sigmaH !== undefined) parts.push(`σH ${accuracy.sigmaH} m`);
  if (accuracy.fix !== undefined) parts.push(`fix: ${accuracy.fix}`);
  return parts.length > 0 ? parts.join(" · ") : "not recorded";
}

export default function MapInspector(props: MapInspectorProps) {
  const { point, alternatives, candidateCount, archivedInspection } =
    props;
  const otherTotal = Math.max(candidateCount - 1, alternatives.length);
  return (
    <div
      aria-label="Map point inspector"
      className="mt-3 rounded border border-neutral-800 bg-neutral-900 p-3 text-sm"
    >
      <div className="flex items-start justify-between gap-3">
        <p className="font-semibold">
          Point {point.code}
          <span className="ml-2 rounded bg-neutral-800 px-1.5 py-0.5 text-xs font-normal">
            {point.status}
          </span>
          {archivedInspection && (
            <span className="ml-2 text-xs font-normal text-neutral-400">
              (inspected on the map; not in the shared table selection)
            </span>
          )}
        </p>
        <button
          type="button"
          className="rounded bg-neutral-800 px-2 py-0.5 text-xs"
          onClick={props.onClose}
        >
          Close inspector
        </button>
      </div>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-neutral-300">
        <dt className="text-neutral-500">Easting</dt>
        <dd>{point.easting}</dd>
        <dt className="text-neutral-500">Northing</dt>
        <dd>{point.northing}</dd>
        <dt className="text-neutral-500">Elevation</dt>
        <dd>
          {point.elevation === null
            ? "— (2D point)"
            : `${point.elevation} m (${point.heightKind})`}
        </dd>
        <dt className="text-neutral-500">CRS</dt>
        <dd>{point.crs}</dd>
        <dt className="text-neutral-500">Origin</dt>
        <dd>{point.origin}</dd>
        <dt className="text-neutral-500">Accuracy</dt>
        <dd>{accuracyText(point)}</dd>
        {point.description !== undefined && point.description !== "" && (
          <>
            <dt className="text-neutral-500">Description</dt>
            <dd>{point.description}</dd>
          </>
        )}
        {point.derivedFrom !== undefined && (
          <>
            <dt className="text-neutral-500">Derived from</dt>
            <dd>{point.derivedFrom}</dd>
          </>
        )}
        {point.sourceRecordId !== undefined && (
          <>
            <dt className="text-neutral-500">Source record</dt>
            <dd>{point.sourceRecordId}</dd>
          </>
        )}
      </dl>
      {otherTotal > 0 && (
        <p className="mt-2 text-neutral-400">
          {otherTotal > alternatives.length
            ? `Showing ${alternatives.length} of ${otherTotal} other displayed points within the pick radius (list capped): `
            : `${otherTotal} other displayed point${otherTotal === 1 ? "" : "s"} within the pick radius: `}
          {alternatives.map((alternative) => (
            <button
              key={alternative.id}
              type="button"
              className="mr-1 rounded bg-neutral-800 px-1.5 py-0.5 text-xs text-sky-300 underline"
              onClick={() => props.onInspectAlternative(alternative.id)}
            >
              Inspect {alternative.code}
            </button>
          ))}
        </p>
      )}
    </div>
  );
}
