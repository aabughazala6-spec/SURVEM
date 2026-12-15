/**
 * Point-cloud export — SURVEM-PS-20 (D-287), PS-20 review M8.
 *
 * Pure generation carries a provenance header binding the
 * dataset id + version at export, the cloud's bound dataset
 * version, cloud id, original SHA-256, CRS, height kind and
 * the decimation / section parameters that produced the
 * rows (FR-06). No LAS is written in v1 (D-287).
 *
 * `generateCloudExport` is the ONLY download path: PS-07
 * gate (`exportDataset`, admin/engineer — Field view-only,
 * D-286) + archived freeze (D-286), writing ExportRecord +
 * audit + outbox in one transaction BEFORE bytes return
 * (D-71/D-77 pattern). The kinds are already in
 * EXPORT_KINDS (record valid app-side); migration 0012
 * (owned elsewhere) must widen the cloud `exports` CHECK
 * before such a record syncs — until then its outbox
 * intent stays pending, never silently dropped.
 * `parameters.runId` = source record id (cloud/product).
 */
import { exportCloudXyz, exportSectionCsv } from "./cloud-derive";
import {
  cloudRefusal,
  type CloudPointArrays,
  type CloudProductRecord,
  type CloudResult,
  type PointCloudRecord,
} from "./cloud-types";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import { requireMembershipInTransaction } from "./dataset-write";
import { encodeAndHash } from "./export-binding";
import { normalizeExportParameters } from "./export-shared";
import type { ExportKind, ExportParameters, ExportRecord } from "./export-types";
import { resolveActingUserId } from "./permissions";
import { readApprovalMark } from "./review-records";
import { approvalHeaderLine } from "./review-state";
import type { ApprovalMark } from "./review-types";
import { withStorageErrors } from "./storage-errors";
import { writeSyncHook } from "./sync-hooks";
import { now } from "./time";
import type { ValidationResult } from "./validation";

export interface CloudExportFile {
  kind: Extract<ExportKind, "cloud-xyz" | "cloud-section">;
  fileName: string;
  content: string;
  recordCount: number;
}

/** Export-time context bound into the provenance header. */
export interface CloudExportContext {
  /** Dataset version at export; defaults to the cloud's
   *  bound (import-time) version for pure callers. */
  datasetVersion?: number;
  /** Approval mark at export (PS-14 D-171 pattern). */
  approval?: ApprovalMark;
}

/** Header-injection defence: free text (file name, CRS…)
 *  can never break out of its `#` line (P-07 minor pattern). */
function headerText(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ");
}

function provenanceLines(
  cloud: PointCloudRecord,
  context: CloudExportContext,
): string[] {
  const d = cloud.decimation;
  const datasetVersion = context.datasetVersion ?? cloud.datasetVersion;
  return [
    "# SURVEM point-cloud export (PS-20, D-287)",
    `# dataset-id: ${headerText(cloud.datasetId)}`,
    `# dataset-version: ${String(datasetVersion)}`,
    `# cloud-dataset-version: ${String(cloud.datasetVersion)}`,
    `# cloud-id: ${headerText(cloud.id)}`,
    `# original-file: ${headerText(cloud.originalFileName)}`,
    `# original-sha256: ${headerText(cloud.originalHash)}`,
    `# format: ${cloud.format}${cloud.formatVersion === null ? "" : ` ${headerText(cloud.formatVersion)}`}`,
    `# source: ${cloud.source}`,
    `# crs: ${headerText(cloud.crs)}`,
    `# height-kind: ${cloud.heightKind}` +
      (cloud.heightBasisUncertain ? " (basis uncertain, D-281)" : ""),
    `# decimation: ${d.method}` +
      (d.cellSizeM === null ? "" : ` cell=${String(d.cellSizeM)}`) +
      (d.seed === null ? "" : ` seed=${String(d.seed)}`) +
      ` target=${String(d.targetCount)}`,
    `# raw-points: ${String(cloud.stats.rawCount)}` +
      ` stored-points: ${String(cloud.stats.storedCount)}`,
    ...(context.approval === undefined
      ? []
      : [`# SURVEM ${approvalHeaderLine(context.approval, datasetVersion)}`]),
    "# original file and points are local to the importing" +
      " device (D-273a/D-279)",
  ];
}

