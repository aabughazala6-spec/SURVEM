/**
 * Dexie data layer — SURVEM-PS-01 P-03 (§7), PS-02 P-03 (schema v3),
 * v4 follow-up (compound index, spec §6.2 amendment).
 *
 * This is the LOCAL working replica (Baseline §6.2): Dexie / IndexedDB
 * holds the working copy on this device. The cloud (Supabase /
 * PostgreSQL) is authoritative when sync lands (Post-MVP) — nothing here
 * claims sync exists, and nothing here talks to the network.
 *
 * Schema v3 (PS-02 P-03, spec §6.2):
 * - projects: primary key `id` (UUID), indexes on `status`, `createdAt`.
 * - datasets: primary key `id` (UUID), indexes on `projectId`, `status`,
 *   `createdAt`, plus the compound index `[projectId+name]` (exact
 *   lookups). The `[projectId+status]` compound index is REMOVED here
 *   (PS-01 review finding F-11): it has been unused since the P-07
 *   query fix, which queries the single `projectId` index and filters
 *   status in memory. Removing an index is a schema change, authorized
 *   by PS-02 §6.2 in the same step that declares the new tables.
 * - memberships: primary key `id` (UUID), indexes on `projectId`,
 *   `userId`, `createdAt`, plus `[projectId+userId]` (role lookup for
 *   one user in one project) and `[userId+projectId]` (all projects of
 *   one user — the FR-02 list filter).
 * - points (new in v3): primary key `id` (UUID), indexes on
 *   `datasetId`, `code`, `status`, `createdAt`, plus the compounds
 *   `[datasetId+code]` (exact lookups for the atomic uniqueness check
 *   P-04 does) and `[datasetId+status]` (the active list). Index list
 *   is PS-02 §6.2 exactly.
 * - observations (new in v3): primary key `id` (UUID), indexes on
 *   `datasetId`, `pointId`, `targetCode`, `status`, `createdAt`, plus
 *   the compounds `[datasetId+pointId]` and `[datasetId+targetCode]`
 *   (PS-02 §6.2 exactly).
 * - Schema v4 (PS-02 P-08 follow-up, spec §6.2 amendment, owner
 *   decision 2026-12-04): adds the compound indexes
 *   `[datasetId+createdAt]` and `[datasetId+status+createdAt]` to
 *   `points` and `observations`. The P-08 F-01 shape
 *   (`where("datasetId")` + `sortBy("createdAt")`) sorted the
 *   dataset's rows in memory per page — O(dataset size) — so the
 *   single-dataset 50k page measured ~512 ms. The compound indexes
 *   make paging O(page) in BOTH cases: the query walks the
 *   dataset's own createdAt-ordered range and stops at the page
 *   boundary. The triple index exists so the active-only list
 *   needs no JS `.filter()` at all: a Dexie filtered collection
 *   falls back to slow row-by-row cursor iteration (probe: the
 *   same 5k-row range took ~14 s with `.filter()`, ~0.1 s without
 *   it) — the status is part of the key instead. Additive only:
 *   every v3 index stays.
 * - Schema v5 (PS-03 P-03, spec §6.2): adds the `imports` table —
 *   primary key `id` (UUID), indexes on `datasetId`, `status`,
 *   `createdAt`, plus the compound `[datasetId+createdAt]` (a
 *   dataset's session history in creation order, for the import
 *   report in the workspace). Additive only: every v4 table and
 *   index stays exactly as declared. No upgrade function: a new
 *   empty table moves no data — Dexie creates it and builds its
 *   indexes from nothing.
 * - Schema v6 (PS-05 P-03, spec §6.2): adds the `traverses` table —
 *   primary key `id` (UUID), indexes on `datasetId`, `status`,
 *   `createdAt`, plus the compound `[datasetId+createdAt]` (a
 *   dataset's run history in creation order, for the traverse panel
 *   in the workspace). Additive only: every v5 table and index
 *   stays exactly as declared. No upgrade function: a new empty
 *   table moves no data.
 * - Schema v7 (PS-06 P-03, spec §6.2): adds the `qaRuns` and
 *   `qaIssues` tables — a stored QA run record (D-52) and its
 *   issues in a table of their own, so moving one issue's
 *   resolution status never rewrites a whole run. `qaRuns`: primary
 *   key `id` (UUID), indexes on `datasetId`, `createdAt`, plus the
 *   compound `[datasetId+createdAt]` (a dataset's QA run history in
 *   creation order). `qaIssues`: primary key `id` (UUID), indexes
 *   on `runId`, `datasetId`, plus the compounds `[runId+severity]`
 *   and `[datasetId+status]` (a run's issues browsable by severity,
 *   a dataset's issues by resolution status — §6.2 exactly).
 *   Additive only: every v6 table and index stays exactly as
 *   declared. No upgrade function: two new empty tables move no
 *   data.
 * - Schema v8 (PS-07 P-03, spec §6.2): adds the `exports` table —
 *   stored export records (D-71): proof a file with this hash was
 *   generated from this dataset version with these parameters; the
 *   file itself is never stored. Primary key `id` (UUID), indexes
 *   on `datasetId`, `createdAt`, plus the compound
 *   `[datasetId+createdAt]` (a dataset's export history in creation
 *   order). Additive only: every v7 table and index stays exactly
 *   as declared. No upgrade function: a new empty table moves no
 *   data.
 *
 * The v1–v9 declarations are kept: Dexie runs upgrades in sequence
 * (v1→…→v10), so a database created at any earlier version reaches
 * v10 in place. The v2 upgrade function seeds one admin
 * membership per pre-existing project from its `createdBy` (F-02,
 * owner decision 2026-12-04), so a database created before P-06 never
 * orphans its projects. The v2→v3 step needs no upgrade function: the
 * two new tables are empty, and no existing data is moved, changed
 * or deleted by the upgrade. The v3→v4 step needs no upgrade function
 * either: adding an index moves no data — Dexie builds the new index
 * from the existing rows. The v4→v5, v5→v6, v6→v7 and v7→v8 steps
 * need no upgrade function either: the `imports` / `traverses` /
 * `qaRuns` + `qaIssues` / `exports` tables are new and empty, so
 * there is nothing to migrate.
 *
 * Name/code uniqueness (D-04 / D-07) is NOT enforced by a unique DB
 * index: the rules compare case-insensitively on trimmed values,
 * which a raw index cannot express. The rules are enforced in code
 * against the siblings of the same dataset/project, inside one
 * readwrite transaction (F-01 pattern); the indexes above only make
 * the sibling lookups cheap.
 *
 * No hard deletes exist anywhere in this layer (No Blind Deletion,
 * §5.2 / FR-08): archiving is the only removal, and it keeps the data.
 */

