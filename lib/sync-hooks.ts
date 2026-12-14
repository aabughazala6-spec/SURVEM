/**
 * Outbox + audit hooks — SURVEM-PS-10 P-03 (§4.2, §4.3, §5.5,
 * FR-02, decisions D-109/D-114).
 *
 * THE completeness contract: every mutating data-layer operation
 * calls `writeSyncHook` (or, for the import-session lifecycle writes
 * the closed §5.5 audit list does not name, `writeOutboxOnly`)
 * INSIDE the same Dexie transaction as the mutation itself. If the
 * intent or the audit row cannot be written, the transaction aborts
 * and the mutation rolls back with it — no orphan write without a
 * sync intent, none without audit (§5.1.3). Callers must include
 * `syncOutbox` and `auditLog` in their transaction scope.
 *
 * What one hook writes, atomically with the caller's mutation:
 * - one outbox intent per touched record (intent, not data — push
 *   reads current state, §4.2), including the dataset record when
 *   its version bumped or its metadata changed;
 * - exactly one audit row for the operation (closed §5.5 list);
 * - one outbox intent for that audit row itself, so it pushes last
 *   (§5.2) — EXCEPT a pre-adoption `local-user` row, which is
 *   marked `localOnly` (D-114) and gets no transport intent, ever:
 *   pushing it under the account actor would be false attribution.
 *
 * This module performs no permission checks and no reads: scope and
 * role were already enforced by the calling operation, inside the
 * same transaction where the existing code re-checks them.
 */

import type { SurvemDb } from "./db";
import { LOCAL_USER_ID } from "./local-user";
import type {
  AuditAction,
  AuditEntry,
  SyncEntity,
  SyncOperation,
  SyncOutboxEntry,
} from "./sync-types";

/** One record touched by a mutation, needing a sync intent. */
export interface SyncIntentInput {
  entity: SyncEntity;
  recordId: string;
  datasetId?: string;
  operation?: SyncOperation;
  /** Dataset version after the operation, when it moved. */
  datasetVersion?: number;
  /** membership-delete only: whose membership was removed. */
  membershipUserId?: string;
}

export interface SyncHookInput {
  projectId: string;
  datasetId?: string;
  actorId: string;
  action: AuditAction;
  /** Primary entity/record the audit row names. */
  entity: SyncEntity;
  recordId: string;
  /** Every record the mutation touched (primary included). */
  intents: readonly SyncIntentInput[];
  /** Operation context for audit details — no full data, no secrets. */
  details?: Record<string, unknown>;
  /** Epoch ms stamp of the operation (the mutation's own stamp). */
  at: number;
  /**
   * Declared local-only row beyond the pre-adoption case
   * (M4: a Field member's sync.pull audit row — Field cannot
   * push, so the row is local-only by declaration instead of
   * pending forever).
   */
  localOnly?: boolean;
}

function buildIntent(
  projectId: string,
  actorId: string,
  at: number,
  input: SyncIntentInput,
): SyncOutboxEntry {
  return {
    id: crypto.randomUUID(),
    projectId,
    ...(input.datasetId !== undefined ? { datasetId: input.datasetId } : {}),
    entity: input.entity,
    recordId: input.recordId,
    operation: input.operation ?? "upsert",
    ...(input.datasetVersion !== undefined
      ? { datasetVersion: input.datasetVersion }
      : {}),
    actorId,
    createdAt: at,
    attempts: 0,
    ...(input.membershipUserId !== undefined
      ? { membershipUserId: input.membershipUserId }
      : {}),
  };
}

/** True for a pre-adoption row that must stay local (D-114). */
export function isLocalOnlyActor(actorId: string): boolean {
  return actorId === LOCAL_USER_ID;
}

/**
 * Write intents + the operation's audit row. MUST be called inside
 * the mutation's Dexie transaction (scope includes `syncOutbox` and
 * `auditLog`); a throw here aborts the whole transaction, mutation
 * included — that is the FR-02 guarantee, not a side effect.
 */
export async function writeSyncHook(
  dbInstance: SurvemDb,
  input: SyncHookInput,
): Promise<{ audit: AuditEntry; outbox: SyncOutboxEntry[] }> {
  const localOnly =
    input.localOnly === true || isLocalOnlyActor(input.actorId);
  const audit: AuditEntry = {
    id: crypto.randomUUID(),
    projectId: input.projectId,
    ...(input.datasetId !== undefined ? { datasetId: input.datasetId } : {}),
    actorId: input.actorId,
    action: input.action,
    entity: input.entity,
    recordId: input.recordId,
    ...(input.details !== undefined ? { details: input.details } : {}),
    at: input.at,
    ...(localOnly ? { localOnly: true } : {}),
  };
  const outbox = input.intents.map((intent) =>
    buildIntent(input.projectId, input.actorId, input.at, intent),
  );
  if (!localOnly) {
    // The audit row is itself a synced record (§4.1): its intent
    // makes the planner push it after the records it names (§5.2).
    outbox.push(
      buildIntent(input.projectId, input.actorId, input.at, {
        entity: "auditLog",
        recordId: audit.id,
        ...(input.datasetId !== undefined
          ? { datasetId: input.datasetId }
          : {}),
      }),
    );
  }
  if (outbox.length > 0) {
    await dbInstance.syncOutbox.bulkAdd(outbox);
  }
  await dbInstance.auditLog.add(audit);
  return { audit, outbox };
}

/**
 * Intents without an audit row — ONLY for mutations the closed
 * §5.5 list does not name (import preview / failed / cancelled
 * session lifecycle: the list names `import.commit` alone, and an
 * action outside the list is never invented, §4.3). The session
 * record still syncs; accountability attaches at commit. Same
 * same-transaction rule as `writeSyncHook`.
 */
export async function writeOutboxOnly(
  dbInstance: SurvemDb,
  input: {
    projectId: string;
    actorId: string;
    at: number;
    intents: readonly SyncIntentInput[];
  },
): Promise<SyncOutboxEntry[]> {
  const outbox = input.intents.map((intent) =>
    buildIntent(input.projectId, input.actorId, input.at, intent),
  );
  if (outbox.length > 0) {
    await dbInstance.syncOutbox.bulkAdd(outbox);
  }
  return outbox;
}
