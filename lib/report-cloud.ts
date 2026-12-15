/**
 * Point-cloud report builder — SURVEM-PS-20 (D-287).
 *
 * Pure, deterministic, hashable (PS-13 D-152/D-162): the
 * stored cloud record + its derived-product records render
 * exactly as stored, never recomputed. Every declared
 * limitation rides inside the hashed model as a warning:
 * not-a-specialist-replacement (D-269), original + points
 * local only (D-273a/D-279), lowest-in-cell ground limits
 * (D-278), unclassified derivation (D-277) and uncertain
 * height basis (D-281). `recordCount` is the derived-
 * product row count (declared semantics; the cloud itself
 * is the source record).
 *
 * Wired end to end (PS-20 review M9): snapshot reader
 * loads the chosen cloud + its products, ReportPanel
 * picker offers the type. Migration 0012 (owned
 * elsewhere) must still widen the cloud `reports` CHECK
 * to include 'point-cloud' before such a record syncs —
 * until then its outbox intent stays pending.
 */
import type {
  CloudGroundSelection,
  CloudProductRecord,
  PointCloudRecord,
} from "./cloud-types";
import { formatExportNumber } from "./export-format";
import {
  ReportError,
  type ReportModel,
  type ReportParameters,
  type ReportSnapshot,
  type ReportSummaryEntry,
} from "./report-types";
import { UNAPPROVED_APPROVAL_MARK } from "./review-state";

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

function isoTime(epochMs: number): string {
  const date = new Date(epochMs);
  if (!Number.isFinite(date.getTime())) {
    throw new ReportError(
      "report-unrepresentable",
      `non-finite timestamp ${String(epochMs)} cannot be reported`,
    );
  }
  return date.toISOString();
}

export function cloudProductGroundSelection(
  product: CloudProductRecord,
): CloudGroundSelection | null {
  return (
    product.dtmParams?.groundSelection ??
    product.sectionParams?.groundSelection ??
    null
  );
}

export function buildCloudReportModel(
  snapshot: ReportSnapshot,
  parameters: ReportParameters,
  cloud: PointCloudRecord,
  products: readonly CloudProductRecord[],
): ReportModel {
  // Binding + determinism: only this cloud's products, in
  // (createdAt, id) order whatever order they arrived in —
  // same stored records = same model = same hash (D-162).
  const boundProducts = products
    .filter(
      (p) =>
        p.cloudId === cloud.id &&
        p.datasetId === cloud.datasetId &&
        p.projectId === cloud.projectId &&
        p.originalHash === cloud.originalHash,
    )
    .sort(
      (a, b) =>
        a.createdAt - b.createdAt ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
  const warnings: string[] = [
    "cloud-not-specialist",
    "cloud-local-only",
  ];
  if (
    boundProducts.some(
      (p) => cloudProductGroundSelection(p) === "lowest-in-cell",
    )
  ) {
    warnings.push("cloud-lowest-in-cell");
  }
  if (
    cloud.stats.unclassified ||
    boundProducts.some((p) => p.unclassifiedWarning)
  ) {
    warnings.push("cloud-unclassified");
  }
  if (cloud.heightBasisUncertain) {
    warnings.push("cloud-height-uncertain");
  }
  const approval = snapshot.approval ?? UNAPPROVED_APPROVAL_MARK;
  if (approval.status === "unapproved") {
    warnings.push(
      approval.previousVersionApproval
        ? "approval-previous-version"
        : "unapproved",
    );
  } else if (approval.datasetVersion !== cloud.datasetVersion) {
    // Approval covers the current dataset version; the
    // cloud content binds its import-time version — the
    // run-report tension, declared (P-07 minor pattern).
    warnings.push("approval-source-version-differs");
  }
  const decimation = cloud.decimation;
  const summary: ReportSummaryEntry[] = [
    { label: "cloudFile", value: freeText(cloud.originalFileName) },
    { label: "cloudHash", value: freeText(cloud.originalHash) },
    {
      label: "cloudFormat",
      value:
        cloud.formatVersion === null
          ? cloud.format
          : `${cloud.format} ${cloud.formatVersion}`,
    },
    { label: "cloudSource", value: `enum:cloudSource:${cloud.source}` },
    { label: "cloudRawCount", value: String(cloud.stats.rawCount) },
    {
      label: "cloudStoredCount",
      value: String(cloud.stats.storedCount),
    },
    {
      label: "cloudDecimation",
      value:
        `enum:cloudDecimation:${decimation.method}` +
        (decimation.cellSizeM === null
          ? ""
          : ` cell=${exact(decimation.cellSizeM)}`) +
        (decimation.seed === null
          ? ""
          : ` seed=${String(decimation.seed)}`) +
        ` target=${String(decimation.targetCount)}`,
    },
    {
      label: "cloudHeightKind",
      value: `enum:heightKind:${cloud.heightKind}`,
    },
    {
      label: "cloudHeightUncertain",
      value: cloud.heightBasisUncertain
        ? "enum:yesNo:yes"
        : "enum:yesNo:no",
    },
    {
      label: "cloudUnclassified",
      value: cloud.stats.unclassified
        ? "enum:yesNo:yes"
        : "enum:yesNo:no",
    },
    { label: "cloudProductCount", value: String(boundProducts.length) },
    {
      label: "computedAt",
      value: isoTime(cloud.createdAt),
    },
    { label: "runCrs", value: freeText(cloud.crs) },
  ];
  const rows = boundProducts.map((product) => {
    const ground = cloudProductGroundSelection(product);
    return [
      `enum:cloudProduct:${product.kind}`,
      ground === null ? "" : `enum:cloudGround:${ground}`,
      freeText(product.id),
    ];
  });
  return {
    reportType: parameters.reportType,
    language: parameters.language,
    orientation: parameters.orientation,
    header: {
      projectName: snapshot.projectName,
      datasetName: snapshot.datasetName,
      datasetType: snapshot.datasetType,
      datasetVersion: cloud.datasetVersion,
      crs: cloud.crs,
      organizationName: parameters.organizationName ?? null,
      sourceName: cloud.originalFileName,
      sourceComputedAt: cloud.createdAt,
      approval,
    },
    warnings,
    summary,
    sections: [
      {
        title: "cloudProducts",
        columns: ["cloudProduct", "cloudGround", "cloudProductId"],
        rows,
        totalRows: rows.length,
      },
    ],
    recordCount: rows.length,
    archivedCount: 0,
  };
}
