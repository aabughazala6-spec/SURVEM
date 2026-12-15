/**
 * Cloud snapshot fetch — SURVEM-PS-10 P-05 (§5.2 pull-then-push).
 *
 * One read pass over everything sync needs to judge a project:
 * the project row, memberships, datasets, every dataset-scoped
 * record, and (admin only, D-115) the audit log. Reads are
 * paged so a 50k-point project never arrives as one payload.
 * The snapshot is taken BEFORE any write, which is what lets
 * the planner refuse a conflicted dataset before touching the
 * cloud (FR-05) and lets push distinguish insert from update
 * (the created_by = auth.uid() insert policies make that
 * distinction load-bearing).
 *
 * A fetch failure is a named refusal for the whole run: judging
 * conflicts against a partial cloud picture could overwrite
 * data, so sync does not proceed on one (§5.1.1). The one
 * exception is the audit read: a non-admin cannot read it at
 * all (declared, not an error), and an admin read failure is
 * declared as a note while data sync proceeds.
 *
 * Second declared exception (PS-13 P-07 M1): the `reports`
 * table missing cloud-side (migration 0006 not yet applied —
 * deployment order is 0006 BEFORE this code goes live, spec
 * §10.4) degrades gracefully instead of taking all sync down:
 * the snapshot carries `reportsTableMissing`, report records
 * read as absent cloud-side (pull never deletes local ones),
 * and the push holds report intents by name while every other
 * entity syncs. Any other reports-read failure still refuses
 * the whole run.
 */

import {
  describeCloudError,
  type CloudResult,
  type CloudSelectFilter,
  type SyncCloudClient,
} from "./sync-client";
import type { CloudRow } from "./sync-convert";
import {
  DATASET_SCOPED_ENTITIES,
  PROJECT_SCOPED_ENTITIES,
  type DatasetScopedEntity,
  type ProjectScopedEntity,
} from "./sync-local";
import { SYNC_CLOUD_TABLES } from "./sync-types";

export const SYNC_PULL_PAGE_SIZE = 1000;

export interface CloudProjectSnapshot {
  /** Null = project does not exist cloud-side (or not visible). */
  project: CloudRow | null;
  datasets: CloudRow[];
  memberships: CloudRow[];
  scoped: Record<DatasetScopedEntity, CloudRow[]>;
  /** PS-18 project-scoped append-only rows by entity. */
  projectScoped: Record<ProjectScopedEntity, CloudRow[]>;
  audit: CloudRow[];
  /** False when the audit log was not read (non-admin, D-115). */
  auditFetched: boolean;
  /** Named audit-read failure for an admin, when it happened. */
  auditError?: string;
  /** True when the cloud `reports` table does not exist yet
   *  (migration 0006 pending, PS-13 P-07 M1): scoped.reports
   *  is empty-by-absence, not empty-by-content. */
  reportsTableMissing?: boolean;
  /** True when the cloud `review_records` table does not exist
   *  yet (migration 0007 pending, PS-14 deployment order — the
   *  PS-13 M1 pattern): scoped.reviewRecords is
   *  empty-by-absence, not empty-by-content. */
  reviewRecordsTableMissing?: boolean;
  /** True when the cloud `stakeout_runs` table does not exist
   *  yet (migration 0008 pending, PS-15 deployment order — the
   *  PS-13 M1 pattern): scoped.stakeoutRuns is
   *  empty-by-absence, not empty-by-content. */
  stakeoutRunsTableMissing?: boolean;
  /** True when the cloud `surfaces` table does not exist yet
   *  (migration 0009 pending, PS-16 deployment order — the
   *  PS-13 M1 pattern): scoped.surfaces is
   *  empty-by-absence, not empty-by-content. */
  surfacesTableMissing?: boolean;
  /** True when the cloud `volumes` table does not exist yet
   *  (migration 0010 pending, PS-17 deployment order — the
   *  PS-13 M1 pattern): scoped.volumes is
   *  empty-by-absence, not empty-by-content. */
  volumesTableMissing?: boolean;
  /** True when the PS-20 tables do not exist yet (migration
   *  0012 pending, PS-13 M1 pattern): scoped.pointClouds /
   *  scoped.cloudProducts are empty-by-absence. */
  pointCloudsTableMissing?: boolean;
  /** True when the PS-18 tables do not exist yet (migration
   *  0011 pending): tasks/taskEvents/fieldNotes/fieldChecks
   *  read as absent-by-migration and their intents (plus
   *  field-origin points and dependents) hold by name. */
  tasksTableMissing?: boolean;
  /** True when migration 0015 (batch5 interchange format
   *  CHECKs + schema_markers row) is not applied yet:
   *  new-format import/export records hold by name. */
  interchangeFormatsMissing?: boolean;
  /** True when migration 0016 (batch7 least-squares traverse
   *  CHECK widening + lsq_stats column + schema_markers row) is
   *  not applied yet: least-squares traverse runs hold by name. */
  traverseLsqMissing?: boolean;
}

