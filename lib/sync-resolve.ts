/**
 * Conflict resolution — SURVEM-PS-10 P-05/P-07 (§5.2–§5.4, §6.3, §6.5,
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

export async function forcePushDataset(
  dbInstance: SurvemDb,
  client: SyncCloudClient,
  projectId: string,
  datasetId: string,
  actorId: string,
  options: SyncRunOptions = {},
): Promise<ValidationResult<SyncReport>> {
  const gated = await gate(dbInstance, projectId, actorId, "forceSyncProject");
  if (!gated.ok) return gated;
  const stamp = options.now ?? now();
  const dataset = gated.local.datasets.find(
    (candidate) => candidate.id === datasetId,
  );
  if (dataset === undefined) {
    return { ok: false, errors: [datasetNotFoundError(projectId, datasetId)] };
  }
  const fetched = await fetchCloudProject(
    client,
    projectId,
    gated.local.datasets.map((entry) => entry.id),
    true,
  );
  if (!fetched.ok) {
    return {
      ok: false,
      errors: [
        describeCloudError("force-push", "datasets", datasetId, fetched.error),
      ],
    };
  }
  const cloud = fetched.value;
  const report = newSyncReport(projectId, "sync");
  try {
    const cloudDatasetRow = cloud.datasets.find(
      (row) => String(row.id) === datasetId,
    );
    const cloudVersion =
      cloudDatasetRow === undefined
        ? null
        : (fromCloudRecord("datasets", cloudDatasetRow) as Dataset).version;
    let localDataset = dataset;
    if (cloudVersion !== null && cloudVersion >= dataset.version) {
      localDataset = {
        ...dataset,
        version: cloudVersion + 1,
        updatedAt: stamp,
      };
      await dbInstance.datasets.put(localDataset);
      report.notes.push(
        `local dataset version advanced ${dataset.version} -> ${localDataset.version} so the cloud never goes backwards`,
      );
    }
    // Synthetic intents for the whole dataset: force-push sends
    // current local state, not only what was pending.
    const synthetic: SyncOutboxEntry[] = [];
    const addIntent = (
      entity: SyncOutboxEntry["entity"],
      recordId: string,
    ) => {
      synthetic.push({
        id: crypto.randomUUID(),
        projectId,
        datasetId,
        entity,
        recordId,
        operation: "upsert",
        actorId,
        createdAt: stamp,
        attempts: 0,
      });
    };
    addIntent("datasets", datasetId);
    for (const entity of DATASET_SCOPED_ENTITIES) {
      for (const record of gated.local.scoped[entity]) {
        if (
          (record as { datasetId?: string }).datasetId === datasetId
        ) {
          addIntent(entity, record.id);
        }
      }
    }
    const localCopy: LocalProjectData = {
      ...gated.local,
      datasets: gated.local.datasets.map((entry) =>
        entry.id === datasetId ? { ...localDataset, status: "active" } : entry,
      ),
      project:
        gated.local.project === undefined
          ? undefined
          : { ...gated.local.project, status: "active" },
    };
    const plan = planSync({
      projectId,
      outbox: synthetic,
      datasets: [
        {
          datasetId,
          localVersion: localDataset.version,
          cloudVersion,
          lastSyncedVersion: cloudVersion,
          hasPendingLocal: true,
        },
      ],
    });
    const outcome = await executePush({
      dbInstance,
      client,
      projectId,
      actorId,
      role: gated.role,
      local: localCopy,
      cloud,
      plan,
      report,
      options,
      stamp,
    });
    if (!outcome.stopped && !report.cancelled) {
      // Restore archived state cloud-side if it was archived.
      if (dataset.status === "archived") {
        const { toCloudRecord } = await import("./sync-convert");
        await client.updateRow(
          "datasets",
          datasetId,
          toCloudRecord("datasets", localDataset),
        );
      }
      const realIntents = gated.local.outbox.filter(
        (entry) =>
          entry.datasetId === datasetId ||
          (entry.entity === "datasets" && entry.recordId === datasetId),
      );
      await clearIntents(
        dbInstance,
        realIntents.map((entry) => entry.id),
      );
    }
    const audit = await writeSyncAudit(
      dbInstance,
      projectId,
      actorId,
      "sync.force-push",
      datasetId,
      {
        localVersion: localDataset.version,
        cloudVersion,
        pushed: report.pushed,
        held: report.held.length,
      },
      stamp,
      datasetId,
    );
    await flushOwnAuditRows(dbInstance, client, [audit.id], actorId, stamp, report);
    const { assessments } = buildAssessments(
      await loadLocalProject(dbInstance, projectId),
      cloud,
    );
    await updateSyncStateAfterRun(
      dbInstance,
      projectId,
      report,
      assessments.filter((entry) => entry.datasetId === datasetId),
      new Set(cloud.datasets.map((row) => String(row.id))),
      new Set([datasetId]),
      stamp,
      { pulled: false, pushed: !outcome.stopped },
    );
    return { ok: true, value: finalizeReport(report) };
  } catch (caught) {
    return { ok: false, errors: [syncErrorMessage(caught)] };
  }
}

/**
 * Pull-over-local conflict resolution (§5.4): the local copy is
 * saved as a declared conflict copy first, then the cloud
 * dataset applies and the superseded pending intents clear —
 * counted in the report, never silently dropped.
 */
