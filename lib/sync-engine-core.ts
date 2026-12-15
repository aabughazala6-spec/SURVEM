/**
 * Sync engine core — SURVEM-PS-10 P-05/P-07 + review fixes
 * (§5.2–§5.4, §6.3, §6.5, decisions D-108–D-121, B1/M1/M4).
 *
 * Gate (permission enforcement in the data layer), assessment
 * building (dataset content fingerprints + project metadata
 * judgement), sync audit writing, and post-run state
 * bookkeeping. State bookkeeping rule (B1): lastSyncedVersion /
 * fingerprint advance ONLY for a dataset actually confirmed
 * settled (pulled, fully pushed, or provably identical);
 * failed / cancelled / held datasets keep their prior state,
 * with a partialPush marker recording the cloud state our own
 * confirmed records produced so resume judges correctly.
 */

import type { SurvemDb } from "./db";
import { LOCAL_USER_ID } from "./local-user";
import { getMembershipRole } from "./memberships";
import {
  PERMISSION_MATRIX,
  canPerform,
  permissionDeniedError,
  projectNotFoundError,
  type PermissionOperation,
} from "./permissions";
import { fromCloudRecord } from "./sync-convert";
import type { CloudProjectSnapshot } from "./sync-fetch";
import {
  datasetFingerprint,
  legacyDatasetFingerprints,
  projectFingerprint,
} from "./sync-fingerprint";
import { writeSyncHook } from "./sync-hooks";
import {
  EMPTY_CONTENT_GROUP,
  groupCloudContent,
  groupLocalContent,
  loadLocalProject,
  type LocalProjectData,
} from "./sync-local";
import {
  assessDatasetSync,
  type DatasetConflictInput,
  type DatasetSyncAssessment,
} from "./sync-planner";
import type { ProjectSyncDecision } from "./sync-pull";
import {
  SyncError,
  type AuditAction,
  type AuditEntry,
} from "./sync-types";
import type { Dataset, Project, ProjectRole } from "./types";

export const SIGNED_OUT_ERROR =
  "sync unavailable: sign in to sync — local work continues and pending changes accumulate (D-118)";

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

export interface ProjectAssessment {
  decision: ProjectSyncDecision;
  reason: string;
  localFingerprint?: string;
  cloudFingerprint?: string;
}

function assessProject(
  local: LocalProjectData,
  cloud: CloudProjectSnapshot,
): ProjectAssessment {
  if (cloud.project === null) {
    return { decision: "cloud-missing", reason: "project does not exist in the cloud yet" };
  }
  const cloudProject = fromCloudRecord("projects", cloud.project) as Project;
  const cloudFingerprint = projectFingerprint(cloudProject);
  if (local.project === undefined) {
    return { decision: "pull", reason: "project exists only in the cloud", cloudFingerprint };
  }
  const localFp = projectFingerprint(local.project);
  const base = { localFingerprint: localFp, cloudFingerprint };
  if (localFp === cloudFingerprint) {
    return { ...base, decision: "in-sync", reason: "project metadata identical on both sides" };
  }
  const baseline = local.state?.projectFingerprint;
  if (baseline === undefined) {
    if (local.state?.adoptedAt !== undefined) {
      return { ...base, decision: "push", reason: "adopted project: local metadata (incl. archived state) pushes over the adoption-created cloud row" };
    }
    return { ...base, decision: "conflict", reason: "project exists on both sides with different metadata and was never synced — same id, different content (M1)" };
  }
  if (localFp === baseline) {
    return { ...base, decision: "pull", reason: "project metadata changed in the cloud only" };
  }
  if (cloudFingerprint === baseline) {
    return { ...base, decision: "push", reason: "project metadata changed locally only" };
  }
  return { ...base, decision: "conflict", reason: "project metadata changed on BOTH sides since last sync — neither side overwritten (M1)" };
}

