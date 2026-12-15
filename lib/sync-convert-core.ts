/**
 * Core record converters — SURVEM-PS-10 P-02 (§4.1, §6.3).
 *
 * PURE, round-trip tested: projects, datasets, memberships, points,
 * observations and the audit log — the six entities whose cloud
 * tables already exist (migration 0001). The post-PS-02 run records
 * (imports / traverses / QA / exports, migration 0004) convert in
 * lib/sync-convert-records.ts. Local ids are the cloud ids (D-111):
 * conversion never renumbers, never converts CRS, never touches a
 * coordinate (§4.5).
 */

import { LOCAL_USER_ID } from "./local-user";
import { validateGpsMarkShape } from "./field-validate";
import {
  asCloudRow,
  cloneJson,
  epochToIso,
  isoToEpoch,
  optCloneJson,
  optString,
  reqEnum,
  reqFiniteNumber,
  reqString,
  type CloudRow,
} from "./sync-convert-shared";
import {
  AUDIT_CLOUD_TABLES,
  SyncError,
  isAuditAction,
  type AuditEntity,
  type AuditEntry,
} from "./sync-types";
import {
  DATASET_STATUSES,
  DATASET_TYPES,
  HEIGHT_KINDS,
  OBSERVATION_METHODS,
  OBSERVATION_STATUSES,
  POINT_ORIGINS,
  POINT_STATUSES,
  PROJECT_ROLES,
  PROJECT_STATUSES,
  type Dataset,
  type Observation,
  type Project,
  type ProjectMembership,
  type SurveyPoint,
} from "./types";

// --- projects ---------------------------------------------------------------

export function projectToCloud(project: Project): CloudRow {
  const id = reqString("local", "projects", undefined, "id", project.id);
  return {
    id,
    name: reqString("local", "projects", id, "name", project.name),
    description: project.description ?? null,
    status: reqEnum("local", "projects", id, "status", project.status, PROJECT_STATUSES),
    created_by: reqString("local", "projects", id, "createdBy", project.createdBy),
    created_at: epochToIso("projects", id, "createdAt", project.createdAt),
    updated_at: epochToIso("projects", id, "updatedAt", project.updatedAt),
  };
}

export function projectFromCloud(value: unknown): Project {
  const row = asCloudRow("projects", value);
  const id = reqString("cloud", "projects", undefined, "id", row.id);
  const description = optString("cloud", "projects", id, "description", row.description);
  return {
    id,
    name: reqString("cloud", "projects", id, "name", row.name),
    ...(description !== undefined ? { description } : {}),
    status: reqEnum("cloud", "projects", id, "status", row.status, PROJECT_STATUSES),
    createdBy: reqString("cloud", "projects", id, "created_by", row.created_by),
    createdAt: isoToEpoch("projects", id, "created_at", row.created_at),
    updatedAt: isoToEpoch("projects", id, "updated_at", row.updated_at),
  };
}

// --- datasets ---------------------------------------------------------------

export function datasetToCloud(dataset: Dataset): CloudRow {
  const id = reqString("local", "datasets", undefined, "id", dataset.id);
  const version = reqFiniteNumber("local", "datasets", id, "version", dataset.version);
  if (!Number.isInteger(version) || version < 1) {
    throw new SyncError(
      "invalid-local-record",
      `datasets record ${id} cannot sync: version must be an integer >= 1 (D-03)`,
      { entity: "datasets", recordId: id },
    );
  }
  return {
    id,
    project_id: reqString("local", "datasets", id, "projectId", dataset.projectId),
    name: reqString("local", "datasets", id, "name", dataset.name),
    type: reqEnum("local", "datasets", id, "type", dataset.type, DATASET_TYPES),
    status: reqEnum("local", "datasets", id, "status", dataset.status, DATASET_STATUSES),
    version,
    owner_id: reqString("local", "datasets", id, "ownerId", dataset.ownerId),
    source: cloneJson("local", "datasets", id, "source", dataset.source),
    crs: dataset.crs === undefined ? null : cloneJson("local", "datasets", id, "crs", dataset.crs),
    source_record_id: dataset.sourceRecordId ?? null,
    derived_from: dataset.derivedFrom ?? null,
    created_at: epochToIso("datasets", id, "createdAt", dataset.createdAt),
    updated_at: epochToIso("datasets", id, "updatedAt", dataset.updatedAt),
  };
}

