/**
 * Surface map overlay — SURVEM-PS-16 P-06 (D-211).
 *
 * Contours (major/minor) and optional TIN edges over the
 * PS-08 map, as pure scene commands. Declared draw cap:
 * SURFACE_MAP_DRAW_SEGMENT_CAP segments total, contours
 * first in their deterministic order, then unique triangle
 * edges; anything past the cap is counted as hidden and the
 * panel declares it — never silently dropped. World
 * coordinates are the stored surface snapshot's, transformed
 * with the same declared view transform as points (§5.2).
 */
import type {
  MapPanelSize,
  MapViewState,
  ScreenPoint,
  SurfaceLineCommand,
} from "./map-types";
import type { ContourPolyline } from "./surface-contour";
import {
  SURFACE_MAP_DRAW_SEGMENT_CAP,
  type SurfacePoint,
  type SurfaceTriangle,
} from "./surface-types";

export interface SurfaceMapOverlay {
  contours: readonly ContourPolyline[];
  /** TIN edges source; null when triangles are toggled off. */
  triangles: {
    points: readonly SurfacePoint[];
    triangles: readonly SurfaceTriangle[];
  } | null;
}

export interface SurfaceOverlayResult {
  commands: SurfaceLineCommand[];
  segmentsDrawn: number;
  segmentsHidden: number;
}

export function buildSurfaceOverlayCommands(
  overlay: SurfaceMapOverlay,
  view: MapViewState,
  size: MapPanelSize,
): SurfaceOverlayResult {
  const commands: SurfaceLineCommand[] = [];
  let budget = SURFACE_MAP_DRAW_SEGMENT_CAP;
  let hidden = 0;
  const toScreen = (easting: number, northing: number): ScreenPoint => ({
    x: (easting - view.centerEasting) * view.scale + size.width / 2,
    y: size.height / 2 - (northing - view.centerNorthing) * view.scale,
  });

  for (const polyline of overlay.contours) {
    const segments =
      polyline.points.length - 1 + (polyline.closed ? 1 : 0);
    if (segments <= 0) continue;
    if (budget <= 0) {
      hidden += segments;
      continue;
    }
    const drawnSegments = Math.min(segments, budget);
    budget -= drawnSegments;
    hidden += segments - drawnSegments;
    const fullyDrawn = drawnSegments === segments;
    const vertexCount = fullyDrawn
      ? polyline.points.length
      : drawnSegments + 1;
    commands.push({
      type: "surface-line",
      kind: polyline.major ? "contour-major" : "contour",
      closed: polyline.closed && fullyDrawn,
      points: polyline.points
        .slice(0, vertexCount)
        .map((point) => toScreen(point.easting, point.northing)),
    });
  }

  if (overlay.triangles !== null) {
    const { points, triangles } = overlay.triangles;
    const seen = new Set<string>();
    for (const tri of triangles) {
      for (let k = 0; k < 3; k += 1) {
        const a = tri[k];
        const b = tri[(k + 1) % 3];
        const key = a < b ? `${a}:${b}` : `${b}:${a}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (budget <= 0) {
          hidden += 1;
          continue;
        }
        budget -= 1;
        const pa = points[a];
        const pb = points[b];
        commands.push({
          type: "surface-line",
          kind: "triangle",
          closed: false,
          points: [
            toScreen(pa.easting, pa.northing),
            toScreen(pb.easting, pb.northing),
          ],
        });
      }
    }
  }

  return {
    commands,
    segmentsDrawn: SURFACE_MAP_DRAW_SEGMENT_CAP - budget,
    segmentsHidden: hidden,
  };
}
