/**
 * Local side of sync — SURVEM-PS-10 P-05 (§4.1, §5.2, §5.4).
 *
 * Reads one project's whole local state for planning, applies a
 * pulled dataset in ONE Dexie transaction (FR-04: a half-pulled
 * dataset never appears), settles outbox intents only after
 * cloud confirmation (D-109), and saves the declared conflict
 * copy before a pull-over-local resolution (§5.4: no silent
 * loss). This module performs no permission checks and no
 * network calls — the engine (lib/sync-engine.ts) owns both.
 *
 * Pull application deliberately never deletes a local record
 * that is absent cloud-side: no blind deletion (§5.1.2). Such
 * extras are counted and declared by the engine; they push on
 * the next sync or stay visibly pending.
 */

import type { SurvemDb } from "./db";
import type { ExportRecord } from "./export-types";
import type { ImportSession } from "./import-types";
import type { QaIssue, QaRun } from "./qa-types";
import {
  EMPTY_DATASET_COUNTS,
  type DatasetEntityCounts,
} from "./sync-planner";
import type {
  AuditEntry,
  DatasetSyncState,
  LocalSyncRecord,
  ProjectSyncState,
  SyncEntity,
  SyncOutboxEntry,
} from "./sync-types";
import type { TraverseRun } from "./traverse-types";
import type {
  Dataset,
  Observation,
  Project,
  ProjectMembership,
  SurveyPoint,
} from "./types";

/** Entities that live inside a dataset (everything but project-level). */
export const DATASET_SCOPED_ENTITIES = [
  "points",
  "observations",
  "imports",
  "traverses",
  "qaRuns",
  "qaIssues",
  "exports",
] as const;
export type DatasetScopedEntity = (typeof DATASET_SCOPED_ENTITIES)[number];

export interface LocalProjectData {
  project: Project | undefined;
  datasets: Dataset[];
  memberships: ProjectMembership[];
  /** Dataset-scoped records by entity (all datasets of the project). */
  scoped: Record<DatasetScopedEntity, LocalSyncRecord[]>;
  audit: AuditEntry[];
  outbox: SyncOutboxEntry[];
  state: ProjectSyncState | undefined;
}

function emptyScoped(): Record<DatasetScopedEntity, LocalSyncRecord[]> {
  return {
    points: [],
    observations: [],
    imports: [],
    traverses: [],
    qaRuns: [],
    qaIssues: [],
    exports: [],
  };
}

/** Load everything sync needs about one project, in parallel reads. */
export async function loadLocalProject(
  dbInstance: SurvemDb,
  projectId: string,
): Promise<LocalProjectData> {
  const [project, datasets, memberships, audit, outbox, state] =
    await Promise.all([
      dbInstance.projects.get(projectId),
      dbInstance.datasets.where("projectId").equals(projectId).toArray(),
      dbInstance.memberships
        .where("projectId")
        .equals(projectId)
        .toArray(),
      dbInstance.auditLog.where("projectId").equals(projectId).toArray(),
      dbInstance.syncOutbox
        .where("projectId")
        .equals(projectId)
        .toArray(),
      dbInstance.syncState.get(projectId),
    ]);
  const scoped = emptyScoped();
  const datasetIds = datasets.map((dataset) => dataset.id);
  if (datasetIds.length > 0) {
    const [points, observations, imports, traverses, qaRuns, qaIssues, exports] =
      await Promise.all([
        dbInstance.points.where("datasetId").anyOf(datasetIds).toArray(),
        dbInstance.observations
          .where("datasetId")
          .anyOf(datasetIds)
          .toArray(),
        dbInstance.imports.where("datasetId").anyOf(datasetIds).toArray(),
        dbInstance.traverses.where("datasetId").anyOf(datasetIds).toArray(),
        dbInstance.qaRuns.where("datasetId").anyOf(datasetIds).toArray(),
        dbInstance.qaIssues.where("datasetId").anyOf(datasetIds).toArray(),
        dbInstance.exports.where("datasetId").anyOf(datasetIds).toArray(),
      ]);
    scoped.points = points;
    scoped.observations = observations;
    scoped.imports = imports;
    scoped.traverses = traverses;
    scoped.qaRuns = qaRuns;
    scoped.qaIssues = qaIssues;
    scoped.exports = exports;
  }
  return { project, datasets, memberships, scoped, audit, outbox, state };
}

