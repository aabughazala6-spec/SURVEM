/**
 * Volume report builder — SURVEM-PS-17 P-05 (D-224): the
 * seventh PS-13 report type, from a SAVED volume.
 *
 * Pure, deterministic, hashable (D-152/D-162): the stored
 * record renders exactly as stored (D-153 — cut/fill/net
 * are never recomputed), the header binds the base
 * surface's dataset version + CRS (M4 pattern), and every
 * declared limitation rides inside the hashed model as a
 * warning: hull-intersection boundary (D-214), unknown
 * height basis (D-215), unapproved side (D-219), and the
 * in-situ declaration — no swell/shrink factor was
 * applied (D-218). Inputs, roles, boundary areas and
 * marks are summary entries; the results table carries
 * cut/fill/net with the declared sign convention (D-216).
 * `recordCount` is 1 (the volume record itself, declared
 * semantics). Split from lib/report-model.ts by the
 * 500-line rule.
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
import { validateVolumeShape } from "./volume-validate";
import type { VolumeRecord } from "./volume-types";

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

export function buildVolumeReportModel(
  snapshot: ReportSnapshot,
  parameters: ReportParameters,
  volume: VolumeRecord,
): ReportModel {
  const problems = validateVolumeShape(volume);
  if (problems.length > 0) {
    throw new ReportError(
      "report-unrepresentable",
      `volume record is internally inconsistent: ${problems.join("; ")}`,
    );
  }
  // Review m2: the boundary warning must describe the
  // method actually used — a datum-plane volume has no
  // second hull — and a stale volume says so in the
  // hashed model at generation time (regeneration after
  // a version move then hashes differently and the
  // mismatch is declared, never reprinted silently).
  const warnings: string[] = [
    volume.method === "datum-plane"
      ? "volume-datum-boundary"
      : "volume-hull-intersection",
    "volume-in-situ",
  ];
  const stale =
    snapshot.volumeStale ??
    snapshot.datasetVersion !== volume.baseDatasetVersion;
  if (stale) warnings.push("volume-stale");
  if (volume.unknownHeightBasis) {
    warnings.push("volume-height-kind-unknown");
  }
  const unapproved =
    volume.baseApproval.status !== "approved" ||
    (volume.comparisonApproval !== null &&
      volume.comparisonApproval.status !== "approved");
  if (unapproved) warnings.push("volume-unapproved");
  const approval = snapshot.approval ?? UNAPPROVED_APPROVAL_MARK;
  if (approval.status === "unapproved") {
    warnings.push(
      approval.previousVersionApproval
        ? "approval-previous-version"
        : "unapproved",
    );
  }
  const results = volume.results;
  const summary: ReportSummaryEntry[] = [
    { label: "volumeMethod", value: `enum:volumeMethod:${volume.method}` },
    {
      label: "volumePurpose",
      value: `enum:volumePurpose:${volume.purpose}`,
    },
    { label: "baseSurfaceId", value: freeText(volume.baseSurfaceId) },
    {
      label: "baseDatasetVersion",
      value: String(volume.baseDatasetVersion),
    },
    {
      label: "comparisonSurfaceId",
      value:
        volume.comparisonSurfaceId === null
          ? ""
          : freeText(volume.comparisonSurfaceId),
    },
    {
      label: "comparisonDatasetVersion",
      value:
        volume.comparisonDatasetVersion === null
          ? ""
          : String(volume.comparisonDatasetVersion),
    },
    {
      label: "datumLevelM",
      value: volume.datumLevelM === null ? "" : exact(volume.datumLevelM),
    },
    {
      label: "volumeHeightKind",
      value: `enum:heightKind:${volume.heightKind}`,
    },
    {
      label: "unknownHeightBasis",
      value: volume.unknownHeightBasis
        ? "enum:yesNo:yes"
        : "enum:yesNo:no",
    },
    {
      label: "baseApprovalStatus",
      value: `enum:approvalStatus:${volume.baseApproval.status}`,
    },
    {
      label: "comparisonApprovalStatus",
      value:
        volume.comparisonApproval === null
          ? ""
          : `enum:approvalStatus:${volume.comparisonApproval.status}`,
    },
    { label: "cutM3", value: exact(results.cutM3) },
    { label: "fillM3", value: exact(results.fillM3) },
    { label: "netM3", value: exact(results.netM3) },
    {
      label: "intersectionAreaM2",
      value: exact(results.intersectionAreaM2),
    },
    { label: "baseHullAreaM2", value: exact(results.baseHullAreaM2) },
    {
      label: "comparisonHullAreaM2",
      value:
        results.comparisonHullAreaM2 === null
          ? ""
          : exact(results.comparisonHullAreaM2),
    },
    {
      label: "outsideBaseAreaM2",
      value: exact(results.outsideBaseAreaM2),
    },
    {
      label: "outsideComparisonAreaM2",
      value:
        results.outsideComparisonAreaM2 === null
          ? ""
          : exact(results.outsideComparisonAreaM2),
    },
    { label: "fragmentCount", value: String(results.fragmentCount) },
    {
      label: "computedAt",
      value: new Date(volume.createdAt).toISOString(),
    },
    { label: "runCrs", value: freeText(volume.crs) },
  ];
  return {
    reportType: parameters.reportType,
    language: parameters.language,
    orientation: parameters.orientation,
    header: {
      projectName: snapshot.projectName,
      datasetName: snapshot.datasetName,
      datasetType: snapshot.datasetType,
      datasetVersion: volume.baseDatasetVersion,
      crs: volume.crs,
      organizationName: parameters.organizationName ?? null,
      sourceName: volume.id,
      sourceComputedAt: volume.createdAt,
      approval,
    },
    warnings,
    summary,
    sections: [
      section(
        "volumeResults",
        ["quantity", "valueM3"],
        [
          ["enum:volumeQuantity:cut", exact(results.cutM3)],
          ["enum:volumeQuantity:fill", exact(results.fillM3)],
          ["enum:volumeQuantity:net", exact(results.netM3)],
        ],
      ),
      section(
        "volumeAreas",
        ["area", "valueM2"],
        [
          [
            "enum:volumeArea:intersection",
            exact(results.intersectionAreaM2),
          ],
          ["enum:volumeArea:baseHull", exact(results.baseHullAreaM2)],
          [
            "enum:volumeArea:comparisonHull",
            results.comparisonHullAreaM2 === null
              ? ""
              : exact(results.comparisonHullAreaM2),
          ],
          [
            "enum:volumeArea:outsideBase",
            exact(results.outsideBaseAreaM2),
          ],
          [
            "enum:volumeArea:outsideComparison",
            results.outsideComparisonAreaM2 === null
              ? ""
              : exact(results.outsideComparisonAreaM2),
          ],
        ],
      ),
    ],
    recordCount: 1,
    archivedCount: 0,
  };
}
