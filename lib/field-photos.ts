/**
 * Local-only field photos — SURVEM-PS-18 D-239/D-245.
 *
 * Photos live ONLY in this device's Dexie (`fieldPhotos`),
 * marked `syncState: "local-only"` in every surface. No
 * outbox intent, no audit row (it could never sync
 * truthfully), no cloud storage in v1. Caps are named
 * refusals, never silent truncation/compression: ≤5 MB per
 * stored photo, ≤200 per task, image MIME only, and a
 * declared storage-quota refusal when the device estimate
 * says the photo would not fit.
 */
import { db, type SurvemDb } from "./db";
import { gateCapture } from "./field-capture";
import {
  FIELD_PHOTO_MAX_BYTES,
  FIELD_PHOTO_NAME_MAX,
  FIELD_PHOTOS_PER_TASK_MAX,
  type FieldPhotoMeta,
  type FieldPhotoRecord,
} from "./field-types";
import { requireProjectRole } from "./memberships";
import { resolveActingUserId } from "./permissions";
import { withStorageErrors } from "./storage-errors";
import { now } from "./time";
import type { ValidationResult } from "./validation";

function fail<T>(errors: string[]): ValidationResult<T> {
  return { ok: false, errors };
}

/**
 * Pure quota judgement (D-245): refuse by name when the
 * declared estimate leaves no room. Unknown quota = no
 * refusal here; the storage write itself may still fail and
 * is surfaced by withStorageErrors.
 */
export function photoQuotaProblem(
  sizeBytes: number,
  estimate: { usage?: number; quota?: number } | undefined,
): string | null {
  if (
    estimate === undefined ||
    estimate.usage === undefined ||
    estimate.quota === undefined ||
    estimate.quota <= 0
  ) {
    return null;
  }
  if (estimate.usage + sizeBytes > estimate.quota) {
    return `field-photo-quota-exceeded: device storage quota ${estimate.quota} bytes with ${estimate.usage} used leaves no room for a ${sizeBytes}-byte photo — free space or sync and clear local photos (D-245)`;
  }
  return null;
}

export interface AddFieldPhotoInput {
  taskId: string;
  pointId?: string;
  fileName: string;
  mimeType: string;
  blob: Blob;
  /** Device storage estimate when the UI could read it. */
  storageEstimate?: { usage?: number; quota?: number };
}

async function addFieldPhotoImpl(
  projectId: string,
  input: AddFieldPhotoInput,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<FieldPhotoMeta>> {
  const actor = resolveActingUserId(actingUserId);
  const gated = await gateCapture(dbInstance, projectId, input.taskId, actor);
  if (!gated.ok) return gated;
  if (!input.mimeType.startsWith("image/")) {
    return fail([
      `field-photo-type-invalid: "${input.mimeType}" is not an image type (D-245)`,
    ]);
  }
  const sizeBytes = input.blob.size;
  if (sizeBytes <= 0 || sizeBytes > FIELD_PHOTO_MAX_BYTES) {
    return fail([
      `field-photo-too-large: photo is ${sizeBytes} bytes; the declared cap is ${FIELD_PHOTO_MAX_BYTES} bytes (5 MB) after any declared local compression — refused by name, never truncated (D-245)`,
    ]);
  }
  const quota = photoQuotaProblem(sizeBytes, input.storageEstimate);
  if (quota !== null) return fail([quota]);
  const stamp = now();
  const photo: FieldPhotoRecord = {
    id: crypto.randomUUID(),
    projectId,
    taskId: input.taskId,
    ...(input.pointId !== undefined ? { pointId: input.pointId } : {}),
    fileName: input.fileName.slice(0, FIELD_PHOTO_NAME_MAX),
    mimeType: input.mimeType,
    sizeBytes,
    blob: input.blob,
    syncState: "local-only",
    createdBy: actor,
    createdAt: stamp,
  };
  return dbInstance.transaction(
    "rw",
    [dbInstance.fieldPhotos, dbInstance.points],
    async () => {
      const count = await dbInstance.fieldPhotos
        .where("taskId")
        .equals(input.taskId)
        .count();
      if (count >= FIELD_PHOTOS_PER_TASK_MAX) {
        return fail([
          `field-photo-cap-exceeded: task ${input.taskId} already holds ${count} local photos; the declared cap is ${FIELD_PHOTOS_PER_TASK_MAX} per task (D-245)`,
        ]);
      }
      if (input.pointId !== undefined) {
        const point = await dbInstance.points.get(input.pointId);
        if (point === undefined) {
          return fail([`point ${input.pointId} not found`]);
        }
      }
      await dbInstance.fieldPhotos.add(photo);
      const { blob: _blob, ...meta } = photo;
      void _blob;
      return { ok: true, value: meta };
    },
  );
}
export const addFieldPhoto = withStorageErrors(
  "addFieldPhoto", addFieldPhotoImpl,
);

/** Local photo metadata for a task (member read). */
async function listFieldPhotosImpl(
  projectId: string,
  taskId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<FieldPhotoMeta[]>> {
  const actor = resolveActingUserId(actingUserId);
  const role = await requireProjectRole(
    projectId, actor, "viewProject", dbInstance,
  );
  if (!role.ok) return role;
  const photos = await dbInstance.fieldPhotos
    .where("taskId")
    .equals(taskId)
    .toArray();
  return {
    ok: true,
    value: photos
      .filter((photo) => photo.projectId === projectId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(({ blob: _blob, ...meta }) => meta),
  };
}
export const listFieldPhotos = withStorageErrors(
  "listFieldPhotos", listFieldPhotosImpl,
);

/** Count of local-only photos for tasks (report declaration). */
export async function countLocalPhotosForTasks(
  dbInstance: SurvemDb,
  taskIds: readonly string[],
): Promise<number> {
  let total = 0;
  for (const taskId of taskIds) {
    total += await dbInstance.fieldPhotos
      .where("taskId")
      .equals(taskId)
      .count();
  }
  return total;
}