/** Fingerprint counts for one dataset from loaded local records. */
export function localDatasetCounts(
  data: LocalProjectData,
  datasetId: string,
): DatasetEntityCounts {
  const counts = { ...EMPTY_DATASET_COUNTS };
  for (const entity of DATASET_SCOPED_ENTITIES) {
    counts[entity] = data.scoped[entity].filter(
      (record) =>
        (record as { datasetId?: string }).datasetId === datasetId,
    ).length;
  }
  return counts;
}

/** Every local record of the project by entity (push lookups). */
export function localRecordsByEntity(
  data: LocalProjectData,
): Record<SyncEntity, Map<string, LocalSyncRecord>> {
  const byEntity = {} as Record<SyncEntity, Map<string, LocalSyncRecord>>;
  const fill = (entity: SyncEntity, records: LocalSyncRecord[]) => {
    byEntity[entity] = new Map(records.map((record) => [record.id, record]));
  };
  fill("projects", data.project === undefined ? [] : [data.project]);
  fill("datasets", data.datasets);
  fill("memberships", data.memberships);
  for (const entity of DATASET_SCOPED_ENTITIES) fill(entity, data.scoped[entity]);
  fill("auditLog", data.audit);
  return byEntity;
}

/**
 * Apply one pulled dataset atomically (FR-04): the dataset row
 * and every scoped record land in a single transaction, so a
 * failure mid-apply leaves the previous local copy untouched.
 * Local records absent cloud-side are kept (declared by the
 * caller), never deleted here.
 */
export async function applyPulledDataset(
  dbInstance: SurvemDb,
  dataset: Dataset,
  records: Partial<Record<DatasetScopedEntity, LocalSyncRecord[]>>,
): Promise<void> {
  await dbInstance.transaction(
    "rw",
    [
      dbInstance.datasets,
      dbInstance.points,
      dbInstance.observations,
      dbInstance.imports,
      dbInstance.traverses,
      dbInstance.qaRuns,
      dbInstance.qaIssues,
      dbInstance.exports,
    ],
    async () => {
      await dbInstance.datasets.put(dataset);
      const put = async (
        table: { bulkPut: (rows: never[]) => Promise<unknown> },
        rows: LocalSyncRecord[] | undefined,
      ) => {
        if (rows !== undefined && rows.length > 0) {
          await table.bulkPut(rows as never[]);
        }
      };
      await put(dbInstance.points, records.points);
      await put(dbInstance.observations, records.observations);
      await put(dbInstance.imports, records.imports);
      await put(dbInstance.traverses, records.traverses);
      await put(dbInstance.qaRuns, records.qaRuns);
      await put(dbInstance.qaIssues, records.qaIssues);
      await put(dbInstance.exports, records.exports);
    },
  );
}

/** Apply pulled project + membership rows atomically. */
export async function applyPulledProject(
  dbInstance: SurvemDb,
  project: Project,
  memberships: ProjectMembership[],
  removeMembershipIds: readonly string[],
): Promise<void> {
  await dbInstance.transaction(
    "rw",
    [dbInstance.projects, dbInstance.memberships],
    async () => {
      await dbInstance.projects.put(project);
      if (memberships.length > 0) {
        await dbInstance.memberships.bulkPut(memberships);
      }
      if (removeMembershipIds.length > 0) {
        await dbInstance.memberships.bulkDelete([...removeMembershipIds]);
      }
    },
  );
}

/** Insert pulled audit rows that are not present locally yet. */
export async function applyPulledAudit(
  dbInstance: SurvemDb,
  entries: AuditEntry[],
  stamp: number,
): Promise<number> {
  if (entries.length === 0) return 0;
  const existing = await dbInstance.auditLog.bulkGet(
    entries.map((entry) => entry.id),
  );
  const fresh = entries.filter(
    (_entry, index) => existing[index] === undefined,
  );
  if (fresh.length > 0) {
    await dbInstance.auditLog.bulkAdd(
      fresh.map((entry) => ({ ...entry, syncedAt: stamp })),
    );
  }
  return fresh.length;
}

/** Clear intents after cloud confirmation — and only then (D-109). */
export async function clearIntents(
  dbInstance: SurvemDb,
  outboxIds: readonly string[],
): Promise<void> {
  if (outboxIds.length > 0) {
    await dbInstance.syncOutbox.bulkDelete([...outboxIds]);
  }
}

