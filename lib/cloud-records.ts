/**
 * Point-cloud application layer — SURVEM-PS-20
 * (D-269–D-288).
 *
 * `saveCloudImport` takes an EXISTING point-cloud dataset
 * (D-270), parsed/decimated data and point arrays, and
 * lands metadata + local-only points + outbox + audit in
 * ONE transaction (D-279/D-280); original never leaves
 * the device (D-273a), points never sync v1.
 * `saveCloudProduct` does the same for a derived product
 * bound by cloud id + hash (FR-06). Neither bumps the
 * dataset version; no update/delete (immutable).
 *
 * Refusals are named CloudResults: archived freeze
 * (D-286), CRS declaration/mismatch/geographic (D-281),
 * caps (D-272), points not local, derived-warning lie
 * (D-277). Permission/not-found ride `cloud-input-invalid`
 * with the exact data-layer message (AC-07).
 */
import {
  CLOUD_MAX_STORED_POINTS,
  cloudRefusal,
  geographicCrsRefusal,
  isGeographicCloudCrs,
  type CloudDecimationParams,
  type CloudFormat,
  type CloudPointArrays,
  type CloudPointsRecord,
  type CloudProductKind,
  type CloudProductRecord,
  type CloudResult,
  type CloudSource,
  type CloudStats,
  type PointCloudRecord,
} from "./cloud-types";
import { validatePointCloudShape } from "./cloud-validate";
import { validateCloudProductShape } from "./cloud-validate-product";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import { requireMembershipInTransaction } from "./dataset-write";
import { resolveActingUserId } from "./permissions";
import { writeSyncHook } from "./sync-hooks";
import { now } from "./time";
import type { Dataset, HeightKind } from "./types";

/** Record data for one import (identity/binding added here). */
export interface CloudImportInput {
  format: CloudFormat;
  formatVersion: string | null;
  source: CloudSource;
  capturedAt: number | null;
  originalFileName: string;
  originalSizeBytes: number;
  originalHash: string;
  /** Declared CRS id; must equal the dataset's CRS (D-281). */
  crs: string;
  heightKind: HeightKind;
  decimation: CloudDecimationParams;
  stats: CloudStats;
}

/** Product data; unclassifiedWarning must equal the value
 * derived from source stats + ground selection (D-277). */
export type CloudProductInput = Omit<
  CloudProductRecord,
  | "id"
  | "projectId"
  | "datasetId"
  | "datasetVersion"
  | "heightBasisUncertain"
  | "createdBy"
  | "createdAt"
>;

export function storageRefusal<T>(operation: string, caught: unknown): CloudResult<T> {
  const detail =
    caught instanceof Error ? caught.message : String(caught);
  return cloudRefusal(
    "cloud-input-invalid",
    `could not complete ${operation} — local storage failed (${detail}); nothing was changed, try again`,
  );
}

/**
 * In-transaction dataset judgement: type, archived freeze
 * (D-286), declared CRS (D-281); dataset or named refusal.
 */
async function judgeDataset(
  dbInstance: SurvemDb,
  projectId: string,
  datasetId: string,
  declaredCrs: string,
): Promise<CloudResult<Dataset>> {
  const dataset = await dbInstance.datasets.get(datasetId);
  if (dataset === undefined || dataset.projectId !== projectId) {
    return cloudRefusal(
      "cloud-input-invalid",
      `dataset ${datasetId} not found in project ${projectId}`,
    );
  }
  if (dataset.type !== "point-cloud") {
    return cloudRefusal(
      "cloud-input-invalid",
      `dataset ${datasetId} is a ${dataset.type} dataset — point clouds live in a point-cloud dataset (D-270)`,
    );
  }
  const project = await dbInstance.projects.get(projectId);
  if (project?.status === "archived" || dataset.status === "archived") {
    return cloudRefusal(
      "cloud-archived",
      "cloud-archived: the project or dataset is archived — unarchive it before importing or deriving (D-286 freeze; viewing stays allowed)",
    );
  }
  if (dataset.crs === undefined || dataset.crs.id.trim().length === 0) {
    return cloudRefusal(
      "cloud-crs-undeclared",
      "cloud-crs-undeclared: the dataset declares no CRS — declare one before importing a point cloud (D-281)",
    );
  }
  if (declaredCrs.trim().length === 0) {
    return cloudRefusal(
      "cloud-crs-undeclared",
      "cloud-crs-undeclared: the cloud CRS must be declared at import (D-281)",
    );
  }
  if (declaredCrs !== dataset.crs.id) {
    return cloudRefusal(
      "cloud-input-invalid",
      `cloud CRS ${declaredCrs} does not match the dataset CRS ${dataset.crs.id} — no silent conversion (D-281)`,
    );
  }
  return { ok: true, value: dataset };
}

