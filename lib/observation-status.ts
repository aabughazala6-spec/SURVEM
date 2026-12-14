/**
 * Observation read-by-id and archive / unarchive — SURVEM-PS-02 P-04 (§7).
 *
 * Split out of lib/observations.ts (500-line rule): `getObservation`
 * plus the status mutations live here; `lib/observations.ts` keeps
 * create + list and re-exports these three names, so existing
 * import sites are unchanged. `setObservationStatus` is the only
 * observation mutation besides create (D-05 — no field edit exists).
 *
 * Archive / unarchive are material changes (version +1) and are
 * idempotent — but the freeze checks run first, so a write in a
 * frozen dataset still fails. The in-transaction freeze re-check
 * (`openDatasetForWrite`) and membership re-check
 * (`requireMembershipInTransaction`) close the mid-write windows
 * (PS-03 §5.1.6, PS-04 P-07 M2); observations carry no CRS, so the
 * freeze re-check requires none (see `openDatasetForWrite`).
 */

import {
  bumpDatasetVersion,
  openDatasetForWrite,
  requireDatasetWritable,
  requireMembershipInTransaction,
} from "./dataset-write";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import { resolveActingUserId } from "./permissions";
import { writeSyncHook } from "./sync-hooks";
import { withStorageErrors } from "./storage-errors";
import { now } from "./time";
import type { Observation, ObservationStatus } from "./types";
import type { ValidationResult } from "./validation";
import { isUuid } from "./validation";
import { validateDatasetEdit } from "./versioning";

function observationNotFoundError(
  datasetId: string,
  observationId: string,
): { ok: false; errors: string[] } {
  return {
    ok: false,
    errors: [
      `observation ${observationId} not found in dataset ${datasetId}`,
    ],
  };
}

/**
 * Scoped read: the observation is returned only when it belongs to
 * the given dataset of the given project. An observation of another
 * dataset fails exactly like a missing one (AC-03); a non-member
 * fails with the dataset not-found error (AC-07).
 */
async function getObservationImpl(
  projectId: string,
  datasetId: string,
  observationId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<Observation>> {
  if (!isUuid(projectId) || !isUuid(datasetId) || !isUuid(observationId)) {
    return {
      ok: false,
      errors: ["projectId, datasetId and observationId must be valid UUIDs"],
    };
  }
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(projectId, datasetId, actor, "viewObservation", dbInstance);
  if (!scope.ok) {
    return scope;
  }
  const observation = await dbInstance.observations.get(observationId);
  if (observation === undefined || observation.datasetId !== datasetId) {
    return observationNotFoundError(datasetId, observationId);
  }
  return { ok: true, value: observation };
}

export const getObservation = withStorageErrors(
  "getObservation",
  getObservationImpl,
);

/**
 * Archive / unarchive an observation (FR-07, §4.5): `active` <->
 * `archived` only, no delete, no edit. Both are material changes
 * (version +1). Idempotent — but the freeze checks run first, so a
 * write in a frozen dataset still fails.
 */
async function setObservationStatus(
  projectId: string,
  datasetId: string,
  observationId: string,
  status: ObservationStatus,
  dbInstance: SurvemDb,
  actor: string,
  changeNote?: string,
): Promise<ValidationResult<Observation>> {
  const scope = await requireDatasetRole(projectId, datasetId, actor, "archiveObservation", dbInstance);
  if (!scope.ok) {
    return scope;
  }
  const writable = await requireDatasetWritable(
    projectId,
    scope.value,
    dbInstance,
    actor,
    "observations",
  );
  if (!writable.ok) return writable;
  const current = await getObservation(
    projectId,
    datasetId,
    observationId,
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
  const note = changeNote ?? `${verb} observation for ${current.value.targetCode}`;
  const noteCheck = validateDatasetEdit({
    dataChanged: true,
    changeNote: note,
  });
  if (!noteCheck.ok) return noteCheck;
  const stamp = now();
  const updated: Observation = {
    ...current.value,
    status,
    // D-05: observations are never edited — but an archive changes the
    // status, so `updatedAt` moves here (and only here).
    updatedAt: stamp,
  };
  return dbInstance.transaction(
    "rw",
    [
      dbInstance.observations,
      dbInstance.datasets,
      // `memberships` (membership re-check, P-07 M2) and `projects`
    // (freeze re-check, openDatasetForWrite) are in scope: a
    // table read inside a Dexie transaction must be in scope.
      dbInstance.memberships,
      dbInstance.projects,
      dbInstance.syncOutbox,
      dbInstance.auditLog,
    ],
    async () => {
      // Freeze re-check inside the transaction (freeze-gap fix).
      // No CRS required: observations carry no CRS, and the
      // pre-transaction path has no CRS gate either.
      const dataset = await openDatasetForWrite(
        dbInstance,
        projectId,
        datasetId,
        undefined,
        "observations",
      );
      if (!dataset.ok) return dataset;
      // Membership + role re-check inside the transaction (PS-04
      // P-07 M2): the actor may have been removed or demoted after
      // the pre-transaction gate. Same wording as the gate.
      const membership = await requireMembershipInTransaction(
        dbInstance,
        projectId,
        datasetId,
        actor,
        "archiveObservation",
      );
      if (!membership.ok) return membership;
      await dbInstance.observations.put(updated);
      const bumped = await bumpDatasetVersion(
        dbInstance,
        projectId,
        datasetId,
        note,
        stamp,
      );
      // Structural atomicity (P-08 m1): throw, don't return — see
      // createObservation above.
      if (!bumped.ok) throw new Error(bumped.errors.join("; "));
      await writeSyncHook(dbInstance, {
        projectId,
        datasetId,
        actorId: actor,
        action:
          status === "archived"
            ? "observation.archive"
            : "observation.unarchive",
        entity: "observations",
        recordId: observationId,
        intents: [
          { entity: "observations", recordId: observationId, datasetId, datasetVersion: bumped.value.version },
          { entity: "datasets", recordId: datasetId, datasetId, datasetVersion: bumped.value.version },
        ],
        details: {
          targetCode: updated.targetCode,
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

async function archiveObservationImpl(
  projectId: string,
  datasetId: string,
  observationId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
  changeNote?: string,
): Promise<ValidationResult<Observation>> {
  return setObservationStatus(
    projectId,
    datasetId,
    observationId,
    "archived",
    dbInstance,
    resolveActingUserId(actingUserId),
    changeNote,
  );
}

export const archiveObservation = withStorageErrors(
  "archiveObservation",
  archiveObservationImpl,
);

async function unarchiveObservationImpl(
  projectId: string,
  datasetId: string,
  observationId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
  changeNote?: string,
): Promise<ValidationResult<Observation>> {
  return setObservationStatus(
    projectId,
    datasetId,
    observationId,
    "active",
    dbInstance,
    resolveActingUserId(actingUserId),
    changeNote,
  );
}

export const unarchiveObservation = withStorageErrors(
  "unarchiveObservation",
  unarchiveObservationImpl,
);
