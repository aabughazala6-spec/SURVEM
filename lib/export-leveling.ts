/**
 * Leveling export rows — SURVEM-PS-12 P-05 (D-148).
 *
 * The `leveling-runs` tabular kind: one row per station
 * (turning points and intermediates, walk order), CSV/TXT with
 * the full audit columns below, XYZ in the minimal field form
 * `stationCode adjustedElevationM` (leveling stations carry no
 * E/N in the run record, so XYZ carries the adjusted elevation
 * only — declared here, never invented coordinates). Split
 * from `lib/export-tabular.ts` / `lib/export-assess.ts` so
 * neither crosses the 500-line rule; the writers and the
 * assessment import these helpers, so preview and file can
 * never disagree about selection or representability.
 *
 * Byte-identical across languages (D-130): every cell is a raw
 * enum, a user code/name, or a canonical number — no localized
 * text ever enters the file.
 */

import {
  formatExportNumber,
  sanitizeTabularText,
} from "./export-format";
import type { ExportFormat, ExportProblem } from "./export-types";
import { ExportError } from "./export-types";
import type { LevelingRun } from "./leveling-types";

/** Text cell: formula-like values neutralized (PS-07 P-07 m2). */
const txt = sanitizeTabularText;

export const LEVELING_COLUMNS = [
  "runName",
  "runType",
  "runStatus",
  "stationCode",
  "isTurningPoint",
  "unadjustedElevationM",
  "correctionM",
  "adjustedElevationM",
  "heightKind",
  "misclosureM",
  "toleranceM",
  "exceedsTolerance",
  "distributionMethod",
  "totalDistanceM",
  "datasetVersion",
  "crs",
] as const;

/** One CSV/TXT row per station, runs in selection order. */
export function levelingRows(runs: LevelingRun[]): string[][] {
  const rows: string[][] = [];
  for (const run of runs) {
    run.adjustedElevations.forEach((station, i) => {
      const unadjusted = run.unadjustedElevations[i];
      const correction = run.corrections[i];
      // Lengths/codes were proven consistent by the assessment;
      // this guard keeps the writer honest if called around it.
      if (
        unadjusted === undefined ||
        correction === undefined ||
        unadjusted.code !== station.code ||
        correction.code !== station.code ||
        unadjusted.isTurningPoint !== station.isTurningPoint ||
        correction.isTurningPoint !== station.isTurningPoint
      ) {
        throw new ExportError(
          "export-unrepresentable",
          `leveling run "${run.name}" has inconsistent station data`,
        );
      }
      rows.push([
        txt(run.name),
        txt(run.type),
        txt(run.status),
        txt(station.code),
        station.isTurningPoint ? "true" : "false",
        formatExportNumber(unadjusted.elevationM),
        formatExportNumber(correction.correctionM),
        formatExportNumber(station.elevationM),
        txt(run.heightKind),
        formatExportNumber(run.misclosureM),
        formatExportNumber(run.toleranceM),
        run.exceedsTolerance ? "true" : "false",
        txt(run.distributionMethod),
        run.totalDistanceM === null
          ? ""
          : formatExportNumber(run.totalDistanceM),
        formatExportNumber(run.datasetVersion),
        txt(run.crs ?? ""),
      ]);
    });
  }
  return rows;
}

/**
 * XYZ field form: `stationCode adjustedElevationM` per station,
 * no header, no BOM (the points XYZ convention, §5.2 of
 * PS-07). Whitespace-free codes were proven by the assessment.
 */
export function levelingXyzRows(runs: LevelingRun[]): string[] {
  const rows: string[] = [];
  for (const run of runs) {
    for (const station of run.adjustedElevations) {
      rows.push(
        `${station.code} ${formatExportNumber(station.elevationM)}`,
      );
    }
  }
  return rows;
}

/** Every text cell the leveling table would carry (PS-07 m1/m2). */
export function levelingTextCells(runs: LevelingRun[]): string[] {
  const cells: string[] = [];
  for (const run of runs) {
    cells.push(
      run.name,
      run.type,
      run.status,
      run.heightKind,
      run.distributionMethod,
    );
    if (run.crs !== null) cells.push(run.crs);
    for (const station of run.adjustedElevations) {
      cells.push(station.code);
    }
  }
  return cells;
}

function problem(
  message: string,
  offenders: string[],
): ExportProblem | null {
  if (offenders.length === 0) return null;
  return {
    code: "export-unrepresentable",
    message: `${message}: ${offenders.length} record(s), first: ${offenders
      .slice(0, 3)
      .join(", ")}`,
    count: offenders.length,
    examples: offenders.slice(0, 3),
  };
}

/**
 * Representability (PS-07 §5.6/D-75): inconsistent station
 * arrays, non-finite numbers, and — for XYZ — station codes
 * containing whitespace refuse the whole generation by name.
 * P-07 m3 additions: an empty station list, a non-positive-
 * integer `datasetVersion` (NaN included — it would print as
 * a literal `NaN` cell), a blank station code, and an
 * `isTurningPoint` flag that disagrees across the three
 * station arrays are likewise unrepresentable.
 */
export function levelingRepresentabilityProblems(
  runs: LevelingRun[],
  format: ExportFormat,
): ExportProblem[] {
  const inconsistent: string[] = [];
  const xyzSpaceCode: string[] = [];
  for (const run of runs) {
    const lengthsMatch =
      run.adjustedElevations.length >= 2 &&
      run.adjustedElevations.length === run.unadjustedElevations.length &&
      run.adjustedElevations.length === run.corrections.length &&
      run.adjustedElevations.every(
        (station, i) =>
          station.code.trim().length > 0 &&
          station.code === run.unadjustedElevations[i]?.code &&
          station.code === run.corrections[i]?.code &&
          station.isTurningPoint ===
            run.unadjustedElevations[i]?.isTurningPoint &&
          station.isTurningPoint ===
            run.corrections[i]?.isTurningPoint,
      );
    const numbersBad =
      run.adjustedElevations.some(
        (station) => !Number.isFinite(station.elevationM),
      ) ||
      run.unadjustedElevations.some(
        (station) => !Number.isFinite(station.elevationM),
      ) ||
      run.corrections.some(
        (correction) => !Number.isFinite(correction.correctionM),
      ) ||
      !Number.isFinite(run.misclosureM) ||
      !Number.isFinite(run.toleranceM) ||
      !Number.isInteger(run.datasetVersion) ||
      run.datasetVersion < 1 ||
      (run.totalDistanceM !== null && !Number.isFinite(run.totalDistanceM));
    if (!lengthsMatch || numbersBad) inconsistent.push(run.name);
    if (format === "xyz") {
      for (const station of run.adjustedElevations) {
        if (/\s/.test(station.code)) xyzSpaceCode.push(station.code);
      }
    }
  }
  return [
    problem(
      "leveling runs with inconsistent or non-finite station data cannot be exported",
      inconsistent,
    ),
    problem(
      "XYZ cannot carry a station code containing whitespace",
      xyzSpaceCode,
    ),
  ].filter((entry): entry is ExportProblem => entry !== null);
}