export function datasetFromCloud(value: unknown): Dataset {
  const row = asCloudRow("datasets", value);
  const id = reqString("cloud", "datasets", undefined, "id", row.id);
  const version = reqFiniteNumber("cloud", "datasets", id, "version", row.version);
  if (!Number.isInteger(version) || version < 1) {
    throw new SyncError(
      "invalid-cloud-record",
      `datasets record ${id} cannot sync: version must be an integer >= 1 (D-03)`,
      { entity: "datasets", recordId: id },
    );
  }
  const crs = optCloneJson<Dataset["crs"]>("cloud", "datasets", id, "crs", row.crs as Dataset["crs"]);
  const sourceRecordId = optString("cloud", "datasets", id, "source_record_id", row.source_record_id);
  const derivedFrom = optString("cloud", "datasets", id, "derived_from", row.derived_from);
  return {
    id,
    projectId: reqString("cloud", "datasets", id, "project_id", row.project_id),
    name: reqString("cloud", "datasets", id, "name", row.name),
    type: reqEnum("cloud", "datasets", id, "type", row.type, DATASET_TYPES),
    status: reqEnum("cloud", "datasets", id, "status", row.status, DATASET_STATUSES),
    version,
    ownerId: reqString("cloud", "datasets", id, "owner_id", row.owner_id),
    source: cloneJson<Dataset["source"]>("cloud", "datasets", id, "source", row.source as Dataset["source"]),
    ...(crs !== undefined ? { crs } : {}),
    ...(sourceRecordId !== undefined ? { sourceRecordId } : {}),
    ...(derivedFrom !== undefined ? { derivedFrom } : {}),
    createdAt: isoToEpoch("datasets", id, "created_at", row.created_at),
    updatedAt: isoToEpoch("datasets", id, "updated_at", row.updated_at),
  };
}

// --- memberships --------------------------------------------------------------

export function membershipToCloud(membership: ProjectMembership): CloudRow {
  const id = reqString("local", "memberships", undefined, "id", membership.id);
  return {
    id,
    project_id: reqString("local", "memberships", id, "projectId", membership.projectId),
    user_id: reqString("local", "memberships", id, "userId", membership.userId),
    role: reqEnum("local", "memberships", id, "role", membership.role, PROJECT_ROLES),
    created_at: epochToIso("memberships", id, "createdAt", membership.createdAt),
    updated_at: epochToIso("memberships", id, "updatedAt", membership.updatedAt),
  };
}

export function membershipFromCloud(value: unknown): ProjectMembership {
  const row = asCloudRow("memberships", value);
  const id = reqString("cloud", "memberships", undefined, "id", row.id);
  return {
    id,
    projectId: reqString("cloud", "memberships", id, "project_id", row.project_id),
    userId: reqString("cloud", "memberships", id, "user_id", row.user_id),
    role: reqEnum("cloud", "memberships", id, "role", row.role, PROJECT_ROLES),
    createdAt: isoToEpoch("memberships", id, "created_at", row.created_at),
    updatedAt: isoToEpoch("memberships", id, "updated_at", row.updated_at),
  };
}

// --- points -------------------------------------------------------------------

