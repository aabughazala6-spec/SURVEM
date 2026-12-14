/**
 * Sync engine — SURVEM-PS-10 P-05/P-07 (§5.2–§5.4, §6.3, §6.5,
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
  buildAssessments,
  gate,
  syncErrorMessage,
  updateSyncStateAfterRun,
  writeSyncAudit,
} from "./sync-engine-core";
export interface SyncPreview {
  plan: SyncPlan;
  pending: PendingSummary;
  cloudExists: boolean;
  cloudProjectArchived: boolean;
  role: ProjectRole;
  state: ProjectSyncState | undefined;
}

/**
 * The declared plan before execution (D-108): read-only cloud
 * fetch + planner judgement. Any member may preview
 * (pullProject); nothing moves.
 */
export async function previewSyncProject(
  dbInstance: SurvemDb,
  client: SyncCloudClient,
  projectId: string,
  actorId: string,
): Promise<ValidationResult<SyncPreview>> {
  const gated = await gate(dbInstance, projectId, actorId, "pullProject");
  if (!gated.ok) return gated;
  const fetched = await fetchCloudProject(
    client,
    projectId,
    gated.local.datasets.map((dataset) => dataset.id),
    gated.role === "admin",
  );
  if (!fetched.ok) {
    return {
      ok: false,
      errors: [
        describeCloudError("preview", "projects", projectId, fetched.error),
      ],
    };
  }
  try {
    const { inputs } = buildAssessments(gated.local, fetched.value);
    const plan = planSync({
      projectId,
      outbox: gated.local.outbox,
      datasets: inputs,
    });
    return {
      ok: true,
      value: {
        plan,
        pending: plan.push.pending,
        cloudExists: fetched.value.project !== null,
        cloudProjectArchived: fetched.value.project?.status === "archived",
        role: gated.role,
        state: gated.local.state,
      },
    };
  } catch (caught) {
    return { ok: false, errors: [syncErrorMessage(caught)] };
  }
}

export async function executeSyncProject(
  dbInstance: SurvemDb,
  client: SyncCloudClient,
  projectId: string,
  actorId: string,
  mode: SyncMode,
  options: SyncRunOptions = {},
): Promise<ValidationResult<SyncReport>> {
  const gated = await gate(
    dbInstance,
    projectId,
    actorId,
    mode === "sync" ? "syncProject" : "pullProject",
  );
  if (!gated.ok) return gated;
  const stamp = options.now ?? now();
  const project = gated.local.project as Project;
  if (project.createdBy === LOCAL_USER_ID) {
    return {
      ok: false,
      errors: [
        "project was created by local-user — adopt it explicitly before syncing (D-112); nothing was sent",
      ],
    };
  }
  const fetched = await fetchCloudProject(
    client,
    projectId,
    gated.local.datasets.map((dataset) => dataset.id),
    gated.role === "admin",
  );
  if (!fetched.ok) {
    return {
      ok: false,
      errors: [
        describeCloudError("sync", "projects", projectId, fetched.error),
      ],
    };
  }
  const cloud = fetched.value;
  if (
    mode === "sync" &&
    cloud.project === null &&
    project.createdBy !== actorId
  ) {
    return {
      ok: false,
      errors: [
        `project does not exist in the cloud and was created by ${project.createdBy}; only its creator can first-push it (cloud created_by = signed-in user)`,
      ],
    };
  }

  const report = newSyncReport(projectId, mode);
  try {
    const { inputs, assessments } = buildAssessments(gated.local, cloud);
    report.conflicts = assessments.filter(
      (assessment) => assessment.decision === "conflict",
    );
    const plan = planSync({
      projectId,
      outbox: gated.local.outbox,
      datasets: inputs,
    });

    options.onProgress?.({
      phase: "pull",
      done: 0,
      total: 0,
      label: "pulling cloud state",
    });
    await applyPull(dbInstance, gated.local, cloud, assessments, stamp, report);

    let stopped = false;
    const settledDatasetIds = new Set<string>();
    if (mode === "sync") {
      const localAfterPull = await loadLocalProject(dbInstance, projectId);
      const planAfterPull = planSync({
        projectId,
        outbox: localAfterPull.outbox,
        datasets: inputs,
      });
      const outcome = await executePush({
        dbInstance,
        client,
        projectId,
        actorId,
        role: gated.role,
        local: localAfterPull,
        cloud,
        plan: planAfterPull,
        report,
        options,
        stamp,
      });
      stopped = outcome.stopped;
      for (const batch of planAfterPull.push.batches) {
        if (batch.entity !== "datasets") continue;
        for (const item of batch.items) {
          if (
            !report.held.some(
              (held) =>
                held.entity === "datasets" && held.recordId === item.recordId,
            )
          ) {
            settledDatasetIds.add(item.recordId);
          }
        }
      }
      void plan;
    } else {
      report.notes.push(
        "pull-only run — pending local changes were not pushed (Field path, D-121)",
      );
    }

    const audit = await writeSyncAudit(
      dbInstance,
      projectId,
      actorId,
      mode === "sync" ? "sync.push" : "sync.pull",
      projectId,
      {
        mode,
        pushed: report.pushed,
        pulled: report.pulled,
        held: report.held.length,
        conflicts: report.conflicts.map((entry) => entry.datasetId),
        errors: report.errors.length,
        cancelled: report.cancelled,
      },
      stamp,
    );
    if (gated.role === "admin" || gated.role === "engineer") {
      await flushOwnAuditRows(
        dbInstance,
        client,
        [audit.id],
        actorId,
        stamp,
        report,
      );
    } else {
      report.notes.push(
        "sync audit row stays pending locally — Field is pull-only (D-121)",
      );
    }

    await updateSyncStateAfterRun(
      dbInstance,
      projectId,
      report,
      assessments,
      new Set(cloud.datasets.map((row) => String(row.id))),
      settledDatasetIds,
      stamp,
      {
        pulled: cloud.project !== null,
        pushed: mode === "sync" && !stopped && !report.cancelled,
      },
    );
    return { ok: true, value: finalizeReport(report) };
  } catch (caught) {
    return { ok: false, errors: [syncErrorMessage(caught)] };
  }
}

/**
 * Admin force-push of one conflicted dataset (§5.4): the cloud
 * copy is overwritten by the local one, by explicit decision,
 * with a `sync.force-push` audit row carrying both versions.
 * The local version advances past the cloud version first, so
 * no other device ever sees the cloud go backwards.
 */
