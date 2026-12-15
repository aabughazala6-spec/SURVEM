/**
 * Surface map overlay hook — SURVEM-PS-16 P-06 (D-211).
 * Reads the surface slice and shapes the overlay the map
 * scene builder draws; split from MapPanel by the 500-line
 * rule. Null when no surface is selected/previewed or both
 * layers are toggled off.
 */
"use client";

import { useMemo } from "react";
import type { SurfaceMapOverlay } from "../lib/map-surface-overlay";
import { useSurvemStore } from "../lib/store";
import { surfaceContoursForState } from "../lib/surface-store";

export function useSurfaceOverlay(): SurfaceMapOverlay | null {
  const surfaceSelected = useSurvemStore((s) => s.surfaceSelected);
  const surfacePreview = useSurvemStore((s) => s.surfacePreview);
  const surfaceContourIntervalText = useSurvemStore(
    (s) => s.surfaceContourIntervalText,
  );
  const showContours = useSurvemStore((s) => s.surfaceShowContoursOnMap);
  const showTriangles = useSurvemStore((s) => s.surfaceShowTrianglesOnMap);
  return useMemo(() => {
    const source =
      surfaceSelected?.surface ??
      (surfacePreview === null
        ? null
        : {
            points: surfacePreview.computation.points,
            triangles: surfacePreview.computation.triangles,
          });
    if (source === null || (!showContours && !showTriangles)) return null;
    return {
      contours: showContours
        ? surfaceContoursForState({
            surfaceSelected,
            surfacePreview,
            surfaceContourIntervalText,
          }).polylines
        : [],
      triangles: showTriangles ? source : null,
    };
  }, [
    surfaceSelected,
    surfacePreview,
    surfaceContourIntervalText,
    showContours,
    showTriangles,
  ]);
}
