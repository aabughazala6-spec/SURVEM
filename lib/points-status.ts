/**
 * Point archive / unarchive — SURVEM-PS-02 P-04 (§7), split out of
 * lib/points.ts in the P-08 fixes (F-06): points.ts was exactly 500
 * lines and the F-01/F-02 fixes needed room. Pure move — the status
 * functions are unchanged; only their home moved. Archive / unarchive
 * is the §4.5 status machine: `active` <-> `archived` only, no delete,
 * both material changes (version +1), idempotent.
 */

import { bumpDatasetVersion, requireDatasetWritable } from "./dataset-write";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import { resolveActingUserId } from "./permissions";
import { writeSyncHook } from "./sync-hooks";
import { getPoint } from "./points";
import { withStorageErrors } from "./storage-errors";
import { now } from "./time";
import type { SurveyPoint } from "./types";
import type { ValidationResult } from "./validation";
import { validateDatasetEdit } from "./versioning";

/** Archive / unarchive a point (FR-03, §4.5): `active` <-> `archived`
 * only, no delete. Both are material changes (version +1). Idempotent. */
async function setPointStatus(
  projectId: string,
  datasetId: string,
  pointId: string,
  status: SurveyPoint["status"],
  dbInstance: SurvemDb,
  actor: string,
  changeNote?: string,
): Promise<ValidationResult<SurveyPoint>> {
  const scope = await requireDatasetRole(projectId, datasetId, actor, "archivePoint", dbInstance);
  if (!scope.ok) {
    return scope;
  }
  const writable = await requireDatasetWritable(
    projectId,
    scope.value,
    dbInstance,
    actor,
    "points",
  );
  if (!writable.ok) return writable;
  const current = await getPoint(
    projectId,
    datasetId,
    pointId,
    dbInstance,
    actor,
  );
  if (!current.ok) {
    return current;
  }
  if (current.value.status === status) {
    return current;
  }
  const verb = status === "archived" ? "archived" : "unarchived";
  const note = changeNote ?? `${verb} point ${current.value.code}`;
  const noteCheck = validateDatasetEdit({
    dataChanged: true,
    changeNote: note,
  });
  if (!noteCheck.ok) return noteCheck;
  const stamp = now();
  const updated: SurveyPoint = {
    ...current.value,
    status,
    updatedAt: stamp,
  };
  return dbInstance.transaction(
    "rw",
    dbInstance.points,
    dbInstance.datasets,
    dbInstance.syncOutbox,
    dbInstance.auditLog,
    async () => {
      await dbInstance.points.put(updated);
      const bumped = await bumpDatasetVersion(
        dbInstance,
        projectId,
        datasetId,
        note,
        stamp,
      );
      // Structural atomicity (PS-10 FR-02, same pattern as
      // points.ts P-08 m1): throw, don't return — a returned error
      // would COMMIT the status change with no outbox/audit. This
      // tightens the pre-PS-10 `return bumped` here.
      if (!bumped.ok) throw new Error(bumped.errors.join("; "));
      await writeSyncHook(dbInstance, {
        projectId,
        datasetId,
        actorId: actor,
        action: status === "archived" ? "point.archive" : "point.unarchive",
        entity: "points",
        recordId: pointId,
        intents: [
          { entity: "points", recordId: pointId, datasetId, datasetVersion: bumped.value.version },
          { entity: "datasets", recordId: datasetId, datasetId, datasetVersion: bumped.value.version },
        ],
        details: {
          code: updated.code,
          changeNote: note,
          datasetVersionBefore: bumped.value.version - 1,
          datasetVersionAfter: bumped.value.version,
        },
        at: stamp,
      });
      return { ok: true, value: updated };
    },
  );
}

async function archivePointImpl(
  projectId: string,
  datasetId: string,
  pointId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
  changeNote?: string,
): Promise<ValidationResult<SurveyPoint>> {
  return setPointStatus(
    projectId,
    datasetId,
    pointId,
    "archived",
    dbInstance,
    resolveActingUserId(actingUserId),
    changeNote,
  );
}

export const archivePoint = withStorageErrors(
  "archivePoint",
  archivePointImpl,
);

async function unarchivePointImpl(
  projectId: string,
  datasetId: string,
  pointId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
  changeNote?: string,
): Promise<ValidationResult<SurveyPoint>> {
  return setPointStatus(
    projectId,
    datasetId,
    pointId,
    "active",
    dbInstance,
    resolveActingUserId(actingUserId),
    changeNote,
  );
}

export const unarchivePoint = withStorageErrors(
  "unarchivePoint",
  unarchivePointImpl,
);
