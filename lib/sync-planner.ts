/**
 * Sync planner + conflict policy — SURVEM-PS-10 P-02 (§5.2, §5.4,
 * §6.3, decisions D-108–D-110, D-117).
 *
 * PURE: no Dexie, no network, no clock reads. Given the outbox, the
 * local dataset summaries and the cloud dataset summaries, it
 * produces the declared plan the user confirms before anything moves
 * (D-108: pull first, then push; conflict is a visible event, never
 * a background surprise). The engine (P-05) executes a plan; it does
 * not invent one.
 *
 * Conflict unit = dataset version (D-12/D-110) plus a metadata
 * fingerprint, because metadata edits do not bump the version (D-03)
 * and could otherwise collide invisibly. No client clock ever judges
 * a conflict (§5.1.8): `createdAt` orders push batches only.
 * There is no last-writer-wins and no merge anywhere in this module.
 */

import type { Dataset } from "./types";
import {
  SYNC_ENTITIES,
  SYNC_PUSH_BATCH_SIZE,
  SYNC_PUSH_ORDER,
  type ProjectSyncState,
  type SyncEntity,
  type SyncOperation,
  type SyncOutboxEntry,
} from "./sync-types";

// ---------------------------------------------------------------------------
// Dataset fingerprint (§5.4)
// ---------------------------------------------------------------------------

/** Entity counts that ride in the fingerprint (declared, stable). */
export interface DatasetEntityCounts {
  points: number;
  observations: number;
  imports: number;
  traverses: number;
  qaRuns: number;
  qaIssues: number;
  exports: number;
}

export const EMPTY_DATASET_COUNTS: DatasetEntityCounts = {
  points: 0,
  observations: 0,
  imports: 0,
  traverses: 0,
  qaRuns: 0,
  qaIssues: 0,
  exports: 0,
};

/**
 * Stable fingerprint of a dataset's metadata + entity counts.
 * Deliberately EXCLUDES `version` (judged separately, D-110) and
 * `updatedAt` (a clock never judges, §5.1.8). FNV-1a over a
 * canonical JSON form — deterministic across devices and runs, no
 * dependency (D-122); collision resistance beyond change detection
 * is not required here, the version check is primary.
 */
export function datasetFingerprint(
  dataset: Pick<
    Dataset,
    "name" | "type" | "status" | "ownerId" | "source" | "crs"
  >,
  counts: DatasetEntityCounts,
): string {
  const canonical = JSON.stringify({
    name: dataset.name,
    type: dataset.type,
    status: dataset.status,
    ownerId: dataset.ownerId,
    source: dataset.source,
    crs: dataset.crs ?? null,
    counts,
  });
  // Two independent 32-bit FNV-1a passes (different seeds) -> 64-bit
  // hex. Math.imul keeps this exact without BigInt (ES2017 target).
  const hash = (seed: number): string => {
    let h = seed;
    for (let i = 0; i < canonical.length; i += 1) {
      h ^= canonical.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, "0");
  };
  return `${hash(0x811c9dc5)}${hash(0x01000193)}`;
}

// ---------------------------------------------------------------------------
// Conflict assessment (§5.4, D-110)
// ---------------------------------------------------------------------------

export type DatasetSyncDecision =
  | "in-sync"
  | "push"
  | "pull"
  | "conflict"
  | "cloud-missing"
  | "local-missing";

export interface DatasetConflictInput {
  datasetId: string;
  /** Local version; null = dataset does not exist locally. */
  localVersion: number | null;
  /** Cloud version; null = dataset does not exist cloud-side. */
  cloudVersion: number | null;
  /** Version at last successful sync; null = never synced. */
  lastSyncedVersion: number | null;
  localFingerprint?: string;
  cloudFingerprint?: string;
  lastSyncedFingerprint?: string;
  /** Pending outbox intents touch this dataset. */
  hasPendingLocal: boolean;
}

