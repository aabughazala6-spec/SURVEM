/**
 * Export content-bound text cells — split out of
 * lib/export-shared.ts in PS-16 P-05 by the 500-line rule.
 * Pure move: exactly which text cells a format would carry,
 * for lone-surrogate and formula-sanitization scans.
 */
import { levelingTextCells } from "./export-leveling";
import { stakeoutTextCells } from "./export-stakeout";
import { surfaceTextCells } from "./export-surface";
import { volumeTextCells } from "./export-volume";
import { taskTextCells } from "./export-tasks";
import type { ExportSelection } from "./export-shared";
import { hasLoneSurrogate, stableStringify } from "./export-format";
import type {
  ExportParameters,
  ExportSnapshot,
} from "./export-types";

/**
 * Every text cell/string the chosen format would actually carry
 * for this selection (P-07 m1/m2): the assessment scans exactly
 * these for lone surrogates (unrepresentable in any format) and,
 * for CSV/TXT, formula-like cells the writer will sanitize.
 * Fields a format omits (free description in DXF, everything but
 * the code in XYZ) are excluded, so an omitted field can never
 * refuse or warn on an export that would not carry it. JSON
 * cells (`affected`/`measured`) are included as whole cells:
 * JSON escaping carries nested strings safely, and a cell
 * starting `{`/`[` is never formula-like.
 */
export function contentBoundTextCells(
  snapshot: ExportSnapshot,
  selection: ExportSelection,
  parameters: ExportParameters,
): string[] {
  const cells: string[] = [];
  const push = (...values: Array<string | undefined | null>): void => {
    for (const value of values) {
      if (value !== undefined && value !== null) cells.push(value);
    }
  };
  switch (selection.kind) {
    case "points": {
      if (
        parameters.format === "dxf" ||
        parameters.format === "landxml" ||
        parameters.format === "geojson" ||
        parameters.format === "xlsx"
      )
        push(snapshot.datasetName);
      for (const point of selection.points) {
        push(point.code);
        if (
          parameters.format === "csv" ||
          parameters.format === "txt" ||
          parameters.format === "kml" ||
          parameters.format === "landxml" ||
          parameters.format === "geojson" ||
          parameters.format === "xlsx"
        ) {
          push(point.description, point.accuracy?.fix);
        }
        if (
          parameters.format === "csv" ||
          parameters.format === "txt" ||
          parameters.format === "xlsx"
        ) {
          push(
            point.heightKind,
            point.origin,
            point.status,
            parameters.targetCrs ?? snapshot.crs?.id,
          );
        }
      }
      return cells;
    }
    case "observations": {
      const keys = new Set<string>();
      for (const observation of selection.observations) {
        push(
          observation.targetCode,
          observation.pointId,
          observation.method,
          observation.instrument,
          observation.status,
          observation.notes,
          observation.sourceRecordId,
          observation.createdBy,
        );
        for (const key of Object.keys(observation.values)) keys.add(key);
      }
      keys.forEach((key) => push(`value.${key}`));
      return cells;
    }
    case "traverse-runs": {
      for (const run of selection.runs) {
        push(run.name, run.type, run.status, run.crs);
        for (const station of run.adjustedCoordinates) {
          push(station.stationCode);
        }
      }
      return cells;
    }
    case "leveling-runs": {
      return levelingTextCells(selection.runs);
    }
    case "stakeout-runs": {
      return stakeoutTextCells(selection.runs);
    }
    case "surface-triangles":
    case "surface-contours": {
      return surfaceTextCells(selection.surfaces);
    }
    case "volume-records": {
      return volumeTextCells(selection.volumes);
    }
    case "tasks": {
      return taskTextCells(selection.tasks);
    }
    case "qa-runs": {
      for (const run of selection.runs) {
        push(run.name, run.crs, run.verdict);
        for (const check of run.checkResults) {
          push(check.checkId, check.status, check.skipReason);
        }
      }
      return cells;
    }
    case "qa-issues": {
      for (const group of selection.groups) {
        for (const issue of group.issues) {
          push(
            group.run.name,
            issue.checkId,
            issue.severity,
            issue.status,
            issue.affected
              .map((record) => record.code)
              .filter((code): code is string => code !== undefined)
              .join(";"),
            stableStringify(issue.affected),
            stableStringify(issue.measured),
            issue.resolutionNote,
            issue.resolvedBy,
          );
        }
      }
      return cells;
    }
  }
}

/**
 * Count of content-bound cells carrying a lone surrogate,
 * without materializing the cell array (P-08 m4: at 50,000
 * KML points the array was ~150,000 strings built only to be
 * scanned and discarded). Counts exactly the cells
 * `contentBoundTextCells` would return.
 */
export function countLoneSurrogateCells(
  snapshot: ExportSnapshot,
  selection: ExportSelection,
  parameters: ExportParameters,
): number {
  if (selection.kind !== "points") {
    return contentBoundTextCells(snapshot, selection, parameters).filter(
      hasLoneSurrogate,
    ).length;
  }
  let count = 0;
  const scan = (value: string | undefined | null): void => {
    if (value !== undefined && value !== null && hasLoneSurrogate(value)) {
      count += 1;
    }
  };
  if (
    parameters.format === "dxf" ||
    parameters.format === "landxml" ||
    parameters.format === "geojson" ||
    parameters.format === "xlsx"
  )
    scan(snapshot.datasetName);
  for (const point of selection.points) {
    scan(point.code);
    if (
      parameters.format === "csv" ||
      parameters.format === "txt" ||
      parameters.format === "kml" ||
      parameters.format === "landxml" ||
      parameters.format === "geojson" ||
      parameters.format === "xlsx"
    ) {
      scan(point.description);
      scan(point.accuracy?.fix);
    }
    if (
      parameters.format === "csv" ||
      parameters.format === "txt" ||
      parameters.format === "xlsx"
    ) {
      scan(point.heightKind);
      scan(point.origin);
      scan(point.status);
      scan(parameters.targetCrs ?? snapshot.crs?.id);
    }
  }
  return count;
}
