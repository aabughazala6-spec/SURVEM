/**
 * Pull application — SURVEM-PS-10 P-05 + review fixes
 * (§5.2, §5.4, FR-04, M1/M2/M3, B3).
 *
 * Applies the cloud snapshot for datasets judged `pull` /
 * `local-missing`, each in one Dexie transaction. Conflicted
 * datasets are never touched (FR-05). Project metadata follows
 * its own judgement (M1): both-sides-moved is a named conflict
 * and neither row overwrites the other. Memberships are
 * cloud-wins (D-119): a local role change that collides with
 * a cloud role change is REJECTED by name in the report and
 * its intent cleared, never pushed over the cloud; a pending
 * membership DELETE suppresses pull re-applying that member
 * (M2 — no resurrection before the delete pushes). Local
 * records absent cloud-side in a pulled dataset are kept (no
 * blind deletion) AND given a sync intent (B3), so they are
 * visibly pending instead of silently unsynced.
 */

import type { SurvemDb } from "./db";
import type { ExportRecord } from "./export-types";
import type { ReportRecord } from "./report-types";
import type { StakeoutRun } from "./stakeout-types";
import type { VolumeRecord } from "./volume-types";
import { crossValidateVolumeMarks } from "./sync-pull-volume";
import {
  applyPulledProjectScopedUnion,
  convertFieldChecksQuarantined,
} from "./sync-pull-field";
import { UNAPPROVED_APPROVAL_MARK } from "./review-state";
import type { ApprovalMark, ReviewRecord } from "./review-types";
import { fromCloudRecord } from "./sync-convert";
import type { CloudProjectSnapshot } from "./sync-fetch";
import { projectFingerprint } from "./sync-fingerprint";
import {
  DATASET_SCOPED_ENTITIES,
  applyPulledAudit,
  applyPulledDataset,
  applyPulledProject,
  clearIntents,
  type DatasetScopedEntity,
  type LocalProjectData,
} from "./sync-local";
import type { DatasetSyncAssessment } from "./sync-planner";
import type { SyncReport } from "./sync-report";
import type {
  AuditEntry,
  LocalSyncRecord,
  SyncOutboxEntry,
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

export type ProjectSyncDecision =
  | "in-sync"
  | "push"
  | "pull"
  | "conflict"
  | "cloud-missing";

export interface PullOptions {
  projectDecision?: ProjectSyncDecision;
  /** Actor for extra-record intents (B3). */
  actorId?: string;
  /** False for pull-over-local resolution (extras superseded). */
  createExtraIntents?: boolean;
}


/**
 * P-07 M5: an approved mark is displayed as approved only when
 * the review record it names actually exists in the pulled +
 * local record set and matches the proof field-for-field
 * (dataset, version, actor, time, QA verdict, self-approval).
 * A fabricated or unverifiable proof is DOWNGRADED to the
 * declared unapproved mark with a report note — never shown
 * as approved, never silently kept. (When 0007 is pending the
 * cloud cannot carry marks at all; a mark arriving anyway is
 * unverifiable by construction and downgrades the same way.)
 */
function crossValidateMark(
  mark: ApprovalMark | undefined,
  datasetId: string,
  reviewById: Map<string, ReviewRecord>,
  report: SyncReport,
  carrier: string,
): ApprovalMark | undefined {
  if (mark === undefined || mark.status !== "approved") return mark;
  const record =
    mark.recordId === null ? undefined : reviewById.get(mark.recordId);
  const matches =
    record !== undefined &&
    record.transition === "approved" &&
    record.datasetId === datasetId &&
    record.datasetVersion === mark.datasetVersion &&
    record.createdBy === mark.approvedBy &&
    record.createdAt === mark.approvedAt &&
    record.qaVerdict === mark.qaVerdict &&
    record.selfApproval === mark.selfApproval;
  if (matches) return mark;
  report.notes.push(
    `${carrier}: approval mark names review record ${mark.recordId ?? "(none)"} which does not verify against the decision records — downgraded to UNAPPROVED, never displayed as approved (P-07 M5)`,
  );
  return { ...UNAPPROVED_APPROVAL_MARK };
}

export async function applyPull(
  dbInstance: SurvemDb,
  local: LocalProjectData,
  cloud: CloudProjectSnapshot,
  assessments: readonly DatasetSyncAssessment[],
  stamp: number,
  report: SyncReport,
  options: PullOptions = {},
): Promise<PullOutcome> {
  const pulledDatasetIds = new Set<string>();
  if (cloud.project === null) {
    report.notes.push(
      "project does not exist in the cloud yet — nothing to pull",
    );
    return { pulledDatasetIds };
  }

  // --- project row (M1 judgement) ----------------------------------
  const cloudProject = fromCloudRecord("projects", cloud.project) as Project;
  const decision = options.projectDecision ?? "pull";
  const projectToApply =
    (decision === "push" || decision === "conflict") &&
    local.project !== undefined
      ? local.project
      : cloudProject;
  if (decision === "conflict") {
    report.notes.push(
      "project metadata changed on both sides since last sync — neither row overwritten; project push held (M1)",
    );
  } else if (decision === "push") {
    report.notes.push(
      "project has a pending local edit and the cloud row is unchanged — local project row kept for the push phase",
    );
  }
  const projectChanged =
    local.project === undefined ||
    projectFingerprint(local.project) !== projectFingerprint(projectToApply);

  // --- memberships (cloud wins, D-119; M1/M2) ----------------------
  const cloudMemberships = cloud.memberships.map(
    (row) => fromCloudRecord("memberships", row) as ProjectMembership,
  );
  const baselineRoles = local.state?.membershipRoles;
  const pendingUpsertByRecord = new Map<string, SyncOutboxEntry[]>();
  const pendingDeleteUsers = new Set<string>();
  for (const entry of local.outbox) {
    if (entry.entity !== "memberships") continue;
    if (entry.operation === "membership-delete") {
      if (entry.membershipUserId !== undefined) {
        pendingDeleteUsers.add(entry.membershipUserId);
      }
    } else {
      const list = pendingUpsertByRecord.get(entry.recordId) ?? [];
      list.push(entry);
      pendingUpsertByRecord.set(entry.recordId, list);
    }
  }
  const cloudByUser = new Map(
    cloudMemberships.map((member) => [member.userId, member]),
  );
  const membershipsToApply: ProjectMembership[] = [];
  const removeMembershipIds: string[] = [];
  let membershipChanges = 0;
  for (const cloudMember of cloudMemberships) {
    if (pendingDeleteUsers.has(cloudMember.userId)) {
      // M2: a pending local removal must not resurrect locally.
      report.notes.push(
        `membership of ${cloudMember.userId} has a pending local removal — not re-applied from the cloud; the delete pushes next (M2)`,
      );
      continue;
    }
    const localMember = local.memberships.find(
      (member) => member.userId === cloudMember.userId,
    );
    const pendingIntents =
      localMember === undefined
        ? []
        : (pendingUpsertByRecord.get(localMember.id) ?? []);
    if (localMember !== undefined && pendingIntents.length > 0) {
      const baseline = baselineRoles?.[cloudMember.userId];
      const cloudMoved =
        baseline === undefined || cloudMember.role !== baseline;
      const localMoved =
        baseline === undefined || localMember.role !== baseline;
      if (cloudMember.role !== localMember.role && cloudMoved && localMoved) {
        // M1/D-119: cloud wins; the rejected local change is
        // named and its intent cleared so it cannot push over.
        const message = `membership role conflict for ${cloudMember.userId}: local role ${localMember.role} rejected, cloud role ${cloudMember.role} kept (cloud wins, D-119)`;
        report.membershipConflicts.push(message);
        report.held.push({
          entity: "memberships",
          recordId: localMember.id,
          reason: message,
        });
        await clearIntents(
          dbInstance,
          pendingIntents.map((entry) => entry.id),
        );
        if (localMember.id !== cloudMember.id) {
          removeMembershipIds.push(localMember.id);
        }
        membershipsToApply.push(cloudMember);
        membershipChanges += 1;
        continue;
      }
      if (cloudMember.role !== localMember.role) {
        report.notes.push(
          `membership of ${cloudMember.userId} has a pending local change — kept locally for the push phase (cloud role: ${cloudMember.role})`,
        );
        continue;
      }
    }
    if (
      localMember === undefined ||
      localMember.id !== cloudMember.id ||
      localMember.role !== cloudMember.role
    ) {
      membershipChanges += 1;
    }
    if (localMember !== undefined && localMember.id !== cloudMember.id) {
      removeMembershipIds.push(localMember.id);
      // PS-12 live P-08: the cloud row supersedes the local
      // row (same user, same role — e.g. adoption, where the
      // RPC mints the membership id server-side). Pending
      // intents naming the replaced local id can never push
      // (record gone) and would hold pending forever; clear
      // them as superseded, exactly like the M1 conflict path.
      if (pendingIntents.length > 0) {
        await clearIntents(
          dbInstance,
          pendingIntents.map((entry) => entry.id),
        );
      }
    }
    membershipsToApply.push(cloudMember);
  }
  for (const localMember of local.memberships) {
    if (cloudByUser.has(localMember.userId)) continue;
    if (pendingDeleteUsers.has(localMember.userId)) continue;
    if (pendingUpsertByRecord.has(localMember.id)) {
      report.notes.push(
        `membership of ${localMember.userId} exists only locally with a pending change — kept for the push phase`,
      );
      continue;
    }
    removeMembershipIds.push(localMember.id);
    membershipChanges += 1;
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
  if (projectChanged) report.pulled.projects += 1;
  report.pulled.memberships += membershipChanges;

  // --- datasets judged pull / local-missing (FR-04) ----------------
  const cloudDatasets = new Map(
    cloud.datasets.map((row) => [
      String(row.id),
      fromCloudRecord("datasets", row) as Dataset,
    ]),
  );
  const pendingKeys = new Set(
    local.outbox.map((entry) => `${entry.entity}:${entry.recordId}`),
  );
  const extraIntents: SyncOutboxEntry[] = [];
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
      if (entity === "fieldChecks") {
        // Review B4/M10: per-record quarantine + snapshot
        // cross-validation; a poisoned check never fails
        // the whole sync.
        const converted = convertFieldChecksQuarantined(
          rows, report, cloud, local,
        );
        records[entity] = converted;
        report.pulled[entity] += converted.length;
      } else {
        records[entity] = rows.map((row) => fromCloudRecord(entity, row));
        report.pulled[entity] += rows.length;
      }
      const cloudIds = new Set(rows.map((row) => String(row.id)));
      const extras = local.scoped[entity].filter(
        (record) =>
          (record as { datasetId?: string }).datasetId === dataset.id &&
          !cloudIds.has(record.id),
      );
      if (extras.length > 0) {
        report.notes.push(
          `${extras.length} local ${entity} record(s) in dataset ${dataset.id} are absent in the cloud — kept locally (no blind deletion)${options.createExtraIntents === false ? ", superseded by the explicit pull resolution" : " with a sync intent, they push on the next sync (B3)"}`,
        );
        if (options.createExtraIntents !== false) {
          for (const extra of extras) {
            if (pendingKeys.has(`${entity}:${extra.id}`)) continue;
            extraIntents.push({
              id: crypto.randomUUID(),
              projectId: dataset.projectId,
              datasetId: dataset.id,
              entity,
              recordId: extra.id,
              operation: "upsert",
              actorId: options.actorId ?? "sync",
              createdAt: stamp,
              attempts: 0,
            });
          }
        }
      }
    }
    // P-07 M5 cross-validation + M4 local-mark preservation.
    const reviewById = new Map<string, ReviewRecord>();
    for (const record of (records.reviewRecords ?? []) as ReviewRecord[]) {
      reviewById.set(record.id, record);
    }
    for (const record of local.scoped.reviewRecords as ReviewRecord[]) {
      if (record.datasetId === dataset.id && !reviewById.has(record.id)) {
        reviewById.set(record.id, record);
      }
    }
    if (records.reports !== undefined) {
      records.reports = (records.reports as ReportRecord[]).map((record) => {
        let approval = crossValidateMark(
          record.approval, dataset.id, reviewById, report,
          `reports record ${record.id}`,
        );
        if (approval === undefined) {
          // Pre-0007 cloud row (no approval column): preserve a
          // local mark for the same record instead of letting
          // the pull erase it (P-07 M4).
          const localRecord = (local.scoped.reports as ReportRecord[]).find(
            (candidate) => candidate.id === record.id,
          );
          if (localRecord?.approval !== undefined) {
            approval = crossValidateMark(
              localRecord.approval, dataset.id, reviewById, report,
              `reports record ${record.id} (preserved local mark)`,
            );
            report.notes.push(
              `reports record ${record.id}: cloud row carries no approval mark (pre-0007); the local mark is preserved`,
            );
          }
        }
        return approval === record.approval
          ? record
          : { ...record, ...(approval !== undefined ? { approval } : {}) };
      }) as LocalSyncRecord[];
    }
    if (records.exports !== undefined) {
      records.exports = (records.exports as ExportRecord[]).map((record) => {
        const approval = crossValidateMark(
          record.parameters.approval, dataset.id, reviewById, report,
          `exports record ${record.id}`,
        );
        return approval === record.parameters.approval
          ? record
          : {
              ...record,
              parameters: {
                ...record.parameters,
                ...(approval !== undefined ? { approval } : {}),
              },
            };
      }) as LocalSyncRecord[];
    }
    if (records.stakeoutRuns !== undefined) {
      // P-07 m1: the designApproval mark names a decision on
      // the DESIGN dataset, which is usually not the dataset
      // being pulled — cross-validate against every review
      // record available (cloud snapshot + local), keyed by
      // the run's designDatasetId. A forged/unverifiable
      // approved mark downgrades to UNAPPROVED with a note,
      // exactly like report/export marks. Fingerprint note:
      // the downgraded local row then differs from the cloud
      // row by design (the cloud proof is unverifiable); the
      // next sync re-judges it instead of displaying forged
      // approval — same declared tradeoff as P-07 M5 marks,
      // and B1 zero-count omission is untouched.
      const designIds = new Set(
        (records.stakeoutRuns as StakeoutRun[]).map(
          (run) => run.designDatasetId,
        ),
      );
      const designReviewById = new Map<string, ReviewRecord>();
      for (const row of cloud.scoped.reviewRecords) {
        if (!designIds.has(String(row.dataset_id))) continue;
        const record = fromCloudRecord(
          "reviewRecords",
          row,
        ) as ReviewRecord;
        designReviewById.set(record.id, record);
      }
      for (const record of local.scoped
        .reviewRecords as ReviewRecord[]) {
        if (
          designIds.has(record.datasetId) &&
          !designReviewById.has(record.id)
        ) {
          designReviewById.set(record.id, record);
        }
      }
      records.stakeoutRuns = (
        records.stakeoutRuns as StakeoutRun[]
      ).map((run) => {
        const approval = crossValidateMark(
          run.designApproval,
          run.designDatasetId,
          designReviewById,
          report,
          `stakeoutRuns record ${run.id}`,
        );
        return approval === run.designApproval ||
          approval === undefined
          ? run
          : { ...run, designApproval: approval };
      }) as LocalSyncRecord[];
    }
    if (records.volumes !== undefined) {
      // PS-17 D-219: base/comparison approval marks verify
      // against the decision records (stakeout m1 pattern).
      records.volumes = crossValidateVolumeMarks(
        records.volumes as VolumeRecord[],
        cloud,
        local,
        report,
      );
    }
    await applyPulledDataset(dbInstance, dataset, records);
    report.pulled.datasets += 1;
    pulledDatasetIds.add(dataset.id);
  }
  if (extraIntents.length > 0) {
    await dbInstance.syncOutbox.bulkAdd(extraIntents);
  }

  await applyPulledProjectScopedUnion(dbInstance, local, cloud, report);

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
