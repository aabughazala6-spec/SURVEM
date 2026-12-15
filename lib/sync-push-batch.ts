/**
 * Push batch execution — SURVEM-PS-10 P-05 (§5.2, §5.8, FR-03/FR-10/
 * FR-11, decisions D-109/D-110/D-119/D-120).
 *
 * Executes a planner-built push plan against the injected
 * cloud client, in foreign-key order, in batches of 500, with
 * progress and cancellation between batches. The rules that
 * make this more than an upsert loop, each declared in the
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
import {
  auditMissingTableReason,
  auditRecordEntity,
  auditRecordHeldReason,
} from "./sync-push-audit-hold";
import type { SyncReport, SyncRunOptions } from "./sync-report";
import { volumePrerequisiteHoldReason } from "./sync-push-volume-hold";
import { fieldBatchHoldReason } from "./sync-push-field-hold";
import {
  SYNC_CLOUD_TABLES,
  SyncError,
  type AuditEntry,
  type LocalSyncRecord,
  type SyncEntity,
} from "./sync-types";
import type { ProjectRole } from "./types";

export interface PushContext {
  /** Records confirmed cloud-side this run, `entity:recordId` (B1). */
  confirmed: Set<string>;
  dbInstance: SurvemDb;
  client: SyncCloudClient;
  projectId: string;
  actorId: string;
  role: ProjectRole;
  local: LocalProjectData;
  cloud: CloudProjectSnapshot;
  plan: SyncPlan;
  report: SyncReport;
  options: SyncRunOptions;
  stamp: number;
}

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
  "surfaces",
  "volumes",
  "pointClouds", "cloudProducts",
  "tasks", "taskEvents", "fieldNotes", "fieldChecks",
]);

const FREEZE_EXEMPT: ReadonlySet<SyncEntity> = new Set([
  "exports",
  "reports",
  "auditLog",
]);

/**
 * Audit rows go by plain INSERT, never upsert: live P-08 proof
 * (2026-12-14) — ON CONFLICT arbitration needs the SELECT
 * policy, audit read is admin-only (D-115), so an engineer's
 * audit upsert is refused 42501 while a plain insert succeeds.
 * A batch that hits an already-present id (23505, resume after
 * a partial confirm) falls back to per-row inserts, treating
 * each duplicate as confirmed (append-only, D-109 idempotency).
 */
export async function insertAuditRows(
  client: SyncCloudClient,
  rows: readonly CloudRow[],
): Promise<{ ok: true } | { ok: false; error: { message: string; code?: string } }> {
  const batch = await client.insertRows(SYNC_CLOUD_TABLES.auditLog, rows);
  if (batch.ok) return { ok: true };
  if (batch.error.code !== "23505") return batch;
  for (const row of rows) {
    const single = await client.insertRows(SYNC_CLOUD_TABLES.auditLog, [row]);
    if (!single.ok && single.error.code !== "23505") return single;
  }
  return { ok: true };
}

interface DeferredArchive {
  entity: "projects" | "datasets";
  item: PushPlanItem;
}

/**
 * Review M4: a Field version-only dataset bump is deferred
 * until after the captures that caused it have landed (push
 * order puts datasets before points for FK reasons; a bump
 * landing before a capture that then fails would version
 * content that never arrived). Flushed by lib/sync-push.ts
 * before the audit batch.
 */
export interface DeferredFieldBump {
  item: PushPlanItem;
  expectedVersion: number;
}


export interface GenericHelpers {
  localByEntity: Record<SyncEntity, Map<string, LocalSyncRecord>>;
  cloudByEntity: Map<SyncEntity, Map<string, CloudRow>>;
  projectFreezeActive: boolean;
  freezeChildren: Map<string, number>;
  deferred: DeferredArchive[];
  deferredFieldBumps: DeferredFieldBump[];
  datasetFreezeHeld: Set<string>;
  hold: (entity: SyncEntity, item: PushPlanItem, reason: string) => void;
  failBatch: (
    entity: SyncEntity,
    items: PushPlanItem[],
    message: string,
  ) => Promise<{ stopped: boolean }>;
  cancelled: () => boolean;
  advance: (count: number) => void;
  confirm: (entity: SyncEntity, recordId: string) => void;
}

