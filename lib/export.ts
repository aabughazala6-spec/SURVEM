/**
 * Export pure-layer entry point — SURVEM-PS-07 P-02 (§6.3).
 *
 * `serializeExport` dispatches to the family writer for the chosen
 * format. It is NOT `generateExport`: scope, permissions, the
 * consistent snapshot read, the hash, the stored record, and the
 * browser download are the application layer's (P-03/P-04). This
 * layer only assesses and serializes — deterministically (D-73),
 * with named errors for ineligible or unrepresentable exports
 * (D-68/D-75).
 */
import {
  ExportError,
  type ExportContent,
  type ExportParameters,
  type ExportSnapshot,
} from "./export-types";
import { serializeTabularExport } from "./export-tabular";
import { serializeDxfExport } from "./export-dxf";
import { serializeKmlExport } from "./export-kml";
import { serializeLandXmlExport } from "./export-landxml";
import { serializeGeoJsonExport } from "./export-geojson";
import { serializeXlsxExport } from "./export-xlsx";

export { assessExport } from "./export-assess";
export { validateExportParameters } from "./export-shared";

/** Serialize one export file's content from a snapshot + parameters. */
export function serializeExport(
  snapshot: ExportSnapshot,
  parameters: ExportParameters,
): ExportContent {
  switch (parameters.format) {
    case "csv":
    case "txt":
    case "xyz":
      return serializeTabularExport(snapshot, parameters);
    case "dxf":
      return serializeDxfExport(snapshot, parameters);
    case "kml":
      return serializeKmlExport(snapshot, parameters);
    case "landxml":
      return serializeLandXmlExport(snapshot, parameters);
    case "geojson":
      return serializeGeoJsonExport(snapshot, parameters);
    case "xlsx":
      return serializeXlsxExport(snapshot, parameters);
    default:
      throw new ExportError(
        "invalid-export-parameter",
        `unknown export format "${String(parameters.format)}"`,
      );
  }
}