import Dexie, { type Table } from "dexie";
import type { ExportRecord } from "./export-types";
import type { ImportSession } from "./import-types";
import type { LevelingRun } from "./leveling-types";
import type { QaIssue, QaRun } from "./qa-types";
import type { ReportRecord } from "./report-types";
import type { ReviewRecord } from "./review-types";
import type { StakeoutRun } from "./stakeout-types";
import type { SurfaceRecord } from "./surface-types";
import type { VolumeRecord } from "./volume-types";
import { applySchemaV17 } from "./db-schema-v17";
import type {
  CloudPointsRecord,
  CloudProductRecord,
  PointCloudRecord,
} from "./cloud-types";
import type { FieldCheckRecord, FieldNoteRecord, FieldPhotoRecord } from "./field-types";
import type { TaskEventRecord, TaskRecord } from "./task-types";
import type {
  AuditEntry,
  ProjectSyncState,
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

export class SurvemDb extends Dexie {
  projects!: Table<Project, string>;
  datasets!: Table<Dataset, string>;
  memberships!: Table<ProjectMembership, string>;
  points!: Table<SurveyPoint, string>;
  observations!: Table<Observation, string>;
  imports!: Table<ImportSession, string>;
  traverses!: Table<TraverseRun, string>;
  levelingRuns!: Table<LevelingRun, string>;
  qaRuns!: Table<QaRun, string>;
  qaIssues!: Table<QaIssue, string>;
  exports!: Table<ExportRecord, string>;
  reports!: Table<ReportRecord, string>;
  reviewRecords!: Table<ReviewRecord, string>;
  stakeoutRuns!: Table<StakeoutRun, string>;
  surfaces!: Table<SurfaceRecord, string>;
  volumes!: Table<VolumeRecord, string>;
  tasks!: Table<TaskRecord, string>;
  taskEvents!: Table<TaskEventRecord, string>;
  fieldNotes!: Table<FieldNoteRecord, string>;
  fieldChecks!: Table<FieldCheckRecord, string>;
  fieldPhotos!: Table<FieldPhotoRecord, string>;
  pointClouds!: Table<PointCloudRecord, string>;
  cloudPoints!: Table<CloudPointsRecord, string>;
  cloudProducts!: Table<CloudProductRecord, string>;
  syncOutbox!: Table<SyncOutboxEntry, string>;
  auditLog!: Table<AuditEntry, string>;
  syncState!: Table<ProjectSyncState, string>;

  constructor(name = "survem") {
    super(name);
    this.version(1).stores({
      projects: "id, status, createdAt",
      datasets:
        "id, projectId, status, [projectId+status], [projectId+name], createdAt",
    });
    this.version(2)
      .stores({
        projects: "id, status, createdAt",
        datasets:
          "id, projectId, status, [projectId+status], [projectId+name], createdAt",
        memberships:
          "id, projectId, userId, [projectId+userId], [userId+projectId], createdAt",
      })
      .upgrade(async (tx) => {
        // F-02 (owner decision 2026-12-04): v1 databases have
        // projects but no memberships. Seed one admin membership
        // per project from its createdBy; the guard skips a project
        // that already has one, so the upgrade is safe to run once.
        const projects = await tx
          .table<Project, string>("projects")
          .toArray();
        for (const project of projects) {
          const existing = await tx
            .table<ProjectMembership, string>("memberships")
            .where("[projectId+userId]")
            .equals([project.id, project.createdBy])
            .first();
          if (existing === undefined) {
            await tx.table<ProjectMembership, string>("memberships").add({
              id: crypto.randomUUID(),
              projectId: project.id,
              userId: project.createdBy,
              role: "admin",
              createdAt: project.createdAt,
              updatedAt: project.createdAt,
            });
          }
        }
      });
    this.version(3).stores({
      projects: "id, status, createdAt",
      // F-11: [projectId+status] removed — unused since the P-07
      // query fix (single projectId index + in-memory filter).
      datasets: "id, projectId, status, [projectId+name], createdAt",
      memberships:
        "id, projectId, userId, [projectId+userId], [userId+projectId], createdAt",
      // PS-02 §6.2 exactly: no unique index on code (D-07 is
      // case-insensitive on trimmed codes — enforced in code, F-01).
      points:
        "id, datasetId, code, status, createdAt, [datasetId+code], [datasetId+status]",
      observations:
        "id, datasetId, pointId, targetCode, status, createdAt, [datasetId+pointId], [datasetId+targetCode]",
    });
    // Schema v4 (PS-02 P-08 follow-up, spec §6.2 amendment, owner
    // decision 2026-12-04): additive only — the [datasetId+createdAt]
    // and [datasetId+status+createdAt] compound indexes on points and
    // observations, so paging walks the dataset's own
    // createdAt-ordered range (O(page) in both the single-dataset
    // and multi-dataset cases). The triple index lets the
    // active-only list run as a pure index range with no JS filter
    // (a filtered Dexie collection falls back to slow cursor
    // iteration). No upgrade function: Dexie builds the new indexes
    // from the existing rows.
    this.version(4).stores({
      projects: "id, status, createdAt",
      datasets: "id, projectId, status, [projectId+name], createdAt",
      memberships:
        "id, projectId, userId, [projectId+userId], [userId+projectId], createdAt",
      points:
        "id, datasetId, code, status, createdAt, [datasetId+code], [datasetId+status], [datasetId+createdAt], [datasetId+status+createdAt]",
      observations:
        "id, datasetId, pointId, targetCode, status, createdAt, [datasetId+pointId], [datasetId+targetCode], [datasetId+createdAt], [datasetId+status+createdAt]",
    });
    // Schema v5 (PS-03 P-03, spec §6.2): additive only — the new
    // `imports` table (PS-03 §4.1). Every v4 table and index stays
    // exactly as declared. No upgrade function: a new empty table
    // moves no data.
    this.version(5).stores({
      projects: "id, status, createdAt",
      datasets: "id, projectId, status, [projectId+name], createdAt",
      memberships:
        "id, projectId, userId, [projectId+userId], [userId+projectId], createdAt",
      points:
        "id, datasetId, code, status, createdAt, [datasetId+code], [datasetId+status], [datasetId+createdAt], [datasetId+status+createdAt]",
      observations:
        "id, datasetId, pointId, targetCode, status, createdAt, [datasetId+pointId], [datasetId+targetCode], [datasetId+createdAt], [datasetId+status+createdAt]",
      imports: "id, datasetId, status, createdAt, [datasetId+createdAt]",
    });
    // Schema v6 (PS-05 P-03, spec §6.2): additive only — the new
    // `traverses` table (PS-05 §4.2). Every v5 table and index stays
    // exactly as declared. No upgrade function: a new empty table
    // moves no data.
    this.version(6).stores({
      projects: "id, status, createdAt",
      datasets: "id, projectId, status, [projectId+name], createdAt",
      memberships:
        "id, projectId, userId, [projectId+userId], [userId+projectId], createdAt",
      points:
        "id, datasetId, code, status, createdAt, [datasetId+code], [datasetId+status], [datasetId+createdAt], [datasetId+status+createdAt]",
      observations:
        "id, datasetId, pointId, targetCode, status, createdAt, [datasetId+pointId], [datasetId+targetCode], [datasetId+createdAt], [datasetId+status+createdAt]",
      imports: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      traverses: "id, datasetId, status, createdAt, [datasetId+createdAt]",
    });
    // Schema v7 (PS-06 P-03, spec §6.2): additive only — the new
    // `qaRuns` and `qaIssues` tables (PS-06 §4.2/§4.3, D-52).
    // Every v6 table and index stays exactly as declared. No
    // upgrade function: two new empty tables move no data.
    this.version(7).stores({
      projects: "id, status, createdAt",
      datasets: "id, projectId, status, [projectId+name], createdAt",
      memberships:
        "id, projectId, userId, [projectId+userId], [userId+projectId], createdAt",
      points:
        "id, datasetId, code, status, createdAt, [datasetId+code], [datasetId+status], [datasetId+createdAt], [datasetId+status+createdAt]",
      observations:
        "id, datasetId, pointId, targetCode, status, createdAt, [datasetId+pointId], [datasetId+targetCode], [datasetId+createdAt], [datasetId+status+createdAt]",
      imports: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      traverses: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      qaRuns: "id, datasetId, createdAt, [datasetId+createdAt]",
      qaIssues:
        "id, runId, datasetId, [runId+severity], [datasetId+status]",
    });
    // Schema v8 (PS-07 P-03, spec §6.2): additive only — the new
    // `exports` table (PS-07 §4.2, D-71). Every v7 table and index
    // stays exactly as declared. No upgrade function: a new empty
    // table moves no data.
    this.version(8).stores({
      projects: "id, status, createdAt",
      datasets: "id, projectId, status, [projectId+name], createdAt",
      memberships:
        "id, projectId, userId, [projectId+userId], [userId+projectId], createdAt",
      points:
        "id, datasetId, code, status, createdAt, [datasetId+code], [datasetId+status], [datasetId+createdAt], [datasetId+status+createdAt]",
      observations:
        "id, datasetId, pointId, targetCode, status, createdAt, [datasetId+pointId], [datasetId+targetCode], [datasetId+createdAt], [datasetId+status+createdAt]",
      imports: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      traverses: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      qaRuns: "id, datasetId, createdAt, [datasetId+createdAt]",
      qaIssues:
        "id, runId, datasetId, [runId+severity], [datasetId+status]",
      exports: "id, datasetId, createdAt, [datasetId+createdAt]",
    });
    // Schema v9 (PS-10 P-03, spec §6.2): additive only — the new
    // `syncOutbox` / `auditLog` / `syncState` tables. Every v8
    // table and index stays exactly as declared. No upgrade
    // function: three new empty tables move no data, and existing
    // records are NOT assumed synced (§6.2 adoption scan).
    this.version(9).stores({
      projects: "id, status, createdAt",
      datasets: "id, projectId, status, [projectId+name], createdAt",
      memberships:
        "id, projectId, userId, [projectId+userId], [userId+projectId], createdAt",
      points:
        "id, datasetId, code, status, createdAt, [datasetId+code], [datasetId+status], [datasetId+createdAt], [datasetId+status+createdAt]",
      observations:
        "id, datasetId, pointId, targetCode, status, createdAt, [datasetId+pointId], [datasetId+targetCode], [datasetId+createdAt], [datasetId+status+createdAt]",
      imports: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      traverses: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      qaRuns: "id, datasetId, createdAt, [datasetId+createdAt]",
      qaIssues:
        "id, runId, datasetId, [runId+severity], [datasetId+status]",
      exports: "id, datasetId, createdAt, [datasetId+createdAt]",
      // Outbox: per-project pending scans in creation order, and
      // per-dataset conflict hold-back lookups.
      syncOutbox:
        "id, projectId, datasetId, entity, createdAt, [projectId+createdAt], [projectId+entity]",
      // Audit: per-project history in time order (admin read,
      // D-115), per-record lookup. Append-only in the data layer:
      // no update/delete path exists for this table.
      auditLog:
        "id, projectId, datasetId, actorId, action, at, [projectId+at], [entity+recordId]",
      // One state row per project (id = projectId).
      syncState: "id, projectId, updatedAt",
    });
    // Schema v10 (PS-12 P-03, spec §6.2): additive only — the new
    // `levelingRuns` table (PS-12 §4.2). Every v9 table and index
    // stays exactly as declared. No upgrade function: a new empty
    // table moves no data.
    this.version(10).stores({
      projects: "id, status, createdAt",
      datasets: "id, projectId, status, [projectId+name], createdAt",
      memberships:
        "id, projectId, userId, [projectId+userId], [userId+projectId], createdAt",
      points:
        "id, datasetId, code, status, createdAt, [datasetId+code], [datasetId+status], [datasetId+createdAt], [datasetId+status+createdAt]",
      observations:
        "id, datasetId, pointId, targetCode, status, createdAt, [datasetId+pointId], [datasetId+targetCode], [datasetId+createdAt], [datasetId+status+createdAt]",
      imports: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      traverses: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      levelingRuns: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      qaRuns: "id, datasetId, createdAt, [datasetId+createdAt]",
      qaIssues:
        "id, runId, datasetId, [runId+severity], [datasetId+status]",
      exports: "id, datasetId, createdAt, [datasetId+createdAt]",
      syncOutbox:
        "id, projectId, datasetId, entity, createdAt, [projectId+createdAt], [projectId+entity]",
      auditLog:
        "id, projectId, datasetId, actorId, action, at, [projectId+at], [entity+recordId]",
      syncState: "id, projectId, updatedAt",
    });
    // Schema v11 (PS-13 P-03, spec §4, D-155): additive only —
    // the new `reports` table (delivery register, ExportRecord
    // pattern). Every v10 table and index stays exactly as
    // declared. No upgrade function: a new empty table moves no
    // data.
    this.version(11).stores({
      projects: "id, status, createdAt",
      datasets: "id, projectId, status, [projectId+name], createdAt",
      memberships:
        "id, projectId, userId, [projectId+userId], [userId+projectId], createdAt",
      points:
        "id, datasetId, code, status, createdAt, [datasetId+code], [datasetId+status], [datasetId+createdAt], [datasetId+status+createdAt]",
      observations:
        "id, datasetId, pointId, targetCode, status, createdAt, [datasetId+pointId], [datasetId+targetCode], [datasetId+createdAt], [datasetId+status+createdAt]",
      imports: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      traverses: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      levelingRuns: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      qaRuns: "id, datasetId, createdAt, [datasetId+createdAt]",
      qaIssues:
        "id, runId, datasetId, [runId+severity], [datasetId+status]",
      exports: "id, datasetId, createdAt, [datasetId+createdAt]",
      reports: "id, datasetId, createdAt, [datasetId+createdAt]",
      syncOutbox:
        "id, projectId, datasetId, entity, createdAt, [projectId+createdAt], [projectId+entity]",
      auditLog:
        "id, projectId, datasetId, actorId, action, at, [projectId+at], [entity+recordId]",
      syncState: "id, projectId, updatedAt",
    });
    // Schema v12 (PS-14 P-03, spec §4, D-174): additive only —
    // the new `reviewRecords` table (decision records,
    // ReportRecord pattern). Every v11 table and index stays
    // exactly as declared. No upgrade function: a new empty
    // table moves no data.
    this.version(12).stores({
      projects: "id, status, createdAt",
      datasets: "id, projectId, status, [projectId+name], createdAt",
      memberships:
        "id, projectId, userId, [projectId+userId], [userId+projectId], createdAt",
      points:
        "id, datasetId, code, status, createdAt, [datasetId+code], [datasetId+status], [datasetId+createdAt], [datasetId+status+createdAt]",
      observations:
        "id, datasetId, pointId, targetCode, status, createdAt, [datasetId+pointId], [datasetId+targetCode], [datasetId+createdAt], [datasetId+status+createdAt]",
      imports: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      traverses: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      levelingRuns: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      qaRuns: "id, datasetId, createdAt, [datasetId+createdAt]",
      qaIssues:
        "id, runId, datasetId, [runId+severity], [datasetId+status]",
      exports: "id, datasetId, createdAt, [datasetId+createdAt]",
      reports: "id, datasetId, createdAt, [datasetId+createdAt]",
      reviewRecords: "id, datasetId, createdAt, [datasetId+createdAt]",
      syncOutbox:
        "id, projectId, datasetId, entity, createdAt, [projectId+createdAt], [projectId+entity]",
      auditLog:
        "id, projectId, datasetId, actorId, action, at, [projectId+at], [entity+recordId]",
      syncState: "id, projectId, updatedAt",
    });
    // Schema v13 (PS-15 P-03, spec §4, D-185): additive only —
    // the new `stakeoutRuns` table (comparison runs,
    // ReportRecord pattern). Every v12 table and index stays
    // exactly as declared. No upgrade function: a new empty
    // table moves no data.
    this.version(13).stores({
      projects: "id, status, createdAt",
      datasets: "id, projectId, status, [projectId+name], createdAt",
      memberships:
        "id, projectId, userId, [projectId+userId], [userId+projectId], createdAt",
      points:
        "id, datasetId, code, status, createdAt, [datasetId+code], [datasetId+status], [datasetId+createdAt], [datasetId+status+createdAt]",
      observations:
        "id, datasetId, pointId, targetCode, status, createdAt, [datasetId+pointId], [datasetId+targetCode], [datasetId+createdAt], [datasetId+status+createdAt]",
      imports: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      traverses: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      levelingRuns: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      qaRuns: "id, datasetId, createdAt, [datasetId+createdAt]",
      qaIssues:
        "id, runId, datasetId, [runId+severity], [datasetId+status]",
      exports: "id, datasetId, createdAt, [datasetId+createdAt]",
      reports: "id, datasetId, createdAt, [datasetId+createdAt]",
      reviewRecords: "id, datasetId, createdAt, [datasetId+createdAt]",
      // datasetId = as-built dataset (primary scope, §10.4);
      // designDatasetId indexed for design-side history reads.
      stakeoutRuns:
        "id, projectId, datasetId, designDatasetId, createdAt, [datasetId+createdAt], [designDatasetId+createdAt]",
      syncOutbox:
        "id, projectId, datasetId, entity, createdAt, [projectId+createdAt], [projectId+entity]",
      auditLog:
        "id, projectId, datasetId, actorId, action, at, [projectId+at], [entity+recordId]",
      syncState: "id, projectId, updatedAt",
    });
    // Schema v14 (PS-16 P-03, spec §4, D-203): additive only —
    // the new `surfaces` table (immutable surface snapshots,
    // StakeoutRun pattern). Every v13 table and index stays
    // exactly as declared. No upgrade function: a new empty
    // table moves no data.
    this.version(14).stores({
      projects: "id, status, createdAt",
      datasets: "id, projectId, status, [projectId+name], createdAt",
      memberships:
        "id, projectId, userId, [projectId+userId], [userId+projectId], createdAt",
      points:
        "id, datasetId, code, status, createdAt, [datasetId+code], [datasetId+status], [datasetId+createdAt], [datasetId+status+createdAt]",
      observations:
        "id, datasetId, pointId, targetCode, status, createdAt, [datasetId+pointId], [datasetId+targetCode], [datasetId+createdAt], [datasetId+status+createdAt]",
      imports: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      traverses: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      levelingRuns: "id, datasetId, status, createdAt, [datasetId+createdAt]",
      qaRuns: "id, datasetId, createdAt, [datasetId+createdAt]",
      qaIssues:
        "id, runId, datasetId, [runId+severity], [datasetId+status]",
      exports: "id, datasetId, createdAt, [datasetId+createdAt]",
      reports: "id, datasetId, createdAt, [datasetId+createdAt]",
      reviewRecords: "id, datasetId, createdAt, [datasetId+createdAt]",
      // datasetId = as-built dataset (primary scope, §10.4);
      // designDatasetId indexed for design-side history reads.
      stakeoutRuns:
        "id, projectId, datasetId, designDatasetId, createdAt, [datasetId+createdAt], [designDatasetId+createdAt]",
      surfaces:
        "id, projectId, datasetId, createdAt, [datasetId+createdAt]",
      syncOutbox:
        "id, projectId, datasetId, entity, createdAt, [projectId+createdAt], [projectId+entity]",
      auditLog:
        "id, projectId, datasetId, actorId, action, at, [projectId+at], [entity+recordId]",
      syncState: "id, projectId, updatedAt",
    });
    applySchemaV17(this);
  }
}

/**
 * App singleton. Tests must NOT use it: they create their own named
 * instance (new SurvemDb("test-...")) and delete it afterwards, so test
 * runs never touch the app database.
 */
export const db = new SurvemDb();
