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

import { MAP_UNITS_KEYS } from "../lib/i18n/enum-keys";
import { useT } from "../lib/i18n/provider";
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
  const { t } = useT();
  const { context, assessment, counts, showArchived, showLabels } = props;
  return (
    <>
      <p className="mt-2 text-sm text-neutral-300">
        {t("map.contextLine", {
          crs: context.crs ?? t("qa.notDeclared"),
          units: t(MAP_UNITS_KEYS[context.units]),
          version: context.datasetVersion,
          displayedActive: counts?.displayedActive ?? 0,
          inFrameActive: counts?.inFrameActive ?? 0,
          outsideActive:
            (counts?.displayedActive ?? 0) - (counts?.inFrameActive ?? 0),
          archived: showArchived
            ? t("map.contextArchived", {
                displayedArchived: counts?.displayedArchived ?? 0,
                inFrameArchived: counts?.inFrameArchived ?? 0,
                outsideArchived:
                  (counts?.displayedArchived ?? 0) -
                  (counts?.inFrameArchived ?? 0),
              })
            : t("map.contextArchivedHidden", {
                count: context.counts.archivedLoaded,
              }),
          undrawable:
            context.counts.undrawable > 0
              ? t("map.contextUndrawable", {
                  count: context.counts.undrawable,
                  codes: context.counts.undrawableCodes.join(", "),
                })
              : "",
          labels:
            counts !== null && counts.labelsHidden > 0
              ? t("map.contextLabelsHidden", {
                  count: counts.labelsHidden,
                  suffix: showLabels
                    ? ""
                    : t("map.contextLabelsOffSuffix"),
                })
              : "",
          overCap: context.overDeclaredCap ? t("map.contextOverCap") : "",
        })}
      </p>
      {counts !== null &&
        (counts.surfaceSegmentsHidden ?? 0) > 0 && (
          <p className="mt-1 text-sm text-amber-300">
            {t("surface.mapDrawCap", {
              drawn: counts.surfaceSegmentsDrawn ?? 0,
              hidden: counts.surfaceSegmentsHidden ?? 0,
            })}
          </p>
        )}
      {assessment.geographicDistortion && (
        <p className="mt-1 text-sm text-amber-300">
          {t("map.geographicNote")}
          {assessment.counts.outOfRangeGeographic > 0 &&
            t("map.outOfRangeSuffix", {
              count: assessment.counts.outOfRangeGeographic,
            })}
        </p>
      )}
      {!assessment.crsDeclared && (
        <p className="mt-1 text-sm text-amber-300">
          {t("map.noCrsNote")}
        </p>
      )}
      {assessment.extremeCoordinates && (
        <p className="mt-1 text-sm text-amber-300">
          {t("map.extremeNote")}
        </p>
      )}
      {assessment.kind === "empty" && (
        <p className="mt-1 text-sm text-neutral-400">
          {t("map.empty")}
        </p>
      )}
      {assessment.kind === "all-archived-hidden" && (
        <p className="mt-1 text-sm text-neutral-400">
          {t("map.allArchivedHidden", {
            count: assessment.counts.archivedLoaded,
          })}
        </p>
      )}
      {assessment.kind === "archived-drawable-hidden" && (
        <p className="mt-1 text-sm text-neutral-400">
          {t("map.archivedDrawableHidden", {
            count: assessment.counts.archivedDrawable,
          })}
        </p>
      )}
      {assessment.kind === "none-drawable" && (
        <p className="mt-1 text-sm text-neutral-400">
          {t("map.noneDrawable")}
          {assessment.counts.archivedLoaded > 0 &&
            !showArchived &&
            t("map.noneDrawableArchivedSuffix")}
        </p>
      )}
    </>
  );
}
