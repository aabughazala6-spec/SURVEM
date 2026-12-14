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
  type DatasetScopedEntity,
} from "./sync-local";
import { SYNC_CLOUD_TABLES } from "./sync-types";

export const SYNC_PULL_PAGE_SIZE = 1000;

export interface CloudProjectSnapshot {
  /** Null = project does not exist cloud-side (or not visible). */
  project: CloudRow | null;
  datasets: CloudRow[];
  memberships: CloudRow[];
  scoped: Record<DatasetScopedEntity, CloudRow[]>;
  audit: CloudRow[];
  /** False when the audit log was not read (non-admin, D-115). */
  auditFetched: boolean;
  /** Named audit-read failure for an admin, when it happened. */
  auditError?: string;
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
  };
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
  if (datasetIds.length > 0) {
    for (const entity of DATASET_SCOPED_ENTITIES) {
      const result = await selectAll(client, SYNC_CLOUD_TABLES[entity], [
        { column: "dataset_id", values: datasetIds },
      ]);
      if (!result.ok) return result;
      scoped[entity] = result.value;
    }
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
      audit,
      auditFetched: includeAudit && project !== null && auditError === undefined,
      ...(auditError !== undefined ? { auditError } : {}),
    },
  };
}

/** Cloud rows of one entity indexed by id (insert-vs-update checks). */
export function cloudRowsById(rows: readonly CloudRow[]): Map<string, CloudRow> {
  return new Map(rows.map((row) => [String(row.id), row]));
}
