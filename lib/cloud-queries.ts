/**
 * Point-cloud read queries — SURVEM-PS-20 (D-286 view:
 * any member, archived included). Split from
 * lib/cloud-records.ts by the 500-line rule.
 */
import Dexie from "dexie";
import {
  cloudRefusal,
  type CloudPointsRecord,
  type CloudProductRecord,
  type CloudResult,
  type PointCloudRecord,
} from "./cloud-types";
import { storageRefusal } from "./cloud-records";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import {
  validateListOptions,
  type ListOptions,
} from "./dataset-write";
import { resolveActingUserId } from "./permissions";

function byNewest<T extends { id: string; createdAt: number }>(
  a: T,
  b: T,
): number {
  const stamp = (v: T) => (Number.isFinite(v.createdAt) ? v.createdAt : 0);
  const id = (v: T) => (typeof v.id === "string" ? v.id : "");
  return stamp(b) - stamp(a) ||
    (id(a) < id(b) ? 1 : id(a) > id(b) ? -1 : 0);
}

/** Clouds in one dataset, newest first (any member, D-286 view). */
export async function listClouds(
  projectId: string,
  datasetId: string,
  options: ListOptions = {},
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<CloudResult<PointCloudRecord[]>> {
  try {
    const actor = resolveActingUserId(actingUserId);
    const scope = await requireDatasetRole(
      projectId, datasetId, actor, "viewCloud", dbInstance,
    );
    if (!scope.ok) {
      return cloudRefusal("cloud-input-invalid", scope.errors.join("; "));
    }
    const validated = validateListOptions(options);
    if (!validated.ok) {
      return cloudRefusal(
        "cloud-input-invalid", validated.errors.join("; "),
      );
    }
    const rows = await dbInstance.pointClouds
      .where("[datasetId+createdAt]")
      .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
      .toArray();
    const mine = rows
      .filter((row) => row.projectId === projectId)
      .sort(byNewest)
      .slice(validated.offset, validated.offset + validated.limit);
    return { ok: true, value: mine };
  } catch (caught) {
    return storageRefusal("listClouds", caught);
  }
}

/** Products in one dataset (optionally one cloud), newest first. */
export async function listCloudProducts(
  projectId: string,
  datasetId: string,
  options: ListOptions & { cloudId?: string } = {},
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<CloudResult<CloudProductRecord[]>> {
  try {
    const actor = resolveActingUserId(actingUserId);
    const scope = await requireDatasetRole(
      projectId, datasetId, actor, "viewCloud", dbInstance,
    );
    if (!scope.ok) {
      return cloudRefusal("cloud-input-invalid", scope.errors.join("; "));
    }
    const validated = validateListOptions(options);
    if (!validated.ok) {
      return cloudRefusal(
        "cloud-input-invalid", validated.errors.join("; "),
      );
    }
    const rows = options.cloudId === undefined
      ? await dbInstance.cloudProducts
          .where("[datasetId+createdAt]")
          .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
          .toArray()
      : await dbInstance.cloudProducts
          .where("[cloudId+createdAt]")
          .between(
            [options.cloudId, Dexie.minKey],
            [options.cloudId, Dexie.maxKey],
          )
          .toArray();
    const mine = rows
      .filter(
        (row) =>
          row.projectId === projectId && row.datasetId === datasetId,
      )
      .sort(byNewest)
      .slice(validated.offset, validated.offset + validated.limit);
    return { ok: true, value: mine };
  } catch (caught) {
    return storageRefusal("listCloudProducts", caught);
  }
}

/**
 * Local decimated points for one cloud. A cloud whose
 * points live on another device (metadata synced, points
 * local-only D-279) refuses by name — never an empty
 * cloud pretending to be the data.
 */
export async function getCloudPoints(
  projectId: string,
  datasetId: string,
  cloudId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<CloudResult<CloudPointsRecord>> {
  try {
    const actor = resolveActingUserId(actingUserId);
    const scope = await requireDatasetRole(
      projectId, datasetId, actor, "viewCloud", dbInstance,
    );
    if (!scope.ok) {
      return cloudRefusal("cloud-input-invalid", scope.errors.join("; "));
    }
    const cloud = await dbInstance.pointClouds.get(cloudId);
    if (
      cloud === undefined ||
      cloud.projectId !== projectId ||
      cloud.datasetId !== datasetId
    ) {
      return cloudRefusal(
        "cloud-input-invalid",
        `point cloud ${cloudId} not found in dataset ${datasetId}`,
      );
    }
    const points = await dbInstance.cloudPoints.get(cloudId);
    if (
      points !== undefined &&
      (points.count !== points.easting.length ||
        points.count !== points.northing.length ||
        points.count !== points.elevation.length ||
        points.count !== points.classification.length ||
        points.count !== points.intensity.length)
    ) {
      return cloudRefusal(
        "cloud-input-invalid",
        "cloud-input-invalid: stored point arrays do not carry exactly count entries — re-import the original file here",
      );
    }
    if (points === undefined || points.datasetId !== datasetId) {
      return cloudRefusal(
        "cloud-points-not-local",
        "cloud-points-not-local: this cloud's decimated points are not on this device (points are local-only, D-279) — re-import the original file here to view or derive",
      );
    }
    return { ok: true, value: points };
  } catch (caught) {
    return storageRefusal("getCloudPoints", caught);
  }
}
