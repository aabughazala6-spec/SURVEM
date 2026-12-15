/**
 * Project backup export/import — batch6.
 *
 * One JSON file with the full project: the project row, its
 * datasets, points and every engineering record table
 * (lib/project-cascade.ts PROJECT_TABLES), plus a manifest
 * declaring what is NOT in the file — device-only data
 * (field-photo blobs, decimated cloud points) and sync/audit
 * state never travel. A SHA-256 over the canonical payload
 * (stable key order) is verified before anything is written.
 *
 * Restore semantics, declared: ALWAYS a new project with NEW
 * IDs for the project, every dataset and every record — an
 * import can never overwrite or merge into existing data, and
 * restoring the same file twice yields two independent copies.
 * References are remapped by exact ID-string replacement
 * throughout the records (foreign keys and nested references
 * alike). Memberships are recorded in the file for provenance
 * but not restored: the importer becomes the new project's
 * admin, because other user ids may not exist on this device/
 * account. Names, codes, timestamps and creator fields are
 * preserved as recorded; embedded historical hashes (report/
 * export content hashes) are preserved verbatim and therefore
 * describe the original records, not the remapped copies.
 *
 * Import is a local write with no outbox intents: the restored
 * project is local until the user takes an explicit cloud
 * step; nothing syncs silently. Export is admin-only (the
 * whole project leaves the device); import needs the same
 * right as creating a project.
 */

import { APP_VERSION } from "./app-version";
import { db, type SurvemDb } from "./db";
import { sha256Hex } from "./import-parse";
import {
  buildAdminMembership,
  canCreateProject,
  requireProjectAccess,
} from "./memberships";
import {
  permissionDeniedError,
  projectNotFoundError,
  resolveActingUserId,
} from "./permissions";
import {
  collectProjectRecords,
  projectTable,
  PROJECT_TABLES,
  type ProjectRecord,
} from "./project-cascade";
import { withStorageErrors } from "./storage-errors";
import { now } from "./time";
import type { Project } from "./types";
import {
  isRecord,
  isUuid,
  validateDataset,
  validateProject,
  type ValidationResult,
} from "./validation";
import { validatePoint } from "./validation-points";

export const BACKUP_FORMAT = "survem-project-backup";
export const BACKUP_VERSION = 1;
/** Declared import cap: a 50k-point project is ~15 MB of JSON. */
export const BACKUP_MAX_BYTES = 128 * 1024 * 1024;

export interface ProjectBackupFile {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: number;
  exportedBy: string;
  appVersion: string;
  project: ProjectRecord;
  tables: Record<string, ProjectRecord[]>;
  /** Counts of device-only rows deliberately not in the file. */
  excludedLocalOnly: Record<string, number>;
  counts: Record<string, number>;
  /** SHA-256 hex of the canonical {format,version,project,tables}. */
  contentHash: string;
}

export interface BackupExport {
  fileName: string;
  text: string;
  contentHash: string;
  counts: Record<string, number>;
}

export interface BackupImport {
  projectId: string;
  projectName: string;
  counts: Record<string, number>;
}

