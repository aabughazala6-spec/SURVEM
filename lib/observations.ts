/**
 * Observation data-layer functions — SURVEM-PS-02 P-04 (§7).
 *
 * Same contract as lib/points.ts: every function returns the P-02
 * discriminated Result and is wrapped with `withStorageErrors`;
 * scope and role are enforced at the data layer through
 * `requireDatasetRole` — a non-member gets exactly the dataset
 * not-found error (AC-07). An archived project (F-03) or an archived
 * dataset (F-08) freezes all observation writes while reads stay
 * allowed (AC-06). Shared write mechanics live in lib/dataset-write.ts.
 *
 * D-05 — observations are IMMUTABLE raw-measurement evidence: there
 * is NO update function in this module, by design. A correction is a
 * NEW observation; rewriting raw measurements would destroy
 * reproducibility (deterministic-engine truth law). Do not add an
 * update function here. The only mutations are archive / unarchive
 * (§4.5), and those move `updatedAt` like every other record — the
 * "updatedAt == createdAt" line in §4.2 means no FIELD edit ever
 * moves it, because no field edit exists.
 *
 * Every accepted observation mutation is a material change to its
 * dataset (D-03 / D-12): the dataset version bumps by exactly 1 in
 * the same Dexie transaction as the write, via `nextVersion()`, with
 * an auto-generated changeNote unless the caller passes an explicit
 * one (validated at the boundary, F-04: not stored).
 *
 * Permissions (§6.5 matrix, P-06): every function gates on its
 * matrix row through `requireDatasetRole` (scope + role, before any
 * work) — writes admin/engineer only, reads any assigned member.
 *
 * `pointId` is optional by design (§4.6): an observation may be
 * recorded before its target point exists, and is then linked by
 * `targetCode`. When `pointId` IS given, it must name a point of the
 * SAME dataset — a point of another dataset (or a missing point)
 * fails exactly like a missing point. `targetCode` itself is never
 * checked against existing points: observations routinely precede
 * their points.
 */

import {
  bumpDatasetVersion,
  listDatasetRecords,
  paginate,
  requireDatasetWritable,
  type ListOptions,
} from "./dataset-write";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import { resolveActingUserId } from "./permissions";
import { getPoint } from "./points";
import { withStorageErrors } from "./storage-errors";
import { now } from "./time";
import type {
  Observation,
  ObservationMethod,
  ObservationStatus,
} from "./types";
import type { ValidationResult } from "./validation";
import { isUuid } from "./validation";
import { validateObservation } from "./validation-points";
import { validateDatasetEdit } from "./versioning";

export interface CreateObservationInput {
  targetCode: string;
  instrument: string;
  method: ObservationMethod;
  values: Record<string, number>;
  measuredAt: number;
  notes?: string;
  pointId?: string;
  sourceRecordId?: string;
  /**
   * Optional explicit changeNote for the dataset version bump (§5.2).
   * Auto-generated (`added observation for P-001`) when omitted.
   */
  changeNote?: string;
}

export interface ListObservationsOptions extends ListOptions {}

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

function pointNotFoundError(
  datasetId: string,
  pointId: string,
): { ok: false; errors: string[] } {
  return {
    ok: false,
    errors: [`point ${pointId} not found in dataset ${datasetId}`],
  };
}

/**
 * Create an observation (FR-07). `pointId`, when given, must name a
 * point of the same dataset; `targetCode` is required and is never
 * checked against existing points. The dataset version bumps by
 * exactly 1 in the same transaction as the write.
 */
