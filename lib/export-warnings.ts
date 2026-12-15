/**
 * Export warnings — SURVEM-PS-07 P-02 (§5.6), split out of
 * `lib/export-assess.ts` in PS-12 P-05 by the 500-line rule
 * (the assessment crossed it when the leveling kind landed).
 * Pure move: declared context gaps the export proceeds with
 * (empty export, undeclared CRS, identity conversion, DXF/KML
 * omissions, formula sanitization, capped QA issues).
 */
import {
  contentBoundTextCells,
  type ExportSelection,
} from "./export-shared";
import { isFormulaLikeText } from "./export-format";
import { resolveExportConversion } from "./export-convert";
import type {
  ExportParameters,
  ExportSnapshot,
  ExportWarning,
} from "./export-types";

export function exportWarnings(
  snapshot: ExportSnapshot,
  parameters: ExportParameters,
  selection: ExportSelection,
  recordCount: number,
): ExportWarning[] {
  const warnings: ExportWarning[] = [];
  if (recordCount === 0) {
    warnings.push({
      code: "empty-export",
      message: `no ${parameters.kind} records to export; the file will be valid and empty`,
      count: 0,
    });
  }
  const tabular =
    parameters.format === "csv" ||
    parameters.format === "txt" ||
    parameters.format === "xyz" ||
    parameters.format === "xlsx";
  if (tabular && snapshot.crs === null && parameters.targetCrs === undefined) {
    warnings.push({
      code: "undeclared-crs",
      message:
        "dataset CRS is undeclared; the file carries an empty crs context",
    });
  }
  const conversion = resolveExportConversion(snapshot, parameters);
  if (conversion.kind === "identity") {
    warnings.push({
      code: "conversion-identity",
      message:
        `target CRS ${conversion.crs} is the dataset CRS — same system, ` +
        `no conversion and no parameters applied; the file carries ` +
        `stored coordinates` +
        (conversion.crs === "EPSG:22992"
          ? "; identity is not a converted export, so the Egypt 1907 ground-truth block (D-99) does not apply"
          : ""),
    });
  }
  if (parameters.format === "dxf" && selection.kind === "points") {
    const missing = selection.points.filter(
      (p) => p.elevation === null,
    ).length;
    if (missing > 0) {
      warnings.push({
        code: "dxf-missing-elevation",
        message: `${missing} point(s) have no elevation; DXF writes Z=0 with an explicit elevation-missing flag in XDATA`,
        count: missing,
      });
    }
    const described = selection.points.filter(
      (p) => (p.description ?? "") !== "",
    ).length;
    if (described > 0) {
      warnings.push({
        code: "dxf-description-omitted",
        message: `free descriptions are not carried in DXF (${described} point(s) have one); export tabular for full descriptions`,
        count: described,
      });
    }
  }
  if (
    (parameters.format === "kml" || parameters.format === "geojson") &&
    selection.kind === "points"
  ) {
    const nonOrthometric = selection.points.filter(
      (p) => p.elevation !== null && p.heightKind !== "orthometric",
    ).length;
    if (nonOrthometric > 0) {
      const name = parameters.format === "kml" ? "KML" : "GeoJSON";
      warnings.push({
        code:
          parameters.format === "kml"
            ? "kml-height-kind"
            : "geojson-height-kind",
        message: `${nonOrthometric} elevated point(s) are not orthometric; ${name} altitude is written as recorded with heightKind declared, no geoid conversion`,
        count: nonOrthometric,
      });
    }
  }
  if (parameters.format === "csv" || parameters.format === "txt") {
    const formulaCells = contentBoundTextCells(
      snapshot,
      selection,
      parameters,
    ).filter(isFormulaLikeText).length;
    if (formulaCells > 0) {
      warnings.push({
        code: "tabular-formula-sanitized",
        message: `${formulaCells} text cell(s) look like spreadsheet formulas and will be neutralized with a leading apostrophe; those cells will not round-trip byte-exact on re-import`,
        count: formulaCells,
      });
    }
  }
  if (selection.kind === "qa-issues") {
    let cappedTotal = 0;
    let cappedStored = 0;
    for (const group of selection.groups) {
      const total =
        group.run.issueCounts.error +
        group.run.issueCounts.warning +
        group.run.issueCounts.info;
      if (total > group.issues.length) {
        cappedTotal += total;
        cappedStored += group.issues.length;
      }
    }
    if (cappedTotal > cappedStored) {
      warnings.push({
        code: "qa-issues-capped",
        message: `stored issues are capped per check (D-52): exporting ${cappedStored} stored issue(s) of ${cappedTotal} total; exact totals are in the qa-runs export`,
        count: cappedTotal - cappedStored,
      });
    }
  }
  return warnings;
}