export function pointToCloud(point: SurveyPoint): CloudRow {
  const id = reqString("local", "points", undefined, "id", point.id);
  const gpsProblems = validateGpsMarkShape(point.gps);
  if (gpsProblems.length > 0 || (point.gps !== undefined && point.origin !== "field")) {
    throw new SyncError(
      "invalid-local-record",
      `points record ${id} cannot sync: ${[...gpsProblems, ...(point.gps !== undefined && point.origin !== "field" ? ['gps mark requires origin "field" (D-238)'] : [])].join("; ")}`,
      { entity: "points", recordId: id },
    );
  }
  return {
    id,
    dataset_id: reqString("local", "points", id, "datasetId", point.datasetId),
    code: reqString("local", "points", id, "code", point.code),
    easting: reqFiniteNumber("local", "points", id, "easting", point.easting),
    northing: reqFiniteNumber("local", "points", id, "northing", point.northing),
    elevation:
      point.elevation === null
        ? null
        : reqFiniteNumber("local", "points", id, "elevation", point.elevation),
    height_kind: reqEnum("local", "points", id, "heightKind", point.heightKind, HEIGHT_KINDS),
    crs: reqString("local", "points", id, "crs", point.crs),
    description: point.description ?? null,
    accuracy:
      point.accuracy === undefined
        ? null
        : cloneJson("local", "points", id, "accuracy", point.accuracy),
    // PS-18 D-238: gps column arrives with migration 0011.
    // Emit the key ONLY when a mark exists, so pre-0011 point
    // pushes stay byte-identical; a marked point holds by
    // name while 0011 is pending (sync-push-missing-hold).
    ...(point.gps !== undefined
      ? { gps: cloneJson("local", "points", id, "gps", point.gps) }
      : {}),
    // `adjusted` included (PS-05 D-45): cloud acceptance is migration
    // 0004's widened CHECK; before it, the cloud refusal is a named
    // rejection, never a silent rewrite of the origin (§8).
    origin: reqEnum("local", "points", id, "origin", point.origin, POINT_ORIGINS),
    status: reqEnum("local", "points", id, "status", point.status, POINT_STATUSES),
    source_record_id: point.sourceRecordId ?? null,
    derived_from: point.derivedFrom ?? null,
    created_by: reqString("local", "points", id, "createdBy", point.createdBy),
    created_at: epochToIso("points", id, "createdAt", point.createdAt),
    updated_at: epochToIso("points", id, "updatedAt", point.updatedAt),
  };
}

export function pointFromCloud(value: unknown): SurveyPoint {
  const row = asCloudRow("points", value);
  const id = reqString("cloud", "points", undefined, "id", row.id);
  const description = optString("cloud", "points", id, "description", row.description);
  const accuracy = optCloneJson<SurveyPoint["accuracy"]>(
    "cloud", "points", id, "accuracy", row.accuracy as SurveyPoint["accuracy"],
  );
  const gps = optCloneJson<SurveyPoint["gps"]>(
    "cloud", "points", id, "gps", row.gps as SurveyPoint["gps"],
  );
  const gpsProblems = validateGpsMarkShape(gps);
  if (gpsProblems.length > 0) {
    throw new SyncError(
      "invalid-cloud-record",
      `points record ${id} cannot sync: ${gpsProblems.join("; ")}`,
      { entity: "points", recordId: id },
    );
  }
  const sourceRecordId = optString("cloud", "points", id, "source_record_id", row.source_record_id);
  const derivedFrom = optString("cloud", "points", id, "derived_from", row.derived_from);
  return {
    id,
    datasetId: reqString("cloud", "points", id, "dataset_id", row.dataset_id),
    code: reqString("cloud", "points", id, "code", row.code),
    easting: reqFiniteNumber("cloud", "points", id, "easting", row.easting),
    northing: reqFiniteNumber("cloud", "points", id, "northing", row.northing),
    elevation:
      row.elevation === null || row.elevation === undefined
        ? null
        : reqFiniteNumber("cloud", "points", id, "elevation", row.elevation),
    heightKind: reqEnum("cloud", "points", id, "height_kind", row.height_kind, HEIGHT_KINDS),
    crs: reqString("cloud", "points", id, "crs", row.crs),
    ...(description !== undefined ? { description } : {}),
    ...(accuracy !== undefined ? { accuracy } : {}),
    ...(gps !== undefined ? { gps } : {}),
    origin: reqEnum("cloud", "points", id, "origin", row.origin, POINT_ORIGINS),
    status: reqEnum("cloud", "points", id, "status", row.status, POINT_STATUSES),
    ...(sourceRecordId !== undefined ? { sourceRecordId } : {}),
    ...(derivedFrom !== undefined ? { derivedFrom } : {}),
    createdBy: reqString("cloud", "points", id, "created_by", row.created_by),
    createdAt: isoToEpoch("points", id, "created_at", row.created_at),
    updatedAt: isoToEpoch("points", id, "updated_at", row.updated_at),
  };
}

