/**
 * Post-run sync state bookkeeping — B1 (see sync-engine-core
 * header). Split by the 500-line rule.
 */

import type { SurvemDb } from "./db";
import type { SyncCloudClient } from "./sync-client";
import { fromCloudRecord } from "./sync-convert";
import { fetchCloudProject, type CloudProjectSnapshot } from "./sync-fetch";
import { datasetFingerprint, projectFingerprint } from "./sync-fingerprint";
import {
  EMPTY_CONTENT_GROUP,
  ensureSyncState,
  groupCloudContent,
  groupLocalContent,
  loadLocalProject,
  withDatasetState,
  writeSyncState,
  type LocalProjectData,
} from "./sync-local";
import {
  summarizePending,
  type DatasetSyncAssessment,
} from "./sync-planner";
import type { ProjectSyncDecision } from "./sync-pull";
import type { SyncReport } from "./sync-report";
import type { DatasetSyncState } from "./sync-types";
import type { Dataset } from "./types";

export interface StateUpdateOptions {
  stamp: number;
  /** Records confirmed cloud-side this run (`entity:recordId`). */
  confirmed: ReadonlySet<string>;
  pulledDatasetIds: ReadonlySet<string>;
  /** Pre-run cloud snapshot the plan was judged against. */
  cloud: CloudProjectSnapshot;
  /** For the partial-push refetch (B1); omit to skip it. */
  client?: SyncCloudClient;
  projectDecision: ProjectSyncDecision;
}

