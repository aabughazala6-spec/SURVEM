/**
 * Volume approval-mark cross-validation on pull —
 * SURVEM-PS-17 P-03 (D-219, stakeout P-07 m1 pattern).
 *
 * A volume's base/comparison approval marks name decisions
 * on the surfaces' datasets, which are usually not the
 * dataset being pulled — cross-validate against every
 * review record available (cloud snapshot + local), keyed
 * by each side's dataset. A forged/unverifiable approved
 * mark downgrades to UNAPPROVED with a note, exactly like
 * stakeout/report/export marks. Split from
 * lib/sync-pull.ts by the 500-line rule.
 */
import { UNAPPROVED_APPROVAL_MARK } from "./review-state";
import type { ApprovalMark, ReviewRecord } from "./review-types";
import { fromCloudRecord } from "./sync-convert";
import type { CloudProjectSnapshot } from "./sync-fetch";
import type { LocalProjectData } from "./sync-local";
import type { SyncReport } from "./sync-report";
import type { LocalSyncRecord } from "./sync-types";
import type { VolumeRecord } from "./volume-types";

function crossValidate(
  mark: ApprovalMark,
  datasetId: string,
  reviewById: Map<string, ReviewRecord>,
  report: SyncReport,
  carrier: string,
): ApprovalMark {
  if (mark.status !== "approved") return mark;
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

export function crossValidateVolumeMarks(
  volumes: VolumeRecord[],
  cloud: CloudProjectSnapshot,
  local: LocalProjectData,
  report: SyncReport,
): LocalSyncRecord[] {
  const datasetIds = new Set<string>();
  for (const volume of volumes) {
    datasetIds.add(volume.baseDatasetId);
    if (volume.comparisonDatasetId !== null) {
      datasetIds.add(volume.comparisonDatasetId);
    }
  }
  const reviewById = new Map<string, ReviewRecord>();
  for (const row of cloud.scoped.reviewRecords) {
    if (!datasetIds.has(String(row.dataset_id))) continue;
    const record = fromCloudRecord(
      "reviewRecords",
      row,
    ) as ReviewRecord;
    reviewById.set(record.id, record);
  }
  for (const record of local.scoped.reviewRecords as ReviewRecord[]) {
    if (datasetIds.has(record.datasetId) && !reviewById.has(record.id)) {
      reviewById.set(record.id, record);
    }
  }
  return volumes.map((volume) => {
    const baseApproval = crossValidate(
      volume.baseApproval,
      volume.baseDatasetId,
      reviewById,
      report,
      `volumes record ${volume.id}`,
    );
    const comparisonApproval =
      volume.comparisonApproval === null ||
      volume.comparisonDatasetId === null
        ? volume.comparisonApproval
        : crossValidate(
            volume.comparisonApproval,
            volume.comparisonDatasetId,
            reviewById,
            report,
            `volumes record ${volume.id}`,
          );
    return baseApproval === volume.baseApproval &&
      comparisonApproval === volume.comparisonApproval
      ? volume
      : { ...volume, baseApproval, comparisonApproval };
  }) as LocalSyncRecord[];
}
