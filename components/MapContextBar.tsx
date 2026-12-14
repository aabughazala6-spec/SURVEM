/**
 * Map context bar + declared-state messages — SURVEM-PS-08
 * (§4.1/§5.6), split from `components/MapPanel.tsx` by the
 * 500-line rule in the P-07 fix round.
 *
 * Count honesty (P-07 m4/m9): "in layer" counts are what the
 * layers display; "in view / outside view" counts are what
 * the current frame contains. The two are never conflated
 * into a single "shown". Degenerate messages name the actual
 * reason nothing is drawn, including drawable archived points
 * hidden by their layer.
 */

"use client";

import type { MapSnapshotContext } from "../lib/map-data";
import type { MapAssessment, MapSceneCounts } from "../lib/map-types";

export interface MapContextBarProps {
  context: MapSnapshotContext;
  assessment: MapAssessment;
  counts: MapSceneCounts | null;
  showArchived: boolean;
  showLabels: boolean;
}

export default function MapContextBar(props: MapContextBarProps) {
  const { context, assessment, counts, showArchived, showLabels } = props;
  return (
    <>
      <p className="mt-2 text-sm text-neutral-300">
        CRS: {context.crs ?? "not declared"} · Units: {context.units} ·
        Snapshot: dataset v{context.datasetVersion} ·{" "}
        {counts?.displayedActive ?? 0} active in layer (
        {counts?.inFrameActive ?? 0} in view,{" "}
        {(counts?.displayedActive ?? 0) - (counts?.inFrameActive ?? 0)}{" "}
        outside view)
        {showArchived
          ? ` · ${counts?.displayedArchived ?? 0} archived in layer (${counts?.inFrameArchived ?? 0} in view, ${(counts?.displayedArchived ?? 0) - (counts?.inFrameArchived ?? 0)} outside view)`
          : ` · ${context.counts.archivedLoaded} archived hidden by layer`}
        {context.counts.undrawable > 0 &&
          ` · ${context.counts.undrawable} undrawable (non-finite: ${context.counts.undrawableCodes.join(", ")})`}
        {counts !== null &&
          counts.labelsHidden > 0 &&
          ` · ${counts.labelsHidden} labels hidden${showLabels ? "" : " (label layer off)"}`}
        {context.overDeclaredCap &&
          " · over the declared 50,000-point range (loaded whole)"}
      </p>
      {assessment.geographicDistortion && (
        <p className="mt-1 text-sm text-amber-300">
          Geographic degrees: a degree is not a distance and the
          shape is distorted away from the equator — distances
          cannot be read from this plot.
          {assessment.counts.outOfRangeGeographic > 0 &&
            ` ${assessment.counts.outOfRangeGeographic} point(s) stored outside longitude/latitude range are drawn raw.`}
        </p>
      )}
      {!assessment.crsDeclared && (
        <p className="mt-1 text-sm text-amber-300">
          No CRS declared for this dataset — axes show raw stored
          coordinates with undeclared units.
        </p>
      )}
      {assessment.extremeCoordinates && (
        <p className="mt-1 text-sm text-amber-300">
          Extreme stored coordinates: the fit uses a finite
          declared view and coordinate grid lines are omitted
          where rounded values cannot be represented distinctly
          at this magnitude. Points, search and inspection still
          use the stored values as recorded.
        </p>
      )}
      {assessment.kind === "empty" && (
        <p className="mt-1 text-sm text-neutral-400">
          No points in this dataset yet.
        </p>
      )}
      {assessment.kind === "all-archived-hidden" && (
        <p className="mt-1 text-sm text-neutral-400">
          All {assessment.counts.archivedLoaded} point(s) are archived
          and hidden by their layer — turn on “Show archived points
          on map” to see them.
        </p>
      )}
      {assessment.kind === "archived-drawable-hidden" && (
        <p className="mt-1 text-sm text-neutral-400">
          No active point can be drawn (stored coordinates are
          non-finite, counted above), but{" "}
          {assessment.counts.archivedDrawable} archived point(s) can
          be drawn and are hidden by their layer — turn on “Show
          archived points on map” to see them.
        </p>
      )}
      {assessment.kind === "none-drawable" && (
        <p className="mt-1 text-sm text-neutral-400">
          No point in this dataset can be drawn — every stored
          coordinate pair is non-finite (counted above).
          {assessment.counts.archivedLoaded > 0 &&
            !showArchived &&
            " The archived layer would not change this: the archived points are undrawable too."}
        </p>
      )}
    </>
  );
}