async function createObservationImpl(
  projectId: string,
  datasetId: string,
  input: CreateObservationInput,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<Observation>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(projectId, datasetId, actor, "createObservation", dbInstance);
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
  if (input.pointId !== undefined) {
    const point = await getPoint(
      projectId,
      datasetId,
      input.pointId,
      dbInstance,
      actor,
    );
    if (!point.ok) {
      return pointNotFoundError(datasetId, input.pointId);
    }
  }
  const changeNote =
    input.changeNote ?? `added observation for ${input.targetCode.trim()}`;
  const noteCheck = validateDatasetEdit({
    dataChanged: true,
    changeNote,
  });
  if (!noteCheck.ok) return noteCheck;
  const stamp = now();
  const candidate: Observation = {
    id: crypto.randomUUID(),
    datasetId,
    ...(input.pointId !== undefined ? { pointId: input.pointId } : {}),
    targetCode: input.targetCode.trim(),
    instrument: input.instrument.trim(),
    method: input.method,
    values: input.values,
    measuredAt: input.measuredAt,
    ...(input.notes !== undefined ? { notes: input.notes } : {}),
    status: "active",
    ...(input.sourceRecordId !== undefined
      ? { sourceRecordId: input.sourceRecordId }
      : {}),
    createdBy: actor,
    createdAt: stamp,
    // D-05: observations are never edited — updatedAt == createdAt.
    updatedAt: stamp,
  };
  const validated = validateObservation(candidate);
  if (!validated.ok) {
    return validated;
  }
  return dbInstance.transaction(
    "rw",
    dbInstance.observations,
    dbInstance.datasets,
    async () => {
      await dbInstance.observations.add(validated.value);
      const bumped = await bumpDatasetVersion(
        dbInstance,
        projectId,
        datasetId,
        changeNote,
        stamp,
      );
      // Structural atomicity (P-08 m1): throw, don't return — a
      // returned error value would commit the transaction with the
      // observation already written. Unreachable in practice (the
      // dataset was just re-read by the pre-transaction gate in this
      // same serialized flow).
      if (!bumped.ok) throw new Error(bumped.errors.join("; "));
      return validated;
    },
  );
}

export const createObservation = withStorageErrors(
  "createObservation",
  createObservationImpl,
);

/**
 * List a dataset's observations in creation order. Active only by
 * default; `includeArchived` lists everything. Paginated (100/page
 * by default). Dataset-scoped query (PS-02 §6.3, P-08 F-01, v4):
 * `listDatasetRecords` — a bounded range on the
 * `[datasetId+status+createdAt]` compound index (active-only) or
 * `[datasetId+createdAt]` (includeArchived), no JS filter, +
 * offset/limit on the index cursor — so one page is O(page) in
 * both the single-dataset and multi-dataset cases. Reads work on
 * archived datasets (AC-06).
 */
async function listObservationsImpl(
  projectId: string,
  datasetId: string,
  options: ListObservationsOptions = {},
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<Observation[]>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(projectId, datasetId, actor, "viewObservation", dbInstance);
  if (!scope.ok) {
    return scope;
  }
  return listDatasetRecords(dbInstance.observations, datasetId, options);
}

export const listObservations = withStorageErrors(
  "listObservations",
  listObservationsImpl,
);

/**
 * Observations of one point (FR-07 / §4.6): the point must belong to
 * the dataset, or the call fails exactly like a missing point.
 */
async function listObservationsByPointImpl(
  projectId: string,
  datasetId: string,
  pointId: string,
  options: ListObservationsOptions = {},
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<Observation[]>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(projectId, datasetId, actor, "viewObservation", dbInstance);
  if (!scope.ok) {
    return scope;
  }
  const point = await getPoint(projectId, datasetId, pointId, dbInstance, actor);
  if (!point.ok) {
    return pointNotFoundError(datasetId, pointId);
  }
  const all = await dbInstance.observations
    .where("[datasetId+pointId]")
    .equals([datasetId, pointId])
    .sortBy("createdAt");
  const visible =
    options.includeArchived === true
      ? all
      : all.filter((observation) => observation.status === "active");
  return paginate(visible, options);
}

export const listObservationsByPoint = withStorageErrors(
  "listObservationsByPoint",
  listObservationsByPointImpl,
);

/**
 * Observations recorded against one field code (FR-07 / §4.6): the
 * human link while `pointId` does not exist yet. The code itself is
 * never checked against existing points — observations routinely
 * precede their points.
 */
async function listObservationsByTargetCodeImpl(
  projectId: string,
  datasetId: string,
  targetCode: string,
  options: ListObservationsOptions = {},
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<Observation[]>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(projectId, datasetId, actor, "viewObservation", dbInstance);
  if (!scope.ok) {
    return scope;
  }
  const all = await dbInstance.observations
    .where("[datasetId+targetCode]")
    .equals([datasetId, targetCode.trim()])
    .sortBy("createdAt");
  const visible =
    options.includeArchived === true
      ? all
      : all.filter((observation) => observation.status === "active");
  return paginate(visible, options);
}

export const listObservationsByTargetCode = withStorageErrors(
  "listObservationsByTargetCode",
  listObservationsByTargetCodeImpl,
);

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
    dbInstance.observations,
    dbInstance.datasets,
    async () => {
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
