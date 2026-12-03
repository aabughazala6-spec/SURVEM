/**
 * Dexie data layer — SURVEM-PS-01 P-03 (§7).
 *
 * This is the LOCAL working replica (Baseline §6.2): Dexie / IndexedDB
 * holds the working copy on this device. The cloud (Supabase /
 * PostgreSQL) is authoritative when sync lands (Post-MVP) — nothing here
 * claims sync exists, and nothing here talks to the network.
 *
 * Schema v1:
 * - projects: primary key `id` (UUID), indexes on `status`, `createdAt`.
 * - datasets: primary key `id` (UUID), indexes on `projectId`, `status`,
 *   `createdAt`, plus the compound indexes `[projectId+status]` (the
 *   active-selection listing) and `[projectId+name]` (exact lookups).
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
import type { Dataset, Project } from "./types";

export class SurvemDb extends Dexie {
  projects!: Table<Project, string>;
  datasets!: Table<Dataset, string>;

  constructor(name = "survem") {
    super(name);
    this.version(1).stores({
      projects: "id, status, createdAt",
      datasets:
        "id, projectId, status, [projectId+status], [projectId+name], createdAt",
    });
  }
}

/**
 * App singleton. Tests must NOT use it: they create their own named
 * instance (new SurvemDb("test-...")) and delete it afterwards, so test
 * runs never touch the app database.
 */
export const db = new SurvemDb();