/** Record a named rejection on the intents that were refused. */
export async function markIntentsFailed(
  dbInstance: SurvemDb,
  outboxIds: readonly string[],
  message: string,
): Promise<void> {
  if (outboxIds.length === 0) return;
  await dbInstance.transaction("rw", dbInstance.syncOutbox, async () => {
    const rows = await dbInstance.syncOutbox.bulkGet([...outboxIds]);
    const updated = rows
      .filter((row): row is SyncOutboxEntry => row !== undefined)
      .map((row) => ({
        ...row,
        attempts: row.attempts + 1,
        lastError: message,
      }));
    if (updated.length > 0) await dbInstance.syncOutbox.bulkPut(updated);
  });
}

/** Mark audit rows as confirmed cloud-side (transport state only). */
export async function markAuditSynced(
  dbInstance: SurvemDb,
  auditIds: readonly string[],
  stamp: number,
): Promise<void> {
  if (auditIds.length === 0) return;
  await dbInstance.transaction("rw", dbInstance.auditLog, async () => {
    const rows = await dbInstance.auditLog.bulkGet([...auditIds]);
    const updated = rows
      .filter((row): row is AuditEntry => row !== undefined)
      .map((row) => ({ ...row, syncedAt: stamp }));
    if (updated.length > 0) await dbInstance.auditLog.bulkPut(updated);
  });
}

/** Read or initialise the per-project sync state row. */
export function ensureSyncState(
  projectId: string,
  existing: ProjectSyncState | undefined,
  stamp: number,
): ProjectSyncState {
  return (
    existing ?? {
      id: projectId,
      projectId,
      datasets: [],
      updatedAt: stamp,
    }
  );
}

export async function writeSyncState(
  dbInstance: SurvemDb,
  state: ProjectSyncState,
  stamp: number,
): Promise<void> {
  await dbInstance.syncState.put({ ...state, updatedAt: stamp });
}

/** Merge one dataset's sync state into the project state. */
export function withDatasetState(
  state: ProjectSyncState,
  datasetState: DatasetSyncState,
): ProjectSyncState {
  const rest = state.datasets.filter(
    (entry) => entry.datasetId !== datasetState.datasetId,
  );
  return { ...state, datasets: [...rest, datasetState] };
}

/**
 * Save the declared conflict copy (§5.4) before a pull-over-local
 * resolution overwrites the local dataset: a new archived local
 * dataset holding the local points, exportable through the
 * PS-07 paths. It is local-only by construction — no outbox
 * intents are written for it, so it never pushes — and the
 * resolution's audit row names it. Returns the copy's id.
 */
export async function saveConflictCopy(
  dbInstance: SurvemDb,
  dataset: Dataset,
  points: SurveyPoint[],
  stamp: number,
): Promise<string> {
  const copyId = crypto.randomUUID();
  const siblings = await dbInstance.datasets
    .where("projectId")
    .equals(dataset.projectId)
    .toArray();
  const taken = new Set(
    siblings.map((sibling) => sibling.name.trim().toLowerCase()),
  );
  const base = `${dataset.name} (conflict copy ${new Date(stamp).toISOString().slice(0, 10)})`;
  let name = base;
  let suffix = 2;
  while (taken.has(name.trim().toLowerCase())) {
    name = `${base} ${suffix}`;
    suffix += 1;
  }
  const copy: Dataset = {
    ...dataset,
    id: copyId,
    name,
    status: "archived",
    createdAt: stamp,
    updatedAt: stamp,
  };
  const copiedPoints: SurveyPoint[] = points.map((point) => ({
    ...point,
    id: crypto.randomUUID(),
    datasetId: copyId,
  }));
  await dbInstance.transaction(
    "rw",
    [dbInstance.datasets, dbInstance.points],
    async () => {
      await dbInstance.datasets.add(copy);
      if (copiedPoints.length > 0) {
        await dbInstance.points.bulkAdd(copiedPoints);
      }
    },
  );
  return copyId;
}

/**
 * Canonical equality of two cloud rows, ignoring `updated_at`
 * (the cloud trigger rewrites it on every update, so it can
 * never match the local stamp). Used to make a resumed push
 * truly idempotent: a record the cloud already holds exactly
 * is confirmed without a rewrite — which also avoids the
 * archived-row triggers refusing a no-op re-upsert.
 */
export function cloudRowsEqual(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): boolean {
  return canonical(a) === canonical(b);
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(",")}]`;
  }
  const row = value as Record<string, unknown>;
  const keys = Object.keys(row)
    .filter((key) => key !== "updated_at")
    .sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${canonical(row[key])}`)
    .join(",")}}`;
}

// Re-exported record types for engine convenience.
export type {
  ExportRecord,
  ImportSession,
  Observation,
  QaIssue,
  QaRun,
  TraverseRun,
};
