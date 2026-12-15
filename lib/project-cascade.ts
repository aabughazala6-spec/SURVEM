/**
 * Whole-project record collection — batch6 (backup + demo).
 *
 * One declared table map for "everything that belongs to a
 * project", shared by backup export (read) and demo deletion
 * (cascade delete) so the two can never drift. Scope per
 * table: project-scoped rows carry `projectId`, dataset-scoped
 * rows carry `datasetId`, some carry both (union, deduped).
 *
 * Device-only tables are named separately: field photos and
 * decimated cloud points hold Blob/typed-array bytes that are
 * local-only by design (D-239/D-279), and syncOutbox/auditLog/
 * syncState are device/account sync state, not project data.
 * Backup excludes all five (declared in the file manifest);
 * demo deletion removes them too so nothing orphans.
 */

import type { Table } from "dexie";
import type { SurvemDb } from "./db";

export type ProjectRecord = Record<string, unknown>;

export interface ProjectTableSpec {
  name: string;
  scope: "project" | "dataset" | "both";
}

/** Engineering + membership tables that travel in a backup. */
export const PROJECT_TABLES: readonly ProjectTableSpec[] = [
  { name: "memberships", scope: "project" },
  { name: "datasets", scope: "project" },
  { name: "points", scope: "dataset" },
  { name: "observations", scope: "dataset" },
  { name: "imports", scope: "dataset" },
  { name: "traverses", scope: "dataset" },
  { name: "levelingRuns", scope: "dataset" },
  { name: "qaRuns", scope: "dataset" },
  { name: "qaIssues", scope: "dataset" },
  { name: "exports", scope: "dataset" },
  { name: "reports", scope: "dataset" },
  { name: "reviewRecords", scope: "dataset" },
  { name: "stakeoutRuns", scope: "both" },
  { name: "surfaces", scope: "both" },
  { name: "volumes", scope: "both" },
  { name: "tasks", scope: "project" },
  { name: "taskEvents", scope: "project" },
  { name: "fieldNotes", scope: "project" },
  { name: "fieldChecks", scope: "project" },
  { name: "pointClouds", scope: "both" },
  { name: "cloudProducts", scope: "both" },
];

/** Local-only / sync-state tables: never in a backup file. */
export const LOCAL_ONLY_TABLES: readonly ProjectTableSpec[] = [
  { name: "fieldPhotos", scope: "project" },
  { name: "cloudPoints", scope: "dataset" },
  { name: "syncOutbox", scope: "project" },
  { name: "auditLog", scope: "project" },
  { name: "syncState", scope: "project" },
];

export function projectTable(
  dbInstance: SurvemDb,
  name: string,
): Table<ProjectRecord, string> {
  return dbInstance.table(name) as Table<ProjectRecord, string>;
}

async function collectTable(
  dbInstance: SurvemDb,
  spec: ProjectTableSpec,
  projectId: string,
  datasetIds: readonly string[],
): Promise<ProjectRecord[]> {
  const table = projectTable(dbInstance, spec.name);
  const byId = new Map<string, ProjectRecord>();
  if (spec.scope !== "dataset") {
    const rows = await table.where("projectId").equals(projectId).toArray();
    for (const row of rows) byId.set(String(row.id), row);
  }
  if (spec.scope !== "project" && datasetIds.length > 0) {
    const rows = await table
      .where("datasetId")
      .anyOf([...datasetIds])
      .toArray();
    for (const row of rows) byId.set(String(row.id), row);
  }
  return [...byId.values()];
}

export interface CollectedProject {
  datasetIds: string[];
  tables: Record<string, ProjectRecord[]>;
  localOnlyCounts: Record<string, number>;
}

/** Read every record belonging to one project (backup export). */
export async function collectProjectRecords(
  dbInstance: SurvemDb,
  projectId: string,
): Promise<CollectedProject> {
  const datasets = await projectTable(dbInstance, "datasets")
    .where("projectId")
    .equals(projectId)
    .toArray();
  const datasetIds = datasets.map((dataset) => String(dataset.id));
  const tables: Record<string, ProjectRecord[]> = {};
  for (const spec of PROJECT_TABLES) {
    tables[spec.name] =
      spec.name === "datasets"
        ? datasets
        : await collectTable(dbInstance, spec, projectId, datasetIds);
  }
  const localOnlyCounts: Record<string, number> = {};
  for (const spec of LOCAL_ONLY_TABLES) {
    localOnlyCounts[spec.name] = (
      await collectTable(dbInstance, spec, projectId, datasetIds)
    ).length;
  }
  return { datasetIds, tables, localOnlyCounts };
}

/**
 * Hard-delete one project and everything under it, including
 * local-only and sync-state rows. ONLY for the demo project
 * (lib/demo-project.ts guards on the demo marker + admin):
 * real projects are archived, never blind-deleted.
 */
export async function deleteProjectCascade(
  dbInstance: SurvemDb,
  projectId: string,
): Promise<void> {
  const collected = await collectProjectRecords(dbInstance, projectId);
  const specs = [...PROJECT_TABLES, ...LOCAL_ONLY_TABLES];
  const localRows: Record<string, ProjectRecord[]> = {};
  for (const spec of LOCAL_ONLY_TABLES) {
    localRows[spec.name] = await collectTable(
      dbInstance,
      spec,
      projectId,
      collected.datasetIds,
    );
  }
  const tables = specs.map((spec) => projectTable(dbInstance, spec.name));
  await dbInstance.transaction(
    "rw",
    [...tables, dbInstance.projects],
    async () => {
      for (const spec of PROJECT_TABLES) {
        const ids = (collected.tables[spec.name] ?? []).map((row) =>
          String(row.id),
        );
        if (ids.length > 0) {
          await projectTable(dbInstance, spec.name).bulkDelete(ids);
        }
      }
      for (const spec of LOCAL_ONLY_TABLES) {
        const ids = (localRows[spec.name] ?? []).map((row) =>
          String(row.id),
        );
        if (ids.length > 0) {
          await projectTable(dbInstance, spec.name).bulkDelete(ids);
        }
      }
      await dbInstance.projects.delete(projectId);
    },
  );
}