export async function pushGenericBatch(
  ctx: PushContext,
  batch: PushBatch,
  helpers: GenericHelpers,
): Promise<{ stopped: boolean }> {
  const { report } = ctx;
  const entity = batch.entity;
  const table = SYNC_CLOUD_TABLES[entity];
  const inserts: { item: PushPlanItem; row: CloudRow }[] = [];
  interface UpdateEntry {
    item: PushPlanItem;
    row: CloudRow;
    cloudId: string;
    expected?: Record<string, unknown>;
    batchable: boolean;
  }
  const updates: UpdateEntry[] = [];
  const confirm = helpers.confirm;
  // Review M4: point codes claimed in this batch, per dataset.
  const claimedCodes = new Set<string>();

  for (const item of batch.items) {
    const record = helpers.localByEntity[entity]?.get(item.recordId);
    if (record === undefined) {
      helpers.hold(
        entity,
        item,
        "local record is missing — intent kept, nothing sent",
      );
      continue;
    }
    if (entity === "memberships" && ctx.role !== "admin") {
      helpers.hold(
        entity,
        item,
        "membership changes require an admin to push (cloud memberships policy)",
      );
      continue;
    }
    const membership = record as { userId?: string };
    if (entity === "memberships" && membership.userId === LOCAL_USER_ID) {
      helpers.hold(
        entity,
        item,
        "local-user membership cannot sync — adopt the project first (D-112)",
      );
      continue;
    }
    if (!FREEZE_EXEMPT.has(entity) && entity !== "memberships") {
      if (helpers.projectFreezeActive) {
        helpers.hold(
          entity,
          item,
          "project is archived in the cloud — child writes are frozen and refused by name (FR-11); unarchive locally and sync as admin to lift it",
        );
        continue;
      }
      if (
        item.datasetId !== undefined &&
        entity !== "datasets" &&
        helpers.datasetFreezeHeld.has(item.datasetId)
      ) {
        helpers.hold(
          entity,
          item,
          "dataset is archived in the cloud — child writes are frozen and refused by name (FR-11)",
        );
        continue;
      }
    }
    if (entity === "datasets") {
      const dataset = record as { status: string; ownerId: string };
      const cloudDataset = helpers.cloudByEntity
        .get("datasets")
        ?.get(item.recordId);
      if (dataset.ownerId === LOCAL_USER_ID) {
        helpers.hold(
          entity,
          item,
          "dataset owner is still local-user — adopt the project first (D-112)",
        );
        continue;
      }
      if (
        cloudDataset?.status === "archived" &&
        dataset.status === "archived" &&
        (helpers.freezeChildren.get(item.recordId) ?? 0) > 0
      ) {
        helpers.datasetFreezeHeld.add(item.recordId);
      }
    }
    if (entity === "auditLog") {
      const entry = record as AuditEntry;
      const missingReason = auditMissingTableReason(entry, ctx.cloud);
      if (missingReason !== null) {
        // P-07 M4: audit rows are held WITH their record
        // intents while the migration is pending — an audit
        // row naming a record the cloud cannot hold yet must
        // not land alone (the audit trigger would refuse it).
        helpers.hold(entity, item, missingReason);
        continue;
      }
      if (entry.localOnly === true || entry.actorId === LOCAL_USER_ID) {
        helpers.hold(
          entity,
          item,
          "pre-adoption audit row stays local-only (D-114) — never pushed under another actor",
        );
        continue;
      }
      if (entry.actorId !== ctx.actorId) {
        helpers.hold(
          entity,
          item,
          `audit row actor is ${entry.actorId}; cloud policy requires actor = the signed-in user, so only its author can push it`,
        );
        continue;
      }
      const recordEntity = auditRecordEntity(entry);
      if (
        recordEntity !== null &&
        entry.recordId !== undefined &&
        helpers.cloudByEntity.get(recordEntity)?.has(entry.recordId) !==
          true &&
        !ctx.confirmed.has(`${recordEntity}:${entry.recordId}`)
      ) {
        // P-07 M6/B1: the record itself is held (its
        // prerequisites have not landed); its audit row holds
        // with it — the audit trigger requires the record.
        helpers.hold(
          entity,
          item,
          auditRecordHeldReason(recordEntity, entry.recordId),
        );
        continue;
      }
    }

    let row: CloudRow;
    try {
      row = toCloudRecord(entity, record);
    } catch (caught) {
      const message =
        caught instanceof SyncError
          ? caught.message
          : `sync push ${entity} record ${item.recordId}: local record cannot be serialized`;
      report.errors.push(message);
      helpers.hold(entity, item, message);
      continue;
    }

    if (
      entity === "reports" &&
      ctx.cloud.reviewRecordsTableMissing === true &&
      "approval" in row
    ) {
      // P-07 M4: reports.approval arrives with migration 0007;
      // emitting it pre-0007 fails the whole batch with an
      // unknown-column error. Omit the column and sync the
      // register row. Declared consequence: reports are
      // immutable (no update policy), so this cloud row can
      // never receive the mark later — other devices read its
      // absence as pre-PS-14 (never as approved), while the
      // local mark is preserved across pulls (sync-pull).
      const { approval: _omitted, ...withoutApproval } = row;
      void _omitted;
      row = withoutApproval;
      report.notes.push(
        `reports record ${item.recordId}: approval mark not sent — cloud reports.approval column does not exist yet (migration 0007 pending); the register row syncs without it, the local mark is preserved, and other devices read the absence as pre-PS-14, never as approved`,
      );
    }
    if (entity === "memberships") {
      const cloudMember = ctx.cloud.memberships.find(
        (candidate) => String(candidate.user_id) === membership.userId,
      );
      if (cloudMember !== undefined) {
        if (String(cloudMember.id) !== item.recordId) {
          await ctx.dbInstance.transaction(
            "rw",
            ctx.dbInstance.memberships,
            async () => {
              await ctx.dbInstance.memberships.delete(item.recordId);
              await ctx.dbInstance.memberships.put({
                ...(record as object),
                id: String(cloudMember.id),
              } as never);
            },
          );
        }
        if (String(cloudMember.role) === String(row.role)) {
          await clearIntents(ctx.dbInstance, item.outboxIds);
          confirm(entity, item.recordId);
          report.pushed.memberships += 1;
          helpers.advance(1);
        } else {
          updates.push({
            item,
            row: { role: row.role, updated_at: row.updated_at },
            cloudId: String(cloudMember.id),
            expected: { role: cloudMember.role },
            batchable: false,
          });
        }
        continue;
      }
      inserts.push({ item, row });
      continue;
    }

    if (entity === "reviewRecords") {
      // P-07 M6: a decision whose submission (or QA evidence)
      // has not landed cloud-side yet is HELD BY NAME, never a
      // whole-batch FK failure. The submitter/QA creator pushes
      // first; this decision then lands on a later sync. An
      // orphan (submission nowhere) holds the same way instead
      // of blocking every other record in the batch.
      const review = record as {
        transition?: string;
        submissionId?: string | null;
        qaRunId?: string | null;
      };
      if (review.transition !== "submitted") {
        const landed = (entityName: string, id: string | null | undefined) =>
          id !== null && id !== undefined &&
          (helpers.cloudByEntity.get(entityName as SyncEntity)?.has(id) ===
            true ||
            ctx.confirmed.has(`${entityName}:${id}`) ||
            inserts.some((entry) => entry.item.recordId === id));
        if (!landed("reviewRecords", review.submissionId)) {
          helpers.hold(
            entity,
            item,
            `review decision ${item.recordId} held: its submission ${review.submissionId ?? "(none)"} has not landed in the cloud yet — the submitter must sync first; the decision stays pending, nothing else is blocked`,
          );
          continue;
        }
        if (
          review.transition === "approved" &&
          !landed("qaRuns", review.qaRunId)
        ) {
          helpers.hold(
            entity,
            item,
            `review approval ${item.recordId} held: its QA evidence run ${review.qaRunId ?? "(none)"} has not landed in the cloud yet — the QA creator must sync first; the approval stays pending, nothing else is blocked`,
          );
          continue;
        }
      }
    }
    const existing = helpers.cloudByEntity.get(entity)?.get(item.recordId);
    if (existing !== undefined && cloudRowsEqual(row, existing)) {
      await clearIntents(ctx.dbInstance, item.outboxIds);
      confirm(entity, item.recordId);
      if (entity === "auditLog") {
        await markAuditSynced(ctx.dbInstance, [item.recordId], ctx.stamp);
      }
      report.pushed[entity] += 1;
      helpers.advance(1);
      continue;
    }
    const fieldHold = fieldBatchHoldReason({
      role: ctx.role,
      actorId: ctx.actorId,
      local: ctx.local,
      entity,
      record,
      recordId: item.recordId,
      existing,
      cloudByEntity: helpers.cloudByEntity,
      confirmed: ctx.confirmed,
    });
    if (fieldHold !== null) {
      helpers.hold(entity, item, fieldHold);
      continue;
    }
    if (existing === undefined && CREATOR_GATED.has(entity)) {
      const createdBy = (record as { createdBy?: string }).createdBy;
      if (createdBy !== ctx.actorId) {
        helpers.hold(
          entity,
          item,
          createdBy === LOCAL_USER_ID
            ? "record was created by local-user — adopt the project first (D-112)"
            : `record was created by ${createdBy ?? "another user"}; cloud insert policy requires created_by = the signed-in user, so only its creator can first-push it`,
        );
        continue;
      }
    }
    if (
      existing !== undefined &&
      (entity === "qaRuns" ||
        entity === "exports" ||
        entity === "reports" ||
        entity === "reviewRecords" ||
        entity === "stakeoutRuns" ||
        entity === "surfaces" ||
        entity === "volumes" ||
        entity === "pointClouds" || entity === "cloudProducts" ||
        entity === "tasks" || entity === "taskEvents" ||
        entity === "fieldNotes" || entity === "fieldChecks" ||
        entity === "auditLog")
    ) {
      helpers.hold(
        entity,
        item,
        `cloud already holds a DIFFERENT ${entity} record under this id and the table is immutable (no update policy) — resolve the same-id collision explicitly`,
      );
      continue;
    }
    if (entity === "volumes" && existing === undefined) {
      // Review M3: prerequisites (surfaces / approval
      // review records landed, neither dataset archived
      // cloud-side) hold by name, never failBatch.
      const holdReason = volumePrerequisiteHoldReason(record, {
        landed: (prereqEntity, id) =>
          helpers.cloudByEntity.get(prereqEntity)?.has(id) === true ||
          ctx.confirmed.has(`${prereqEntity}:${id}`),
        cloudDatasetStatus: (datasetId) => {
          const status = helpers.cloudByEntity
            .get("datasets")
            ?.get(datasetId)?.status;
          return typeof status === "string" ? status : undefined;
        },
      });
      if (holdReason !== null) {
        helpers.hold(entity, item, holdReason);
        continue;
      }
    }
    if (entity === "cloudProducts" && existing === undefined) {
      // PS-20: a product whose source cloud has not landed
      // cloud-side holds by name (0012 FK), never failBatch.
      const cloudId = (record as { cloudId?: string }).cloudId;
      const landed =
        cloudId !== undefined &&
        (helpers.cloudByEntity.get("pointClouds")?.has(cloudId) ===
          true ||
          ctx.confirmed.has(`pointClouds:${cloudId}`));
      if (!landed) {
        helpers.hold(
          entity,
          item,
          `cloud product ${item.recordId} held: its source point cloud ${cloudId ?? "(none)"} has not landed in the cloud yet — the importer must sync first; the product stays pending, nothing else is blocked`,
        );
        continue;
      }
    }
    if (entity === "datasets") {
      const dataset = record as { status: string };
      const cloudDataset = existing;
      if (
        dataset.status === "archived" &&
        cloudDataset?.status !== "archived" &&
        (helpers.freezeChildren.get(item.recordId) ?? 0) > 0 &&
        !helpers.datasetFreezeHeld.has(item.recordId)
      ) {
        row = { ...row, status: "active" };
        helpers.deferred.push({ entity: "datasets", item });
        if (existing === undefined) inserts.push({ item, row });
        else {
          updates.push({
            item,
            row,
            cloudId: item.recordId,
            expected: { version: existing.version },
            batchable: false,
          });
        }
        continue;
      }
    }
    if (
      entity === "datasets" &&
      ctx.role === "field" &&
      existing !== undefined &&
      typeof existing.version === "number" &&
      (record as { version: number }).version > existing.version
    ) {
      helpers.deferredFieldBumps.push({
        item,
        expectedVersion: existing.version,
      });
      continue;
    }
    if (entity === "points") {
      // Review M4: duplicate-code clash is a per-row named
      // hold, never a whole-batch unique-index failure.
      const point = record as { datasetId: string; code: string };
      const normalized = point.code.trim().toLowerCase();
      const cloudClash = [
        ...(helpers.cloudByEntity.get("points")?.values() ?? []),
      ].some(
        (cloudRow) =>
          String(cloudRow.id) !== item.recordId &&
          String(cloudRow.dataset_id) === point.datasetId &&
          String(cloudRow.code ?? "").trim().toLowerCase() === normalized,
      );
      const batchKey = `${point.datasetId}:${normalized}`;
      if (cloudClash || claimedCodes.has(batchKey)) {
        helpers.hold(
          entity,
          item,
          `point code "${point.code}" already exists in dataset ${point.datasetId} in the cloud or earlier in this batch — held by name, the rest of the batch proceeds; rename the local point or resolve with the office (D-07)`,
        );
        continue;
      }
      claimedCodes.add(batchKey);
    }
    if (existing === undefined) {
      inserts.push({ item, row });
    } else {
      const batchableEntities: SyncEntity[] = [
        "points", "observations", "imports", "traverses", "levelingRuns", "qaIssues",
      ];
      const createdBy = (record as { createdBy?: string }).createdBy;
      const batchable =
        batchableEntities.includes(entity) &&
        (createdBy === undefined || createdBy === ctx.actorId);
      const expected: Record<string, unknown> =
        entity === "datasets"
          ? { version: existing.version }
          : entity === "qaIssues"
            ? { status: existing.status }
            : existing.updated_at !== undefined
              ? { updated_at: existing.updated_at }
              : {};
      updates.push({ item, row, cloudId: item.recordId, expected, batchable });
    }
  }

  if (inserts.length > 0) {
    if (helpers.cancelled()) return { stopped: true };
    if (entity === "reviewRecords") {
      // Submissions land before the decisions that name them
      // (FK order inside the batch, P-07 M6).
      inserts.sort((a, b) => {
        const rank = (entry: { row: CloudRow }) =>
          entry.row.transition === "submitted" ? 0 : 1;
        return rank(a) - rank(b);
      });
    }
    const insertRows = inserts.map((entry) => entry.row);
    let result =
      entity === "auditLog"
        ? await insertAuditRows(ctx.client, insertRows)
        : await ctx.client.upsertRows(table, insertRows);
    if (
      !result.ok &&
      entity === "reports" &&
      (result.error.code === "42703" || result.error.code === "PGRST204") &&
      insertRows.some((row) => "approval" in row)
    ) {
      // P-07 M4 belt-and-braces: the approval column is missing
      // even though review_records exists (partial 0007 apply).
      // Retry once without the column, declared — never fail
      // the whole register push on it.
      report.notes.push(
        "cloud reports.approval column does not exist yet (migration 0007 partially applied); report rows pushed without approval marks — local marks are preserved, other devices read the absence as pre-PS-14, never as approved",
      );
      result = await ctx.client.upsertRows(
        table,
        insertRows.map((row) => {
          const { approval: _omitted, ...rest } = row;
          void _omitted;
          return rest;
        }),
      );
    }
    if (!result.ok) {
      return helpers.failBatch(
        entity,
        inserts.map((entry) => entry.item),
        describeCloudError(
          "push",
          entity,
          inserts[0]?.item.recordId,
          result.error,
        ),
      );
    }
    const deferredIds = new Set(
      helpers.deferred.map((entry) => entry.item.recordId),
    );
    const settled = inserts.filter(
      (entry) => !deferredIds.has(entry.item.recordId),
    );
    await clearIntents(
      ctx.dbInstance,
      settled.flatMap((entry) => entry.item.outboxIds),
    );
    for (const entry of settled) confirm(entity, entry.item.recordId);
    for (const entry of inserts) {
      if (deferredIds.has(entry.item.recordId)) {
        confirm(entity, entry.item.recordId);
      }
    }
    if (entity === "auditLog") {
      await markAuditSynced(
        ctx.dbInstance,
        inserts.map((entry) => entry.item.recordId),
        ctx.stamp,
      );
    }
    report.pushed[entity] += settled.length;
    helpers.advance(settled.length);
  }

  const deferredRecordIds = new Set(
    helpers.deferred.map((entry) => entry.item.recordId),
  );
  const batchable = updates.filter(
    (update) => update.batchable && !deferredRecordIds.has(update.item.recordId),
  );
  const individual = updates.filter((update) => !batchable.includes(update));
  if (batchable.length > 0) {
    if (helpers.cancelled()) return { stopped: true };
    const result = await ctx.client.upsertRows(
      table,
      batchable.map((update) => update.row),
    );
    if (!result.ok) {
      return helpers.failBatch(
        entity,
        batchable.map((update) => update.item),
        describeCloudError(
          "push",
          entity,
          batchable[0]?.item.recordId,
          result.error,
        ),
      );
    }
    await clearIntents(
      ctx.dbInstance,
      batchable.flatMap((update) => update.item.outboxIds),
    );
    for (const update of batchable) {
      confirm(entity, update.item.recordId);
    }
    report.pushed[entity] += batchable.length;
    helpers.advance(batchable.length);
  }
  for (const update of individual) {
    if (helpers.cancelled()) return { stopped: true };
    const result = await ctx.client.updateRow(
      table,
      update.cloudId,
      update.row,
      update.expected !== undefined &&
        Object.keys(update.expected).length > 0
        ? { expected: update.expected }
        : undefined,
    );
    if (!result.ok) {
      return helpers.failBatch(
        entity,
        [update.item],
        describeCloudError("push", entity, update.item.recordId, result.error),
      );
    }
    if (result.value === 0) {
      return helpers.failBatch(
        entity,
        [update.item],
        `sync push ${entity} record ${update.item.recordId}: conditional update matched 0 rows — the cloud row moved since the snapshot this plan was judged against, or row-level security refused it (membership, role, or archived freeze); re-preview before retrying (M6/FR-10/FR-11)`,
      );
    }
    confirm(entity, update.item.recordId);
    const isDeferred = deferredRecordIds.has(update.item.recordId);
    if (!isDeferred) {
      await clearIntents(ctx.dbInstance, update.item.outboxIds);
      report.pushed[entity] += 1;
      helpers.advance(1);
    }
  }
  return { stopped: false };
}

