/**
 * Pull application — SURVEM-PS-10 P-05 (§5.2, §5.4, FR-04).
 *
 * Applies the cloud snapshot to the local replica for every
 * dataset the planner judged `pull` / `local-missing`, each in
 * one Dexie transaction. Conflicted datasets are never touched
 * here (FR-05); datasets judged `push` / `in-sync` keep their
 * local state. Project and membership rows follow §5.4:
 * memberships are cloud-wins (RLS + last-admin are the cloud
 * authority, D-119) except a membership with a pending local
 * change, which is kept and declared so the push phase can
 * attempt it and surface any refusal. A project row with a
 * pending local edit is likewise kept for the push phase.
 *
 * Nothing local is deleted for being absent cloud-side except
 * memberships (the one delete the model allows, D-120) with no
 * pending intent. Dataset-scoped extras are counted and
 * declared in the report notes.
 */

import type { SurvemDb } from "./db";
import { fromCloudRecord } from "./sync-convert";
import type { CloudProjectSnapshot } from "./sync-fetch";
import {
  DATASET_SCOPED_ENTITIES,
  applyPulledAudit,
  applyPulledDataset,
  applyPulledProject,
  type DatasetScopedEntity,
  type LocalProjectData,
} from "./sync-local";
import type { DatasetSyncAssessment } from "./sync-planner";
import type { SyncReport } from "./sync-report";
import type {
  AuditEntry,
  LocalSyncRecord,
} from "./sync-types";
import type {
  Dataset,
  Project,
  ProjectMembership,
} from "./types";

export interface PullOutcome {
  /** Dataset ids whose local copy now matches the cloud. */
  pulledDatasetIds: Set<string>;
}

export async function applyPull(
  dbInstance: SurvemDb,
  local: LocalProjectData,
  cloud: CloudProjectSnapshot,
  assessments: readonly DatasetSyncAssessment[],
  stamp: number,
  report: SyncReport,
): Promise<PullOutcome> {
  const pulledDatasetIds = new Set<string>();
  if (cloud.project === null) {
    report.notes.push(
      "project does not exist in the cloud yet — nothing to pull",
    );
    return { pulledDatasetIds };
  }

  // --- project + memberships (cloud wins, D-119) -------------------
  const cloudProject = fromCloudRecord("projects", cloud.project) as Project;
  const pendingProjectIntent = local.outbox.some(
    (entry) => entry.entity === "projects",
  );
  const projectToApply =
    pendingProjectIntent && local.project !== undefined
      ? local.project
      : cloudProject;
  if (pendingProjectIntent && local.project !== undefined) {
    report.notes.push(
      "project has a pending local edit — local project row kept for the push phase",
    );
  }

  const cloudMemberships = cloud.memberships.map(
    (row) => fromCloudRecord("memberships", row) as ProjectMembership,
  );
  const pendingMembershipIds = new Set(
    local.outbox
      .filter((entry) => entry.entity === "memberships")
      .map((entry) => entry.recordId),
  );
  const cloudByUser = new Map(
    cloudMemberships.map((member) => [member.userId, member]),
  );
  const membershipsToApply: ProjectMembership[] = [];
  const removeMembershipIds: string[] = [];
  for (const cloudMember of cloudMemberships) {
    const localMember = local.memberships.find(
      (member) => member.userId === cloudMember.userId,
    );
    if (
      localMember !== undefined &&
      pendingMembershipIds.has(localMember.id)
    ) {
      report.notes.push(
        `membership of ${cloudMember.userId} has a pending local change — kept locally for the push phase (cloud role: ${cloudMember.role})`,
      );
      continue;
    }
    if (localMember !== undefined && localMember.id !== cloudMember.id) {
      // Same user, different row id (the RPC created the cloud
      // membership): adopt the cloud id so future pushes update
      // the one true row instead of colliding with the unique
      // (project_id, user_id) constraint.
      removeMembershipIds.push(localMember.id);
    }
    membershipsToApply.push(cloudMember);
  }
  for (const localMember of local.memberships) {
    if (cloudByUser.has(localMember.userId)) continue;
    if (pendingMembershipIds.has(localMember.id)) {
      report.notes.push(
        `membership of ${localMember.userId} exists only locally with a pending change — kept for the push phase`,
      );
      continue;
    }
    // Removed cloud-side: membership removal is the one delete
    // the model allows (D-120) and the cloud is its authority.
    removeMembershipIds.push(localMember.id);
    report.notes.push(
      `membership of ${localMember.userId} was removed in the cloud — removed locally`,
    );
  }
  await applyPulledProject(
    dbInstance,
    projectToApply,
    membershipsToApply,
    removeMembershipIds,
  );
  report.pulled.projects += 1;
  report.pulled.memberships += membershipsToApply.length;

  // --- datasets judged pull / local-missing (FR-04) ----------------
  const cloudDatasets = new Map(
    cloud.datasets.map((row) => [
      String(row.id),
      fromCloudRecord("datasets", row) as Dataset,
    ]),
  );
  for (const assessment of assessments) {
    if (
      assessment.decision !== "pull" &&
      assessment.decision !== "local-missing"
    ) {
      continue;
    }
    const dataset = cloudDatasets.get(assessment.datasetId);
    if (dataset === undefined) continue;
    const records: Partial<
      Record<DatasetScopedEntity, LocalSyncRecord[]>
    > = {};
    for (const entity of DATASET_SCOPED_ENTITIES) {
      const rows = cloud.scoped[entity].filter(
        (row) => String(row.dataset_id) === dataset.id,
      );
      records[entity] = rows.map((row) => fromCloudRecord(entity, row));
      report.pulled[entity] += rows.length;
      const cloudIds = new Set(rows.map((row) => String(row.id)));
      const extras = local.scoped[entity].filter(
        (record) =>
          (record as { datasetId?: string }).datasetId === dataset.id &&
          !cloudIds.has(record.id),
      );
      if (extras.length > 0) {
        report.notes.push(
          `${extras.length} local ${entity} record(s) in dataset ${dataset.id} are absent in the cloud — kept locally (no blind deletion), they push on the next sync`,
        );
      }
    }
    await applyPulledDataset(dbInstance, dataset, records);
    report.pulled.datasets += 1;
    pulledDatasetIds.add(dataset.id);
  }

  // --- audit (admin read only, D-115) ------------------------------
  if (cloud.auditFetched) {
    const entries = cloud.audit.map(
      (row) => fromCloudRecord("auditLog", row) as AuditEntry,
    );
    report.pulled.auditLog += await applyPulledAudit(
      dbInstance,
      entries,
      stamp,
    );
  } else if (cloud.auditError !== undefined) {
    report.notes.push(cloud.auditError);
  } else {
    report.notes.push(
      "audit log not pulled — cloud audit read is admin-only (D-115)",
    );
  }

  return { pulledDatasetIds };
}
