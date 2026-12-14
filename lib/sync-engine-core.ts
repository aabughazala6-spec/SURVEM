/**
 * Sync engine core — SURVEM-PS-10 P-05/P-07 (§5.2–§5.4, §6.3, §6.5,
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

export const SIGNED_OUT_ERROR =
  "sync unavailable: sign in to sync — local work continues and pending changes accumulate (D-118)";

// Split from lib/sync-engine.ts by the 500-line rule (P-05):
// gate, assessment building, sync audit writing and state
// bookkeeping shared by execute / resolve / queries.

interface GateOk {
  ok: true;
  role: ProjectRole;
  local: LocalProjectData;
}
type GateResult = GateOk | { ok: false; errors: string[] };

export async function gate(
  dbInstance: SurvemDb,
  projectId: string,
  actorId: string,
  operation: PermissionOperation,
  options?: { allowLocalUser?: boolean },
): Promise<GateResult> {
  const local = await loadLocalProject(dbInstance, projectId);
  const role = await getMembershipRole(projectId, actorId, dbInstance);
  if (local.project === undefined || role === null) {
    return { ok: false, errors: [projectNotFoundError(projectId)] };
  }
  if (actorId === LOCAL_USER_ID && options?.allowLocalUser !== true) {
    return { ok: false, errors: [SIGNED_OUT_ERROR] };
  }
  if (!canPerform(operation, role)) {
    return {
      ok: false,
      errors: [
        permissionDeniedError(operation, PERMISSION_MATRIX[operation]),
      ],
    };
  }
  return { ok: true, role, local };
}

export function buildAssessments(
  local: LocalProjectData,
  cloud: CloudProjectSnapshot,
): { inputs: DatasetConflictInput[]; assessments: DatasetSyncAssessment[] } {
  const cloudDatasets = new Map<string, Dataset>();
  for (const row of cloud.datasets) {
    const dataset = fromCloudRecord("datasets", row) as Dataset;
    cloudDatasets.set(dataset.id, dataset);
  }
  const localDatasets = new Map(
    local.datasets.map((dataset) => [dataset.id, dataset]),
  );
  const pendingDatasets = new Set<string>();
  for (const entry of local.outbox) {
    if (entry.datasetId !== undefined) pendingDatasets.add(entry.datasetId);
    if (entry.entity === "datasets") pendingDatasets.add(entry.recordId);
  }
  const stateByDataset = new Map(
    (local.state?.datasets ?? []).map((entry) => [entry.datasetId, entry]),
  );
  const ids = new Set([...localDatasets.keys(), ...cloudDatasets.keys()]);
  const inputs: DatasetConflictInput[] = [];
  for (const datasetId of ids) {
    const localDataset = localDatasets.get(datasetId);
    const cloudDataset = cloudDatasets.get(datasetId);
    const state = stateByDataset.get(datasetId);
    const cloudCounts = {
      points: 0,
      observations: 0,
      imports: 0,
      traverses: 0,
      qaRuns: 0,
      qaIssues: 0,
      exports: 0,
    };
    for (const entity of DATASET_SCOPED_ENTITIES) {
      cloudCounts[entity] = cloud.scoped[entity].filter(
        (row) => String(row.dataset_id) === datasetId,
      ).length;
    }
    inputs.push({
      datasetId,
      localVersion: localDataset?.version ?? null,
      cloudVersion: cloudDataset?.version ?? null,
      lastSyncedVersion: state?.lastSyncedVersion ?? null,
      ...(localDataset !== undefined
        ? {
            localFingerprint: datasetFingerprint(
              localDataset,
              localDatasetCounts(local, datasetId),
            ),
          }
        : {}),
      ...(cloudDataset !== undefined
        ? {
            cloudFingerprint: datasetFingerprint(cloudDataset, cloudCounts),
          }
        : {}),
      ...(state?.fingerprint !== undefined
        ? { lastSyncedFingerprint: state.fingerprint }
        : {}),
      hasPendingLocal: pendingDatasets.has(datasetId),
    });
  }
  return { inputs, assessments: inputs.map(assessDatasetSync) };
}

export function syncErrorMessage(caught: unknown): string {
  return caught instanceof SyncError
    ? caught.message
    : `sync failed: ${caught instanceof Error ? caught.message : String(caught)}`;
}

export async function writeSyncAudit(
  dbInstance: SurvemDb,
  projectId: string,
  actorId: string,
  action: AuditAction,
  recordId: string,
  details: Record<string, unknown>,
  stamp: number,
  datasetId?: string,
): Promise<AuditEntry> {
  const { audit } = await dbInstance.transaction(
    "rw",
    [dbInstance.syncOutbox, dbInstance.auditLog],
    async () =>
      writeSyncHook(dbInstance, {
        projectId,
        ...(datasetId !== undefined ? { datasetId } : {}),
        actorId,
        action,
        entity: datasetId !== undefined ? "datasets" : "projects",
        recordId,
        intents: [],
        details,
        at: stamp,
      }),
  );
  return audit;
}

export async function updateSyncStateAfterRun(
  dbInstance: SurvemDb,
  projectId: string,
  report: SyncReport,
  assessments: readonly DatasetSyncAssessment[],
  cloudDatasetIds: ReadonlySet<string>,
  settledDatasetIds: ReadonlySet<string>,
  stamp: number,
  flags: { pulled: boolean; pushed: boolean },
): Promise<void> {
  const local = await loadLocalProject(dbInstance, projectId);
  let state = ensureSyncState(projectId, local.state, stamp);
  if (flags.pulled) state = { ...state, lastPullAt: stamp };
  if (flags.pushed) state = { ...state, lastPushAt: stamp };
  const heldDatasets = new Set(
    report.held
      .map((item) => item.datasetId)
      .filter((id): id is string => id !== undefined),
  );
  const pendingDatasets = new Set<string>();
  for (const entry of local.outbox) {
    if (entry.datasetId !== undefined) pendingDatasets.add(entry.datasetId);
    if (entry.entity === "datasets") pendingDatasets.add(entry.recordId);
  }
  for (const assessment of assessments) {
    if (assessment.decision === "conflict") {
      state = withDatasetState(state, {
        datasetId: assessment.datasetId,
        lastSyncedVersion: assessment.lastSyncedVersion,
        ...(state.datasets.find(
          (entry) => entry.datasetId === assessment.datasetId,
        )?.fingerprint !== undefined
          ? {
              fingerprint: state.datasets.find(
                (entry) => entry.datasetId === assessment.datasetId,
              )?.fingerprint,
            }
          : {}),
        conflict: {
          localVersion: assessment.localVersion ?? 0,
          cloudVersion: assessment.cloudVersion ?? 0,
          lastSyncedVersion: assessment.lastSyncedVersion,
          detectedAt: stamp,
        },
      });
      continue;
    }
    const dataset = local.datasets.find(
      (candidate) => candidate.id === assessment.datasetId,
    );
    if (dataset === undefined) continue;
    const knownCloud =
      cloudDatasetIds.has(dataset.id) || settledDatasetIds.has(dataset.id);
    const fullySettled =
      knownCloud &&
      !pendingDatasets.has(dataset.id) &&
      !heldDatasets.has(dataset.id);
    if (fullySettled) {
      state = withDatasetState(state, {
        datasetId: dataset.id,
        lastSyncedVersion: dataset.version,
        fingerprint: datasetFingerprint(
          dataset,
          localDatasetCounts(local, dataset.id),
        ),
      });
    } else if (settledDatasetIds.has(dataset.id)) {
      // The dataset row itself is confirmed cloud-side but
      // children are still pending (partial push): record the
      // version without a fingerprint, so the resume reads as
      // "local moved, cloud unchanged" instead of a never-synced
      // collision. The fingerprint lands when fully settled.
      state = withDatasetState(state, {
        datasetId: dataset.id,
        lastSyncedVersion: dataset.version,
      });
    }
  }
  await writeSyncState(dbInstance, state, stamp);
  report.pendingAfter = summarizePending(projectId, local.outbox).totalRecords;
}

/**
 * Execute one explicit sync (D-108): pull, then push.
 * `pull-only` is the Field path (D-121) and stops after pull.
 */