/**
 * Push specific own audit rows (the sync run's own audit row,
 * written after the main push so it can truthfully carry the
 * outcome). Only rows authored by the actor move; anything
 * else stays pending and declared by the main plan.
 */
export async function flushOwnAuditRows(
  dbInstance: SurvemDb,
  client: SyncCloudClient,
  auditIds: readonly string[],
  actorId: string,
  stamp: number,
  report: SyncReport,
): Promise<void> {
  if (auditIds.length === 0) return;
  const rows = await dbInstance.auditLog.bulkGet([...auditIds]);
  const own = rows.filter(
    (row): row is AuditEntry =>
      row !== undefined &&
      row.actorId === actorId &&
      row.localOnly !== true,
  );
  if (own.length === 0) return;
  const result = await insertAuditRows(
    client,
    own.map((row) => toCloudRecord("auditLog", row)),
  );
  if (!result.ok) {
    report.errors.push(
      describeCloudError("push", "auditLog", own[0]?.id, result.error),
    );
    return;
  }
  const intents = await dbInstance.syncOutbox
    .where("entity")
    .equals("auditLog")
    .toArray();
  await clearIntents(
    dbInstance,
    intents
      .filter((entry) => auditIds.includes(entry.recordId))
      .map((entry) => entry.id),
  );
  await markAuditSynced(
    dbInstance,
    own.map((row) => row.id),
    stamp,
  );
  report.pushed.auditLog += own.length;
}

