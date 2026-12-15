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
import { approvalHeaderLine } from "./review-state";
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

/**
 * Run-length caches (P-08 m4): consecutive points usually
 * share origin/status/heightKind/sigma/fix, description,
 * and often elevation; the escaped/formatted forms for the
 * previous point are reused when the fields match exactly.
 * No key strings are built. Byte-identical output — same
 * entries, same order, same escaping.
 */
interface PlacemarkCache {
  suffixKey: string;
  suffix: string;
  description: string;
  escapedDescription: string;
  elevation: number | null;
  elevationText: string;
}

function newPlacemarkCache(): PlacemarkCache {
  return {
    suffixKey: "",
    suffix: "",
    description: "\u0000",
    escapedDescription: "",
    elevation: null,
    elevationText: "",
  };
}

function dataSuffix(point: SurveyPoint, cache: PlacemarkCache): string {
  const accuracy = point.accuracy;
  const key =
    `${point.origin}|${point.status}|${point.heightKind}|` +
    `${accuracy?.sigmaE ?? ""}|${accuracy?.sigmaN ?? ""}|` +
    `${accuracy?.sigmaH ?? ""}|${accuracy?.fix ?? ""}`;
  if (key === cache.suffixKey && cache.suffix !== "") return cache.suffix;
  let suffix =
    dataEntry("origin", point.origin) +
    dataEntry("status", point.status) +
    dataEntry("heightKind", point.heightKind);
  if (accuracy?.sigmaE !== undefined) {
    suffix += dataEntry("sigmaE", formatExportNumber(accuracy.sigmaE));
  }
  if (accuracy?.sigmaN !== undefined) {
    suffix += dataEntry("sigmaN", formatExportNumber(accuracy.sigmaN));
  }
  if (accuracy?.sigmaH !== undefined) {
    suffix += dataEntry("sigmaH", formatExportNumber(accuracy.sigmaH));
  }
  if ((accuracy?.fix ?? "") !== "") {
    suffix += dataEntry("fix", accuracy?.fix ?? "");
  }
  cache.suffixKey = key;
  cache.suffix = suffix;
  return suffix;
}

function elevationText(elevation: number, cache: PlacemarkCache): string {
  if (elevation !== cache.elevation) {
    cache.elevation = elevation;
    cache.elevationText = formatExportNumber(elevation);
  }
  return cache.elevationText;
}

function placemark(
  point: SurveyPoint,
  convertedAxes: [string, string] | undefined,
  conversionPrefix: string,
  cache: PlacemarkCache,
): string {
  // String concatenation, not per-point arrays (m4): at
  // 50,000 Placemarks the array joins were measurable GC
  // debt. The emitted bytes are exactly the previous ones.
  let out = `<Placemark>${LF}<name>${xmlEscape(point.code)}</name>`;
  const description = point.description ?? "";
  if (description !== "") {
    if (description !== cache.description) {
      cache.description = description;
      cache.escapedDescription = xmlEscape(description);
    }
    out += `${LF}<description>${cache.escapedDescription}</description>`;
  }
  out += `${LF}<ExtendedData>${conversionPrefix}${dataSuffix(point, cache)}</ExtendedData>`;
  // easting = longitude, northing = latitude on EPSG:4326 (§4.5);
  // KML coordinate order is longitude,latitude[,altitude] —
  // converted coordinates arrive already in that axis order at
  // declared 8-decimal precision (PS-09 §5.3).
  const lon = convertedAxes?.[0] ?? formatExportNumber(point.easting);
  const lat = convertedAxes?.[1] ?? formatExportNumber(point.northing);
  out +=
    point.elevation === null
      ? `${LF}<Point><altitudeMode>clampToGround</altitudeMode><coordinates>${lon},${lat}</coordinates></Point>`
      : `${LF}<Point><altitudeMode>absolute</altitudeMode><coordinates>${lon},${lat},${elevationText(point.elevation, cache)}</coordinates></Point>`;
  return `${out}${LF}</Placemark>`;
}

function folder(
  name: string,
  entries: Array<{ point: SurveyPoint; index: number }>,
  axesByIndex: Array<[string, string] | undefined>,
  conversionPrefix: string,
  cache: PlacemarkCache,
): string {
  let out = `<Folder>${LF}<name>${name}</name>`;
  for (const entry of entries) {
    // Join by input index, never by code (P-08 M2).
    out += `${LF}${placemark(entry.point, axesByIndex[entry.index], conversionPrefix, cache)}`;
  }
  return `${out}${LF}</Folder>`;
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
  const indexed = points.map((point, index) => ({ point, index }));
  const active = indexed.filter((e) => e.point.status === "active");
  const archived = indexed.filter((e) => e.point.status === "archived");
  const conversion = resolveExportConversion(snapshot, parameters);
  const axesByIndex: Array<[string, string] | undefined> = [];
  if (conversion.kind === "converted") {
    for (const entry of convertExportSnapshotPoints(
      snapshot,
      points,
      parameters,
      conversion.context,
    ).converted) {
      axesByIndex[entry.index] = formatConvertedAxes(
        entry.coordinate,
        conversion.context.targetCrs,
      );
    }
  }
  const cache = newPlacemarkCache();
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
      : "") +
    // PS-14 D-171 approval/unapproved header segment.
    (snapshot.approval !== undefined
      ? `; ${approvalHeaderLine(snapshot.approval, snapshot.datasetVersion)}`
      : "");
  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<kml xmlns="http://www.opengis.net/kml/2.2">`,
    "<Document>",
    `<name>${xmlEscape(snapshot.datasetName)}</name>`,
    `<description>${xmlEscape(context)}</description>`,
    folder("Active", active, axesByIndex, conversionPrefix, cache),
  ];
  if (parameters.includeArchived) {
    lines.push(
      folder("Archived", archived, axesByIndex, conversionPrefix, cache),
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