/** PostgREST/Postgres "table does not exist" (0006 pending). */
export function isMissingTableError(error: { code?: string }): boolean {
  return error.code === "42P01" || error.code === "PGRST205";
}

async function selectAll(
  client: SyncCloudClient,
  table: string,
  filters: readonly CloudSelectFilter[],
): Promise<CloudResult<CloudRow[]>> {
  const rows: CloudRow[] = [];
  for (let from = 0; ; from += SYNC_PULL_PAGE_SIZE) {
    const page = await client.selectRows(table, filters, {
      from,
      to: from + SYNC_PULL_PAGE_SIZE - 1,
    });
    if (!page.ok) return page;
    rows.push(...page.value);
    if (page.value.length < SYNC_PULL_PAGE_SIZE) return { ok: true, value: rows };
  }
}

function emptyScoped(): Record<DatasetScopedEntity, CloudRow[]> {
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
    pointClouds: [],
    cloudProducts: [],
    fieldChecks: [],
  };
}

function emptyProjectScoped(): Record<ProjectScopedEntity, CloudRow[]> {
  return { tasks: [], taskEvents: [], fieldNotes: [] };
}

/**
 * Fetch the cloud picture of one project. `localDatasetIds`
 * widens the scoped reads to datasets that exist only locally
 * (their cloud rows, if any, still matter for insert-vs-update
 * and conflict judgement). `includeAudit` is admin-only.
 */