function validatePoints(
  points: CloudPointArrays,
  stats: CloudStats,
): CloudResult<CloudPointArrays> {
  const count = points.count;
  if (!Number.isInteger(count) || count < 1) {
    return cloudRefusal(
      "cloud-empty",
      "cloud-empty: the decimated cloud carries no points",
    );
  }
  if (count > CLOUD_MAX_STORED_POINTS) {
    return cloudRefusal(
      "cloud-cap-exceeded",
      `cloud-cap-exceeded: ${count} stored points exceeds the declared ${CLOUD_MAX_STORED_POINTS} cap (D-272) — decimate further, never silently truncate`,
    );
  }
  if (
    points.easting.length !== count ||
    points.northing.length !== count ||
    points.elevation.length !== count ||
    points.classification.length !== count ||
    points.intensity.length !== count
  ) {
    return cloudRefusal(
      "cloud-input-invalid",
      "cloud-input-invalid: point arrays must all carry exactly count entries",
    );
  }
  if (count !== stats.storedCount) {
    return cloudRefusal(
      "cloud-input-invalid",
      `cloud-input-invalid: ${count} point arrays entries do not match stats.storedCount ${stats.storedCount}`,
    );
  }
  for (let i = 0; i < count; i += 1) {
    const easting = points.easting[i] as number;
    const northing = points.northing[i] as number;
    const elevation = points.elevation[i] as number;
    if (
      !Number.isFinite(easting) ||
      !Number.isFinite(northing) ||
      !Number.isFinite(elevation)
    ) {
      return cloudRefusal(
        "cloud-input-invalid",
        `cloud-input-invalid: point ${i} carries a non-finite coordinate`,
      );
    }
    // Stored subset lies inside as-received bounds (tol.).
    const tol = 1e-6;
    if (
      easting < stats.minEasting - tol ||
      easting > stats.maxEasting + tol ||
      northing < stats.minNorthing - tol ||
      northing > stats.maxNorthing + tol ||
      elevation < stats.minElevation - tol ||
      elevation > stats.maxElevation + tol
    ) {
      return cloudRefusal(
        "cloud-input-invalid",
        `cloud-input-invalid: point ${i} lies outside the declared cloud bounds`,
      );
    }
  }
  return { ok: true, value: points };
}

