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
import type { ReportRecord } from "./report-types";
import type { ReviewRecord } from "./review-types";
import type { StakeoutRun } from "./stakeout-types";
import type { SurfaceRecord } from "./surface-types";
import type { VolumeRecord } from "./volume-types";
import type { ImportSession } from "./import-types";
import type { QaIssue, QaRun } from "./qa-types";
import { fromCloudRecord } from "./sync-convert";
import type { CloudProjectSnapshot } from "./sync-fetch";
import {
  EMPTY_DATASET_COUNTS,
  recordContentHash,
  type DatasetEntityCounts,
} from "./sync-fingerprint";
import type {
  AuditEntry,
  DatasetSyncState,
  LocalSyncRecord,
  ProjectSyncState,
  SyncEntity,
  SyncOutboxEntry,
} from "./sync-types";
import type { LevelingRun } from "./leveling-types";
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
  "levelingRuns",
  "qaRuns",
  "qaIssues",
  "exports",
  "reports",
  "reviewRecords",
  "stakeoutRuns",
  "surfaces",
  "volumes",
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
    levelingRuns: [],
    qaRuns: [],
    qaIssues: [],
    exports: [],
    reports: [],
    reviewRecords: [],
    stakeoutRuns: [],
    surfaces: [],
    volumes: [],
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
    // Per-dataset `equals`, never `anyOf` (PS-10 review bench):
    // Dexie anyOf over a large index range is quadratic in
    // practice (~36 s for 10k points under fake-indexeddb; the
    // datasets.ts anyOf lesson) and would freeze sync prepare
    // at the 50k working size. Datasets per project are few.
    const byDataset = async <T>(
      table: {
        where: (index: string) => {
          equals: (value: string) => { toArray: () => Promise<T[]> };
        };
      },
    ): Promise<T[]> => {
      const parts = await Promise.all(
        datasetIds.map((id) => table.where("datasetId").equals(id).toArray()),
      );
      return parts.flat();
    };
    const [points, observations, imports, traverses, levelingRuns, qaRuns, qaIssues, exports, reports, reviewRecords, stakeoutRuns, surfaces, volumes] =
      await Promise.all([
        byDataset<SurveyPoint>(dbInstance.points),
        byDataset<Observation>(dbInstance.observations),
        byDataset<ImportSession>(dbInstance.imports),
        byDataset<TraverseRun>(dbInstance.traverses),
        byDataset<LevelingRun>(dbInstance.levelingRuns),
        byDataset<QaRun>(dbInstance.qaRuns),
        byDataset<QaIssue>(dbInstance.qaIssues),
        byDataset<ExportRecord>(dbInstance.exports),
        byDataset<ReportRecord>(dbInstance.reports),
        byDataset<ReviewRecord>(dbInstance.reviewRecords),
        byDataset<StakeoutRun>(dbInstance.stakeoutRuns),
        byDataset<SurfaceRecord>(dbInstance.surfaces),
        byDataset<VolumeRecord>(dbInstance.volumes),
      ]);
    scoped.points = points;
    scoped.observations = observations;
    scoped.imports = imports;
    scoped.traverses = traverses;
    scoped.levelingRuns = levelingRuns;
    scoped.qaRuns = qaRuns;
    scoped.qaIssues = qaIssues;
    scoped.exports = exports;
    scoped.reports = reports;
    scoped.reviewRecords = reviewRecords;
    scoped.stakeoutRuns = stakeoutRuns;
    scoped.surfaces = surfaces;
    scoped.volumes = volumes;
  }
  return { project, datasets, memberships, scoped, audit, outbox, state };
}

interface GroupedContent {
  counts: DatasetEntityCounts;
  hashes: string[];
}

