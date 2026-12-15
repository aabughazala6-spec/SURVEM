/**
 * Point-cloud record converters — SURVEM-PS-20
 * (D-279/D-280, migration 0012).
 *
 * The VolumeRecord pattern (camelCase<->snake_case,
 * epoch-ms<->timestamptz, closed enums refused by name)
 * PLUS full internal-consistency validation in both
 * directions (lib/cloud-validate.ts): hash shape, caps,
 * decimation/stats agreement, product pairing. Metadata
 * and products sync; points never do — `pointsLocalOnly`
 * must be true on the wire and on return, or the row is
 * refused by name. Migration 0012 carries matching
 * CHECKs and triggers for the rules that need other rows
 * (point-cloud dataset, project match, archived freeze,
 * product->cloud binding, derived unclassifiedWarning —
 * the converter has no source cloud, so that one is
 * enforced at save + by the 0012 trigger, declared).
 */
import type {
  CloudProductRecord,
  PointCloudRecord,
} from "./cloud-types";
import { validatePointCloudShape } from "./cloud-validate";
import { validateCloudProductShape } from "./cloud-validate-product";
import {
  asCloudRow,
  cloneJson,
  epochToIso,
  isoToEpoch,
  optIsoToEpoch,
  reqString,
  type CloudRow,
} from "./sync-convert-shared";
import { SyncError, type SyncEntity } from "./sync-types";

type CloudEntity = Extract<SyncEntity, "pointClouds" | "cloudProducts">;

function fail(
  direction: "local" | "cloud",
  entity: CloudEntity,
  recordId: string | undefined,
  problem: string,
): never {
  throw new SyncError(
    direction === "local" ? "invalid-local-record" : "invalid-cloud-record",
    `${entity} record${recordId !== undefined ? ` ${recordId}` : ""} cannot sync: ${problem}`,
    {
      entity,
      ...(recordId !== undefined ? { recordId } : {}),
    },
  );
}

function validatedCloud(
  direction: "local" | "cloud",
  record: PointCloudRecord,
): PointCloudRecord {
  const problems = validatePointCloudShape(record);
  if (problems.length > 0) {
    fail(direction, "pointClouds", record.id, problems.join("; "));
  }
  return record;
}

function validatedProduct(
  direction: "local" | "cloud",
  record: CloudProductRecord,
): CloudProductRecord {
  const problems = validateCloudProductShape(record);
  if (problems.length > 0) {
    fail(direction, "cloudProducts", record.id, problems.join("; "));
  }
  return record;
}

export function pointCloudRecordToCloud(
  record: PointCloudRecord,
): CloudRow {
  const id = reqString("local", "pointClouds", undefined, "id", record.id);
  const cloud = validatedCloud("local", record);
  return {
    id,
    project_id: cloud.projectId,
    dataset_id: cloud.datasetId,
    dataset_version: cloud.datasetVersion,
    format: cloud.format,
    format_version: cloud.formatVersion,
    source: cloud.source,
    captured_at:
      cloud.capturedAt === null
        ? null
        : epochToIso("pointClouds", id, "capturedAt", cloud.capturedAt),
    original_file_name: cloud.originalFileName,
    original_size_bytes: cloud.originalSizeBytes,
    original_hash: cloud.originalHash,
    crs: cloud.crs,
    height_kind: cloud.heightKind,
    height_basis_uncertain: cloud.heightBasisUncertain,
    decimation: cloneJson(
      "local", "pointClouds", id, "decimation", cloud.decimation,
    ),
    stats: cloneJson("local", "pointClouds", id, "stats", cloud.stats),
    points_local_only: true,
    created_by: cloud.createdBy,
    created_at: epochToIso("pointClouds", id, "createdAt", cloud.createdAt),
  };
}