async function saveCloudImportImpl(
  projectId: string,
  datasetId: string,
  input: CloudImportInput,
  points: CloudPointArrays,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<CloudResult<PointCloudRecord>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId, datasetId, actor, "importCloud", dbInstance,
  );
  if (!scope.ok) {
    return cloudRefusal("cloud-input-invalid", scope.errors.join("; "));
  }
  // Grid decimation cell is metres: degrees refuse named
  // (none/seeded-sample geographic imports stay allowed).
  if (isGeographicCloudCrs(input.crs) &&
      (input.decimation.method === "grid-closest" ||
        input.decimation.method === "grid-lowest")) {
    return geographicCrsRefusal("grid decimation");
  }
  const pointsCheck = validatePoints(points, input.stats);
  if (!pointsCheck.ok) return pointsCheck;
  return dbInstance.transaction(
    "rw",
    [
      dbInstance.projects,
      dbInstance.datasets,
      dbInstance.memberships,
      dbInstance.pointClouds,
      dbInstance.cloudPoints,
      dbInstance.syncOutbox,
      dbInstance.auditLog,
    ],
    async (): Promise<CloudResult<PointCloudRecord>> => {
      const membership = await requireMembershipInTransaction(
        dbInstance, projectId, datasetId, actor, "importCloud",
      );
      if (!membership.ok) {
        return cloudRefusal(
          "cloud-input-invalid", membership.errors.join("; "),
        );
      }
      const judged = await judgeDataset(
        dbInstance, projectId, datasetId, input.crs,
      );
      if (!judged.ok) return judged;
      const dataset = judged.value;
      const record: PointCloudRecord = {
        id: crypto.randomUUID(),
        projectId,
        datasetId,
        datasetVersion: dataset.version,
        format: input.format,
        formatVersion: input.formatVersion,
        source: input.source,
        capturedAt: input.capturedAt,
        originalFileName: input.originalFileName,
        originalSizeBytes: input.originalSizeBytes,
        originalHash: input.originalHash,
        crs: input.crs,
        heightKind: input.heightKind,
        heightBasisUncertain: input.heightKind !== "orthometric",
        decimation: input.decimation,
        stats: input.stats,
        pointsLocalOnly: true,
        createdBy: actor,
        createdAt: now(),
      };
      const problems = validatePointCloudShape(record);
      if (problems.length > 0) {
        return cloudRefusal(
          "cloud-input-invalid",
          `cloud-input-invalid: ${problems.join("; ")}`,
        );
      }
      const stored: CloudPointsRecord = {
        id: record.id,
        datasetId,
        count: points.count,
        easting: points.easting,
        northing: points.northing,
        elevation: points.elevation,
        classification: points.classification,
        intensity: points.intensity,
      };
      await dbInstance.pointClouds.add(record);
      await dbInstance.cloudPoints.add(stored);
      await writeSyncHook(dbInstance, {
        projectId,
        datasetId,
        actorId: actor,
        action: "cloud.import",
        entity: "pointClouds",
        recordId: record.id,
        intents: [
          {
            entity: "pointClouds",
            recordId: record.id,
            datasetId,
            datasetVersion: record.datasetVersion,
          },
        ],
        details: {
          format: record.format,
          source: record.source,
          originalFileName: record.originalFileName,
          originalSizeBytes: record.originalSizeBytes,
          originalHash: record.originalHash,
          crs: record.crs,
          heightKind: record.heightKind,
          heightBasisUncertain: record.heightBasisUncertain,
          rawCount: record.stats.rawCount,
          storedCount: record.stats.storedCount,
          pointsLocalOnly: true,
        },
        at: record.createdAt,
      });
      return { ok: true, value: record };
    },
  );
}