export function groupLocalContent(local: LocalProjectData): Map<string, GroupedContent> {
  const grouped = new Map<string, GroupedContent>();
  const entry = (datasetId: string): GroupedContent => {
    let found = grouped.get(datasetId);
    if (found === undefined) {
      found = { counts: { ...EMPTY_DATASET_COUNTS }, hashes: [] };
      grouped.set(datasetId, found);
    }
    return found;
  };
  for (const entity of DATASET_SCOPED_ENTITIES) {
    // ?? []: a pre-PS-15-shaped fixture/snapshot may lack the
    // newest scoped entity; absence means empty, never a crash.
    for (const record of local.scoped[entity] ?? []) {
      const datasetId = (record as { datasetId?: string }).datasetId;
      if (datasetId === undefined) continue;
      const group = entry(datasetId);
      group.counts[entity] += 1;
      group.hashes.push(`${entity}:${recordContentHash(record)}`);
    }
  }
  return grouped;
}

export function groupCloudContent(
  cloud: CloudProjectSnapshot,
): Map<string, GroupedContent> {
  const grouped = new Map<string, GroupedContent>();
  for (const entity of DATASET_SCOPED_ENTITIES) {
    for (const row of cloud.scoped[entity] ?? []) {
      const datasetId = String(row.dataset_id);
      let group = grouped.get(datasetId);
      if (group === undefined) {
        group = { counts: { ...EMPTY_DATASET_COUNTS }, hashes: [] };
        grouped.set(datasetId, group);
      }
      group.counts[entity] += 1;
      group.hashes.push(
        `${entity}:${recordContentHash(fromCloudRecord(entity, row))}`,
      );
    }
  }
  return grouped;
}

export const EMPTY_CONTENT_GROUP: GroupedContent = {
  counts: EMPTY_DATASET_COUNTS,
  hashes: [],
};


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
      dbInstance.levelingRuns,
      dbInstance.qaRuns,
      dbInstance.qaIssues,
      dbInstance.exports,
      dbInstance.reports,
      dbInstance.reviewRecords,
      dbInstance.stakeoutRuns,
      dbInstance.surfaces,
      dbInstance.volumes,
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
      await put(dbInstance.levelingRuns, records.levelingRuns);
      await put(dbInstance.qaRuns, records.qaRuns);
      await put(dbInstance.qaIssues, records.qaIssues);
      await put(dbInstance.exports, records.exports);
      await put(dbInstance.reports, records.reports);
      await put(dbInstance.reviewRecords, records.reviewRecords);
      await put(dbInstance.stakeoutRuns, records.stakeoutRuns);
      await put(dbInstance.surfaces, records.surfaces);
      await put(dbInstance.volumes, records.volumes);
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
 * Canonical equality of two cloud rows (B4). PostgREST returns
 * timestamptz as `2026-12-14T10:00:00+00:00` while the local
 * converter emits `...T10:00:00.000Z` for the same instant, so
 * timestamp-shaped strings compare by parsed instant, never by
 * spelling. `updated_at` is ignored (the cloud trigger rewrites
 * it on every update). A missing key and an explicit NULL are
 * the same absence. Used to confirm an identical re-push
 * WITHOUT a rewrite — tables with no UPDATE policy (qa_runs,
 * exports, audit_log) and archived rows refuse even a no-op
 * update live, so the rewrite must never be attempted (AC-02).
 */
export function cloudRowsEqual(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): boolean {
  return canonicalRow(a) === canonicalRow(b);
}

const TIMESTAMP_SHAPE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/;

function canonicalValue(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "string" && TIMESTAMP_SHAPE.test(value)) {
    const epoch = Date.parse(value);
    if (Number.isFinite(epoch)) return `ts:${epoch}`;
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalValue).join(",")}]`;
  }
  if (typeof value === "object") return canonicalRow(value as Record<string, unknown>);
  return JSON.stringify(value) ?? "null";
}

function canonicalRow(row: Record<string, unknown>): string {
  const keys = Object.keys(row)
    .filter((key) => key !== "updated_at" && row[key] !== undefined && row[key] !== null)
    .sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${canonicalValue(row[key])}`)
    .join(",")}}`;
}

// Re-exported record types for engine convenience.
export type {
  ExportRecord,
  ReportRecord,
  ReviewRecord,
  StakeoutRun,
  SurfaceRecord,
  VolumeRecord,
  ImportSession,
  Observation,
  QaIssue,
  QaRun,
  LevelingRun,
  TraverseRun,
};