export interface DatasetSyncAssessment {
  datasetId: string;
  decision: DatasetSyncDecision;
  /** Human-declared reason, shown in the plan (FR-01/FR-05). */
  reason: string;
  localVersion: number | null;
  cloudVersion: number | null;
  lastSyncedVersion: number | null;
}

/**
 * Judge one dataset. Rules, in order:
 * - absent locally -> pull; absent cloud-side after a sync ->
 *   conflict (the cloud copy vanished; never silently recreate);
 *   absent cloud-side and never synced -> push (new dataset).
 * - cloud version BELOW last-synced -> conflict (cloud went
 *   backwards; only a human resolves that).
 * - cloud moved since last sync AND local moved since last sync
 *   (version, fingerprint, or pending intents) -> conflict: push is
 *   refused before any write for this dataset (FR-05); the declared
 *   resolutions are pull-over-local (after saving a conflict copy)
 *   or admin force-push with an audit row (§5.4).
 * - only cloud moved -> pull. Only local moved -> push.
 * - neither moved -> in-sync (the §5.1.4 definition, per dataset).
 * Fingerprint movement counts as movement only when both sides of
 * the comparison are known; an unknown fingerprint never fabricates
 * a conflict and never hides a version conflict.
 */
export function assessDatasetSync(
  input: DatasetConflictInput,
): DatasetSyncAssessment {
  const base = {
    datasetId: input.datasetId,
    localVersion: input.localVersion,
    cloudVersion: input.cloudVersion,
    lastSyncedVersion: input.lastSyncedVersion,
  };
  if (input.localVersion === null && input.cloudVersion === null) {
    return { ...base, decision: "in-sync", reason: "dataset exists on neither side" };
  }
  if (input.localVersion === null) {
    return { ...base, decision: "local-missing", reason: "dataset exists only in the cloud — pull creates the local copy" };
  }
  if (input.cloudVersion === null) {
    return input.lastSyncedVersion === null
      ? { ...base, decision: "push", reason: "new local dataset, never synced — push creates the cloud copy" }
      : { ...base, decision: "conflict", reason: "dataset was synced before but is missing in the cloud — refusing to silently recreate it" };
  }
  const last = input.lastSyncedVersion;
  if (last !== null && input.cloudVersion < last) {
    return { ...base, decision: "conflict", reason: `cloud version ${input.cloudVersion} is below last-synced version ${last} — the cloud copy went backwards` };
  }
  const fingerprintMoved = (
    side: string | undefined,
  ): boolean =>
    side !== undefined &&
    input.lastSyncedFingerprint !== undefined &&
    side !== input.lastSyncedFingerprint;
  const cloudMoved =
    last === null
      ? true
      : input.cloudVersion > last || fingerprintMoved(input.cloudFingerprint);
  const localMoved =
    last === null
      ? true
      : input.localVersion > last ||
        input.hasPendingLocal ||
        fingerprintMoved(input.localFingerprint);
  if (last === null) {
    // Both sides exist but were never synced together (adoption
    // collision / same id, different content, §5.8): identical
    // version + fingerprint is the only silent-safe case.
    const identical =
      input.localVersion === input.cloudVersion &&
      input.localFingerprint !== undefined &&
      input.localFingerprint === input.cloudFingerprint &&
      !input.hasPendingLocal;
    return identical
      ? { ...base, decision: "in-sync", reason: "both sides identical at the same version and fingerprint" }
      : { ...base, decision: "conflict", reason: "dataset exists on both sides but was never synced — same id, unverified content (§5.8)" };
  }
  if (cloudMoved && localMoved) {
    return { ...base, decision: "conflict", reason: `both sides changed since last sync (local v${input.localVersion}, cloud v${input.cloudVersion}, last synced v${last}) — push refused before any write (FR-05)` };
  }
  if (cloudMoved) {
    return { ...base, decision: "pull", reason: `cloud moved to v${input.cloudVersion} since last sync v${last}; local copy unchanged` };
  }
  if (localMoved) {
    return { ...base, decision: "push", reason: `local changes pending since last sync v${last}; cloud unchanged at v${input.cloudVersion}` };
  }
  return { ...base, decision: "in-sync", reason: `both sides at v${last} with no pending changes` };
}