// --- observations ---------------------------------------------------------------

export function observationToCloud(observation: Observation): CloudRow {
  const id = reqString("local", "observations", undefined, "id", observation.id);
  return {
    id,
    dataset_id: reqString("local", "observations", id, "datasetId", observation.datasetId),
    point_id: observation.pointId ?? null,
    target_code: reqString("local", "observations", id, "targetCode", observation.targetCode),
    instrument: reqString("local", "observations", id, "instrument", observation.instrument),
    method: reqEnum("local", "observations", id, "method", observation.method, OBSERVATION_METHODS),
    values: cloneJson("local", "observations", id, "values", observation.values),
    measured_at: epochToIso("observations", id, "measuredAt", observation.measuredAt),
    notes: observation.notes ?? null,
    status: reqEnum("local", "observations", id, "status", observation.status, OBSERVATION_STATUSES),
    source_record_id: observation.sourceRecordId ?? null,
    created_by: reqString("local", "observations", id, "createdBy", observation.createdBy),
    created_at: epochToIso("observations", id, "createdAt", observation.createdAt),
    updated_at: epochToIso("observations", id, "updatedAt", observation.updatedAt),
  };
}

export function observationFromCloud(value: unknown): Observation {
  const row = asCloudRow("observations", value);
  const id = reqString("cloud", "observations", undefined, "id", row.id);
  const pointId = optString("cloud", "observations", id, "point_id", row.point_id);
  const notes = optString("cloud", "observations", id, "notes", row.notes);
  const sourceRecordId = optString("cloud", "observations", id, "source_record_id", row.source_record_id);
  return {
    id,
    datasetId: reqString("cloud", "observations", id, "dataset_id", row.dataset_id),
    ...(pointId !== undefined ? { pointId } : {}),
    targetCode: reqString("cloud", "observations", id, "target_code", row.target_code),
    instrument: reqString("cloud", "observations", id, "instrument", row.instrument),
    method: reqEnum("cloud", "observations", id, "method", row.method, OBSERVATION_METHODS),
    values: cloneJson<Observation["values"]>("cloud", "observations", id, "values", row.values as Observation["values"]),
    measuredAt: isoToEpoch("observations", id, "measured_at", row.measured_at),
    ...(notes !== undefined ? { notes } : {}),
    status: reqEnum("cloud", "observations", id, "status", row.status, OBSERVATION_STATUSES),
    ...(sourceRecordId !== undefined ? { sourceRecordId } : {}),
    createdBy: reqString("cloud", "observations", id, "created_by", row.created_by),
    createdAt: isoToEpoch("observations", id, "created_at", row.created_at),
    updatedAt: isoToEpoch("observations", id, "updated_at", row.updated_at),
  };
}

// --- audit log ------------------------------------------------------------------

/**
 * Local audit row -> cloud `audit_log` row. Refuses, by name:
 * - a `localOnly` / pre-adoption `local-user` row (D-114: pushing it
 *   under the account actor would be false attribution);
 * - an action outside the closed §5.5 list;
 * - a row with no project (cloud select fails closed on NULL
 *   project_id, so such a row could never be read back — §6.2/0001).
 * `datasetId` rides inside `details` (§4.3); `syncedAt`/`localOnly`
 * are local transport state and never leave the device.
 */
