/**
 * Sync queries — SURVEM-PS-10 P-05/P-07 (§5.2–§5.4, §6.3, §6.5,
 * decisions D-108–D-121).
 *
 * The declared contract, end to end: preview builds the plan
 * the user confirms (pending by entity, per-dataset decisions,
 * conflicts named before anything moves); execution pulls
 * first, then pushes what did not conflict; a conflicted
 * dataset is refused before any write while the rest of the
 * project proceeds (FR-05); the only ways past a conflict are
 * the two human resolutions — pull over local after saving a
 * conflict copy, or admin force-push with an audit row (§5.4).
 * There is no last-writer-wins and no merge anywhere here.
 *
 * Permission enforcement (§6.5, P-07) lives in this layer, not
 * the UI: pullProject every member, syncProject admin/engineer,
 * forceSyncProject admin, viewAuditLog admin — checked against
 * the local membership before any cloud call, with the AC-07
 * not-found discipline for non-members. The cloud RLS is the
 * second, authoritative gate; its refusals surface by name
 * (FR-10) and stop the push. Signed-out / local-user sync is
 * declared unavailable (D-118): local work continues and the
 * outbox accumulates, visibly.
 */

import type { SurvemDb } from "./db";
import { LOCAL_USER_ID } from "./local-user";
import { getMembershipRole } from "./memberships";
import {
  PERMISSION_MATRIX,
  canPerform,
  datasetNotFoundError,
  permissionDeniedError,
  projectNotFoundError,
  type PermissionOperation,
} from "./permissions";
import { describeCloudError, type SyncCloudClient } from "./sync-client";
import { fromCloudRecord } from "./sync-convert";
import { fetchCloudProject, type CloudProjectSnapshot } from "./sync-fetch";
import { writeSyncHook } from "./sync-hooks";
import {
  DATASET_SCOPED_ENTITIES,
  clearIntents,
  ensureSyncState,
  loadLocalProject,
  localDatasetCounts,
  saveConflictCopy,
  withDatasetState,
  writeSyncState,
  type LocalProjectData,
} from "./sync-local";
import {
  assessDatasetSync,
  datasetFingerprint,
  planSync,
  summarizePending,
  type DatasetConflictInput,
  type DatasetSyncAssessment,
  type PendingSummary,
  type SyncPlan,
} from "./sync-planner";
import { applyPull } from "./sync-pull";
import { executePush, flushOwnAuditRows } from "./sync-push";
import {
  finalizeReport,
  newSyncReport,
  type SyncMode,
  type SyncReport,
  type SyncRunOptions,
} from "./sync-report";
import {
  SyncError,
  type AuditAction,
  type AuditEntry,
  type ProjectSyncState,
  type SyncOutboxEntry,
} from "./sync-types";
import { now } from "./time";
import type { Dataset, Project, ProjectRole } from "./types";
import type { ValidationResult } from "./validation";

export type { SyncMode, SyncReport, SyncRunOptions } from "./sync-report";


import {
  SIGNED_OUT_ERROR,
  buildAssessments,
  gate,
  syncErrorMessage,
  updateSyncStateAfterRun,
  writeSyncAudit,
} from "./sync-engine-core";
import { executeSyncProject } from "./sync-engine";

export interface CloudProjectSummary {
  project: Project;
  role: ProjectRole;
}

/** Projects the signed-in user belongs to in the cloud (§3.2 journey 3). */
export async function listCloudProjects(
  client: SyncCloudClient,
  actorId: string,
): Promise<ValidationResult<CloudProjectSummary[]>> {
  if (actorId === LOCAL_USER_ID) {
    return { ok: false, errors: [SIGNED_OUT_ERROR] };
  }
  const memberships = await client.selectRows(
    "memberships",
    [{ column: "user_id", value: actorId }],
    { from: 0, to: 999 },
  );
  if (!memberships.ok) {
    return {
      ok: false,
      errors: [
        describeCloudError("pull", "memberships", undefined, memberships.error),
      ],
    };
  }
  if (memberships.value.length === 0) return { ok: true, value: [] };
  const projectIds = memberships.value.map((row) => String(row.project_id));
  const projects = await client.selectRows(
    "projects",
    [{ column: "id", values: projectIds }],
    { from: 0, to: 999 },
  );
  if (!projects.ok) {
    return {
      ok: false,
      errors: [
        describeCloudError("pull", "projects", undefined, projects.error),
      ],
    };
  }
  try {
    const roleByProject = new Map(
      memberships.value.map((row) => [
        String(row.project_id),
        String(row.role) as ProjectRole,
      ]),
    );
    return {
      ok: true,
      value: projects.value.map((row) => {
        const project = fromCloudRecord("projects", row) as Project;
        return { project, role: roleByProject.get(project.id) ?? "field" };
      }),
    };
  } catch (caught) {
    return { ok: false, errors: [syncErrorMessage(caught)] };
  }
}