export async function fetchCloudProject(
  client: SyncCloudClient,
  projectId: string,
  localDatasetIds: readonly string[],
  includeAudit: boolean,
): Promise<CloudResult<CloudProjectSnapshot>> {
  const projectResult = await selectAll(client, SYNC_CLOUD_TABLES.projects, [
    { column: "id", value: projectId },
  ]);
  if (!projectResult.ok) return projectResult;
  const project = projectResult.value[0] ?? null;

  const datasetsResult = await selectAll(
    client,
    SYNC_CLOUD_TABLES.datasets,
    [{ column: "project_id", value: projectId }],
  );
  if (!datasetsResult.ok) return datasetsResult;
  const membershipsResult = await selectAll(
    client,
    SYNC_CLOUD_TABLES.memberships,
    [{ column: "project_id", value: projectId }],
  );
  if (!membershipsResult.ok) return membershipsResult;

  const datasetIds = [
    ...new Set([
      ...datasetsResult.value.map((row) => String(row.id)),
      ...localDatasetIds,
    ]),
  ];
  const scoped = emptyScoped();
  let reportsTableMissing = false;
  let reviewRecordsTableMissing = false;
  let stakeoutRunsTableMissing = false;
  let surfacesTableMissing = false;
  let volumesTableMissing = false;
  let pointCloudsTableMissing = false;
  let tasksTableMissing = false;
  if (datasetIds.length > 0) {
    for (const entity of DATASET_SCOPED_ENTITIES) {
      const result = await selectAll(client, SYNC_CLOUD_TABLES[entity], [
        { column: "dataset_id", values: datasetIds },
      ]);
      if (!result.ok) {
        // PS-13 P-07 M1: only the reports table may be absent
        // (migration 0006 pending); degrade, declared. Every
        // other table missing still refuses the whole run.
        if (entity === "reports" && isMissingTableError(result.error)) {
          reportsTableMissing = true;
          scoped.reports = [];
          continue;
        }
        // PS-14: same declared degradation for review_records
        // while migration 0007 is pending (apply 0007 before
        // this code goes live, spec §10.4).
        if (
          entity === "reviewRecords" &&
          isMissingTableError(result.error)
        ) {
          reviewRecordsTableMissing = true;
          scoped.reviewRecords = [];
          continue;
        }
        // PS-15: same declared degradation for stakeout_runs
        // while migration 0008 is pending (apply 0008 before
        // this code goes live, spec §10.4).
        if (
          entity === "stakeoutRuns" &&
          isMissingTableError(result.error)
        ) {
          stakeoutRunsTableMissing = true;
          scoped.stakeoutRuns = [];
          continue;
        }
        // PS-16: same declared degradation for surfaces while
        // migration 0009 is pending (apply 0009 before this
        // code goes live, spec §10.4).
        if (
          entity === "surfaces" &&
          isMissingTableError(result.error)
        ) {
          surfacesTableMissing = true;
          scoped.surfaces = [];
          continue;
        }
        // PS-17: same declared degradation for volumes while
        // migration 0010 is pending (apply 0010 before this
        // code goes live, spec §10.4).
        if (
          entity === "volumes" &&
          isMissingTableError(result.error)
        ) {
          volumesTableMissing = true;
          scoped.volumes = [];
          continue;
        }
        // PS-20: same declared degradation for point_clouds
        // / cloud_products while migration 0012 is pending.
        if (
          (entity === "pointClouds" || entity === "cloudProducts") &&
          isMissingTableError(result.error)
        ) {
          pointCloudsTableMissing = true;
          scoped[entity] = [];
          continue;
        }
        // PS-18: same declared degradation for field_checks
        // while migration 0011 is pending.
        if (
          entity === "fieldChecks" &&
          isMissingTableError(result.error)
        ) {
          tasksTableMissing = true;
          scoped.fieldChecks = [];
          continue;
        }
        return result;
      }
      scoped[entity] = result.value;
    }
  }

  const projectScoped = emptyProjectScoped();
  if (project !== null) {
    for (const entity of PROJECT_SCOPED_ENTITIES) {
      const result = await selectAll(client, SYNC_CLOUD_TABLES[entity], [
        { column: "project_id", value: projectId },
      ]);
      if (!result.ok) {
        if (isMissingTableError(result.error)) {
          tasksTableMissing = true;
          projectScoped[entity] = [];
          continue;
        }
        return result;
      }
      projectScoped[entity] = result.value;
    }
  }

  // Batch5: probe the 0015 marker. A missing table/row (or
  // any probe failure) holds only new-format records by name
  // — never the whole run, and never a CHECK batch failure.
  let interchangeFormatsMissing = false;
  const marker = await client.selectRows(
    "schema_markers",
    [{ column: "marker", value: "0015_interchange_formats" }],
    { from: 0, to: 0 },
  );
  if (!marker.ok || marker.value.length === 0) {
    interchangeFormatsMissing = true;
  }

  // Batch7: same probe for the 0016 marker.
  let traverseLsqMissing = false;
  const lsqMarker = await client.selectRows(
    "schema_markers",
    [{ column: "marker", value: "0016_traverse_lsq" }],
    { from: 0, to: 0 },
  );
  if (!lsqMarker.ok || lsqMarker.value.length === 0) {
    traverseLsqMissing = true;
  }

  let audit: CloudRow[] = [];
  let auditError: string | undefined;
  if (includeAudit && project !== null) {
    const auditResult = await selectAll(
      client,
      SYNC_CLOUD_TABLES.auditLog,
      [{ column: "project_id", value: projectId }],
    );
    if (auditResult.ok) audit = auditResult.value;
    else {
      auditError = describeCloudError(
        "pull",
        "auditLog",
        undefined,
        auditResult.error,
      );
    }
  }

  return {
    ok: true,
    value: {
      project,
      datasets: datasetsResult.value,
      memberships: membershipsResult.value,
      scoped,
      projectScoped,
      audit,
      auditFetched: includeAudit && project !== null && auditError === undefined,
      ...(auditError !== undefined ? { auditError } : {}),
      ...(reportsTableMissing ? { reportsTableMissing: true } : {}),
      ...(reviewRecordsTableMissing
        ? { reviewRecordsTableMissing: true }
        : {}),
      ...(stakeoutRunsTableMissing
        ? { stakeoutRunsTableMissing: true }
        : {}),
      ...(surfacesTableMissing ? { surfacesTableMissing: true } : {}),
      ...(volumesTableMissing ? { volumesTableMissing: true } : {}),
      ...(pointCloudsTableMissing
        ? { pointCloudsTableMissing: true }
        : {}),
      ...(tasksTableMissing ? { tasksTableMissing: true } : {}),
      ...(interchangeFormatsMissing
        ? { interchangeFormatsMissing: true }
        : {}),
      ...(traverseLsqMissing ? { traverseLsqMissing: true } : {}),
    },
  };
}

/** Cloud rows of one entity indexed by id (insert-vs-update checks). */
export function cloudRowsById(rows: readonly CloudRow[]): Map<string, CloudRow> {
  return new Map(rows.map((row) => [String(row.id), row]));
}
