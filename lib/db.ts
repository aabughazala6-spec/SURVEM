/**
 * Dexie data layer — SURVEM-PS-01 P-03 (§7).
 *
 * This is the LOCAL working replica (Baseline §6.2): Dexie / IndexedDB
 * holds the working copy on this device. The cloud (Supabase /
 * PostgreSQL) is authoritative when sync lands (Post-MVP) — nothing here
 * claims sync exists, and nothing here talks to the network.
 *
 * Schema v2 (P-06):
 * - projects: primary key `id` (UUID), indexes on `status`, `createdAt`.
 * - datasets: primary key `id` (UUID), indexes on `projectId`, `status`,
 *   `createdAt`, plus the compound indexes `[projectId+status]` (the
 *   active-selection listing) and `[projectId+name]` (exact lookups).
 * - memberships: primary key `id` (UUID), indexes on `projectId`,
 *   `userId`, `createdAt`, plus `[projectId+userId]` (role lookup for
 *   one user in one project) and `[userId+projectId]` (all projects of
 *   one user — the FR-02 list filter).
 *
 * The v1 declaration is kept: Dexie upgrades an existing v1 database
 * to v2 in place. Adding a table is non-destructive — no existing
 * data is moved, changed or deleted by the upgrade. The v2 upgrade
 * function seeds one admin membership per pre-existing project from
 * its `createdBy` (F-02, owner decision 2026-12-04), so a database
 * created before P-06 never orphans its projects: the creator keeps
 * access and stays the project's admin.
 *
 * Name uniqueness (D-04) is NOT enforced by a unique DB index: the rule
 * compares names case-insensitively on trimmed values, which a raw index
 * cannot express. The rule is enforced in code by validateDataset()
 * against the sibling names of the same project (see lib/datasets.ts);
 * the indexes above only make the sibling lookup cheap.
 *
 * No hard deletes exist anywhere in this layer (No Blind Deletion,
 * §5.2 / FR-08): archiving is the only removal, and it keeps the data.
 */

import Dexie, { type Table } from "dexie";
import type { Dataset, Project, ProjectMembership } from "./types";

export class SurvemDb extends Dexie {
  projects!: Table<Project, string>;
  datasets!: Table<Dataset, string>;
  memberships!: Table<ProjectMembership, string>;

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
  }
}

/**
 * App singleton. Tests must NOT use it: they create their own named
 * instance (new SurvemDb("test-...")) and delete it afterwards, so test
 * runs never touch the app database.
 */
export const db = new SurvemDb();
