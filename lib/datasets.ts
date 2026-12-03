/**
 * Dataset data-layer functions — SURVEM-PS-01 P-03 (§7).
 *
 * Dataset scoping is enforced HERE, at the data layer, never in the UI
 * (spec §5.1 invariant 4, AC-03): every read or write that targets a
 * dataset takes both `projectId` and `datasetId`, and the record is only
 * touched when the two match. An operation on Dataset A can never
 * silently read or modify Dataset B — a wrong-scope access fails with
 * the same generic "not found" error as a missing record, so it also
 * leaks nothing about other projects' data (spec §6.3 safe errors).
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
import { getProjectById } from "./projects";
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

function now(): number {
  return Date.now();
}

function scopedNotFoundError(
  projectId: string,
  datasetId: string,
): { ok: false; errors: string[] } {
  return {
    ok: false,
    errors: [`dataset ${datasetId} not found in project ${projectId}`],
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
 */
export async function createDataset(
  input: CreateDatasetInput,
  dbInstance: SurvemDb = db,
): Promise<ValidationResult<Dataset>> {
  const parent = await getProjectById(input.projectId, dbInstance);
  if (!parent.ok) {
    return {
      ok: false,
      errors: [
        `cannot create dataset: parent project ${input.projectId} not found`,
      ],
    };
  }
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
  const names = await siblingNames(input.projectId, undefined, dbInstance);
  const validated = validateDataset(candidate, { siblingNames: names });
  if (!validated.ok) {
    return validated;
  }
  await dbInstance.datasets.add(validated.value);
  return validated;
}

/**
 * List a project's datasets in creation order. A missing project is a
 * clear error, never a misleading empty list (FR-10).
 */
export async function listDatasets(
  projectId: string,
  options: ListDatasetsOptions = {},
  dbInstance: SurvemDb = db,
): Promise<ValidationResult<Dataset[]>> {
  const parent = await getProjectById(projectId, dbInstance);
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
  const active = await dbInstance.datasets
    .where("[projectId+status]")
    .anyOf([
      [projectId, "draft"],
      [projectId, "active"],
    ])
    .sortBy("createdAt");
  return { ok: true, value: active };
}

/**
 * Scoped read: the dataset is returned only when it belongs to the
 * given project. A dataset of another project fails exactly like a
 * missing one (AC-03, safe errors).
 */
export async function getDatasetById(
  projectId: string,
  datasetId: string,
  dbInstance: SurvemDb = db,
): Promise<ValidationResult<Dataset>> {
  if (!isUuid(projectId) || !isUuid(datasetId)) {
    return {
      ok: false,
      errors: ["projectId and datasetId must be valid UUIDs"],
    };
  }
  const dataset = await dbInstance.datasets.get(datasetId);
  if (dataset === undefined || dataset.projectId !== projectId) {
    return scopedNotFoundError(projectId, datasetId);
  }
  return { ok: true, value: dataset };
}

/**
 * Edit a dataset. Metadata edits (name, type, owner, source, status)
 * never bump `version`; a material edit (`dataChanged: true`) bumps it
 * by exactly 1 and requires a documenting `changeNote` (D-03 / AC-08).
 * `sourceRecordId` / `derivedFrom` are never modified silently: they
 * are carried over untouched unless a new value is passed explicitly.
 * An archived dataset can only be unarchived, like an archived project
 * (FR-03, applied here for consistency).
 */
export async function updateDataset(
  projectId: string,
  datasetId: string,
  update: DatasetUpdate,
  dbInstance: SurvemDb = db,
): Promise<ValidationResult<Dataset>> {
  const current = await getDatasetById(projectId, datasetId, dbInstance);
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
  const names = await siblingNames(projectId, dataset.id, dbInstance);
  const validated = validateDataset(merged, { siblingNames: names });
  if (!validated.ok) {
    return validated;
  }
  await dbInstance.datasets.put(validated.value);
  return validated;
}

/**
 * Archive a dataset (FR-08, AC-06). Status-only change: the version
 * does not move and the data stays readable. Idempotent.
 */
export async function archiveDataset(
  projectId: string,
  datasetId: string,
  dbInstance: SurvemDb = db,
): Promise<ValidationResult<Dataset>> {
  const current = await getDatasetById(projectId, datasetId, dbInstance);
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
  );
}

/** Unarchive a dataset (status back to `active`). Idempotent. */
export async function unarchiveDataset(
  projectId: string,
  datasetId: string,
  dbInstance: SurvemDb = db,
): Promise<ValidationResult<Dataset>> {
  const current = await getDatasetById(projectId, datasetId, dbInstance);
  if (!current.ok) {
    return current;
  }
  if (current.value.status !== "archived") {
    return current;
  }
  return updateDataset(projectId, datasetId, { status: "active" }, dbInstance);
}

/**
 * Data-layer scope gate for future specs (Points, Observations,
 * Calculations, QA — FR-09 / AC-05). A record is accepted only when it
 * carries a `datasetId` AND that dataset exists. A record without a
 * `datasetId`, or one pointing at a missing dataset, is rejected here —
 * never silently attached to a default or current dataset.
 */
export async function resolveDatasetScope(
  input: unknown,
  dbInstance: SurvemDb = db,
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
  return { ok: true, value: { datasetId: scoped.value.datasetId } };
}
