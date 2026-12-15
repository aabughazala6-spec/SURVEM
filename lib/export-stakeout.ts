/**
 * Stakeout export rows — SURVEM-PS-15 P-05 (D-189).
 *
 * The `stakeout-runs` tabular kind: one row per matched point
 * (stored order — largest deviation first), CSV/TXT only, with
 * the full audit columns below. Unmatched codes are declared
 * in the run summary counts on every row's run context and in
 * the deviation report; the tabular kind carries matched
 * deviations (declared §10.4 — a second row shape for
 * unmatched codes would make the file unparseable as one
 * table). Split from lib/export-tabular.ts /
 * lib/export-assess.ts by the 500-line rule (leveling
 * pattern); writers and assessment import these helpers so
 * preview and file can never disagree.
 *
 * Byte-identical across languages (D-130): every cell is a raw
 * enum, a user code/id, or a canonical number.
 */
import {
  formatExportNumber,
  formatExportTimestamp,
  sanitizeTabularText,
} from "./export-format";
import type { ExportProblem } from "./export-types";
import { validateStakeoutRunShape } from "./stakeout-validate";
import type { StakeoutRun } from "./stakeout-types";

const txt = sanitizeTabularText;

export const STAKEOUT_COLUMNS = [
  "runId",
  "designDatasetId",
  "designDatasetVersion",
  "datasetVersion",
  "crs",
  "code",
  "asBuiltCode",
  "deltaE",
  "deltaN",
  "horizontalM",
  "deltaH",
  "deltaHUnavailableReason",
  "heightKind",
  "verdict",
  "horizontalOnly",
  "toleranceHorizontalM",
  "toleranceVerticalM",
  "runVerdict",
  "designApproved",
  "matchedCount",
  "outsideCount",
  "unmatchedDesignCount",
  "unmatchedAsBuiltCount",
  "createdAt",
] as const;

/** One CSV/TXT row per matched point, runs in selection order
 *  (createdAt, then id — stakeout runs carry no name). */
export function stakeoutRows(runs: StakeoutRun[]): string[][] {
  const rows: string[][] = [];
  for (const run of runs) {
    for (const result of run.results) {
      rows.push([
        txt(run.id),
        txt(run.designDatasetId),
        formatExportNumber(run.designDatasetVersion),
        formatExportNumber(run.datasetVersion),
        txt(run.crs),
        txt(result.code),
        txt(result.asBuiltCode),
        formatExportNumber(result.deltaE),
        formatExportNumber(result.deltaN),
        formatExportNumber(result.horizontalM),
        result.deltaH === null
          ? ""
          : formatExportNumber(result.deltaH),
        txt(result.deltaHUnavailableReason ?? ""),
        txt(result.heightKind ?? ""),
        txt(result.verdict),
        result.horizontalOnly ? "true" : "false",
        formatExportNumber(run.tolerances.horizontalM),
        formatExportNumber(run.tolerances.verticalM),
        txt(run.summary.verdict),
        run.designApproval.status === "approved" ? "true" : "false",
        formatExportNumber(run.summary.matchedCount),
        formatExportNumber(run.summary.outsideCount),
        formatExportNumber(run.summary.unmatchedDesignCount),
        formatExportNumber(run.summary.unmatchedAsBuiltCount),
        formatExportTimestamp(run.createdAt),
      ]);
    }
  }
  return rows;
}

/** Every text cell the stakeout table would carry (m1/m2). */
export function stakeoutTextCells(runs: StakeoutRun[]): string[] {
  const cells: string[] = [];
  for (const run of runs) {
    cells.push(
      run.id,
      run.designDatasetId,
      run.crs,
      run.summary.verdict,
    );
    for (const result of run.results) {
      cells.push(
        result.code,
        result.asBuiltCode,
        result.verdict,
        result.deltaHUnavailableReason ?? "",
        result.heightKind ?? "",
      );
    }
  }
  return cells;
}

/** Representability (D-75): a run whose stored shape is
 *  internally inconsistent refuses the whole generation. */
export function stakeoutRepresentabilityProblems(
  runs: StakeoutRun[],
): ExportProblem[] {
  const bad = runs
    .filter((run) => validateStakeoutRunShape(run).length > 0)
    .map((run) => run.id);
  if (bad.length === 0) return [];
  return [
    {
      code: "export-unrepresentable",
      message:
        `stakeout runs with inconsistent stored results cannot be exported: ` +
        `${bad.length} record(s), first: ${bad.slice(0, 3).join(", ")}`,
      count: bad.length,
      examples: bad.slice(0, 3),
    },
  ];
}