export function auditEntryToCloud(entry: AuditEntry): CloudRow {
  const id = reqString("local", "auditLog", undefined, "id", entry.id);
  if (entry.localOnly === true || entry.actorId === LOCAL_USER_ID) {
    throw new SyncError(
      "local-only-audit",
      `auditLog record ${id} is a pre-adoption local-only row (D-114) and must not be pushed`,
      { entity: "auditLog", recordId: id },
    );
  }
  if (!isAuditAction(entry.action)) {
    throw new SyncError(
      "invalid-local-record",
      `auditLog record ${id} cannot sync: action "${entry.action}" is outside the closed §5.5 list`,
      { entity: "auditLog", recordId: id },
    );
  }
  // PS-21 (B1/M5): ai.* audit rows are server-written (Edge
  // Function / settings trigger) and arrive by pull with
  // syncedAt set. A local row claiming one is fabricated or
  // a duplicate of the server row — refuse by name instead
  // of pushing it under the account actor.
  if (entry.action.startsWith("ai.")) {
    throw new SyncError(
      "invalid-local-record",
      `auditLog record ${id} cannot sync: action "${entry.action}" is server-written (PS-21) and must not be pushed by a client`,
      { entity: "auditLog", recordId: id },
    );
  }
  const projectId = reqString("local", "auditLog", id, "projectId", entry.projectId);
  const details: Record<string, unknown> = {
    ...(entry.details === undefined
      ? {}
      : cloneJson("local", "auditLog", id, "details", entry.details)),
    ...(entry.datasetId !== undefined ? { datasetId: entry.datasetId } : {}),
  };
  return {
    id,
    actor: reqString("local", "auditLog", id, "actorId", entry.actorId),
    action: entry.action,
    table_name: AUDIT_CLOUD_TABLES[entry.entity],
    record_id: entry.recordId ?? null,
    project_id: projectId,
    at: epochToIso("auditLog", id, "at", entry.at),
    details: Object.keys(details).length === 0 ? null : details,
  };
}

export function auditEntryFromCloud(value: unknown): AuditEntry {
  const row = asCloudRow("auditLog", value);
  const id = reqString("cloud", "auditLog", undefined, "id", row.id);
  const action = reqString("cloud", "auditLog", id, "action", row.action);
  if (!isAuditAction(action)) {
    throw new SyncError(
      "invalid-cloud-record",
      `auditLog record ${id} cannot sync: action "${action}" is outside the closed §5.5 list`,
      { entity: "auditLog", recordId: id },
    );
  }
  const tableName = reqString("cloud", "auditLog", id, "table_name", row.table_name);
  // AUDIT_CLOUD_TABLES, not SYNC_CLOUD_TABLES (PS-21 B1):
  // server-written ai.* rows name ai_usage /
  // ai_project_settings, which are not sync entities.
  const entity = (Object.keys(AUDIT_CLOUD_TABLES) as AuditEntity[]).find(
    (candidate) => AUDIT_CLOUD_TABLES[candidate] === tableName,
  );
  if (entity === undefined) {
    throw new SyncError(
      "invalid-cloud-record",
      `auditLog record ${id} cannot sync: unknown table_name "${tableName}"`,
      { entity: "auditLog", recordId: id },
    );
  }
  // Action/table pairing mirrors migration 0013: ai.query /
  // ai.explain name ai_usage, ai.settings names
  // ai_project_settings, and no other action may borrow
  // either table.
  const pairingOk =
    action === "ai.query" || action === "ai.explain"
      ? entity === "aiUsage"
      : action === "ai.settings"
        ? entity === "aiProjectSettings"
        : entity !== "aiUsage" && entity !== "aiProjectSettings";
  if (!pairingOk) {
    throw new SyncError(
      "invalid-cloud-record",
      `auditLog record ${id} cannot sync: action "${action}" does not pair with table_name "${tableName}"`,
      { entity: "auditLog", recordId: id },
    );
  }
  const rawDetails =
    row.details === null || row.details === undefined
      ? undefined
      : cloneJson<Record<string, unknown>>(
          "cloud", "auditLog", id, "details", row.details as Record<string, unknown>,
        );
  const { datasetId: rawDatasetId, ...details } = rawDetails ?? {};
  const datasetId =
    typeof rawDatasetId === "string" ? rawDatasetId : undefined;
  const projectId = optString("cloud", "auditLog", id, "project_id", row.project_id);
  const recordId = optString("cloud", "auditLog", id, "record_id", row.record_id);
  return {
    id,
    ...(projectId !== undefined ? { projectId } : {}),
    ...(datasetId !== undefined ? { datasetId } : {}),
    actorId: reqString("cloud", "auditLog", id, "actor", row.actor),
    action,
    entity,
    ...(recordId !== undefined ? { recordId } : {}),
    ...(Object.keys(details).length > 0 ? { details } : {}),
    at: isoToEpoch("auditLog", id, "at", row.at),
  };
}