/** Stable JSON: object keys sorted recursively, arrays kept. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",")}}`;
}

async function payloadHash(payload: {
  format: string;
  version: number;
  project: unknown;
  tables: unknown;
}): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(payload));
  return sha256Hex(bytes.buffer as ArrayBuffer);
}

function backupFileName(projectName: string, at: number): string {
  const slug =
    projectName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "project";
  const date = new Date(at).toISOString().slice(0, 10);
  return `survem-backup-${slug}-${date}.json`;
}

/** Export one project as a backup file (admin only). */
async function exportProjectBackupImpl(
  projectId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<BackupExport>> {
  if (!isUuid(projectId)) {
    return { ok: false, errors: ["projectId must be a valid UUID"] };
  }
  const actor = resolveActingUserId(actingUserId);
  const access = await requireProjectAccess(projectId, actor, dbInstance);
  if (!access.ok) {
    return access;
  }
  if (access.role !== "admin") {
    return {
      ok: false,
      errors: ["project backup export requires an admin of the project"],
    };
  }
  const project = await dbInstance.projects.get(projectId);
  if (project === undefined) {
    return { ok: false, errors: [projectNotFoundError(projectId)] };
  }
  const collected = await collectProjectRecords(dbInstance, projectId);
  const at = now();
  const projectRecord = { ...project } as unknown as ProjectRecord;
  const contentHash = await payloadHash({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    project: projectRecord,
    tables: collected.tables,
  });
  const counts: Record<string, number> = {};
  for (const spec of PROJECT_TABLES) {
    counts[spec.name] = (collected.tables[spec.name] ?? []).length;
  }
  const file: ProjectBackupFile = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: at,
    exportedBy: actor,
    appVersion: APP_VERSION,
    project: projectRecord,
    tables: collected.tables,
    excludedLocalOnly: collected.localOnlyCounts,
    counts,
    contentHash,
  };
  return {
    ok: true,
    value: {
      fileName: backupFileName(project.name, at),
      text: JSON.stringify(file, null, 2),
      contentHash,
      counts,
    },
  };
}

export const exportProjectBackup = withStorageErrors(
  "exportProjectBackup",
  exportProjectBackupImpl,
);

/** Deep-remap exact ID strings (values and object keys). */
function remapIds(value: unknown, idMap: Map<string, string>): unknown {
  if (typeof value === "string") {
    return idMap.get(value) ?? value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => remapIds(item, idMap));
  }
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      out[idMap.get(key) ?? key] = remapIds(item, idMap);
    }
    return out;
  }
  return value;
}

interface ParsedBackup {
  project: Project;
  tables: Record<string, ProjectRecord[]>;
}

/**
 * Parse + validate a backup file without writing anything:
 * format/version, content hash, project/dataset/point shape
 * via the existing validators, referential integrity
 * (datasets belong to the project; dataset-scoped rows belong
 * to its datasets), and no duplicate record IDs.
 */
export async function parseProjectBackup(
  text: string,
): Promise<ValidationResult<ParsedBackup>> {
  if (new TextEncoder().encode(text).length > BACKUP_MAX_BYTES) {
    return {
      ok: false,
      errors: [`backup file exceeds the ${BACKUP_MAX_BYTES} byte cap`],
    };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, errors: ["backup file is not valid JSON"] };
  }
  if (!isRecord(raw)) {
    return { ok: false, errors: ["backup file must be a JSON object"] };
  }
  if (raw.format !== BACKUP_FORMAT || raw.version !== BACKUP_VERSION) {
    return {
      ok: false,
      errors: [
        `unsupported backup format/version (expected ${BACKUP_FORMAT} v${BACKUP_VERSION})`,
      ],
    };
  }
  if (typeof raw.contentHash !== "string" || !isRecord(raw.tables)) {
    return { ok: false, errors: ["backup file is missing its hash/tables"] };
  }
  const hash = await payloadHash({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    project: raw.project,
    tables: raw.tables,
  });
  if (hash !== raw.contentHash) {
    return {
      ok: false,
      errors: ["backup content hash mismatch — the file is corrupt or altered"],
    };
  }
  const project = validateProject(raw.project);
  if (!project.ok) {
    return { ok: false, errors: project.errors.map((e) => `project: ${e}`) };
  }
  const tables: Record<string, ProjectRecord[]> = {};
  const seenIds = new Set<string>([project.value.id]);
  const errors: string[] = [];
  for (const spec of PROJECT_TABLES) {
    const rows = raw.tables[spec.name];
    if (rows === undefined) {
      tables[spec.name] = [];
      continue;
    }
    if (!Array.isArray(rows)) {
      errors.push(`${spec.name} must be an array`);
      tables[spec.name] = [];
      continue;
    }
    const records: ProjectRecord[] = [];
    for (const row of rows) {
      if (!isRecord(row) || !isUuid(row.id)) {
        errors.push(`${spec.name} contains a record without a UUID id`);
        continue;
      }
      if (seenIds.has(row.id)) {
        errors.push(`duplicate record id ${row.id} in backup`);
        continue;
      }
      seenIds.add(row.id);
      records.push(row);
    }
    tables[spec.name] = records;
  }
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  // Datasets: shape, parent link, name uniqueness (D-04).
  const datasetIds = new Set<string>();
  const siblingNames: string[] = [];
  for (const dataset of tables.datasets ?? []) {
    const validated = validateDataset(dataset, { siblingNames });
    if (!validated.ok) {
      return {
        ok: false,
        errors: validated.errors.map((e) => `dataset: ${e}`),
      };
    }
    if (validated.value.projectId !== project.value.id) {
      return {
        ok: false,
        errors: ["a dataset in the backup belongs to another project"],
      };
    }
    datasetIds.add(validated.value.id);
    siblingNames.push(validated.value.name);
  }
  // Referential integrity + point shape.
  for (const spec of PROJECT_TABLES) {
    if (spec.name === "datasets") continue;
    for (const row of tables[spec.name] ?? []) {
      if (
        spec.scope !== "dataset" &&
        row.projectId !== undefined &&
        row.projectId !== project.value.id
      ) {
        return {
          ok: false,
          errors: [`${spec.name} contains a record of another project`],
        };
      }
      if (
        spec.scope !== "project" &&
        typeof row.datasetId === "string" &&
        !datasetIds.has(row.datasetId)
      ) {
        return {
          ok: false,
          errors: [`${spec.name} contains a record of an unknown dataset`],
        };
      }
      if (spec.name === "points") {
        const validated = validatePoint(row);
        if (!validated.ok) {
          return {
            ok: false,
            errors: validated.errors.map((e) => `point: ${e}`),
          };
        }
      }
    }
  }
  return { ok: true, value: { project: project.value, tables } };
}

