/**
 * LandXML export writer — batch5 points interchange.
 *
 * Pure serializer: snapshot + parameters in, LandXML 1.2 content
 * out. Declared scope/limits: CgPoints only (no surfaces,
 * alignments, parcels, observations); projected-metres datasets
 * only, identity CRS (no converted LandXML — the assessment
 * refuses a target CRS, exactly like DXF, so Egypt 1907 identity
 * export stays allowed and D-99 is untouched); coordinate text
 * is LandXML order "northing easting [elevation]" — the reverse
 * of the stored axis order, named here so it is never guessed.
 * Lineage rides in CgPoint attributes (name=code, desc) plus a
 * SURVEM Feature/Property block per point (origin/status/
 * heightKind/sigmas/fix) and the file-level context in the
 * header comments + CoordinateSystem epsgCode. Deterministic:
 * no timestamp, no random id (D-73 pattern).
 */
import type { SurveyPoint } from "./types";
import {
  ExportError,
  type ExportContent,
  type ExportParameters,
  type ExportSnapshot,
} from "./export-types";
import { requireExportable } from "./export-assess";
import { approvalHeaderLine } from "./review-state";
import { formatExportNumber, xmlEscape } from "./export-format";

const LF = "\n";

function property(label: string, value: string): string {
  return `<Property label="${label}" value="${xmlEscape(value)}"/>`;
}

function cgPoint(point: SurveyPoint): string {
  const coords =
    point.elevation === null
      ? `${formatExportNumber(point.northing)} ${formatExportNumber(point.easting)}`
      : `${formatExportNumber(point.northing)} ${formatExportNumber(point.easting)} ${formatExportNumber(point.elevation)}`;
  const desc =
    (point.description ?? "") !== ""
      ? ` desc="${xmlEscape(point.description ?? "")}"`
      : "";
  const props = [
    property("origin", point.origin),
    property("status", point.status),
    property("heightKind", point.heightKind),
    ...(point.accuracy?.sigmaE !== undefined
      ? [property("sigmaE", formatExportNumber(point.accuracy.sigmaE))]
      : []),
    ...(point.accuracy?.sigmaN !== undefined
      ? [property("sigmaN", formatExportNumber(point.accuracy.sigmaN))]
      : []),
    ...(point.accuracy?.sigmaH !== undefined
      ? [property("sigmaH", formatExportNumber(point.accuracy.sigmaH))]
      : []),
    ...((point.accuracy?.fix ?? "") !== ""
      ? [property("fix", point.accuracy?.fix ?? "")]
      : []),
  ].join("");
  return (
    `<CgPoint name="${xmlEscape(point.code)}"${desc}>${coords}` +
    `<Feature code="SURVEM">${props}</Feature></CgPoint>`
  );
}

/** Serialize a LandXML export (points only, projected metres). */
export function serializeLandXmlExport(
  snapshot: ExportSnapshot,
  parameters: ExportParameters,
): ExportContent {
  if (parameters.format !== "landxml") {
    throw new ExportError(
      "invalid-export-combination",
      `LandXML writer cannot write ${parameters.format}`,
    );
  }
  const { assessment, selection } = requireExportable(snapshot, parameters);
  const points = selection.kind === "points" ? selection.points : [];
  const epsg = (snapshot.crs?.id ?? "").replace("EPSG:", "");
  const context =
    `crs: ${snapshot.crs?.id ?? ""}; units: metres; ` +
    `datasetVersion: ${snapshot.datasetVersion}; kind: ${parameters.kind}; ` +
    `recordCount: ${assessment.recordCount}` +
    (snapshot.approval !== undefined
      ? `; ${approvalHeaderLine(snapshot.approval, snapshot.datasetVersion)}`
      : "");
  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2">`,
    `<Units><Metric areaUnit="squareMeter" linearUnit="meter" volumeUnit="cubicMeter" temperatureUnit="celsius" pressureUnit="milliBars"/></Units>`,
    `<CoordinateSystem name="${xmlEscape(snapshot.crs?.name ?? "")}" epsgCode="${xmlEscape(epsg)}"/>`,
    `<Application name="SURVEM" desc="${xmlEscape(context)}"/>`,
    `<CgPoints name="${xmlEscape(snapshot.datasetName)}">`,
    ...points.map(cgPoint),
    `</CgPoints>`,
    `</LandXML>`,
  ];
  return {
    content: `${lines.join(LF)}${LF}`,
    warnings: assessment.warnings,
    recordCount: assessment.recordCount,
    archivedCount: assessment.archivedCount,
  };
}
