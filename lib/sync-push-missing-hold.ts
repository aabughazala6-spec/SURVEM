/**
 * Missing-migration push holds — PS-13 P-07 M1 pattern,
 * extended by PS-14/15/16 (D-204 deployment order).
 *
 * When a migration has not been applied yet, its table (and
 * the widened CHECKs that depend on it) does not exist
 * cloud-side: the affected intents are held pending BY NAME
 * — nothing cleared, nothing rewritten — while every other
 * entity syncs. Extracted from lib/sync-push.ts by the
 * 500-line rule when PS-16 added the 0009 hold; the hold
 * reasons are byte-identical to the inline originals.
 */
import type { CloudProjectSnapshot } from "./sync-fetch";
import type { PushBatch, PushPlanItem } from "./sync-planner";
import {
  stakeoutDependentLabel,
  stakeoutHoldReason,
} from "./sync-push-stakeout-hold";
import {
  surfaceDependentLabel,
  surfaceHoldReason,
} from "./sync-push-surface-hold";
import {
  volumeDependentLabel,
  volumeHoldReason,
} from "./sync-push-volume-hold";
import {
  taskDependentLabel,
  taskHoldReason,
} from "./sync-push-task-hold";
import {
  interchangeDependentLabel,
  interchangeHoldReason,
} from "./sync-push-interchange-hold";
import {
  traverseLsqDependentLabel,
  traverseLsqHoldReason,
} from "./sync-push-lsq-hold";
import type { LocalSyncRecord, SyncEntity } from "./sync-types";

type Hold = (
  entity: SyncEntity,
  item: PushPlanItem,
  reason: string,
) => void;

const TABLE_HOLDS: Array<{
  entity: SyncEntity;
  missing: (cloud: CloudProjectSnapshot) => boolean;
  reason: string;
}> = [
  {
    entity: "stakeoutRuns",
    missing: (cloud) => cloud.stakeoutRunsTableMissing === true,
    reason:
      "cloud stakeout_runs table does not exist yet (migration 0008 has not been applied — owner step); stakeout run entries stay pending locally",
  },
  {
    entity: "surfaces",
    missing: (cloud) => cloud.surfacesTableMissing === true,
    reason:
      "cloud surfaces table does not exist yet (migration 0009 has not been applied — owner step); surface entries stay pending locally",
  },
  {
    entity: "volumes",
    // A volume also holds while surfaces are missing: its
    // surface references cannot land cloud-side (0010 FK).
    missing: (cloud) =>
      cloud.volumesTableMissing === true ||
      cloud.surfacesTableMissing === true,
    reason:
      "cloud volumes table does not exist yet (migration 0010 has not been applied — owner step); volume entries stay pending locally",
  },
  {
    entity: "pointClouds",
    missing: (cloud) => cloud.pointCloudsTableMissing === true,
    reason:
      "cloud point_clouds table does not exist yet (migration 0012 has not been applied — owner step); point cloud entries stay pending locally",
  },
  {
    entity: "cloudProducts",
    missing: (cloud) => cloud.pointCloudsTableMissing === true,
    reason:
      "cloud cloud_products table does not exist yet (migration 0012 has not been applied — owner step); cloud product entries stay pending locally",
  },
  {
    entity: "reviewRecords",
    missing: (cloud) => cloud.reviewRecordsTableMissing === true,
    reason:
      "cloud review_records table does not exist yet (migration 0007 has not been applied — owner step); review decision entries stay pending locally",
  },
  {
    entity: "tasks",
    missing: (cloud) => cloud.tasksTableMissing === true,
    reason:
      "cloud tasks table does not exist yet (migration 0011 has not been applied — owner step); task entries stay pending locally",
  },
  {
    entity: "taskEvents",
    missing: (cloud) => cloud.tasksTableMissing === true,
    reason:
      "cloud tasks table does not exist yet (migration 0011 has not been applied — owner step); task event entries stay pending locally",
  },
  {
    entity: "fieldNotes",
    missing: (cloud) => cloud.tasksTableMissing === true,
    reason:
      "cloud tasks table does not exist yet (migration 0011 has not been applied — owner step); field note entries stay pending locally",
  },
  {
    entity: "fieldChecks",
    missing: (cloud) => cloud.tasksTableMissing === true,
    reason:
      "cloud tasks table does not exist yet (migration 0011 has not been applied — owner step); field check entries stay pending locally",
  },
  {
    entity: "reports",
    missing: (cloud) => cloud.reportsTableMissing === true,
    reason:
      "cloud reports table does not exist yet (migration 0006 has not been applied — owner step); report register entries stay pending locally",
  },
];

/**
 * Apply the missing-migration holds to one planned batch.
 * Returns the batch to push (possibly narrowed), or null
 * when every item was held.
 */
export function applyMissingTableHolds(
  batch: PushBatch,
  cloud: CloudProjectSnapshot,
  localByEntity: Record<SyncEntity, Map<string, LocalSyncRecord>>,
  hold: Hold,
): PushBatch | null {
  for (const tableHold of TABLE_HOLDS) {
    if (batch.entity === tableHold.entity && tableHold.missing(cloud)) {
      for (const item of batch.items) {
        hold(tableHold.entity, item, tableHold.reason);
      }
      return null;
    }
  }
  // PS-20: a point-cloud dataset row itself cannot land
  // before 0012 widens the datasets type CHECK.
  if (
    batch.entity === "datasets" &&
    cloud.pointCloudsTableMissing === true
  ) {
    const remaining: PushPlanItem[] = [];
    for (const item of batch.items) {
      const dataset = localByEntity.datasets?.get(item.recordId) as
        | { type?: string }
        | undefined;
      if (dataset?.type === "point-cloud") {
        hold(
          "datasets",
          item,
          "cloud datasets type CHECK does not know point-cloud yet (migration 0012 has not been applied — owner step); point-cloud dataset entries stay pending locally",
        );
      } else {
        remaining.push(item);
      }
    }
    if (remaining.length === 0) return null;
    batch = { ...batch, items: remaining };
  }
  let current = batch;
  const dependentHolds = [
    {
      missing: cloud.tasksTableMissing === true,
      label: taskDependentLabel,
      reason: taskHoldReason,
    },
    {
      missing: cloud.volumesTableMissing === true,
      label: volumeDependentLabel,
      reason: volumeHoldReason,
    },
    {
      missing: cloud.surfacesTableMissing === true,
      label: surfaceDependentLabel,
      reason: surfaceHoldReason,
    },
    {
      missing: cloud.stakeoutRunsTableMissing === true,
      label: stakeoutDependentLabel,
      reason: stakeoutHoldReason,
    },
    {
      missing: cloud.interchangeFormatsMissing === true,
      label: interchangeDependentLabel,
      reason: interchangeHoldReason,
    },
    {
      missing: cloud.traverseLsqMissing === true,
      label: traverseLsqDependentLabel,
      reason: traverseLsqHoldReason,
    },
  ];
  for (const dependent of dependentHolds) {
    if (
      !dependent.missing ||
      !["qaIssues", "exports", "reports", "points", "imports", "traverses"].includes(
        current.entity,
      )
    ) {
      continue;
    }
    const remaining: PushPlanItem[] = [];
    for (const item of current.items) {
      const what = dependent.label(
        current.entity,
        localByEntity[current.entity]?.get(item.recordId),
      );
      if (what === null) remaining.push(item);
      else hold(current.entity, item, dependent.reason(what));
    }
    if (remaining.length === 0) return null;
    current = { ...current, items: remaining };
  }
  return current;
}