// ---------------------------------------------------------------------------
// Push planning (§5.2, D-109/D-117)
// ---------------------------------------------------------------------------

export interface PushPlanItem {
  recordId: string;
  datasetId?: string;
  /** Every outbox intent this item settles (cleared only after cloud confirmation). */
  outboxIds: string[];
  /** Latest intent's dataset version, when declared. */
  datasetVersion?: number;
  membershipUserId?: string;
}

export interface PushBatch {
  entity: SyncEntity;
  operation: SyncOperation;
  items: PushPlanItem[];
}

export interface PendingSummary {
  /** Distinct records pending, by entity (the FR-01 counter). */
  recordsByEntity: Record<SyncEntity, number>;
  totalRecords: number;
  /** Raw intents (before collapse) for this project. */
  totalIntents: number;
}

export interface PushPlan {
  projectId: string;
  batches: PushBatch[];
  pending: PendingSummary;
  /** Intents excluded from this project's plan, with reasons — never silently dropped. */
  excluded: { outboxId: string; reason: string }[];
}

function emptyCounts(): Record<SyncEntity, number> {
  const counts = {} as Record<SyncEntity, number>;
  for (const entity of SYNC_ENTITIES) counts[entity] = 0;
  return counts;
}

/**
 * Collapse intents per record: repeated edits to one record push
 * once, at its current state (§4.2), and every collapsed intent id
 * rides along so the engine clears them all after confirmation —
 * and only after confirmation (D-109). The latest intent (by
 * createdAt, then id for determinism) decides the operation, so an
 * add-then-remove membership pushes as a delete, never as a zombie
 * upsert. Same outbox + same cloud state = same plan (§5.1.10).
 */
export function planPush(
  projectId: string,
  outbox: readonly SyncOutboxEntry[],
  batchSize: number = SYNC_PUSH_BATCH_SIZE,
): PushPlan {
  const excluded: PushPlan["excluded"] = [];
  const byRecord = new Map<string, SyncOutboxEntry[]>();
  let totalIntents = 0;
  for (const entry of outbox) {
    if (entry.projectId !== projectId) {
      excluded.push({
        outboxId: entry.id,
        reason: `intent belongs to project ${entry.projectId}, not ${projectId} (AC-03 isolation)`,
      });
      continue;
    }
    totalIntents += 1;
    const key = `${entry.entity}:${entry.recordId}`;
    const group = byRecord.get(key);
    if (group === undefined) byRecord.set(key, [entry]);
    else group.push(entry);
  }

  interface TaggedItem {
    item: PushPlanItem;
    operation: SyncOperation;
    at: number;
  }
  const itemsByEntity = new Map<SyncEntity, TaggedItem[]>();
  const recordsByEntity = emptyCounts();
  for (const group of byRecord.values()) {
    const sorted = [...group].sort(
      (a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1),
    );
    const latest = sorted[sorted.length - 1];
    const item: PushPlanItem = {
      recordId: latest.recordId,
      ...(latest.datasetId !== undefined
        ? { datasetId: latest.datasetId }
        : {}),
      outboxIds: sorted.map((entry) => entry.id),
      ...(latest.datasetVersion !== undefined
        ? { datasetVersion: latest.datasetVersion }
        : {}),
      ...(latest.membershipUserId !== undefined
        ? { membershipUserId: latest.membershipUserId }
        : {}),
    };
    // Operation rides on the batch; keep it beside the item here.
    const list = itemsByEntity.get(latest.entity);
    const tagged: TaggedItem = {
      item,
      operation: latest.operation,
      at: latest.createdAt,
    };
    if (list === undefined) itemsByEntity.set(latest.entity, [tagged]);
    else list.push(tagged);
    recordsByEntity[latest.entity] += 1;
  }

  const batches: PushBatch[] = [];
  for (const entity of SYNC_PUSH_ORDER) {
    const tagged = itemsByEntity.get(entity) ?? [];
    for (const operation of ["upsert", "membership-delete"] as const) {
      const items = tagged
        .filter((entry) => entry.operation === operation)
        .sort((a, b) => a.at - b.at || (a.item.recordId < b.item.recordId ? -1 : 1))
        .map((entry) => entry.item);
      for (let i = 0; i < items.length; i += batchSize) {
        batches.push({ entity, operation, items: items.slice(i, i + batchSize) });
      }
    }
  }

  return {
    projectId,
    batches,
    pending: {
      recordsByEntity,
      totalRecords: Object.values(recordsByEntity).reduce((a, b) => a + b, 0),
      totalIntents,
    },
    excluded,
  };
}