export function buildAssessments(
  local: LocalProjectData,
  cloud: CloudProjectSnapshot,
): {
  inputs: DatasetConflictInput[];
  assessments: DatasetSyncAssessment[];
  project: ProjectAssessment;
} {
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
    if (entry.entity === "auditLog") continue;
    if (entry.datasetId !== undefined) pendingDatasets.add(entry.datasetId);
    if (entry.entity === "datasets") pendingDatasets.add(entry.recordId);
  }
  const stateByDataset = new Map(
    (local.state?.datasets ?? []).map((entry) => [entry.datasetId, entry]),
  );
  const localGroups = groupLocalContent(local);
  const cloudGroups = groupCloudContent(cloud);
  const ids = new Set([...localDatasets.keys(), ...cloudDatasets.keys()]);
  const inputs: DatasetConflictInput[] = [];
  for (const datasetId of ids) {
    const localDataset = localDatasets.get(datasetId);
    const cloudDataset = cloudDatasets.get(datasetId);
    const state = stateByDataset.get(datasetId);
    const localGroup = localGroups.get(datasetId) ?? EMPTY_CONTENT_GROUP;
    const cloudGroup = cloudGroups.get(datasetId) ?? EMPTY_CONTENT_GROUP;
    const localFingerprint =
      localDataset === undefined
        ? undefined
        : datasetFingerprint(localDataset, localGroup.counts, localGroup.hashes);
    const cloudFingerprint =
      cloudDataset === undefined
        ? undefined
        : datasetFingerprint(cloudDataset, cloudGroup.counts, cloudGroup.hashes);
    // PS-13 P-07 B1: previous-era formulas of the same state,
    // so a stored fingerprint from an older app version still
    // proves "unchanged" (see planner). Computed only when a
    // stored/partial fingerprint exists that the current
    // formula does not already match — the 50k prepare bar
    // (AC-09) pays nothing in the common case.
    const legacyWanted = (current: string | undefined): boolean =>
      current !== undefined &&
      ((state?.fingerprint !== undefined &&
        state.fingerprint !== current) ||
        (state?.partialPush !== undefined &&
          state.partialPush.fingerprint !== current));
    inputs.push({
      datasetId,
      localVersion: localDataset?.version ?? null,
      cloudVersion: cloudDataset?.version ?? null,
      lastSyncedVersion: state?.lastSyncedVersion ?? null,
      ...(localDataset !== undefined && localFingerprint !== undefined
        ? {
            localFingerprint,
            ...(legacyWanted(localFingerprint)
              ? {
                  localLegacyFingerprints: legacyDatasetFingerprints(
                    localDataset,
                    localGroup.counts,
                    localGroup.hashes,
                  ),
                }
              : {}),
          }
        : {}),
      ...(cloudDataset !== undefined && cloudFingerprint !== undefined
        ? {
            cloudFingerprint,
            ...(legacyWanted(cloudFingerprint)
              ? {
                  cloudLegacyFingerprints: legacyDatasetFingerprints(
                    cloudDataset,
                    cloudGroup.counts,
                    cloudGroup.hashes,
                  ),
                }
              : {}),
          }
        : {}),
      ...(state?.fingerprint !== undefined
        ? { lastSyncedFingerprint: state.fingerprint }
        : {}),
      hasPendingLocal: pendingDatasets.has(datasetId),
      ...(state?.partialPush !== undefined
        ? {
            partialPushVersion: state.partialPush.version,
            partialPushFingerprint: state.partialPush.fingerprint,
          }
        : {}),
      ...(state?.localOnly === true ? { localOnly: true } : {}),
    });
  }
  return {
    inputs,
    assessments: inputs.map(assessDatasetSync),
    project: assessProject(local, cloud),
  };
}

/**
 * Safe error rendering: named SyncErrors carry entity + record
 * + problem by construction; anything else is rendered
 * generically — raw exception text (which can carry row
 * values, paths, or provider detail) never reaches the UI.
 */
export function syncErrorMessage(caught: unknown): string {
  return caught instanceof SyncError
    ? caught.message
    : "sync failed unexpectedly — local data and pending intents are unchanged; retry, and check the connection if it repeats";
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
  options?: { localOnly?: boolean },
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
        ...(options?.localOnly === true ? { localOnly: true } : {}),
      }),
  );
  return audit;
}

export {
  updateSyncStateAfterRun,
  type StateUpdateOptions,
} from "./sync-state-update";