export async function updateSyncStateAfterRun(
  dbInstance: SurvemDb,
  projectId: string,
  report: SyncReport,
  assessments: readonly DatasetSyncAssessment[],
  options: StateUpdateOptions,
): Promise<void> {
  const { stamp, confirmed, pulledDatasetIds, cloud } = options;
  const local = await loadLocalProject(dbInstance, projectId);
  let state = ensureSyncState(projectId, local.state, stamp);
  // Stamps only on actual movement (minor): a run that pulled
  // and pushed nothing does not claim a last pull/push.
  const pulledTotal = Object.values(report.pulled).reduce((a, b) => a + b, 0);
  const pushedTotal = Object.values(report.pushed).reduce((a, b) => a + b, 0);
  if (pulledTotal > 0) state = { ...state, lastPullAt: stamp };
  if (pushedTotal > 0) state = { ...state, lastPushAt: stamp };

  const pendingDatasets = new Set<string>();
  let pendingProject = false;
  let pendingMemberships = false;
  for (const entry of local.outbox) {
    if (entry.entity === "projects") pendingProject = true;
    if (entry.entity === "memberships") pendingMemberships = true;
    if (entry.entity === "auditLog") continue;
    if (entry.datasetId !== undefined) pendingDatasets.add(entry.datasetId);
    if (entry.entity === "datasets") pendingDatasets.add(entry.recordId);
  }
  const heldDatasets = new Set(
    report.held
      .filter((item) => item.entity !== "auditLog")
      .map((item) => item.datasetId)
      .filter((id): id is string => id !== undefined),
  );
  const heldMemberships = report.held.some(
    (item) => item.entity === "memberships",
  );
  const priorByDataset = new Map(
    (local.state?.datasets ?? []).map((entry) => [entry.datasetId, entry]),
  );
  const cloudDatasetIds = new Set(cloud.datasets.map((row) => String(row.id)));
  const localGroups = groupLocalContent(local);
  const cloudGroups = groupCloudContent(cloud);
  const cloudDatasetsById = new Map(
    cloud.datasets.map((row) => [
      String(row.id),
      fromCloudRecord("datasets", row) as Dataset,
    ]),
  );

  // Partial-push refetch (B1): the exact cloud state our
  // confirmed records produced, read back once — only when a
  // dataset is neither settled nor untouched.
  let refetched: CloudProjectSnapshot | null = null;
  const needsRefetch = assessments.some((assessment) => {
    if (assessment.decision === "conflict") return false;
    const datasetId = assessment.datasetId;
    const settled =
      !pendingDatasets.has(datasetId) && !heldDatasets.has(datasetId);
    if (settled) return false;
    return (
      pulledDatasetIds.has(datasetId) ||
      [...confirmed].some((key) => {
        const [entity, recordId] = key.split(":");
        if (entity === "datasets") return recordId === datasetId;
        const record = local.scoped[
          entity as keyof LocalProjectData["scoped"]
        ]?.find((candidate) => candidate.id === recordId);
        return (
          record !== undefined &&
          (record as { datasetId?: string }).datasetId === datasetId
        );
      })
    );
  });
  if (needsRefetch && options.client !== undefined) {
    const result = await fetchCloudProject(
      options.client,
      projectId,
      local.datasets.map((dataset) => dataset.id),
      false,
    );
    if (result.ok) refetched = result.value;
    else {
      report.notes.push(
        "partial-push cloud state could not be re-read — prior sync state kept; resume will re-judge from the next snapshot",
      );
    }
  }
  const refetchedGroups =
    refetched === null ? null : groupCloudContent(refetched);
  const refetchedDatasets =
    refetched === null
      ? null
      : new Map(
          refetched.datasets.map((row) => [
            String(row.id),
            fromCloudRecord("datasets", row) as Dataset,
          ]),
        );

  for (const assessment of assessments) {
    const datasetId = assessment.datasetId;
    const prior = priorByDataset.get(datasetId);
    if (prior?.localOnly === true) continue;
    if (assessment.decision === "conflict") {
      // Prior synced state preserved exactly; only the
      // conflict marker is new (B1).
      state = withDatasetState(state, {
        datasetId,
        lastSyncedVersion: prior?.lastSyncedVersion ?? null,
        ...(prior?.fingerprint !== undefined
          ? { fingerprint: prior.fingerprint }
          : {}),
        ...(prior?.partialPush !== undefined
          ? { partialPush: prior.partialPush }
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
      (candidate) => candidate.id === datasetId,
    );
    if (dataset === undefined) continue;
    const localGroup = localGroups.get(datasetId) ?? EMPTY_CONTENT_GROUP;
    const localFingerprint = datasetFingerprint(
      dataset,
      localGroup.counts,
      localGroup.hashes,
    );
    const cloudDataset = cloudDatasetsById.get(datasetId);
    const cloudGroup = cloudGroups.get(datasetId) ?? EMPTY_CONTENT_GROUP;
    const cloudFingerprint =
      cloudDataset === undefined
        ? undefined
        : datasetFingerprint(cloudDataset, cloudGroup.counts, cloudGroup.hashes);
    const confirmedHere =
      confirmed.has(`datasets:${datasetId}`) ||
      [...confirmed].some((key) => {
        const [entity, recordId] = key.split(":");
        const record = local.scoped[
          entity as keyof LocalProjectData["scoped"]
        ]?.find((candidate) => candidate.id === recordId);
        return (
          record !== undefined &&
          (record as { datasetId?: string }).datasetId === datasetId
        );
      });
    const cloudKnown =
      cloudDatasetIds.has(datasetId) ||
      confirmed.has(`datasets:${datasetId}`) ||
      pulledDatasetIds.has(datasetId);
    const fullySettled =
      cloudKnown &&
      !pendingDatasets.has(datasetId) &&
      !heldDatasets.has(datasetId) &&
      (pulledDatasetIds.has(datasetId) ||
        confirmedHere ||
        assessment.decision === "in-sync" ||
        localFingerprint === cloudFingerprint);
    if (fullySettled) {
      const settled: DatasetSyncState = {
        datasetId,
        lastSyncedVersion: dataset.version,
        fingerprint: localFingerprint,
      };
      state = withDatasetState(state, settled);
    } else if (
      (confirmedHere || pulledDatasetIds.has(datasetId)) &&
      refetchedDatasets !== null &&
      refetchedGroups !== null
    ) {
      const refetchedDataset = refetchedDatasets.get(datasetId);
      if (refetchedDataset !== undefined) {
        const group = refetchedGroups.get(datasetId) ?? EMPTY_CONTENT_GROUP;
        state = withDatasetState(state, {
          datasetId,
          lastSyncedVersion: prior?.lastSyncedVersion ?? null,
          ...(prior?.fingerprint !== undefined
            ? { fingerprint: prior.fingerprint }
            : {}),
          partialPush: {
            version: refetchedDataset.version,
            fingerprint: datasetFingerprint(
              refetchedDataset,
              group.counts,
              group.hashes,
            ),
          },
        });
      }
    }
    // Otherwise: failed / cancelled / held before any
    // confirmation — prior state stands untouched (B1).
  }

  // Project fingerprint baseline (M1): advance only when the
  // project row is confirmed settled on both sides.
  if (local.project !== undefined && !pendingProject) {
    const decision = options.projectDecision;
    if (
      (decision === "in-sync" || decision === "pull") &&
      cloud.project !== null
    ) {
      state = {
        ...state,
        projectFingerprint: projectFingerprint(local.project),
      };
    } else if (
      (decision === "push" || decision === "cloud-missing") &&
      confirmed.has(`projects:${projectId}`)
    ) {
      state = {
        ...state,
        projectFingerprint: projectFingerprint(local.project),
      };
    }
  }
  // Membership role baseline (M1/M2): only when no membership
  // intent is pending or held.
  if (
    !pendingMemberships &&
    !heldMemberships &&
    (cloud.project !== null || confirmed.has(`projects:${projectId}`))
  ) {
    const roles: Record<string, string> = {};
    for (const member of local.memberships) roles[member.userId] = member.role;
    state = { ...state, membershipRoles: roles };
  }

  // PS-18: confirmed project-scoped ids (pushed this run, or
  // present in the cloud snapshot and locally) settle the
  // first-sync scan for append-only handoff records.
  {
    const confirmedIds = new Set(state.confirmedProjectRecordIds ?? []);
    for (const key of confirmed) {
      if (
        key.startsWith("tasks:") ||
        key.startsWith("taskEvents:") ||
        key.startsWith("fieldNotes:")
      ) {
        confirmedIds.add(key);
      }
    }
    for (const entity of ["tasks", "taskEvents", "fieldNotes"] as const) {
      const localIds = new Set(
        (local.projectScoped?.[entity] ?? []).map((r) => r.id),
      );
      for (const row of cloud.projectScoped?.[entity] ?? []) {
        if (localIds.has(String(row.id))) {
          confirmedIds.add(`${entity}:${String(row.id)}`);
        }
      }
    }
    if (confirmedIds.size > 0) {
      state = {
        ...state,
        confirmedProjectRecordIds: [...confirmedIds].sort(),
      };
    }
  }

  await writeSyncState(dbInstance, state, stamp);
  report.pendingAfter = summarizePending(projectId, local.outbox).totalRecords;
}