export async function saveCloudImport(
  projectId: string,
  datasetId: string,
  input: CloudImportInput,
  points: CloudPointArrays,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<CloudResult<PointCloudRecord>> {
  try {
    return await saveCloudImportImpl(
      projectId, datasetId, input, points, dbInstance, actingUserId,
    );
  } catch (caught) {
    return storageRefusal("saveCloudImport", caught);
  }
}

async function saveCloudProductImpl(
  projectId: string,
  datasetId: string,
  input: CloudProductInput,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<CloudResult<CloudProductRecord>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId, datasetId, actor, "deriveCloud", dbInstance,
  );
  if (!scope.ok) {
    return cloudRefusal("cloud-input-invalid", scope.errors.join("; "));
  }
  return dbInstance.transaction(
    "rw",
    [
      dbInstance.projects,
      dbInstance.datasets,
      dbInstance.memberships,
      dbInstance.pointClouds,
      dbInstance.cloudProducts,
      dbInstance.syncOutbox,
      dbInstance.auditLog,
    ],
    async (): Promise<CloudResult<CloudProductRecord>> => {
      const membership = await requireMembershipInTransaction(
        dbInstance, projectId, datasetId, actor, "deriveCloud",
      );
      if (!membership.ok) {
        return cloudRefusal(
          "cloud-input-invalid", membership.errors.join("; "),
        );
      }
      const judged = await judgeDataset(
        dbInstance, projectId, datasetId, input.crs,
      );
      if (!judged.ok) return judged;
      const dataset = judged.value;
      const cloud = await dbInstance.pointClouds.get(input.cloudId);
      if (
        cloud === undefined ||
        cloud.projectId !== projectId ||
        cloud.datasetId !== datasetId
      ) {
        return cloudRefusal(
          "cloud-input-invalid",
          `cloud-input-invalid: point cloud ${input.cloudId} not found in dataset ${datasetId} — no product without documented source (FR-06)`,
        );
      }
      const cloudProblems = validatePointCloudShape(cloud);
      if (cloudProblems.length > 0) {
        return cloudRefusal(
          "cloud-input-invalid",
          `cloud-input-invalid: source cloud record is internally inconsistent: ${cloudProblems.join("; ")}`,
        );
      }
      if (input.originalHash !== cloud.originalHash) {
        return cloudRefusal(
          "cloud-input-invalid",
          "cloud-input-invalid: product originalHash does not match the source cloud hash (FR-06)",
        );
      }
      if (input.crs !== cloud.crs || input.heightKind !== cloud.heightKind) {
        return cloudRefusal(
          "cloud-input-invalid",
          "cloud-input-invalid: product CRS/height kind must match the source cloud exactly — no silent conversion (D-281)",
        );
      }
      if (isGeographicCloudCrs(input.crs)) {
        return geographicCrsRefusal("DTM/section derivation");
      }
      const inputCount = input.kind === "dtm-grid"
        ? input.dtmResult?.inputPointCount
        : input.sectionResult?.inputPointCount;
      if (typeof inputCount === "number" &&
          inputCount > cloud.stats.storedCount) {
        return cloudRefusal(
          "cloud-input-invalid",
          "cloud-input-invalid: product inputPointCount exceeds the source cloud storedCount — derivation runs on stored points (FR-06)",
        );
      }
      const record: CloudProductRecord = {
        ...input,
        id: crypto.randomUUID(),
        projectId,
        datasetId,
        datasetVersion: dataset.version,
        heightBasisUncertain: input.heightKind !== "orthometric",
        createdBy: actor,
        createdAt: now(),
      };
      // Warning derived from source stats, enforced here.
      const problems = validateCloudProductShape(
        record, now(), cloud.stats,
      );
      if (problems.length > 0) {
        return cloudRefusal(
          "cloud-input-invalid",
          `cloud-input-invalid: ${problems.join("; ")}`,
        );
      }
      await dbInstance.cloudProducts.add(record);
      await writeSyncHook(dbInstance, {
        projectId,
        datasetId,
        actorId: actor,
        action: "cloud.derive",
        entity: "cloudProducts",
        recordId: record.id,
        intents: [
          {
            entity: "cloudProducts",
            recordId: record.id,
            datasetId,
            datasetVersion: record.datasetVersion,
          },
        ],
        details: {
          kind: record.kind as CloudProductKind,
          cloudId: record.cloudId,
          originalHash: record.originalHash,
          crs: record.crs,
          heightKind: record.heightKind,
          heightBasisUncertain: record.heightBasisUncertain,
          unclassifiedWarning: record.unclassifiedWarning,
        },
        at: record.createdAt,
      });
      return { ok: true, value: record };
    },
  );
}

export async function saveCloudProduct(
  projectId: string,
  datasetId: string,
  input: CloudProductInput,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<CloudResult<CloudProductRecord>> {
  try {
    return await saveCloudProductImpl(
      projectId, datasetId, input, dbInstance, actingUserId,
    );
  } catch (caught) {
    return storageRefusal("saveCloudProduct", caught);
  }
}

export {
  getCloudPoints,
  listCloudProducts,
  listClouds,
} from "./cloud-queries";