export async function resolveConflictPull(
  dbInstance: SurvemDb,
  client: SyncCloudClient,
  projectId: string,
  datasetId: string,
  actorId: string,
  options: SyncRunOptions = {},
): Promise<ValidationResult<SyncReport>> {
  const gated = await gate(dbInstance, projectId, actorId, "syncProject");
  if (!gated.ok) return gated;
  const stamp = options.now ?? now();
  const dataset = gated.local.datasets.find(
    (candidate) => candidate.id === datasetId,
  );
  if (dataset === undefined) {
    return { ok: false, errors: [datasetNotFoundError(projectId, datasetId)] };
  }
  const fetched = await fetchCloudProject(
    client,
    projectId,
    gated.local.datasets.map((entry) => entry.id),
    gated.role === "admin",
  );
  if (!fetched.ok) {
    return {
      ok: false,
      errors: [
        describeCloudError("pull", "datasets", datasetId, fetched.error),
      ],
    };
  }
  const cloud = fetched.value;
  const report = newSyncReport(projectId, "pull-only");
  try {
    const { assessments } = buildAssessments(gated.local, cloud);
    const assessment = assessments.find(
      (entry) => entry.datasetId === datasetId,
    );
    if (assessment === undefined || assessment.decision !== "conflict") {
      return {
        ok: false,
        errors: [
          `dataset ${datasetId} is not in a declared conflict — run a normal sync instead`,
        ],
      };
    }
    report.conflicts = [assessment];
    const localPoints = gated.local.scoped.points.filter(
      (record) =>
        (record as { datasetId?: string }).datasetId === datasetId,
    ) as never[];
    const copyId = await saveConflictCopy(
      dbInstance,
      dataset,
      localPoints,
      stamp,
    );
    report.notes.push(
      `local conflict copy saved as archived local dataset ${copyId} (exportable, never pushed)`,
    );
    await applyPull(
      dbInstance,
      gated.local,
      cloud,
      [{ ...assessment, decision: "pull" }],
      stamp,
      report,
    );
    const superseded = gated.local.outbox.filter(
      (entry) =>
        entry.datasetId === datasetId ||
        (entry.entity === "datasets" && entry.recordId === datasetId),
    );
    await clearIntents(
      dbInstance,
      superseded.map((entry) => entry.id),
    );
    report.notes.push(
      `${superseded.length} superseded pending intent(s) cleared by the explicit pull resolution`,
    );
    const audit = await writeSyncAudit(
      dbInstance,
      projectId,
      actorId,
      "sync.conflict-resolve",
      datasetId,
      {
        resolution: "pull-over-local",
        conflictCopyDatasetId: copyId,
        localVersion: assessment.localVersion,
        cloudVersion: assessment.cloudVersion,
        lastSyncedVersion: assessment.lastSyncedVersion,
      },
      stamp,
      datasetId,
    );
    await flushOwnAuditRows(dbInstance, client, [audit.id], actorId, stamp, report);
    await updateSyncStateAfterRun(
      dbInstance,
      projectId,
      report,
      [{ ...assessment, decision: "pull" }],
      new Set(cloud.datasets.map((row) => String(row.id))),
      new Set([datasetId]),
      stamp,
      { pulled: true, pushed: false },
    );
    report.conflicts = [];
    return { ok: true, value: finalizeReport(report) };
  } catch (caught) {
    return { ok: false, errors: [syncErrorMessage(caught)] };
  }
}

