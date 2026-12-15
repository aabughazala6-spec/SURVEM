/**
 * Surface summary report builder — SURVEM-PS-16 P-05
 * (D-207): the sixth PS-13 report type, from a SAVED surface.
 *
 * Pure, deterministic, hashable (D-152/D-162): the stored
 * snapshot renders exactly as stored (D-153 — triangles and
 * summary are never recomputed), the header binds the
 * surface's dataset version + CRS (M4 pattern), and the
 * convex-hull limitation (D-200: no breaklines/boundary in
 * v1) is a declared warning inside the hashed model, never
 * a silent claim of a true boundary. The contour interval
 * is the per-generation parameter (D-201) recorded with the
 * report; contour levels are derived from the stored
 * snapshot at that interval and listed, so the delivered
 * report proves which interval its contours used. The hashed
 * model carries the FULL snapshot exactly (review minor):
 * used points at exact recorded coordinates (not mm-rounded),
 * every excluded point, every stored triangle (vertex point
 * indices), and every contour polyline's exact vertex
 * geometry — so the content hash binds the whole surface,
 * D-163 print cap applying only at render. `recordCount`
 * is the used-point count (the main table's rows, declared
 * semantics; excluded/triangle/contour counts ride in the
 * summary and their sections). Split from
 * lib/report-model.ts by the 500-line rule.
 */
import { formatExportNumber } from "./export-format";
import {
  ReportError,
  type ReportModel,
  type ReportParameters,
  type ReportSection,
  type ReportSnapshot,
  type ReportSummaryEntry,
} from "./report-types";
import { UNAPPROVED_APPROVAL_MARK } from "./review-state";
import { generateContours } from "./surface-contour";
import type { SurfaceRecord } from "./surface-types";
import { validateSurfaceShape } from "./surface-validate";

function freeText(value: string): string {
  return value.startsWith("enum:") ? `enum\\:${value.slice(5)}` : value;
}

function exact(value: number): string {
  try {
    return formatExportNumber(value);
  } catch {
    throw new ReportError(
      "report-unrepresentable",
      `non-finite value ${String(value)} cannot be reported`,
    );
  }
}

function section(
  title: string,
  columns: string[],
  rows: string[][],
): ReportSection {
  return { title, columns, rows, totalRows: rows.length };
}

export function buildSurfaceReportModel(
  snapshot: ReportSnapshot,
  parameters: ReportParameters,
  surface: SurfaceRecord,
): ReportModel {
  const problems = validateSurfaceShape(surface);
  if (problems.length > 0) {
    throw new ReportError(
      "report-unrepresentable",
      `surface record is internally inconsistent: ${problems.join("; ")}`,
    );
  }
  const interval = parameters.contourIntervalM ?? 1;
  const contours = generateContours(
    surface.points,
    surface.triangles,
    interval,
  );
  if (!contours.ok) {
    throw new ReportError(
      "invalid-report-parameter",
      contours.refusal.message,
    );
  }
  const warnings: string[] = ["surface-convex-hull"];
  if (surface.heightKind === "unknown") {
    warnings.push("surface-height-kind-unknown");
  }
  if (surface.summary.excludedCount > 0) {
    warnings.push("surface-excluded-points");
  }
  if (surface.parameters.maxEdgeLengthM !== null) {
    warnings.push("surface-max-edge-filtered");
  }
  const approval = snapshot.approval ?? UNAPPROVED_APPROVAL_MARK;
  if (approval.status === "unapproved") {
    warnings.push(
      approval.previousVersionApproval
        ? "approval-previous-version"
        : "unapproved",
    );
  }
  const byReason = surface.summary.excludedByReason;
  const summary: ReportSummaryEntry[] = [
    {
      label: "surfaceHeightKind",
      value: `enum:heightKind:${surface.heightKind}`,
    },
    { label: "contourIntervalM", value: exact(interval) },
    {
      label: "contourPolylineCount",
      value: String(contours.polylines.length),
    },
    {
      label: "maxEdgeLengthM",
      value:
        surface.parameters.maxEdgeLengthM === null
          ? ""
          : exact(surface.parameters.maxEdgeLengthM),
    },
    { label: "inputCount", value: String(surface.summary.inputCount) },
    { label: "usedCount", value: String(surface.summary.usedCount) },
    {
      label: "excludedCount",
      value: String(surface.summary.excludedCount),
    },
    { label: "excludedArchived", value: String(byReason.archived) },
    {
      label: "excludedNoElevation",
      value: String(byReason["no-elevation"]),
    },
    {
      label: "excludedHeightKindMismatch",
      value: String(byReason["height-kind-mismatch"]),
    },
    {
      label: "excludedDuplicateLocation",
      value: String(byReason["duplicate-location"]),
    },
    {
      label: "triangleCount",
      value: String(surface.summary.triangleCount),
    },
    {
      label: "removedByMaxEdgeCount",
      value: String(surface.summary.removedByMaxEdgeCount),
    },
    {
      label: "hullPointCount",
      value: String(surface.summary.hullPointCount),
    },
    {
      label: "minElevation",
      value: exact(surface.summary.minElevation),
    },
    {
      label: "maxElevation",
      value: exact(surface.summary.maxElevation),
    },
    { label: "planAreaM2", value: exact(surface.summary.planAreaM2) },
    {
      label: "surfaceAreaM2",
      value: exact(surface.summary.surfaceAreaM2),
    },
    { label: "computedAt", value: new Date(surface.createdAt).toISOString() },
    { label: "runCrs", value: freeText(surface.crs) },
  ];
  const pointRows = surface.points.map((point) => [
    freeText(point.code),
    exact(point.easting),
    exact(point.northing),
    exact(point.elevation),
  ]);
  const triangleRows = surface.triangles.map((tri, index) => [
    String(index),
    String(tri[0]),
    String(tri[1]),
    String(tri[2]),
  ]);
  const contourRows = contours.polylines.map((line) => [
    exact(line.level),
    line.major ? "enum:yesNo:yes" : "enum:yesNo:no",
    line.closed ? "enum:yesNo:yes" : "enum:yesNo:no",
    String(line.points.length),
    line.points
      .map((point) => `${exact(point.easting)},${exact(point.northing)}`)
      .join(" "),
  ]);
  return {
    reportType: parameters.reportType,
    language: parameters.language,
    orientation: parameters.orientation,
    header: {
      projectName: snapshot.projectName,
      datasetName: snapshot.datasetName,
      datasetType: snapshot.datasetType,
      datasetVersion: surface.datasetVersion,
      crs: surface.crs,
      organizationName: parameters.organizationName ?? null,
      sourceName: surface.id,
      sourceComputedAt: surface.createdAt,
      approval,
    },
    warnings,
    summary,
    sections: [
      section(
        "surfacePoints",
        ["code", "easting", "northing", "elevation"],
        pointRows,
      ),
      section(
        "surfaceExcluded",
        ["code", "exclusionReason"],
        surface.excluded.map((entry) => [
          freeText(entry.code),
          `enum:surfaceExclusionReason:${entry.reason}`,
        ]),
      ),
      section(
        "surfaceTriangles",
        ["triangleIndex", "vertexA", "vertexB", "vertexC"],
        triangleRows,
      ),
      section(
        "surfaceContours",
        [
          "contourLevel",
          "majorContour",
          "closedContour",
          "vertexCount",
          "contourVertices",
        ],
        contourRows,
      ),
    ],
    recordCount: surface.points.length,
    archivedCount: byReason.archived,
  };
}