function safeBase(name: string): string {
  const base = name
    .replace(/\.[^.]*$/, "")
    .replace(/[^\w-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base.length > 0 ? base : "point-cloud";
}

/** Decimated XYZ of the stored points, with provenance. */
export function generateCloudXyzExport(
  cloud: PointCloudRecord,
  points: CloudPointArrays,
  context: CloudExportContext = {},
): CloudExportFile {
  const body = exportCloudXyz(points, {
    headerComment: provenanceLines(cloud, context).join("\n"),
  });
  return {
    kind: "cloud-xyz",
    fileName: `${safeBase(cloud.originalFileName)}-decimated.xyz`,
    content: body,
    recordCount: points.count,
  };
}

/** Cross-section CSV of a saved section product. */
export function generateCloudSectionExport(
  cloud: PointCloudRecord,
  product: CloudProductRecord,
  context: CloudExportContext = {},
): CloudResult<CloudExportFile> {
  if (product.kind !== "cross-section" || product.sectionResult === null) {
    return cloudRefusal(
      "cloud-input-invalid",
      "section export needs a saved cross-section product",
    );
  }
  // Provenance binding (FR-06): a product of another cloud,
  // dataset, or original file must never export under this
  // cloud's header.
  if (
    product.cloudId !== cloud.id ||
    product.datasetId !== cloud.datasetId ||
    product.projectId !== cloud.projectId ||
    product.originalHash !== cloud.originalHash
  ) {
    return cloudRefusal(
      "cloud-input-invalid",
      "section product is not bound to this point cloud (cloud id / dataset / original hash mismatch)",
    );
  }
  const ground =
    product.sectionParams?.groundSelection ?? "all-points";
  const params = product.sectionParams;
  const header = [
    ...provenanceLines(cloud, context),
    `# product-id: ${headerText(product.id)}`,
    `# product-dataset-version: ${String(product.datasetVersion)}`,
    ...(params === null
      ? []
      : [
          `# section-line: ${params.line
            .map(([e, n]) => `${String(e)},${String(n)}`)
            .join(" ")}`,
          `# section-strip-width-m: ${String(params.stripWidthM)}`,
          `# ground-cell-size-m: ${
            params.groundCellSizeM === null
              ? "none"
              : String(params.groundCellSizeM)
          }`,
        ]),
    `# ground-selection: ${ground}` +
      (ground === "lowest-in-cell"
        ? " (simple filter, declared limits D-278)"
        : ""),
    ...(product.unclassifiedWarning
      ? ["# unclassified/all-points warning (D-277)"]
      : []),
  ];
  return {
    ok: true,
    value: {
      kind: "cloud-section",
      fileName: `${safeBase(cloud.originalFileName)}-section.csv`,
      content: `${header.join("\n")}\n${exportSectionCsv(product.sectionResult)}`,
      recordCount: product.sectionResult.points.length,
    },
  };
}

// ---------------------------------------------------------------------------
// Gated generation (M8): role + archived freeze + record/audit
// ---------------------------------------------------------------------------

export type CloudExportRequest =
  | { kind: "cloud-xyz"; cloudId: string }
  | { kind: "cloud-section"; cloudId: string; productId: string };

export interface GeneratedCloudExport {
  record: ExportRecord;
  file: CloudExportFile;
  /** Exact UTF-8 bytes to download; record hash/size match. */
  bytes: Uint8Array;
}

function pointsProblem(
  cloud: PointCloudRecord,
  points: CloudPointArrays,
): string | null {
  if (
    points.count !== cloud.stats.storedCount ||
    points.easting.length !== points.count ||
    points.northing.length !== points.count ||
    points.elevation.length !== points.count ||
    points.classification.length !== points.count ||
    points.intensity.length !== points.count
  ) {
    return "stored cloud points do not match the cloud record (count/array length) — re-import the original file on this device";
  }
  for (let i = 0; i < points.count; i += 1) {
    if (
      !Number.isFinite(points.easting[i]) ||
      !Number.isFinite(points.northing[i]) ||
      !Number.isFinite(points.elevation[i])
    ) {
      return `stored cloud point ${i} has a non-finite coordinate and cannot be exported`;
    }
  }
  return null;
}

async function generateCloudExportImpl(
  projectId: string,
  datasetId: string,
  request: CloudExportRequest,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<GeneratedCloudExport>> {
  const actor = resolveActingUserId(actingUserId);
  // PS-07 gate: export is data leaving the system
  // (admin/engineer); a non-member gets not-found (AC-07).
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "exportDataset",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const dataset = scope.value;
  if (dataset.type !== "point-cloud") {
    return {
      ok: false,
      errors: [
        `dataset ${datasetId} is a ${dataset.type} dataset — point clouds live in a point-cloud dataset (D-270)`,
      ],
    };
  }
  const project = await dbInstance.projects.get(projectId);
  if (project?.status === "archived" || dataset.status === "archived") {
    return {
      ok: false,
      errors: [
        "cloud-archived: the project or dataset is archived — unarchive it before exporting a point cloud (D-286 freeze; viewing stays allowed)",
      ],
    };
  }
  const cloud = await dbInstance.pointClouds.get(request.cloudId);
  if (
    cloud === undefined ||
    cloud.projectId !== projectId ||
    cloud.datasetId !== datasetId
  ) {
    return {
      ok: false,
      errors: [
        `point cloud ${request.cloudId} not found in dataset ${datasetId}`,
      ],
    };
  }
  const approval = await readApprovalMark(
    dbInstance,
    datasetId,
    dataset.version,
  );
  const context: CloudExportContext = {
    datasetVersion: dataset.version,
    approval,
  };
  let file: CloudExportFile;
  let product: CloudProductRecord | null = null;
  if (request.kind === "cloud-xyz") {
    const stored = await dbInstance.cloudPoints.get(cloud.id);
    if (stored === undefined || stored.datasetId !== datasetId) {
      return {
        ok: false,
        errors: [
          "cloud-points-not-local: this cloud's decimated points are not on this device (points are local-only, D-279) — re-import the original file here to export",
        ],
      };
    }
    const problem = pointsProblem(cloud, stored);
    if (problem !== null) return { ok: false, errors: [problem] };
    file = generateCloudXyzExport(cloud, stored, context);
  } else {
    const found = await dbInstance.cloudProducts.get(request.productId);
    if (
      found === undefined ||
      found.projectId !== projectId ||
      found.datasetId !== datasetId
    ) {
      return {
        ok: false,
        errors: [
          `cloud product ${request.productId} not found in dataset ${datasetId}`,
        ],
      };
    }
    product = found;
    if (
      product.sectionResult !== null &&
      product.sectionResult.points.some(
        (p) =>
          !Number.isFinite(p.chainageM) ||
          !Number.isFinite(p.offsetM) ||
          !Number.isFinite(p.elevation),
      )
    ) {
      return {
        ok: false,
        errors: [
          "section product carries a non-finite value and cannot be exported",
        ],
      };
    }
    const generated = generateCloudSectionExport(cloud, product, context);
    if (!generated.ok) {
      return { ok: false, errors: [generated.refusal.message] };
    }
    file = generated.value;
  }
  const { bytes, fileHash } = await encodeAndHash(file.content);
  const parameters: ExportParameters = {
    ...normalizeExportParameters({
      format: request.kind === "cloud-xyz" ? "xyz" : "csv",
      kind: request.kind,
      includeArchived: false,
      runId: product?.id ?? cloud.id,
      includeLabels: true,
      labelHeightM: 1,
    }),
    approval,
  };
  const record: ExportRecord = {
    id: crypto.randomUUID(),
    datasetId,
    format: parameters.format,
    kind: parameters.kind,
    parameters,
    datasetVersion: dataset.version,
    crs: cloud.crs,
    fileName: file.fileName,
    fileHash,
    fileSizeBytes: bytes.byteLength,
    recordCount: file.recordCount,
    createdBy: actor,
    createdAt: now(),
  };
  // Record BEFORE bytes leave (D-77), re-checking inside the
  // transaction: membership/role, archived freeze, dataset
  // version, and that the cloud/product rows still are the
  // ones serialized (hash binding) — drift refuses, no file.
  const written = await dbInstance.transaction(
    "rw",
    [
      dbInstance.projects,
      dbInstance.datasets,
      dbInstance.memberships,
      dbInstance.pointClouds,
      dbInstance.cloudProducts,
      dbInstance.exports,
      dbInstance.reviewRecords,
      dbInstance.syncOutbox,
      dbInstance.auditLog,
    ],
    async (): Promise<ValidationResult<ExportRecord>> => {
      const membership = await requireMembershipInTransaction(
        dbInstance,
        projectId,
        datasetId,
        actor,
        "exportDataset",
      );
      if (!membership.ok) return membership;
      const currentProject = await dbInstance.projects.get(projectId);
      const current = await dbInstance.datasets.get(datasetId);
      if (current === undefined || current.projectId !== projectId) {
        return {
          ok: false,
          errors: [`dataset ${datasetId} not found in project ${projectId}`],
        };
      }
      if (
        currentProject?.status === "archived" ||
        current.status === "archived"
      ) {
        return {
          ok: false,
          errors: [
            "cloud-archived: the project or dataset is archived — unarchive it before exporting a point cloud (D-286 freeze; viewing stays allowed)",
          ],
        };
      }
      if (current.version !== dataset.version) {
        return {
          ok: false,
          errors: [
            `dataset version changed from ${dataset.version} to ${current.version} since the export snapshot — export again`,
          ],
        };
      }
      const currentCloud = await dbInstance.pointClouds.get(cloud.id);
      if (
        currentCloud === undefined ||
        currentCloud.originalHash !== cloud.originalHash ||
        currentCloud.datasetId !== datasetId
      ) {
        return {
          ok: false,
          errors: ["the point cloud changed since the export snapshot — export again"],
        };
      }
      if (product !== null) {
        const currentProduct = await dbInstance.cloudProducts.get(product.id);
        if (
          currentProduct === undefined ||
          currentProduct.cloudId !== cloud.id ||
          currentProduct.originalHash !== cloud.originalHash
        ) {
          return {
            ok: false,
            errors: [
              "the section product changed since the export snapshot — export again",
            ],
          };
        }
      }
      const currentMark = await readApprovalMark(
        dbInstance,
        datasetId,
        current.version,
      );
      if (JSON.stringify(currentMark) !== JSON.stringify(approval)) {
        return {
          ok: false,
          errors: ["the approval state changed since the export snapshot — export again"],
        };
      }
      await dbInstance.exports.add(record);
      await writeSyncHook(dbInstance, {
        projectId,
        datasetId,
        actorId: actor,
        action: "export.generate",
        entity: "exports",
        recordId: record.id,
        intents: [
          {
            entity: "exports",
            recordId: record.id,
            datasetId,
            datasetVersion: record.datasetVersion,
          },
        ],
        details: {
          format: record.format,
          kind: record.kind,
          fileName: record.fileName,
          recordCount: record.recordCount,
          datasetVersion: record.datasetVersion,
          cloudId: cloud.id,
          ...(product === null ? {} : { productId: product.id }),
          originalHash: cloud.originalHash,
          cloudDatasetVersion: cloud.datasetVersion,
        },
        at: record.createdAt,
      });
      return { ok: true, value: record };
    },
  );
  if (!written.ok) return written;
  return { ok: true, value: { record, file, bytes } };
}

export const generateCloudExport = withStorageErrors(
  "generateCloudExport",
  generateCloudExportImpl,
);
