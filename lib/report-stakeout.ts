/**
 * Stakeout deviation report builder — SURVEM-PS-15 P-05
 * (D-188): the fifth PS-13 report type, from a SAVED run.
 *
 * Pure, deterministic, hashable (D-152/D-162): the stored
 * snapshot renders exactly as stored (D-153 — deviations and
 * verdicts are never recomputed), the header binds the run's
 * as-built version + CRS (M4 pattern) and carries the run's
 * design approval mark (D-184) inside the hashed model, so a
 * reprint after the design is later approved still shows the
 * mark the run was judged under. Tolerances, verdict and
 * counts ride in the summary; every matched row is in the
 * model (hash covers all, D-163 print cap applies at render).
 * Split from lib/report-model.ts by the 500-line rule.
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
import type { StakeoutRun } from "./stakeout-types";
import { validateStakeoutRunShape } from "./stakeout-validate";

/** Metres, 3 dp (D-29), mirroring lib/report-model.ts (kept
 *  local to avoid an import cycle with the dispatch there). */
function formatReportMetres(value: number): string {
  if (!Number.isFinite(value)) {
    throw new ReportError(
      "report-unrepresentable",
      `non-finite value ${String(value)} cannot be reported`,
    );
  }
  const text = value.toFixed(3);
  return text === "-0.000" ? "0.000" : text;
}

/** Enum-token injection guard, mirroring lib/report-model.ts. */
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

export function buildStakeoutReportModel(
  snapshot: ReportSnapshot,
  parameters: ReportParameters,
  run: StakeoutRun,
): ReportModel {
  // P-07 M2: a poisoned stored run (e.g. designApproval
  // null) is a named refusal, never a crash.
  const problems = validateStakeoutRunShape(run);
  if (problems.length > 0) {
    throw new ReportError(
      "report-unrepresentable",
      `stakeout run is internally inconsistent: ${problems.join("; ")}`,
    );
  }
  const warnings: string[] = [];
  const approval = run.designApproval;
  if (approval.status === "unapproved") {
    warnings.push(
      approval.previousVersionApproval
        ? "approval-previous-version"
        : "unapproved",
    );
  }
  if (run.summary.verdict === "outside") {
    warnings.push("exceeds-tolerance");
  }
  if (run.summary.verdict === "no-matches") {
    warnings.push("stakeout-no-matches");
  }
  if (run.summary.horizontalOnlyCount > 0) {
    warnings.push("stakeout-horizontal-only");
  }
  const summary: ReportSummaryEntry[] = [
    {
      label: "stakeoutVerdict",
      value: `enum:stakeoutVerdict:${run.summary.verdict}`,
    },
    { label: "designDatasetId", value: freeText(run.designDatasetId) },
    {
      label: "designDatasetVersion",
      value: String(run.designDatasetVersion),
    },
    { label: "toleranceHorizontalM", value: exact(run.tolerances.horizontalM) },
    { label: "toleranceVerticalM", value: exact(run.tolerances.verticalM) },
    { label: "matchedCount", value: String(run.summary.matchedCount) },
    { label: "withinCount", value: String(run.summary.withinCount) },
    { label: "outsideCount", value: String(run.summary.outsideCount) },
    {
      label: "unmatchedDesignCount",
      value: String(run.summary.unmatchedDesignCount),
    },
    {
      label: "unmatchedAsBuiltCount",
      value: String(run.summary.unmatchedAsBuiltCount),
    },
    {
      label: "archivedDesignCount",
      value: String(run.summary.archivedDesignCount),
    },
    {
      label: "archivedAsBuiltCount",
      value: String(run.summary.archivedAsBuiltCount),
    },
    {
      label: "horizontalOnlyCount",
      value: String(run.summary.horizontalOnlyCount),
    },
    {
      label: "maxHorizontalM",
      value:
        run.summary.maxHorizontalM === null
          ? ""
          : exact(run.summary.maxHorizontalM),
    },
    {
      label: "maxAbsDeltaH",
      value:
        run.summary.maxAbsDeltaH === null
          ? ""
          : exact(run.summary.maxAbsDeltaH),
    },
    { label: "computedAt", value: new Date(run.createdAt).toISOString() },
    { label: "runCrs", value: freeText(run.crs) },
  ];
  const deviationRows = run.results.map((result) => [
    freeText(result.code),
    freeText(result.asBuiltCode),
    formatReportMetres(result.deltaE),
    formatReportMetres(result.deltaN),
    formatReportMetres(result.horizontalM),
    result.deltaH === null ? "" : formatReportMetres(result.deltaH),
    result.deltaHUnavailableReason === null
      ? ""
      : `enum:deltaHUnavailable:${result.deltaHUnavailableReason}`,
    result.heightKind === null
      ? ""
      : `enum:heightKind:${result.heightKind}`,
    `enum:stakeoutPointVerdict:${result.verdict}`,
    result.horizontalOnly
      ? "enum:yesNo:yes"
      : "enum:yesNo:no",
  ]);
  return {
    reportType: parameters.reportType,
    language: parameters.language,
    orientation: parameters.orientation,
    header: {
      projectName: snapshot.projectName,
      datasetName: snapshot.datasetName,
      datasetType: snapshot.datasetType,
      datasetVersion: run.datasetVersion,
      crs: run.crs,
      organizationName: parameters.organizationName ?? null,
      sourceName: run.id,
      sourceComputedAt: run.createdAt,
      approval,
    },
    warnings,
    summary,
    sections: [
      section(
        "stakeoutDeviations",
        [
          "code", "asBuiltCode", "deltaE", "deltaN", "horizontalM",
          "deltaH", "deltaHUnavailable", "heightKind", "verdict",
          "horizontalOnly",
        ],
        deviationRows,
      ),
      section(
        "stakeoutUnmatchedDesign",
        ["code"],
        run.unmatchedDesignCodes.map((code) => [freeText(code)]),
      ),
      section(
        "stakeoutUnmatchedAsBuilt",
        ["code"],
        run.unmatchedAsBuiltCodes.map((code) => [freeText(code)]),
      ),
    ],
    recordCount: run.results.length,
    archivedCount: 0,
  };
}
