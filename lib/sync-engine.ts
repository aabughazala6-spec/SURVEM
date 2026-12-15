/**
 * Sync engine — SURVEM-PS-10 P-05/P-07 + review fixes
 * (§5.2–§5.4, §6.3, §6.5, decisions D-108–D-121, B1/B3/M1/M4).
 *
 * Preview builds the declared plan the user confirms (pending
 * by entity including first-sync scan candidates, per-dataset
 * content judgements, project metadata judgement, conflicts
 * named before anything moves); execution runs the declared
 * first-sync scan (B3), pulls first, then pushes what did not
 * conflict. A conflicted dataset — or a conflicted project
 * row (M1) — is refused before any write while the rest
 * proceeds. Sync state advances only for confirmed datasets
 * (B1, lib/sync-state-update.ts). A Field member's sync.pull
 * audit row is declared local-only (M4): Field cannot push,
 * so it never sits pending forever and pending-0 stays true.
 * There is no last-writer-wins and no merge anywhere here.
 */

import type { SurvemDb } from "./db";
import { LOCAL_USER_ID } from "./local-user";
import { describeCloudError, type SyncCloudClient } from "./sync-client";
import {
  buildAssessments,
  gate,
  syncErrorMessage,
  updateSyncStateAfterRun,
  writeSyncAudit,
  type ProjectAssessment,
} from "./sync-engine-core";
import { fetchCloudProject } from "./sync-fetch";
import { loadLocalProject } from "./sync-local";
import {
  planSync,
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
  ensureFirstSyncIntents,
  firstSyncScanCandidates,
} from "./sync-scan";
import type { ProjectSyncState } from "./sync-types";
import {
  PERMISSION_MATRIX,
  canPerform,
  permissionDeniedError,
} from "./permissions";
import { now } from "./time";
import type { Project, ProjectRole } from "./types";
import type { ValidationResult } from "./validation";

export type { SyncMode, SyncReport, SyncRunOptions } from "./sync-report";

export interface SyncPreview {
  plan: SyncPlan;
  pending: PendingSummary;
  cloudExists: boolean;
  cloudProjectArchived: boolean;
  role: ProjectRole;
  state: ProjectSyncState | undefined;
  /** Records the declared first-sync scan will intent (B3). */
  firstSyncScanRecords: number;
  /** Project metadata judgement (M1). */
  project: ProjectAssessment;
  /** Cloud reports table absent (migration 0006 pending,
   *  PS-13 P-07 M1): sync proceeds, report intents hold. */
  reportsTableMissing: boolean;
  /** Cloud review_records table absent (migration 0007
   *  pending, PS-14): sync proceeds, review intents hold. */
  reviewRecordsTableMissing: boolean;
  /** Cloud stakeout_runs table absent (migration 0008
   *  pending, PS-15): sync proceeds, stakeout intents hold. */
  stakeoutRunsTableMissing: boolean;
  /** Cloud surfaces table absent (migration 0009 pending,
   *  PS-16): sync proceeds, surface intents hold. */
  surfacesTableMissing: boolean;
  /** Cloud volumes table absent (migration 0010 pending,
   *  PS-17): sync proceeds, volume intents hold. */
  volumesTableMissing: boolean;
  /** Cloud PS-18 tables absent (migration 0011 pending):
   *  sync proceeds, task/field intents hold. */
  tasksTableMissing: boolean;
  /** Cloud PS-20 tables absent (migration 0012 pending):
   *  sync proceeds, cloud/product intents hold. */
  pointCloudsTableMissing: boolean;
}

