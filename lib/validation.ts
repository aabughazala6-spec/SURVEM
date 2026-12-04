/**
 * Hand-written runtime validation for Project and Dataset — SURVEM-PS-01
 * P-02 (§7). No validator library is used (deliberate: the stack table in
 * §6.1 lists no validator dep, and hand-written guards keep the
 * Project/Dataset contract explicit and reviewable).
 *
 * Every validator returns a discriminated result instead of throwing, so
 * callers must handle the failure branch:
 *   { ok: true, value } | { ok: false, errors: string[] }
 */

import {
  CRS_FAMILIES,
  DATASET_STATUSES,
  DATASET_TYPES,
  PROJECT_ROLES,
  PROJECT_STATUSES,
  type CrsDescriptor,
  type Dataset,
  type DatasetScopedRecord,
  type DatasetVersionedRecord,
  type Project,
  type ProjectMembership,
} from "./types";

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; errors: string[] };

export function failure(errors: string[]): { ok: false; errors: string[] } {
  return { ok: false, errors };
}

export function success<T>(value: T): { ok: true; value: T } {
  return { ok: true, value };
}

// ---------------------------------------------------------------------------
// Primitive guards
// ---------------------------------------------------------------------------

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIntegerAtLeast(value: unknown, min: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min;
}

export function isTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

// ---------------------------------------------------------------------------
// Project (§4.1)
// ---------------------------------------------------------------------------

export function validateProject(input: unknown): ValidationResult<Project> {
  const errors: string[] = [];

  if (!isRecord(input)) {
    return failure(["project must be an object"]);
  }

  if (!isUuid(input.id)) {
    errors.push("id must be a valid UUID");
  }
  if (!isNonEmptyString(input.name)) {
    errors.push("name is required and must be a non-empty string");
  }
  if (input.description !== undefined && typeof input.description !== "string") {
    errors.push("description must be a string when present");
  }
  if (
    typeof input.status !== "string" ||
    !(PROJECT_STATUSES as readonly string[]).includes(input.status)
  ) {
    errors.push(
      `status must be one of: ${PROJECT_STATUSES.join(", ")}`,
    );
  }
  if (!isNonEmptyString(input.createdBy)) {
    errors.push("createdBy is required and must be a non-empty string");
  }
  if (!isTimestamp(input.createdAt)) {
    errors.push("createdAt must be a non-negative finite number (epoch ms)");
  }
  if (!isTimestamp(input.updatedAt)) {
    errors.push("updatedAt must be a non-negative finite number (epoch ms)");
  }

  if (errors.length > 0) {
    return failure(errors);
  }
  return success(input as unknown as Project);
}

// ---------------------------------------------------------------------------
// Dataset (§4.2)
// ---------------------------------------------------------------------------

export interface ValidateDatasetOptions {
  /**
   * Names of the OTHER datasets in the same project (siblings). The
   * candidate's own name must not collide with any of them (D-04:
   * name unique within its project). Pass [] when creating the first
   * dataset of a project. Comparison is case-insensitive on trimmed
   * names — "Field A" and "field a" are the same name for this rule.
   */
  siblingNames: readonly string[];
}

export function validateDataset(
  input: unknown,
  options: ValidateDatasetOptions,
): ValidationResult<Dataset> {
  const errors: string[] = [];

  if (!isRecord(input)) {
    return failure(["dataset must be an object"]);
  }

  if (!isUuid(input.id)) {
    errors.push("id must be a valid UUID");
  }
  if (!isUuid(input.projectId)) {
    errors.push("projectId is required and must be a valid UUID");
  }

  if (!isNonEmptyString(input.name)) {
    errors.push("name is required and must be a non-empty string");
  } else {
    const normalized = input.name.trim().toLowerCase();
    const clash = options.siblingNames.some(
      (sibling) =>
        typeof sibling === "string" &&
        sibling.trim().toLowerCase() === normalized,
    );
    if (clash) {
      errors.push(
        `name "${input.name.trim()}" already exists in this project (names must be unique within a project, D-04)`,
      );
    }
  }

  if (
    typeof input.type !== "string" ||
    !(DATASET_TYPES as readonly string[]).includes(input.type)
  ) {
    errors.push(
      `type must be one of the closed enum values: ${DATASET_TYPES.join(", ")} (D-02)`,
    );
  }
  if (
    typeof input.status !== "string" ||
    !(DATASET_STATUSES as readonly string[]).includes(input.status)
  ) {
    errors.push(
      `status must be one of: ${DATASET_STATUSES.join(", ")}`,
    );
  }
  if (!isIntegerAtLeast(input.version, 1)) {
    errors.push("version must be an integer starting at 1");
  }
  if (!isNonEmptyString(input.ownerId)) {
    errors.push("ownerId is required and must be a non-empty string");
  }

  if (!isRecord(input.source)) {
    errors.push("source is required and must be an object");
  } else if (!isNonEmptyString(input.source.kind)) {
    errors.push("source.kind is required and must be a non-empty string");
  } else if (
    input.source.reference !== undefined &&
    typeof input.source.reference !== "string"
  ) {
    errors.push("source.reference must be a string when present");
  }

  if (
    input.sourceRecordId !== undefined &&
    !isNonEmptyString(input.sourceRecordId)
  ) {
    errors.push("sourceRecordId must be a non-empty string when present");
  }
  if (
    input.derivedFrom !== undefined &&
    !isNonEmptyString(input.derivedFrom)
  ) {
    errors.push("derivedFrom must be a non-empty string when present");
  }
  // PS-02 §4.3: optional CRS descriptor. A Dataset without `crs` stays
  // valid (pre-PS-02 datasets have none); when present it must be a
  // well-formed descriptor.
  if (input.crs !== undefined) {
    const crs = validateCrsDescriptor(input.crs);
    if (!crs.ok) {
      errors.push(...crs.errors.map((e) => `crs: ${e}`));
    }
  }
  if (!isTimestamp(input.createdAt)) {
    errors.push("createdAt must be a non-negative finite number (epoch ms)");
  }
  if (!isTimestamp(input.updatedAt)) {
    errors.push("updatedAt must be a non-negative finite number (epoch ms)");
  }

  if (errors.length > 0) {
    return failure(errors);
  }
  return success(input as unknown as Dataset);
}