/**
 * Restore a backup as a NEW project with new IDs (declared
 * above). One transaction: all rows or none.
 */
async function importProjectBackupImpl(
  text: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<BackupImport>> {
  const actor = resolveActingUserId(actingUserId);
  if (!(await canCreateProject(actor, dbInstance))) {
    return {
      ok: false,
      errors: [permissionDeniedError("createProject", ["admin"])],
    };
  }
  const parsed = await parseProjectBackup(text);
  if (!parsed.ok) {
    return parsed;
  }
  const { project, tables } = parsed.value;
  const idMap = new Map<string, string>();
  idMap.set(project.id, crypto.randomUUID());
  for (const spec of PROJECT_TABLES) {
    for (const row of tables[spec.name] ?? []) {
      idMap.set(String(row.id), crypto.randomUUID());
    }
  }
  const newProject = remapIds(project, idMap) as Project;
  const membership = buildAdminMembership(newProject.id, actor, now());
  if (!membership.ok) {
    return membership;
  }
  const counts: Record<string, number> = {};
  const writeTables = PROJECT_TABLES.filter(
    (spec) => spec.name !== "memberships",
  );
  await dbInstance.transaction(
    "rw",
    [
      dbInstance.projects,
      ...writeTables.map((spec) => projectTable(dbInstance, spec.name)),
      dbInstance.memberships,
    ],
    async () => {
      await dbInstance.projects.add(newProject);
      for (const spec of writeTables) {
        const rows = (tables[spec.name] ?? []).map(
          (row) => remapIds(row, idMap) as ProjectRecord,
        );
        counts[spec.name] = rows.length;
        if (rows.length > 0) {
          await projectTable(dbInstance, spec.name).bulkAdd(rows);
        }
      }
      counts.memberships = 1;
      await dbInstance.memberships.add(membership.value);
    },
  );
  return {
    ok: true,
    value: {
      projectId: newProject.id,
      projectName: newProject.name,
      counts,
    },
  };
}

export const importProjectBackup = withStorageErrors(
  "importProjectBackup",
  importProjectBackupImpl,
);
