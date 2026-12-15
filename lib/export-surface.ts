/**
 * Surface export rows + contour DXF data — SURVEM-PS-16 P-05
 * (D-207).
 *
 * Two kinds on the PS-07 rails: `surface-triangles` tabular
 * (CSV/TXT, one row per stored triangle with vertex codes and
 * coordinates as recorded) and `surface-contours` DXF
 * (LWPOLYLINE per contour polyline on declared layers
 * SURVEM_CONTOURS / SURVEM_CONTOURS_MAJOR, elevation in group
 * 38, XDATA lineage). Contours compute from the stored
 * snapshot at the recorded interval (D-201) — deterministic
 * bytes (D-73), byte-identical across languages (D-130):
 * every cell is a raw enum, a user code/id, or a canonical
 * number. Split from lib/export-tabular.ts / export-dxf.ts
 * by the 500-line rule (stakeout pattern).
 */
import {
  formatExportNumber,
  formatExportTimestamp,
  sanitizeTabularText,
} from "./export-format";
import type { ExportProblem } from "./export-types";
import {
  generateContours,
  type ContourPolyline,
} from "./surface-contour";
import type { SurfaceRecord } from "./surface-types";
import { validateSurfaceShape } from "./surface-validate";

const txt = sanitizeTabularText;

export const SURFACE_TRIANGLE_COLUMNS = [
  "surfaceId",
  "datasetVersion",
  "crs",
  "heightKind",
  "triangleIndex",
  "codeA",
  "eastingA",
  "northingA",
  "elevationA",
  "codeB",
  "eastingB",
  "northingB",
  "elevationB",
  "codeC",
  "eastingC",
  "northingC",
  "elevationC",
  "maxEdgeLengthM",
  "usedCount",
  "excludedCount",
  "createdAt",
] as const;

/** One CSV/TXT row per stored triangle, surfaces in selection
 *  order (createdAt, then id — surfaces carry no name). */
export function surfaceTriangleRows(
  surfaces: SurfaceRecord[],
): string[][] {
  const rows: string[][] = [];
  for (const surface of surfaces) {
    surface.triangles.forEach((tri, triangleIndex) => {
      const vertex = (index: number): string[] => {
        const point = surface.points[index];
        return [
          txt(point.code),
          formatExportNumber(point.easting),
          formatExportNumber(point.northing),
          formatExportNumber(point.elevation),
        ];
      };
      rows.push([
        txt(surface.id),
        formatExportNumber(surface.datasetVersion),
        txt(surface.crs),
        txt(surface.heightKind),
        formatExportNumber(triangleIndex),
        ...vertex(tri[0]),
        ...vertex(tri[1]),
        ...vertex(tri[2]),
        surface.parameters.maxEdgeLengthM === null
          ? ""
          : formatExportNumber(surface.parameters.maxEdgeLengthM),
        formatExportNumber(surface.summary.usedCount),
        formatExportNumber(surface.summary.excludedCount),
        formatExportTimestamp(surface.createdAt),
      ]);
    });
  }
  return rows;
}

/** Every text cell the surface tables/DXF would carry. */
export function surfaceTextCells(surfaces: SurfaceRecord[]): string[] {
  const cells: string[] = [];
  for (const surface of surfaces) {
    cells.push(surface.id, surface.crs, surface.heightKind);
    for (const point of surface.points) cells.push(point.code);
  }
  return cells;
}

/** Representability (D-75): a surface whose stored shape is
 *  internally inconsistent refuses the whole generation; a
 *  contour interval that cannot draw refuses by name too. */
export function surfaceRepresentabilityProblems(
  surfaces: SurfaceRecord[],
  contourIntervalM: number | undefined,
  kind: "surface-triangles" | "surface-contours",
): ExportProblem[] {
  const bad = surfaces
    .filter((surface) => validateSurfaceShape(surface).length > 0)
    .map((surface) => surface.id);
  if (bad.length > 0) {
    return [
      {
        code: "export-unrepresentable",
        message:
          `surfaces with inconsistent stored snapshots cannot be exported: ` +
          `${bad.length} record(s), first: ${bad.slice(0, 3).join(", ")}`,
        count: bad.length,
        examples: bad.slice(0, 3),
      },
    ];
  }
  if (kind === "surface-contours") {
    for (const surface of surfaces) {
      const contours = generateContours(
        surface.points,
        surface.triangles,
        contourIntervalM ?? 1,
      );
      if (!contours.ok) {
        return [
          {
            code: "invalid-export-parameter",
            message: contours.refusal.message,
          },
        ];
      }
    }
  }
  return [];
}

export interface SurfaceContourExport {
  surface: SurfaceRecord;
  polylines: ContourPolyline[];
}

/** Contour polylines per surface at the recorded interval.
 *  Callers run representability first; a refusal here is a
 *  programming error surfaced as an empty list is NOT an
 *  option — this throws the named message instead. */
export function surfaceContourExports(
  surfaces: SurfaceRecord[],
  contourIntervalM: number | undefined,
): SurfaceContourExport[] {
  return surfaces.map((surface) => {
    const contours = generateContours(
      surface.points,
      surface.triangles,
      contourIntervalM ?? 1,
    );
    if (!contours.ok) throw new Error(contours.refusal.message);
    return { surface, polylines: contours.polylines };
  });
}

export function surfaceContourCount(
  surfaces: SurfaceRecord[],
  contourIntervalM: number | undefined,
): number {
  return surfaceContourExports(surfaces, contourIntervalM).reduce(
    (sum, entry) => sum + entry.polylines.length,
    0,
  );
}

/** Declared DXF contour layers (D-207). */
export const SURFACE_CONTOUR_LAYERS = [
  { name: "SURVEM_CONTOURS", color: 3 },
  { name: "SURVEM_CONTOURS_MAJOR", color: 1 },
] as const;
