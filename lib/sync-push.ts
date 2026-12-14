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
 *   already holds identically is confirmed without a rewrite
 *   (idempotent resume, FR-03).
 * - Insert vs update is decided from the pre-push snapshot:
 *   cloud insert policies require created_by/actor =
 *   auth.uid(), so a record created by another user can only
 *   be first-pushed by its creator. Such records (and audit
 *   rows of another actor) are HELD with that reason, never
 *   sent to fail and never dropped. Existing cloud records
 *   update normally whoever created them.
 * - Archived sequencing (FR-11): records created before an
 *   archive must not silently fail against the cloud freeze.
 *   A locally archived project/dataset whose children are
 *   still pending pushes its children first and its archived
 *   state LAST. The mirror case — archived in the cloud with
 *   pending local child writes and still archived locally —
 *   is a named hold, because unarchiving someone else's
 *   freeze to sneak writes in is exactly what F-03 forbids.
 *   Exports and audit rows are exempt from the freeze (D-71,
 *   append-only accountability) and still push.
 * - Project creation is RPC-only (§5.2, F-R1/F-R3); membership
 *   identity is (project, user), so a membership the RPC
 *   created cloud-side is updated by its cloud id and the
 *   local row adopts that id. A membership-delete for a
 *   membership that never reached the cloud is a declared
 *   no-op.
 * - Project/membership writes are admin-only cloud-side; an
 *   engineer pushing a project with such intents pending sees
 *   them held by name while their data records still push.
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
  "qaRuns",
  "exports",
]);

const FREEZE_EXEMPT: ReadonlySet<SyncEntity> = new Set([
  "exports",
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
    "qaRuns",
    "qaIssues",
    "exports",
  ] as const) {
    cloudByEntity.set(entity, cloudRowsById(ctx.cloud.scoped[entity]));
  }
  cloudByEntity.set("auditLog", cloudRowsById(ctx.cloud.audit));

  for (const held of plan.heldBack) {
    report.held.push({
      ...held,
      reason:
        "dataset is conflicted — push refused before any write for this dataset (FR-05); resolve the conflict explicitly",
    });
  }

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
  for (const batch of plan.push.batches) {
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

  for (const batch of plan.push.batches) {
    if (cancelled()) return { stopped: true };
    progress(`pushing ${batch.entity}`);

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
          report.pushed.projects += 1;
          done += 1;
          continue;
        }
        const result = await ctx.client.updateRow(
          SYNC_CLOUD_TABLES.projects,
          item.recordId,
          row,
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
            `sync push projects record ${item.recordId}: refused by cloud row-level security (admin-only update — FR-10)`,
          );
        }
        if (cloudProjectArchived && !localProjectArchived) {
          projectFreezeActive = false;
          report.notes.push(
            "project unarchived in the cloud first, so pending child writes are not frozen (FR-11 sequencing)",
          );
        }
        await clearIntents(ctx.dbInstance, item.outboxIds);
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
      advance: (count) => {
        done += count;
      },
    });
    if (outcome.stopped) return outcome;
    progress(`pushed ${batch.entity}`);
  }

  // --- archived state lands last (FR-11 sequencing) ----------------
  for (const entry of deferred) {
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
    report.pushed[entry.entity] += 1;
    done += 1;
    report.notes.push(
      `${entry.entity} record ${entry.item.recordId} archived in the cloud last, after its pending children (FR-11 sequencing)`,
    );
  }
  progress("push complete");
  return { stopped: false };
}

