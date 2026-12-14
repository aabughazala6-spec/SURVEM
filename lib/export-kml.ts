/**
 * KML export writer — SURVEM-PS-07 P-02 (§5.4, D-65–D-68, D-73,
 * D-75).
 *
 * Pure serializer: snapshot + parameters in, KML 2.2 (OGC) content
 * out. No Dexie, no scope/role checks (§6.3). WGS84 geographic
 * content only: a geographic dataset as stored (D-68), or a
 * projected dataset explicitly converted to EPSG:4326
 * (SURVEM-PS-09 D-95 amends D-68 in exactly this part; Egypt
 * 1907 conversion stays blocked, D-99) — projected coordinates
 * are never written as degrees.
 * One Placemark per point, `Active` folder plus `Archived` when
 * archived records are included (D-67), ExtendedData lineage, and
 * altitude exactly as recorded with its heightKind declared — no
 * geoid conversion (§4.5).
 */
import type { SurveyPoint } from "./types";
import {
  ExportError,
  type ExportContent,
  type ExportParameters,
  type ExportSnapshot,
} from "./export-types";
import { requireExportable } from "./export-assess";
import {
  conversionHeaderLine,
  convertExportSnapshotPoints,
  formatConvertedAxes,
  resolveExportConversion,
} from "./export-convert";
import type { ExportConversionContext } from "./export-types";
import {
  formatExportNumber,
  xmlEscape,
} from "./export-format";

const LF = "\n";

function dataEntry(name: string, value: string): string {
  return `<Data name="${name}"><value>${xmlEscape(value)}</value></Data>`;
}

/** Constant conversion ExtendedData prefix, built once per file. */
function conversionDataPrefix(
  conversion: ExportConversionContext,
): string {
  return [
    dataEntry("sourceCrs", conversion.sourceCrs),
    dataEntry("targetCrs", conversion.targetCrs),
    dataEntry("parameterSetVersion", conversion.parameterSetVersion),
    dataEntry("validationStatus", conversion.validationStatus),
  ].join("");
}

function placemark(
  point: SurveyPoint,
  convertedAxes?: [string, string],
  conversionPrefix = "",
): string {
  const lines: string[] = ["<Placemark>"];
  lines.push(`<name>${xmlEscape(point.code)}</name>`);
  if ((point.description ?? "") !== "") {
    lines.push(`<description>${xmlEscape(point.description ?? "")}</description>`);
  }
  const data: string[] = conversionPrefix === "" ? [] : [conversionPrefix];
  data.push(
    dataEntry("origin", point.origin),
    dataEntry("status", point.status),
    dataEntry("heightKind", point.heightKind),
  );
  const accuracy = point.accuracy;
  if (accuracy?.sigmaE !== undefined) {
    data.push(dataEntry("sigmaE", formatExportNumber(accuracy.sigmaE)));
  }
  if (accuracy?.sigmaN !== undefined) {
    data.push(dataEntry("sigmaN", formatExportNumber(accuracy.sigmaN)));
  }
  if (accuracy?.sigmaH !== undefined) {
    data.push(dataEntry("sigmaH", formatExportNumber(accuracy.sigmaH)));
  }
  if ((accuracy?.fix ?? "") !== "") {
    data.push(dataEntry("fix", accuracy?.fix ?? ""));
  }
  lines.push(`<ExtendedData>${data.join("")}</ExtendedData>`);
  // easting = longitude, northing = latitude on EPSG:4326 (§4.5);
  // KML coordinate order is longitude,latitude[,altitude] —
  // converted coordinates arrive already in that axis order at
  // declared 8-decimal precision (PS-09 §5.3).
  const lon = convertedAxes?.[0] ?? formatExportNumber(point.easting);
  const lat = convertedAxes?.[1] ?? formatExportNumber(point.northing);
  if (point.elevation === null) {
    lines.push(
      `<Point><altitudeMode>clampToGround</altitudeMode><coordinates>${lon},${lat}</coordinates></Point>`,
    );
  } else {
    lines.push(
      `<Point><altitudeMode>absolute</altitudeMode><coordinates>${lon},${lat},${formatExportNumber(point.elevation)}</coordinates></Point>`,
    );
  }
  lines.push("</Placemark>");
  return lines.join(LF);
}

function folder(
  name: string,
  points: SurveyPoint[],
  axesByCode: Map<string, [string, string]> | null,
  conversionPrefix = "",
): string {
  return [
    "<Folder>",
    `<name>${name}</name>`,
    ...points.map((point) =>
      placemark(point, axesByCode?.get(point.code), conversionPrefix),
    ),
    "</Folder>",
  ].join(LF);
}

/**
 * Serialize a KML export (points only, EPSG:4326 only). Throws the
 * first assessment problem as a named `ExportError`.
 */
export function serializeKmlExport(
  snapshot: ExportSnapshot,
  parameters: ExportParameters,
): ExportContent {
  if (parameters.format !== "kml") {
    throw new ExportError(
      "invalid-export-combination",
      `KML writer cannot write ${parameters.format}`,
    );
  }
  const { assessment, selection } = requireExportable(snapshot, parameters);
  const points = selection.kind === "points" ? selection.points : [];
  const active = points.filter((p) => p.status === "active");
  const archived = points.filter((p) => p.status === "archived");
  const conversion = resolveExportConversion(snapshot, parameters);
  const axesByCode =
    conversion.kind === "converted"
      ? new Map(
          convertExportSnapshotPoints(
            snapshot,
            points,
            parameters,
            conversion.context,
          ).converted.map(
            (entry) => [
              entry.point.code,
              formatConvertedAxes(
                entry.coordinate,
                conversion.context.targetCrs,
              ),
            ],
          ),
        )
      : null;
  const conversionPrefix =
    conversion.kind === "converted"
      ? conversionDataPrefix(conversion.context)
      : "";
  const context =
    `crs: ${parameters.targetCrs ?? snapshot.crs?.id ?? ""}; units: degrees (elevation metres); ` +
    `datasetVersion: ${snapshot.datasetVersion}; kind: ${parameters.kind}; ` +
    `recordCount: ${assessment.recordCount}` +
    (conversion.kind === "converted"
      ? `; ${conversionHeaderLine(conversion.context)}`
      : "");
  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<kml xmlns="http://www.opengis.net/kml/2.2">`,
    "<Document>",
    `<name>${xmlEscape(snapshot.datasetName)}</name>`,
    `<description>${xmlEscape(context)}</description>`,
    folder("Active", active, axesByCode, conversionPrefix),
  ];
  if (parameters.includeArchived) {
    lines.push(
      folder("Archived", archived, axesByCode, conversionPrefix),
    );
  }
  lines.push("</Document>", "</kml>");
  return {
    content: `${lines.join(LF)}${LF}`,
    warnings: assessment.warnings,
    recordCount: assessment.recordCount,
    archivedCount: assessment.archivedCount,
  };
}