/**
 * First pull of a cloud project onto this device. Cloud
 * membership is the pullProject proof; a non-member gets the
 * same not-found error as a missing project (AC-03/AC-07).
 */
export async function pullCloudProject(
  dbInstance: SurvemDb,
  client: SyncCloudClient,
  projectId: string,
  actorId: string,
  options: SyncRunOptions = {},
): Promise<ValidationResult<SyncReport>> {
  if (actorId === LOCAL_USER_ID) {
    return { ok: false, errors: [SIGNED_OUT_ERROR] };
  }
  const existing = await dbInstance.projects.get(projectId);
  if (existing !== undefined) {
    return executeSyncProject(
      dbInstance,
      client,
      projectId,
      actorId,
      "pull-only",
      options,
    );
  }
  const stamp = options.now ?? now();
  const fetched = await fetchCloudProject(client, projectId, [], true);
  if (!fetched.ok) {
    return {
      ok: false,
      errors: [
        describeCloudError("pull", "projects", projectId, fetched.error),
      ],
    };
  }
  const cloud = fetched.value;
  const ownMembership = cloud.memberships.find(
    (row) => String(row.user_id) === actorId,
  );
  if (cloud.project === null || ownMembership === undefined) {
    return { ok: false, errors: [projectNotFoundError(projectId)] };
  }
  const role = String(ownMembership.role) as ProjectRole;
  const report = newSyncReport(projectId, "pull-only");
  try {
    const emptyLocal: LocalProjectData = {
      project: undefined,
      datasets: [],
      memberships: [],
      scoped: {
        points: [],
        observations: [],
        imports: [],
        traverses: [],
        qaRuns: [],
        qaIssues: [],
        exports: [],
      },
      audit: [],
      outbox: [],
      state: undefined,
    };
    const { assessments } = buildAssessments(emptyLocal, cloud);
    if (role !== "admin") cloud.auditFetched = false;
    await applyPull(dbInstance, emptyLocal, cloud, assessments, stamp, report);
    const audit = await writeSyncAudit(
      dbInstance,
      projectId,
      actorId,
      "sync.pull",
      projectId,
      { firstPull: true, pulled: report.pulled },
      stamp,
    );
    if (role === "admin" || role === "engineer") {
      await flushOwnAuditRows(dbInstance, client, [audit.id], actorId, stamp, report);
    }
    await updateSyncStateAfterRun(
      dbInstance,
      projectId,
      report,
      assessments,
      new Set(cloud.datasets.map((row) => String(row.id))),
      new Set(),
      stamp,
      { pulled: true, pushed: false },
    );
    return { ok: true, value: finalizeReport(report) };
  } catch (caught) {
    return { ok: false, errors: [syncErrorMessage(caught)] };
  }
}

export interface AuditLogPage {
  entries: AuditEntry[];
  total: number;
  /** Pre-adoption rows that stay local-only (D-114), declared. */
  localOnlyCount: number;
}

/** Admin-only audit read (D-115), newest first, paged. */
export async function listAuditLog(
  dbInstance: SurvemDb,
  projectId: string,
  actorId: string,
  limit = 100,
  offset = 0,
): Promise<ValidationResult<AuditLogPage>> {
  const gated = await gate(dbInstance, projectId, actorId, "viewAuditLog", {
    allowLocalUser: true,
  });
  if (!gated.ok) return gated;
  const all = [...gated.local.audit].sort((a, b) => b.at - a.at);
  return {
    ok: true,
    value: {
      entries: all.slice(offset, offset + limit),
      total: all.length,
      localOnlyCount: all.filter((entry) => entry.localOnly === true).length,
    },
  };
}

export interface SyncStatusSummary {
  role: ProjectRole;
  pending: PendingSummary;
  state: ProjectSyncState | undefined;
  /** True when the project still needs explicit adoption (D-112). */
  needsAdoption: boolean;
}

/** Local sync status without any cloud call (FR-01 counters). */
export async function getSyncStatus(
  dbInstance: SurvemDb,
  projectId: string,
  actorId: string,
): Promise<ValidationResult<SyncStatusSummary>> {
  const gated = await gate(dbInstance, projectId, actorId, "pullProject", {
    allowLocalUser: true,
  });
  if (!gated.ok) return gated;
  return {
    ok: true,
    value: {
      role: gated.role,
      pending: summarizePending(projectId, gated.local.outbox),
      state: gated.local.state,
      needsAdoption:
        (gated.local.project as Project).createdBy === LOCAL_USER_ID,
    },
  };
}