// ---------------------------------------------------------------------------
// Project membership (§6.3, P-06)
// ---------------------------------------------------------------------------

export function validateMembership(
  input: unknown,
): ValidationResult<ProjectMembership> {
  const errors: string[] = [];

  if (!isRecord(input)) {
    return failure(["membership must be an object"]);
  }

  if (!isUuid(input.id)) {
    errors.push("id must be a valid UUID");
  }
  if (!isUuid(input.projectId)) {
    errors.push("projectId is required and must be a valid UUID");
  }
  if (!isNonEmptyString(input.userId)) {
    errors.push("userId is required and must be a non-empty string");
  }
  if (
    typeof input.role !== "string" ||
    !(PROJECT_ROLES as readonly string[]).includes(input.role)
  ) {
    errors.push(
      `role must be one of: ${PROJECT_ROLES.join(", ")}`,
    );
  }
  if (!isTimestamp(input.createdAt)) {
    errors.push("createdAt must be a non-negative finite number (epoch ms)");
  }
  if (!isTimestamp(input.updatedAt)) {
    errors.push("updatedAt must be a non-negative finite number (epoch ms)");
  }

  if (errors.length > 0) {
    return failure(errors);
  }
  return success(input as unknown as ProjectMembership);
}

// ---------------------------------------------------------------------------
// Dataset-scoped records (§4.3 / FR-09 / AC-05)
// ---------------------------------------------------------------------------

/**
 * Rejects any engineering record that does not carry a `datasetId`.
 * Used by every future spec (Points, Observations, Calculations, QA)
 * at the data layer — never rely on the UI to attach the scope.
 */
export function validateDatasetScopedRecord(
  input: unknown,
): ValidationResult<DatasetScopedRecord> {
  if (!isRecord(input)) {
    return failure(["record must be an object"]);
  }
  if (!isNonEmptyString(input.datasetId)) {
    return failure([
      "datasetId is required — an engineering record must belong to a Dataset (FR-09)",
    ]);
  }
  return success({ datasetId: input.datasetId });
}

/**
 * Calculations and QA/QC results must record the `datasetVersion` they
 * ran against, so the result stays reproducible and auditable (§4.3).
 */
export function validateDatasetVersionedRecord(
  input: unknown,
): ValidationResult<DatasetVersionedRecord> {
  const scope = validateDatasetScopedRecord(input);
  if (!scope.ok) {
    return scope;
  }
  if (!isRecord(input)) {
    return failure(["record must be an object"]);
  }
  if (!isIntegerAtLeast(input.datasetVersion, 1)) {
    return failure([
      "datasetVersion is required and must be an integer starting at 1",
    ]);
  }
  return success({
    datasetId: scope.value.datasetId,
    datasetVersion: input.datasetVersion,
  });
}

// ---------------------------------------------------------------------------
// NOTE: validatePoint / validateObservation live in
// ./validation-points.ts — this file would otherwise exceed the
// 500-line Baseline rule. validateCrsDescriptor stays here because
// validateDataset calls it.

// CRS descriptor (§4.4)
// ---------------------------------------------------------------------------

export function validateCrsDescriptor(
  input: unknown,
): ValidationResult<CrsDescriptor> {
  const errors: string[] = [];

  if (!isRecord(input)) {
    return failure(["crs descriptor must be an object"]);
  }

  if (!isNonEmptyString(input.id)) {
    errors.push("crs.id is required and must be a non-empty string");
  }
  if (!isNonEmptyString(input.name)) {
    errors.push("crs.name is required and must be a non-empty string");
  }
  if (
    typeof input.family !== "string" ||
    !(CRS_FAMILIES as readonly string[]).includes(input.family)
  ) {
    errors.push(
      `crs.family must be one of: ${CRS_FAMILIES.join(", ")}`,
    );
  }
  if (
    input.towgs84 !== undefined &&
    typeof input.towgs84 !== "string"
  ) {
    errors.push("crs.towgs84 must be a string when present");
  }

  if (errors.length > 0) {
    return failure(errors);
  }
  return success(input as unknown as CrsDescriptor);
}

// ---------------------------------------------------------------------------