export function pointCloudRecordFromCloud(
  value: unknown,
): PointCloudRecord {
  const row = asCloudRow("pointClouds", value);
  const id = reqString("cloud", "pointClouds", undefined, "id", row.id);
  if (row.points_local_only !== true) {
    fail(
      "cloud", "pointClouds", id,
      "points_local_only must be true in v1 (D-279) — a row claiming synced points is refused by name",
    );
  }
  const cloud: PointCloudRecord = {
    id,
    projectId: reqString(
      "cloud", "pointClouds", id, "project_id", row.project_id,
    ),
    datasetId: reqString(
      "cloud", "pointClouds", id, "dataset_id", row.dataset_id,
    ),
    datasetVersion: row.dataset_version as number,
    format: reqString(
      "cloud", "pointClouds", id, "format", row.format,
    ) as PointCloudRecord["format"],
    formatVersion:
      row.format_version === null || row.format_version === undefined
        ? null
        : reqString(
            "cloud", "pointClouds", id,
            "format_version", row.format_version,
          ),
    source: reqString(
      "cloud", "pointClouds", id, "source", row.source,
    ) as PointCloudRecord["source"],
    capturedAt: optIsoToEpoch(
      "pointClouds", id, "captured_at", row.captured_at,
    ) ?? null,
    originalFileName: reqString(
      "cloud", "pointClouds", id,
      "original_file_name", row.original_file_name,
    ),
    originalSizeBytes: row.original_size_bytes as number,
    originalHash: reqString(
      "cloud", "pointClouds", id, "original_hash", row.original_hash,
    ),
    crs: reqString("cloud", "pointClouds", id, "crs", row.crs),
    heightKind: reqString(
      "cloud", "pointClouds", id, "height_kind", row.height_kind,
    ) as PointCloudRecord["heightKind"],
    heightBasisUncertain: row.height_basis_uncertain as boolean,
    decimation: cloneJson(
      "cloud", "pointClouds", id, "decimation",
      row.decimation as PointCloudRecord["decimation"],
    ),
    stats: cloneJson(
      "cloud", "pointClouds", id, "stats",
      row.stats as PointCloudRecord["stats"],
    ),
    pointsLocalOnly: true,
    createdBy: reqString(
      "cloud", "pointClouds", id, "created_by", row.created_by,
    ),
    createdAt: isoToEpoch("pointClouds", id, "created_at", row.created_at),
  };
  return validatedCloud("cloud", cloud);
}

export function cloudProductRecordToCloud(
  record: CloudProductRecord,
): CloudRow {
  const id = reqString("local", "cloudProducts", undefined, "id", record.id);
  const product = validatedProduct("local", record);
  return {
    id,
    project_id: product.projectId,
    dataset_id: product.datasetId,
    dataset_version: product.datasetVersion,
    cloud_id: product.cloudId,
    original_hash: product.originalHash,
    kind: product.kind,
    crs: product.crs,
    height_kind: product.heightKind,
    height_basis_uncertain: product.heightBasisUncertain,
    unclassified_warning: product.unclassifiedWarning,
    dtm_params: cloneJson(
      "local", "cloudProducts", id, "dtmParams", product.dtmParams,
    ),
    dtm_result: cloneJson(
      "local", "cloudProducts", id, "dtmResult", product.dtmResult,
    ),
    section_params: cloneJson(
      "local", "cloudProducts", id, "sectionParams",
      product.sectionParams,
    ),
    section_result: cloneJson(
      "local", "cloudProducts", id, "sectionResult",
      product.sectionResult,
    ),
    created_by: product.createdBy,
    created_at: epochToIso(
      "cloudProducts", id, "createdAt", product.createdAt,
    ),
  };
}

export function cloudProductRecordFromCloud(
  value: unknown,
): CloudProductRecord {
  const row = asCloudRow("cloudProducts", value);
  const id = reqString("cloud", "cloudProducts", undefined, "id", row.id);
  const product: CloudProductRecord = {
    id,
    projectId: reqString(
      "cloud", "cloudProducts", id, "project_id", row.project_id,
    ),
    datasetId: reqString(
      "cloud", "cloudProducts", id, "dataset_id", row.dataset_id,
    ),
    datasetVersion: row.dataset_version as number,
    cloudId: reqString(
      "cloud", "cloudProducts", id, "cloud_id", row.cloud_id,
    ),
    originalHash: reqString(
      "cloud", "cloudProducts", id, "original_hash", row.original_hash,
    ),
    kind: reqString(
      "cloud", "cloudProducts", id, "kind", row.kind,
    ) as CloudProductRecord["kind"],
    crs: reqString("cloud", "cloudProducts", id, "crs", row.crs),
    heightKind: reqString(
      "cloud", "cloudProducts", id, "height_kind", row.height_kind,
    ) as CloudProductRecord["heightKind"],
    heightBasisUncertain: row.height_basis_uncertain as boolean,
    unclassifiedWarning: row.unclassified_warning as boolean,
    dtmParams: cloneJson(
      "cloud", "cloudProducts", id, "dtm_params",
      (row.dtm_params ?? null) as CloudProductRecord["dtmParams"],
    ),
    dtmResult: cloneJson(
      "cloud", "cloudProducts", id, "dtm_result",
      (row.dtm_result ?? null) as CloudProductRecord["dtmResult"],
    ),
    sectionParams: cloneJson(
      "cloud", "cloudProducts", id, "section_params",
      (row.section_params ?? null) as CloudProductRecord["sectionParams"],
    ),
    sectionResult: cloneJson(
      "cloud", "cloudProducts", id, "section_result",
      (row.section_result ?? null) as CloudProductRecord["sectionResult"],
    ),
    createdBy: reqString(
      "cloud", "cloudProducts", id, "created_by", row.created_by,
    ),
    createdAt: isoToEpoch(
      "cloudProducts", id, "created_at", row.created_at,
    ),
  };
  return validatedProduct("cloud", product);
}
