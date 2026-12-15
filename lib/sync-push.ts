/**
 * Push execution — SURVEM-PS-10 P-05 (§5.2, §5.8, FR-03/FR-10/
 * FR-11, decisions D-109/D-110/D-119/D-120).
 *
 * Executes a planner-built push plan against the injected
 * cloud client, in foreign-key order, in batches of 500, with
 * progress and cancellation between batches. The rules that
 * make this more than an upsert loop, each declared in the
 * report rather than silently absorbed:
 *
 * - Outbox intents clear ONLY after cloud confirmation; a
 *   failed batch marks its intents with the named refusal and
 *   stops the project push (§5.8), leaving the rest pending
 *   for a resumable retry. Re-pushing a record the cloud
 * (Full contract: lib/sync-push.ts header / spec §5.2.)
 */

import type { SurvemDb } from "./db";
import { LOCAL_USER_ID } from "./local-user";
import { describeCloudError, type SyncCloudClient } from "./sync-client";
import { toCloudRecord, type CloudRow } from "./sync-convert";
import { cloudRowsById, type CloudProjectSnapshot } from "./sync-fetch";
import {
  clearIntents,
  cloudRowsEqual,
  localRecordsByEntity,
  markAuditSynced,
  markIntentsFailed,
  type LocalProjectData,
} from "./sync-local";
import type { PushBatch, PushPlanItem, SyncPlan } from "./sync-planner";
import type { SyncReport, SyncRunOptions } from "./sync-report";
import {
  SYNC_CLOUD_TABLES,
  SyncError,
  type AuditEntry,
  type LocalSyncRecord,
  type SyncEntity,
} from "./sync-types";
import type { ProjectRole } from "./types";

const CREATOR_GATED: ReadonlySet<SyncEntity> = new Set([
  "points",
  "observations",
  "imports",
  "traverses",
  "levelingRuns",
  "qaRuns",
  "exports",
  "reports",
  "reviewRecords",
  "stakeoutRuns",
]);

const FREEZE_EXEMPT: ReadonlySet<SyncEntity> = new Set([
  "exports",
  "reports",
  "auditLog",
]);
interface DeferredArchive {
  entity: "projects" | "datasets";
  item: PushPlanItem;
}

