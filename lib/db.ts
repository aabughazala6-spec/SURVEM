/**
 * Dexie data layer — SURVEM-PS-01 P-03 (§7), PS-02 P-03 (schema v3).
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
 *
 * The v1 and v2 declarations are kept: Dexie runs upgrades in
 * sequence (v1→v2→v3), so a database created at any earlier version
 * reaches v3 in place. The v2 upgrade function seeds one admin
 * membership per pre-existing project from its `createdBy` (F-02,
 * owner decision 2026-12-04), so a database created before P-06 never
 * orphans its projects. The v2→v3 step needs no upgrade function: the
 * two new tables are empty, and no existing data is moved, changed
 * or deleted by the upgrade.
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
  }
}

/**
 * App singleton. Tests must NOT use it: they create their own named
 * instance (new SurvemDb("test-...")) and delete it afterwards, so test
 * runs never touch the app database.
 */
export const db = new SurvemDb();
