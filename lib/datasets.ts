/**
 * Dataset data-layer functions — SURVEM-PS-01 P-03 (§7), permissions
 * enforced in P-06 (§6.3).
 *
 * Dataset scoping is enforced HERE, at the data layer, never in the UI
 * (spec §5.1 invariant 4, AC-03): every read or write that targets a
 * dataset takes both `projectId` and `datasetId`, and the record is only
 * touched when the two match. A wrong-scope access fails with the same
 * generic "not found" error as a missing record (AC-07).
 *
 * Permissions (§6.3, approved D-04) are enforced the same way: every
 * function takes the acting user as an explicit final parameter (the
 * local-user placeholder applies when the caller passes none), and
 * checks the matrix through lib/memberships.ts BEFORE doing any work.
 * Create / update / archive dataset: admin or engineer of the project.
 * Reads: any member. A non-member gets the not-found error (AC-07);
 * a member with the wrong role gets an explicit permission-denied error.
 *
 * F-01 (P-08 fix): name uniqueness (D-04) is atomic — the sibling-name
 * check and the add/put run in one Dexie readwrite transaction.
 * F-03 (owner decision 2026-12-04): an archived project freezes ALL
 * dataset writes until it is unarchived.
 *
 * Versioning follows the approved D-03 rule through lib/versioning.ts:
 * `version` starts at 1 and bumps only on a documented material change
 * to the engineering data. Archiving / unarchiving and metadata-only
 * edits never bump it. A material change without a `changeNote` is
 * rejected.
 *
 * No hard deletes (No Blind Deletion, §5.2 / FR-08): archive only.
 * Archiving a dataset keeps its data readable and changes nothing in
 * any other dataset (AC-06). Archiving a project does NOT cascade to
 * its datasets — each dataset keeps its own first-class state (§5.1.1).
 */

import { db, type SurvemDb } from "./db";
import { withStorageErrors } from "./storage-errors";
import {
  requireProjectAccess,
  requireProjectRole,
} from "./memberships";
import {
  PERMISSION_MATRIX,
  canPerform,
  datasetNotFoundError,
  permissionDeniedError,
  resolveActingUserId,
} from "./permissions";
import { getProjectById, requireProjectNotArchived } from "./projects";
import { now } from "./time";
import type {
  Dataset,
  DatasetSource,
  DatasetStatus,
  DatasetType,
} from "./types";
import {
  isUuid,
  validateDataset,
  validateDatasetScopedRecord,
  type ValidationResult,
} from "./validation";
import {
  nextVersion,
  validateDatasetEdit,
  type DatasetEdit,
} from "./versioning";

export interface CreateDatasetInput {
  projectId: string;
  name: string;
  type: DatasetType;
  ownerId: string;
  source: DatasetSource;
  sourceRecordId?: string;
  derivedFrom?: string;
}

/** Metadata and/or material edits to a Dataset (see DatasetEdit). */
export interface DatasetUpdate extends DatasetEdit {
  name?: string;
  type?: DatasetType;
  ownerId?: string;
  source?: DatasetSource;
  status?: DatasetStatus;
}

export interface ListDatasetsOptions {
  /**
   * Default false: archived datasets are hidden from the active
   * selection (AC-06). Pass true to list everything, data included.
   */
  includeArchived?: boolean;
}

function scopedNotFoundError(
  projectId: string,
  datasetId: string,
): { ok: false; errors: string[] } {
  return {
    ok: false,
    errors: [datasetNotFoundError(projectId, datasetId)],
  };
}

async function siblingNames(
  projectId: string,
  excludeId: string | undefined,
  dbInstance: SurvemDb,
): Promise<string[]> {
  const siblings = await dbInstance.datasets
    .where("projectId")
    .equals(projectId)
    .toArray();
  return siblings
    .filter((dataset) => dataset.id !== excludeId)
    .map((dataset) => dataset.name);
}