/**
 * The declared plan before execution (D-108): read-only cloud
 * fetch + planner judgement. Any member may preview
 * (pullProject); nothing moves and nothing is written — the
 * first-sync scan is counted here, executed in the run.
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
    const { inputs, project } = buildAssessments(gated.local, fetched.value);
    const plan = planSync({
      projectId,
      outbox: gated.local.outbox,
      datasets: inputs,
      holdProject: project.decision === "conflict",
    });
    const scanRecords = firstSyncScanCandidates(gated.local).length;
    const pending: PendingSummary = {
      ...plan.push.pending,
      totalRecords: plan.push.pending.totalRecords + scanRecords,
    };
    return {
      ok: true,
      value: {
        plan,
        pending,
        cloudExists: fetched.value.project !== null,
        cloudProjectArchived: fetched.value.project?.status === "archived",
        role: gated.role,
        state: gated.local.state,
        firstSyncScanRecords: scanRecords,
        project,
        reportsTableMissing: fetched.value.reportsTableMissing === true,
        reviewRecordsTableMissing:
          fetched.value.reviewRecordsTableMissing === true,
        stakeoutRunsTableMissing:
          fetched.value.stakeoutRunsTableMissing === true,
        surfacesTableMissing:
          fetched.value.surfacesTableMissing === true,
        volumesTableMissing:
          fetched.value.volumesTableMissing === true,
        tasksTableMissing:
          fetched.value.tasksTableMissing === true,
        pointCloudsTableMissing:
          fetched.value.pointCloudsTableMissing === true,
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
  const gated = await gate(dbInstance, projectId, actorId, "pullProject");
  if (!gated.ok) return gated;
  if (mode === "sync") {
    // D-230: Field syncs in restricted own-work mode
    // (pushOwnFieldWork); admin/engineer hold syncProject.
    // Force remains admin-only and is not a mode here.
    const operation =
      gated.role === "field" ? "pushOwnFieldWork" : "syncProject";
    if (!canPerform(operation, gated.role)) {
      return {
        ok: false,
        errors: [
          permissionDeniedError(operation, PERMISSION_MATRIX[operation]),
        ],
      };
    }
  }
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
  const report = newSyncReport(projectId, mode);
  try {
    // B3: declared first-sync scan for every project — records
    // without confirmed state or an intent get one, so this
    // run can never report synced over unsynced records.
    const scanned = await ensureFirstSyncIntents(
      dbInstance,
      gated.local,
      projectId,
      actorId,
      stamp,
    );
    if (scanned > 0) {
      report.notes.push(
        `first-sync scan created ${scanned} sync intent(s) for records without confirmed sync state (B3)`,
      );
    }
    const local = await loadLocalProject(dbInstance, projectId);
    const fetched = await fetchCloudProject(
      client,
      projectId,
      local.datasets.map((dataset) => dataset.id),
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
    if (cloud.reviewRecordsTableMissing === true) {
      report.notes.push(
        "cloud review_records table does not exist yet (migration 0007 has not been applied — owner step): sync proceeds for all other records and review decision entries are held pending (PS-14 deployment order: apply 0007 before this code goes live)",
      );
    }
    if (cloud.stakeoutRunsTableMissing === true) {
      report.notes.push(
        "cloud stakeout_runs table does not exist yet (migration 0008 has not been applied — owner step): sync proceeds for all other records and stakeout run entries are held pending (PS-15 deployment order: apply 0008 before this code goes live)",
      );
    }
    if (cloud.surfacesTableMissing === true) {
      report.notes.push(
        "cloud surfaces table does not exist yet (migration 0009 has not been applied — owner step): sync proceeds for all other records and surface entries are held pending (PS-16 deployment order: apply 0009 before this code goes live)",
      );
    }
    if (cloud.volumesTableMissing === true) {
      report.notes.push(
        "cloud volumes table does not exist yet (migration 0010 has not been applied — owner step): sync proceeds for all other records and volume entries are held pending (PS-17 deployment order: apply 0010 before this code goes live)",
      );
    }
    if (cloud.pointCloudsTableMissing === true) {
      report.notes.push(
        "cloud point_clouds table does not exist yet (migration 0012 has not been applied — owner step): sync proceeds for all other records and point cloud/product entries are held pending (PS-20 deployment order: apply 0012 before this code goes live)",
      );
    }
    if (cloud.tasksTableMissing === true) {
      report.notes.push(
        "cloud tasks table does not exist yet (migration 0011 has not been applied — owner step): sync proceeds for all other records and task/field entries are held pending (PS-18 deployment order: apply 0011 before this code goes live)",
      );
    }
    if (gated.role === "field" && mode === "sync") {
      report.notes.push(
        "field restricted push (D-230): only your own field/as-built captures, assigned-task transitions, notes and checks push; everything else is held by name",
      );
    }
    if (cloud.reportsTableMissing === true) {
      report.notes.push(
        "cloud reports table does not exist yet (migration 0006 has not been applied — owner step): sync proceeds for all other records and report register entries are held pending (PS-13 deployment order: apply 0006 before this code goes live)",
      );
    }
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

    const { inputs, assessments, project: projectAssessment } =
      buildAssessments(local, cloud);
    report.conflicts = assessments.filter(
      (assessment) => assessment.decision === "conflict",
    );
    if (projectAssessment.decision === "conflict") {
      report.projectConflict = projectAssessment.reason;
    }

    options.onProgress?.({
      phase: "pull",
      done: 0,
      total: 0,
      label: "pulling cloud state",
    });
    const pullOutcome = await applyPull(
      dbInstance,
      local,
      cloud,
      assessments,
      stamp,
      report,
      { projectDecision: projectAssessment.decision, actorId },
    );

    const confirmed = new Set<string>();
    if (mode === "sync") {
      const localAfterPull = await loadLocalProject(dbInstance, projectId);
      const planAfterPull = planSync({
        projectId,
        outbox: localAfterPull.outbox,
        datasets: inputs,
        holdProject: projectAssessment.decision === "conflict",
      });
      await executePush({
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
        confirmed,
      });
    } else {
      report.notes.push(
        "pull-only run — pending local changes were not pushed",
      );
    }

    const fieldPullAudit = gated.role === "field" && mode !== "sync";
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
        ...(report.projectConflict !== undefined
          ? { projectConflict: report.projectConflict }
          : {}),
        membershipConflicts: report.membershipConflicts,
        errors: report.errors.length,
        cancelled: report.cancelled,
        ...(fieldPullAudit
          ? { localOnlyReason: "field-pull-audit (M4)" }
          : {}),
      },
      stamp,
      undefined,
      fieldPullAudit ? { localOnly: true } : undefined,
    );
    if (fieldPullAudit) {
      report.notes.push(
        "sync.pull audit row is declared local-only for Field (M4) — it does not sit pending and pending counts stay truthful",
      );
    } else {
      await flushOwnAuditRows(
        dbInstance,
        client,
        [audit.id],
        actorId,
        stamp,
        report,
      );
      confirmed.add(`auditLog:${audit.id}`);
    }

    await updateSyncStateAfterRun(dbInstance, projectId, report, assessments, {
      stamp,
      confirmed,
      pulledDatasetIds: pullOutcome.pulledDatasetIds,
      cloud,
      client,
      projectDecision: projectAssessment.decision,
    });
    return { ok: true, value: finalizeReport(report) };
  } catch (caught) {
    return { ok: false, errors: [syncErrorMessage(caught)] };
  }
}