/** Pending counters for display (FR-01) without building batches. */
export function summarizePending(
  projectId: string,
  outbox: readonly SyncOutboxEntry[],
): PendingSummary {
  return planPush(projectId, outbox).pending;
}

/**
 * The §5.1.4 definition: a project is "synced" only when nothing is
 * pending and no dataset carries an unresolved conflict. Anything
 * else is declared as what it is — never rounded up to synced.
 */
export function isProjectSynced(
  state: ProjectSyncState | undefined,
  outbox: readonly SyncOutboxEntry[],
  projectId: string,
): boolean {
  if (state === undefined) return false;
  if (state.datasets.some((dataset) => dataset.conflict !== undefined)) {
    return false;
  }
  return summarizePending(projectId, outbox).totalRecords === 0;
}

// ---------------------------------------------------------------------------
// Whole-project plan (§5.2: pull first, then push)
// ---------------------------------------------------------------------------

export interface SyncPlanInput {
  projectId: string;
  outbox: readonly SyncOutboxEntry[];
  /** Per-dataset conflict inputs (local vs cloud vs last-synced). */
  datasets: readonly DatasetConflictInput[];
}

export interface SyncPlan {
  projectId: string;
  /** Pull decisions first (§5.2 order), conflicts declared, never executed silently. */
  assessments: DatasetSyncAssessment[];
  /** Push plan with conflicted datasets' items held back, declared. */
  push: PushPlan;
  /** Record ids held back because their dataset is conflicted. */
  heldBack: { entity: SyncEntity; recordId: string; datasetId: string }[];
}

/**
 * Build the declared plan: assess every dataset, then plan the push
 * with conflicted datasets' records held back (FR-05: that dataset
 * is refused before any write; the rest of the project proceeds).
 * Project/membership/audit intents are never held back by a dataset
 * conflict. Pull execution itself is the engine's job (P-05); the
 * plan names which datasets pull, push, conflict, or are in sync.
 */
export function planSync(input: SyncPlanInput): SyncPlan {
  const assessments = input.datasets.map(assessDatasetSync);
  const conflicted = new Set(
    assessments
      .filter((assessment) => assessment.decision === "conflict")
      .map((assessment) => assessment.datasetId),
  );
  const fullPush = planPush(input.projectId, input.outbox);
  const heldBack: SyncPlan["heldBack"] = [];
  const batches: PushBatch[] = [];
  for (const batch of fullPush.batches) {
    const kept: PushPlanItem[] = [];
    for (const item of batch.items) {
      if (item.datasetId !== undefined && conflicted.has(item.datasetId)) {
        heldBack.push({
          entity: batch.entity,
          recordId: item.recordId,
          datasetId: item.datasetId,
        });
      } else {
        kept.push(item);
      }
    }
    if (kept.length > 0) batches.push({ ...batch, items: kept });
  }
  return {
    projectId: input.projectId,
    assessments,
    push: { ...fullPush, batches },
    heldBack,
  };
}