/**
 * Create a dataset (FR-04, FR-05). The parent project must exist, the
 * name must be unique within that project (D-04, case-insensitive on
 * trimmed names), and `type` must be a closed-enum value (D-02). New
 * datasets start as `draft` with `version` 1.
 *
 * Permissions: admin or engineer of the parent project. A non-member
 * gets the same "parent project not found" error as for a genuinely
 * missing parent (AC-07) — the parent check runs before the role
 * check, and its message is identical in both cases.
 */
async function createDatasetImpl(
  input: CreateDatasetInput,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<Dataset>> {
  const actor = resolveActingUserId(actingUserId);
  const parent = await getProjectById(input.projectId, dbInstance, actor);
  if (!parent.ok) {
    return {
      ok: false,
      errors: [
        `cannot create dataset: parent project ${input.projectId} not found`,
      ],
    };
  }
  const access = await requireProjectRole(
    input.projectId,
    actor,
    "createDataset",
    dbInstance,
  );
  if (!access.ok) {
    return access;
  }
  // F-03: an archived project freezes all dataset writes.
  const frozen = await requireProjectNotArchived(input.projectId, dbInstance, actor);
  if (!frozen.ok) return frozen;
  const stamp = now();
  const candidate: Dataset = {
    id: crypto.randomUUID(),
    projectId: input.projectId,
    name: input.name.trim(),
    type: input.type,
    status: "draft",
    version: 1,
    ownerId: input.ownerId,
    source: input.source,
    ...(input.sourceRecordId !== undefined
      ? { sourceRecordId: input.sourceRecordId }
      : {}),
    ...(input.derivedFrom !== undefined
      ? { derivedFrom: input.derivedFrom }
      : {}),
    createdAt: stamp,
    updatedAt: stamp,
  };
  // F-01: check + add in one Dexie transaction (see header).
  return dbInstance.transaction("rw", dbInstance.datasets, async () => {
    const names = await siblingNames(input.projectId, undefined, dbInstance);
    const validated = validateDataset(candidate, { siblingNames: names });
    if (!validated.ok) {
      return validated;
    }
    await dbInstance.datasets.add(validated.value);
    return validated;
  });
}

export const createDataset = withStorageErrors("createDataset", createDatasetImpl);

/**
 * List a project's datasets in creation order. A missing project is a
 * clear error, never a misleading empty list (FR-10). A non-member
 * gets exactly the same error (AC-07).
 */
async function listDatasetsImpl(
  projectId: string,
  options: ListDatasetsOptions = {},
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<Dataset[]>> {
  const actor = resolveActingUserId(actingUserId);
  const access = await requireProjectAccess(projectId, actor, dbInstance);
  if (!access.ok) {
    return access;
  }
  const parent = await getProjectById(projectId, dbInstance, actor);
  if (!parent.ok) {
    return parent;
  }
  if (options.includeArchived === true) {
    const all = await dbInstance.datasets
      .where("projectId")
      .equals(projectId)
      .sortBy("createdAt");
    return { ok: true, value: all };
  }
  // Non-archived list. Measured (P-07, AC-09): the compound-index
  // anyOf over [projectId+status] is the slow path — ~13 s for a
  // 5,000-row list at 50k total records under fake-indexeddb, and
  // ~0.55 s in real Chromium IndexedDB. The single-index query plus
  // an in-memory status filter returns the identical rows far faster
  // in both (~46 ms / ~0.24 s at the same size). Same result set,
  // same ordering; only the query shape changed.
  const all = await dbInstance.datasets
    .where("projectId")
    .equals(projectId)
    .sortBy("createdAt");
  return {
    ok: true,
    value: all.filter(
      (dataset) => dataset.status === "draft" || dataset.status === "active",
    ),
  };
}

export const listDatasets = withStorageErrors("listDatasets", listDatasetsImpl);

/**
 * Scoped read: the dataset is returned only when it belongs to the
 * given project. A dataset of another project fails exactly like a
 * missing one (AC-03, safe errors). A non-member fails exactly the
 * same way (AC-07).
 */
async function getDatasetByIdImpl(
  projectId: string,
  datasetId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<Dataset>> {
  if (!isUuid(projectId) || !isUuid(datasetId)) {
    return {
      ok: false,
      errors: ["projectId and datasetId must be valid UUIDs"],
    };
  }
  const actor = resolveActingUserId(actingUserId);
  const access = await requireProjectAccess(projectId, actor, dbInstance);
  if (!access.ok) {
    return scopedNotFoundError(projectId, datasetId);
  }
  const dataset = await dbInstance.datasets.get(datasetId);
  if (dataset === undefined || dataset.projectId !== projectId) {
    return scopedNotFoundError(projectId, datasetId);
  }
  return { ok: true, value: dataset };
}

export const getDatasetById = withStorageErrors("getDatasetById", getDatasetByIdImpl);

/**
 * Edit a dataset. Admin or engineer of the project. Metadata edits
 * (name, type, owner, source, status) never bump `version`; a material
 * edit (`dataChanged: true`) bumps it by exactly 1 and requires a
 * documenting `changeNote` (D-03 / AC-08). `sourceRecordId` /
 * `derivedFrom` are never modified silently: they are carried over
 * untouched unless a new value is passed explicitly. An archived
 * dataset can only be unarchived, like an archived project (FR-03,
 * applied here for consistency).
 */
async function updateDatasetImpl(
  projectId: string,
  datasetId: string,
  update: DatasetUpdate,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<Dataset>> {
  const actor = resolveActingUserId(actingUserId);
  // A non-member fails with the dataset-scoped not-found error (the
  // operation is dataset-scoped — the same string as for a missing
  // dataset), while a member with the wrong role gets the denial.
  // requireProjectRole would answer a non-member with the project
  // error, so the two checks are done separately here.
  const access = await requireProjectAccess(projectId, actor, dbInstance);
  if (!access.ok) {
    return scopedNotFoundError(projectId, datasetId);
  }
  if (!canPerform("updateDataset", access.role)) {
    return {
      ok: false,
      errors: [
        permissionDeniedError(
          "updateDataset",
          PERMISSION_MATRIX.updateDataset,
        ),
      ],
    };
  }
  // F-03: an archived project freezes all dataset writes.
  const frozen = await requireProjectNotArchived(projectId, dbInstance, actor);
  if (!frozen.ok) return frozen;
  const current = await getDatasetById(projectId, datasetId, dbInstance, actor);
  if (!current.ok) {
    return current;
  }
  const dataset = current.value;
  if (dataset.status === "archived" && update.status !== "active" && update.status !== "draft") {
    return {
      ok: false,
      errors: [
        "dataset is archived — unarchive it before editing",
      ],
    };
  }
  // F-04 (owner decision 2026-12-04): "documented" in D-03 is boundary-only —
  // the changeNote is validated here but not stored; version history is a later spec.
  const editCheck = validateDatasetEdit(update);
  if (!editCheck.ok) {
    return editCheck;
  }
  const merged: Dataset = {
    ...dataset,
    ...(update.name !== undefined ? { name: update.name.trim() } : {}),
    ...(update.type !== undefined ? { type: update.type } : {}),
    ...(update.ownerId !== undefined ? { ownerId: update.ownerId } : {}),
    ...(update.source !== undefined ? { source: update.source } : {}),
    ...(update.status !== undefined ? { status: update.status } : {}),
    version: nextVersion(dataset.version, update),
    updatedAt: now(),
  };
  // F-01: check + put in one transaction, as in createDatasetImpl.
  return dbInstance.transaction("rw", dbInstance.datasets, async () => {
    const names = await siblingNames(projectId, dataset.id, dbInstance);
    const validated = validateDataset(merged, { siblingNames: names });
    if (!validated.ok) {
      return validated;
    }
    await dbInstance.datasets.put(validated.value);
    return validated;
  });
}

export const updateDataset = withStorageErrors("updateDataset", updateDatasetImpl);

/**
 * Archive a dataset (FR-08, AC-06). Admin or engineer of the project.
 * Status-only change: the version does not move and the data stays
 * readable. Idempotent — but the role check runs first, so a non-admin
 * cannot "archive" even an already-archived dataset.
 */
async function archiveDatasetImpl(
  projectId: string,
  datasetId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<Dataset>> {
  const actor = resolveActingUserId(actingUserId);
  // Non-member: dataset-scoped not-found error (see updateDataset).
  // Wrong role: explicit denial.
  const access = await requireProjectAccess(projectId, actor, dbInstance);
  if (!access.ok) {
    return scopedNotFoundError(projectId, datasetId);
  }
  if (!canPerform("archiveDataset", access.role)) {
    return {
      ok: false,
      errors: [
        permissionDeniedError(
          "archiveDataset",
          PERMISSION_MATRIX.archiveDataset,
        ),
      ],
    };
  }
  // F-03: freeze check runs before the idempotent early return,
  // so archiving an already-archived dataset still fails.
  const frozen = await requireProjectNotArchived(projectId, dbInstance, actor);
  if (!frozen.ok) return frozen;
  const current = await getDatasetById(projectId, datasetId, dbInstance, actor);
  if (!current.ok) {
    return current;
  }
  if (current.value.status === "archived") {
    return current;
  }
  return updateDataset(
    projectId,
    datasetId,
    { status: "archived" },
    dbInstance,
    actor,
  );
}

export const archiveDataset = withStorageErrors("archiveDataset", archiveDatasetImpl);

/**
 * Unarchive a dataset (status back to `active`). Admin or engineer of
 * the project. Idempotent.
 */
async function unarchiveDatasetImpl(
  projectId: string,
  datasetId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<Dataset>> {
  const actor = resolveActingUserId(actingUserId);
  // Non-member: dataset-scoped not-found error (see updateDataset).
  // Wrong role: explicit denial.
  const access = await requireProjectAccess(projectId, actor, dbInstance);
  if (!access.ok) {
    return scopedNotFoundError(projectId, datasetId);
  }
  if (!canPerform("archiveDataset", access.role)) {
    return {
      ok: false,
      errors: [
        permissionDeniedError(
          "archiveDataset",
          PERMISSION_MATRIX.archiveDataset,
        ),
      ],
    };
  }
  // F-03: freeze check before the idempotent early return.
  const frozen = await requireProjectNotArchived(projectId, dbInstance, actor);
  if (!frozen.ok) return frozen;
  const current = await getDatasetById(projectId, datasetId, dbInstance, actor);
  if (!current.ok) {
    return current;
  }
  if (current.value.status !== "archived") {
    return current;
  }
  return updateDataset(projectId, datasetId, { status: "active" }, dbInstance, actor);
}

export const unarchiveDataset = withStorageErrors("unarchiveDataset", unarchiveDatasetImpl);

/**
 * Data-layer scope gate for future specs (Points, Observations,
 * Calculations, QA — FR-09 / AC-05). A record is accepted only when it
 * carries a `datasetId` AND that dataset exists AND the acting user is
 * a member of the dataset's project. A record without a `datasetId`,
 * one pointing at a missing dataset, or one pointing at a dataset in a
 * project the acting user cannot see is rejected here — never silently
 * attached to a default or current dataset, and never with an error
 * that reveals the dataset's existence to a non-member (AC-07).
 */
async function resolveDatasetScopeImpl(
  input: unknown,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<{ datasetId: string }>> {
  const scoped = validateDatasetScopedRecord(input);
  if (!scoped.ok) {
    return scoped;
  }
  const dataset = await dbInstance.datasets.get(scoped.value.datasetId);
  if (dataset === undefined) {
    return {
      ok: false,
      errors: [
        `dataset ${scoped.value.datasetId} not found — cannot attach a record to a missing Dataset (AC-05)`,
      ],
    };
  }
  const actor = resolveActingUserId(actingUserId);
  const access = await requireProjectAccess(
    dataset.projectId,
    actor,
    dbInstance,
  );
  if (!access.ok) {
    // Identical string to the missing-dataset case above: a
    // non-member learns nothing about the dataset's existence.
    return {
      ok: false,
      errors: [
        `dataset ${scoped.value.datasetId} not found — cannot attach a record to a missing Dataset (AC-05)`,
      ],
    };
  }
  return { ok: true, value: { datasetId: scoped.value.datasetId } };
}

export const resolveDatasetScope = withStorageErrors("resolveDatasetScope", resolveDatasetScopeImpl);