import {
  pushGenericBatch,
  type PushContext,
} from "./sync-push-batch";
import { stakeoutDependentLabel, stakeoutHoldReason } from "./sync-push-stakeout-hold";
export { flushOwnAuditRows, type PushContext } from "./sync-push-batch";
export async function executePush(
  ctx: PushContext,
): Promise<{ stopped: boolean }> {
  const { report, plan } = ctx;
  const localByEntity = localRecordsByEntity(ctx.local);
  const cloudByEntity = new Map<SyncEntity, Map<string, CloudRow>>();
  cloudByEntity.set(
    "projects",
    cloudRowsById(ctx.cloud.project === null ? [] : [ctx.cloud.project]),
  );
  cloudByEntity.set("datasets", cloudRowsById(ctx.cloud.datasets));
  cloudByEntity.set("memberships", cloudRowsById(ctx.cloud.memberships));
  for (const entity of [
    "points",
    "observations",
    "imports",
    "traverses",
    "levelingRuns",
    "qaRuns",
    "qaIssues",
    "exports",
    "reports",
    "reviewRecords",
    "stakeoutRuns",
  ] as const) {
    cloudByEntity.set(entity, cloudRowsById(ctx.cloud.scoped[entity]));
  }
  cloudByEntity.set("auditLog", cloudRowsById(ctx.cloud.audit));

  for (const held of plan.heldBack) {
    report.held.push({
      ...held,
      reason:
        held.entity === "projects"
          ? "project metadata is conflicted — project row held, neither side overwritten (M1); resolve explicitly"
          : "dataset is conflicted — push refused before any write for this dataset (FR-05); resolve the conflict explicitly",
    });
  }
  const confirm = (entity: SyncEntity, recordId: string) => {
    ctx.confirmed.add(`${entity}:${recordId}`);
  };

  const total = plan.push.batches.reduce(
    (sum, batch) => sum + batch.items.length,
    0,
  );
  let done = 0;
  const progress = (label: string) =>
    ctx.options.onProgress?.({ phase: "push", done, total, label });
  const cancelled = (): boolean => {
    if (ctx.options.signal?.aborted === true) {
      report.cancelled = true;
      report.notes.push(
        "sync cancelled between batches — confirmed batches stay confirmed, the rest stays pending",
      );
      return true;
    }
    return false;
  };

  const localProject = ctx.local.project;
  const cloudProjectArchived =
    ctx.cloud.project !== null && ctx.cloud.project.status === "archived";
  const localProjectArchived = localProject?.status === "archived";
  // Children still freeze if the cloud project is archived and
  // this run does not unarchive it (locally archived too, or the
  // unarchive is held for an admin).
  let projectFreezeActive =
    cloudProjectArchived &&
    (localProjectArchived || ctx.role !== "admin");
  const deferred: DeferredArchive[] = [];
  const datasetFreezeHeld = new Set<string>();

  // Freeze-relevant child writes still pending per dataset.
  const freezeChildren = new Map<string, number>();
  for (const plannedBatch of plan.push.batches) {
    let batch = plannedBatch;
    if (FREEZE_EXEMPT.has(batch.entity)) continue;
    if (batch.entity === "projects" || batch.entity === "memberships") {
      continue;
    }
    for (const item of batch.items) {
      if (item.datasetId !== undefined && batch.entity !== "datasets") {
        freezeChildren.set(
          item.datasetId,
          (freezeChildren.get(item.datasetId) ?? 0) + 1,
        );
      }
    }
  }

  // Datasets archived on BOTH sides with child writes pending:
  // the freeze holds those writes by name (FR-11), whether or
  // not the dataset row itself has a pending intent.
  for (const cloudDataset of ctx.cloud.datasets) {
    const datasetId = String(cloudDataset.id);
    const localDataset = ctx.local.datasets.find(
      (dataset) => dataset.id === datasetId,
    );
    if (
      cloudDataset.status === "archived" &&
      localDataset?.status === "archived" &&
      (freezeChildren.get(datasetId) ?? 0) > 0
    ) {
      datasetFreezeHeld.add(datasetId);
    }
  }

  const hold = (entity: SyncEntity, item: PushPlanItem, reason: string) => {
    report.held.push({
      entity,
      recordId: item.recordId,
      ...(item.datasetId !== undefined
        ? { datasetId: item.datasetId }
        : {}),
      reason,
    });
    done += 1;
  };

  const failBatch = async (
    entity: SyncEntity,
    items: PushPlanItem[],
    message: string,
  ): Promise<{ stopped: boolean }> => {
    report.errors.push(message);
    await markIntentsFailed(
      ctx.dbInstance,
      items.flatMap((item) => item.outboxIds),
      message,
    );
    return { stopped: true };
  };

  for (const plannedBatch of plan.push.batches) {
    let batch = plannedBatch;
    if (cancelled()) return { stopped: true };
    progress(`pushing ${batch.entity}`);

    // PS-13 P-07 M1: migration 0006 not applied yet — hold
    // report intents by name (they stay pending, nothing is
    // cleared or rewritten) while every other entity syncs.
    if (batch.entity === "stakeoutRuns" && ctx.cloud.stakeoutRunsTableMissing === true) {
      for (const item of batch.items) {
        hold(
          "stakeoutRuns",
          item,
          "cloud stakeout_runs table does not exist yet (migration 0008 has not been applied — owner step); stakeout run entries stay pending locally",
        );
      }
      continue;
    }
    // P-07 m4: hold 0008-dependent records by name
    // (lib/sync-push-stakeout-hold.ts); rest pushes.
    if (
      ctx.cloud.stakeoutRunsTableMissing === true &&
      ["qaIssues", "exports", "reports"].includes(batch.entity)
    ) {
      const remaining: PushPlanItem[] = [];
      for (const item of batch.items) {
        const what = stakeoutDependentLabel(
          batch.entity,
          localByEntity[batch.entity]?.get(item.recordId),
        );
        if (what === null) remaining.push(item);
        else hold(batch.entity, item, stakeoutHoldReason(what));
      }
      if (remaining.length === 0) continue;
      batch = { ...batch, items: remaining };
    }
    if (batch.entity === "reviewRecords" && ctx.cloud.reviewRecordsTableMissing === true) {
      for (const item of batch.items) {
        hold(
          "reviewRecords",
          item,
          "cloud review_records table does not exist yet (migration 0007 has not been applied — owner step); review decision entries stay pending locally",
        );
      }
      continue;
    }
    if (batch.entity === "reports" && ctx.cloud.reportsTableMissing === true) {
      for (const item of batch.items) {
        hold(
          "reports",
          item,
          "cloud reports table does not exist yet (migration 0006 has not been applied — owner step); report register entries stay pending locally",
        );
      }
      continue;
    }

    // --- membership deletes (the one delete, D-120) ---------------
    if (batch.operation === "membership-delete") {
      for (const item of batch.items) {
        if (cancelled()) return { stopped: true };
        if (ctx.role !== "admin") {
          hold(
            "memberships",
            item,
            "membership removal requires an admin to push (cloud memberships policy)",
          );
          continue;
        }
        const cloudMember = ctx.cloud.memberships.find(
          (row) => String(row.user_id) === item.membershipUserId,
        );
        if (cloudMember === undefined) {
          await clearIntents(ctx.dbInstance, item.outboxIds);
          confirm("memberships", item.recordId);
          report.notes.push(
            `membership of ${item.membershipUserId ?? item.recordId} was never synced — removal is a no-op cloud-side`,
          );
          done += 1;
          continue;
        }
        const result = await ctx.client.deleteRow(
          SYNC_CLOUD_TABLES.memberships,
          String(cloudMember.id),
        );
        if (!result.ok) {
          return failBatch(
            "memberships",
            [item],
            describeCloudError(
              "push",
              "memberships",
              item.recordId,
              result.error,
            ),
          );
        }
        if (result.value === 0) {
          return failBatch(
            "memberships",
            [item],
            `sync push memberships record ${item.recordId}: refused by cloud row-level security (admin-only delete, or last-admin guard — FR-10)`,
          );
        }
        await clearIntents(ctx.dbInstance, item.outboxIds);
        confirm("memberships", item.recordId);
        report.pushed.memberships += 1;
        done += 1;
      }
      continue;
    }

    // --- project row (RPC create / admin update / archive last) ---
    if (batch.entity === "projects") {
      for (const item of batch.items) {
        if (localProject === undefined) {
          hold("projects", item, "local project record is missing");
          continue;
        }
        if (ctx.cloud.project === null) {
          const rpc = await ctx.client.rpc("create_project", {
            p_name: localProject.name,
            p_description: localProject.description ?? null,
            p_id: localProject.id,
          });
          if (!rpc.ok) {
            return failBatch(
              "projects",
              [item],
              describeCloudError("push", "projects", item.recordId, rpc.error),
            );
          }
          ctx.cloud.project = rpc.value ?? {
            id: localProject.id,
            status: "active",
          };
          cloudByEntity
            .get("projects")
            ?.set(localProject.id, ctx.cloud.project);
          report.notes.push(
            "project created in the cloud via create_project RPC (same id, D-111)",
          );
          // The RPC also created the creator's admin membership
          // with a server-generated id, after our snapshot. Fetch
          // memberships now so the membership batch updates that
          // row instead of colliding with its unique constraint.
          const freshMembers = await ctx.client.selectRows(
            SYNC_CLOUD_TABLES.memberships,
            [{ column: "project_id", value: localProject.id }],
            { from: 0, to: 999 },
          );
          if (freshMembers.ok) {
            ctx.cloud.memberships = freshMembers.value;
            cloudByEntity.set(
              "memberships",
              cloudRowsById(freshMembers.value),
            );
          }
          confirm("projects", item.recordId);
          if (localProjectArchived) {
            // Created active on purpose: pending children push
            // first, the archived state lands last (FR-11).
            deferred.push({ entity: "projects", item });
          } else {
            await clearIntents(ctx.dbInstance, item.outboxIds);
            report.pushed.projects += 1;
            done += 1;
          }
          continue;
        }
        if (ctx.role !== "admin") {
          hold(
            "projects",
            item,
            "project changes require an admin to push (cloud projects policy)",
          );
          continue;
        }
        if (localProjectArchived && !cloudProjectArchived) {
          deferred.push({ entity: "projects", item });
          continue;
        }
        const row = toCloudRecord("projects", localProject);
        const existing = cloudByEntity.get("projects")?.get(item.recordId);
        if (existing !== undefined && cloudRowsEqual(row, existing)) {
          await clearIntents(ctx.dbInstance, item.outboxIds);
          confirm("projects", item.recordId);
          report.pushed.projects += 1;
          done += 1;
          continue;
        }
        const result = await ctx.client.updateRow(
          SYNC_CLOUD_TABLES.projects,
          item.recordId,
          row,
          existing?.updated_at !== undefined
            ? { expected: { updated_at: existing.updated_at } }
            : undefined,
        );
        if (!result.ok) {
          return failBatch(
            "projects",
            [item],
            describeCloudError("push", "projects", item.recordId, result.error),
          );
        }
        if (result.value === 0) {
          return failBatch(
            "projects",
            [item],
            `sync push projects record ${item.recordId}: conditional update matched 0 rows — the cloud project moved since the snapshot, or row-level security refused it (admin-only update); re-preview (M6/FR-10)`,
          );
        }
        if (cloudProjectArchived && !localProjectArchived) {
          projectFreezeActive = false;
          report.notes.push(
            "project unarchived in the cloud first, so pending child writes are not frozen (FR-11 sequencing)",
          );
        }
        await clearIntents(ctx.dbInstance, item.outboxIds);
        confirm("projects", item.recordId);
        report.pushed.projects += 1;
        done += 1;
      }
      continue;
    }

    // --- generic entity batch --------------------------------------
    const outcome = await pushGenericBatch(ctx, batch, {
      localByEntity,
      cloudByEntity,
      projectFreezeActive,
      freezeChildren,
      deferred,
      datasetFreezeHeld,
      hold,
      failBatch,
      cancelled,
      confirm,
      advance: (count) => {
        done += count;
      },
    });
    if (outcome.stopped) return outcome;
    progress(`pushed ${batch.entity}`);
  }

  // --- archived state lands last (FR-11 sequencing) ----------------
  // Datasets archive BEFORE the project: a dataset update
  // under an already-archived cloud project is frozen live.
  const orderedDeferred = [...deferred].sort((a, b) =>
    a.entity === b.entity ? 0 : a.entity === "datasets" ? -1 : 1,
  );
  for (const entry of orderedDeferred) {
    if (cancelled()) {
      report.notes.push(
        "archived state not yet pushed — it lands last on the next sync, after the children",
      );
      return { stopped: true };
    }
    const record = localByEntity[entry.entity]
      ?.get(entry.item.recordId);
    if (record === undefined) continue;
    const row = toCloudRecord(entry.entity, record);
    const result = await ctx.client.updateRow(
      SYNC_CLOUD_TABLES[entry.entity],
      entry.item.recordId,
      row,
      entry.entity === "datasets"
        ? { expected: { version: row.version } }
        : { expected: { status: "active" } },
    );
    if (!result.ok || result.value === 0) {
      const message = result.ok
        ? `sync push ${entry.entity} record ${entry.item.recordId}: archive update refused by cloud row-level security (FR-10/FR-11)`
        : describeCloudError(
            "push",
            entry.entity,
            entry.item.recordId,
            result.error,
          );
      return failBatch(entry.entity, [entry.item], message);
    }
    await clearIntents(ctx.dbInstance, entry.item.outboxIds);
    confirm(entry.entity, entry.item.recordId);
    report.pushed[entry.entity] += 1;
    done += 1;
    report.notes.push(
      `${entry.entity} record ${entry.item.recordId} archived in the cloud last, after its pending children (FR-11 sequencing)`,
    );
  }
  progress("push complete");
  return { stopped: false };
}

