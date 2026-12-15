/**
 * Sync + audit types — SURVEM-PS-10 P-02 (§4, decisions D-107–D-122,
 * approved 2026-12-14).
 *
 * PURE types and constants only: no Dexie, no network, no Supabase.
 * The planner (lib/sync-planner.ts) and the record converters
 * (lib/sync-convert-*.ts) consume these; the Dexie v9 tables
 * (lib/db.ts) store `SyncOutboxEntry` / `AuditEntry` /
 * `ProjectSyncState` exactly as declared here.
 *
 * Timestamp judgment call (declared, PS-10 P-02): spec §4.2/§4.3
 * sketches `createdAt` / `at` as ISO strings, but every local record
 * in this codebase carries epoch milliseconds (lib/types.ts header:
 * "the cloud (PostgreSQL timestamptz) mapping is defined in the sync
 * contract"). The local sync/audit records therefore use epoch
 * milliseconds like the rest of the model, and ISO 8601 exists only
 * at the cloud boundary (the converters). Ordering, indexing and
 * the monotonic clock (lib/time.ts) then behave identically for
 * sync rows and data rows.
 */

import type { ExportRecord } from "./export-types";
import type { ImportSession } from "./import-types";
import type { LevelingRun } from "./leveling-types";
import type { QaIssue, QaRun } from "./qa-types";
import type { ReportRecord } from "./report-types";
import type { ReviewRecord } from "./review-types";
import type { StakeoutRun } from "./stakeout-types";
import type { SurfaceRecord } from "./surface-types";
import type { VolumeRecord } from "./volume-types";
import type {
  CloudProductRecord,
  PointCloudRecord,
} from "./cloud-types";
import type { FieldCheckRecord, FieldNoteRecord } from "./field-types";
import type { TaskEventRecord, TaskRecord } from "./task-types";
import type { TraverseRun } from "./traverse-types";
import type {
  Dataset,
  Observation,
  Project,
  ProjectMembership,
  SurveyPoint,
} from "./types";

// ---------------------------------------------------------------------------
// Entities (D-107: all ten local tables + the audit log)
// ---------------------------------------------------------------------------

/** Local (Dexie) table names that sync. Closed list (D-107). */
export const SYNC_ENTITIES = [
  "projects",
  "datasets",
  "memberships",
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
  "surfaces",
  "volumes",
  // PS-20: cloud metadata + derived products sync (D-279);
  // decimated points and the original file are local-only
  // (D-273a) and deliberately absent.
  "pointClouds",
  "cloudProducts",
  // PS-18: project-scoped append-only tasks/events/notes +
  // dataset-scoped field checks. Field photos are local-only
  // (D-239) and deliberately absent.
  "tasks",
  "taskEvents",
  "fieldNotes",
  "fieldChecks",
  "auditLog",
] as const;
export type SyncEntity = (typeof SYNC_ENTITIES)[number];

/** Local entity -> cloud (Postgres) table name. */
export const SYNC_CLOUD_TABLES: Record<SyncEntity, string> = {
  projects: "projects",
  datasets: "datasets",
  memberships: "memberships",
  points: "points",
  observations: "observations",
  imports: "imports",
  traverses: "traverses",
  levelingRuns: "leveling_runs",
  qaRuns: "qa_runs",
  qaIssues: "qa_issues",
  exports: "exports",
  reports: "reports",
  reviewRecords: "review_records",
  stakeoutRuns: "stakeout_runs",
  surfaces: "surfaces",
  volumes: "volumes",
  pointClouds: "point_clouds",
  cloudProducts: "cloud_products",
  tasks: "tasks",
  taskEvents: "task_events",
  fieldNotes: "field_notes",
  fieldChecks: "field_checks",
  auditLog: "audit_log",
};

/**
 * Entities an audit row may NAME. Wider than SyncEntity
 * (PS-21 review B1/M5): server-written ai.* audit rows name
 * `ai_usage` / `ai_project_settings`, tables that never sync
 * as local records (no Dexie table, no push order entry) —
 * but a pulled audit row naming them must still convert, or
 * one ai.* row would poison the whole audit pull. Keeping
 * them out of SYNC_ENTITIES is deliberate: nothing local
 * originates, scans, or pushes them.
 */
export type AuditEntity = SyncEntity | "aiUsage" | "aiProjectSettings";

/** Audit entity -> cloud table_name (audit rows only). */
export const AUDIT_CLOUD_TABLES: Record<AuditEntity, string> = {
  ...SYNC_CLOUD_TABLES,
  aiUsage: "ai_usage",
  aiProjectSettings: "ai_project_settings",
};

/**
 * Push order (§5.2): foreign keys first — project, memberships,
 * datasets, then dataset-scoped records (points before observations,
 * whose `point_id` references points; QA runs before their issues),
 * audit rows last (they reference records that must already exist).
 */
export const SYNC_PUSH_ORDER: readonly SyncEntity[] = [
  "projects",
  "memberships",
  "datasets",
  // PS-18: tasks before points — the Field point-insert RLS
  // checks an assigned task linking the dataset, so the task
  // must land cloud-side before field captures push.
  "tasks",
  "points",
  "observations",
  "imports",
  "traverses",
  "levelingRuns",
  "qaRuns",
  "qaIssues",
  "exports",
  "reports",
  // PS-14: after qaRuns (an approval names its QA run) and
  // after reports; audit rows still last.
  "reviewRecords",
  // PS-15: after reviewRecords (a run's designApproval mark
  // names a review record the 0008 trigger verifies).
  "stakeoutRuns",
  // PS-16: after stakeoutRuns; audit rows still last.
  "surfaces",
  // PS-17: after surfaces (a volume names two surfaces the
  // 0010 trigger verifies); audit rows still last.
  "volumes",
  // PS-20: after volumes, before fieldChecks; products
  // after their cloud (0012 FK), audit rows still last.
  "pointClouds",
  "cloudProducts",
  // PS-18 (review M4): "tasks" appears ONCE, right after
  // datasets above — a duplicate entry here made the planner
  // emit every task batch twice. Field checks/notes/events
  // land after the points they may reference; audit last.
  "fieldChecks",
  "fieldNotes",
  "taskEvents",
  "auditLog",
];

/** Any local record that can travel through sync. */
export type LocalSyncRecord =
  | Project
  | Dataset
  | ProjectMembership
  | SurveyPoint
  | Observation
  | ImportSession
  | TraverseRun
  | LevelingRun
  | QaRun
  | QaIssue
  | ExportRecord
  | ReportRecord
  | ReviewRecord
  | StakeoutRun
  | SurfaceRecord
  | VolumeRecord
  | PointCloudRecord
  | CloudProductRecord
  | TaskRecord
  | TaskEventRecord
  | FieldNoteRecord
  | FieldCheckRecord
  | AuditEntry;

// ---------------------------------------------------------------------------
// Audit actions — the closed list (§5.5, D-114)
// ---------------------------------------------------------------------------

/**
 * Every auditable action. Closed: an action outside this list is
 * never written and never invented at a call site (§4.3). Read /
 * compute-on-demand operations (COGO run, QA evaluate without save,
 * map, converted readout, export preview) are deliberately absent —
 * audit is for writes and accountability, not browsing.
 */
export const AUDIT_ACTIONS = [
  "project.create",
  "project.update",
  "project.archive",
  "project.unarchive",
  "project.adopt",
  "dataset.create",
  "dataset.update",
  "dataset.archive",
  "dataset.unarchive",
  "membership.add",
  "membership.update",
  "membership.remove",
  "point.create",
  "point.update",
  "point.archive",
  "point.unarchive",
  "observation.create",
  "observation.archive",
  "observation.unarchive",
  "import.commit",
  "traverse.save",
  "traverse.apply",
  "leveling.save",
  "leveling.apply",
  "qa.save",
  "qa.resolve",
  "export.generate",
  "report.generate",
  "review.submit",
  "review.approve",
  "review.reject",
  "stakeout.save",
  "surface.save",
  "volume.save",
  // PS-20 D-280: cloud import / derive accountability,
  // bound to the real point_clouds / cloud_products row.
  "cloud.import",
  "cloud.derive",
  // PS-18 §6: task + field accountability. field.capture
  // names the captured point/observation/check record;
  // field.note names the note. Photos are local-only (D-239)
  // and write no audit row (it could never sync truthfully).
  "task.create",
  "task.transition",
  "field.capture",
  "field.note",
  "sync.push",
  "sync.pull",
  "sync.force-push",
  "sync.conflict-resolve",
  // PS-21 D-299: cloud-assistant accountability, widening the
  // D-114 closed list by decision. Metadata ONLY (task /
  // provider / model / tokens / context hash / project /
  // actor) — never prompt or reply text. Written server-side
  // by the ai-assistant Edge Function bound to its ai_usage
  // reservation (migration 0013); the deterministic assistant
  // is a local read and writes no audit row. Validation
  // everywhere derives from this list (isAuditAction), so
  // pulled ai.* rows validate and local rows can never invent
  // an action outside it.
  "ai.query",
  "ai.explain",
  // PS-21 review M5: settings toggle / cap change, written
  // ONLY by the migration-0013 settings trigger (never by a
  // client), details = old/new enabled + caps. Widens the
  // D-299 pair by review decision; spec copy to be synced
  // by its owner.
  "ai.settings",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export function isAuditAction(value: string): value is AuditAction {
  return (AUDIT_ACTIONS as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// Outbox (§4.2, D-109) — sync intent, never a data copy
// ---------------------------------------------------------------------------

export type SyncOperation = "upsert" | "membership-delete";

/**
 * One pending sync intent, written in the SAME Dexie transaction as
 * the mutation it describes (FR-02). It carries identity, not data:
 * push reads the record's current state, so repeated edits collapse
 * naturally. The sole exception is `membership-delete`, whose record
 * no longer exists locally, so the intent carries its identifiers
 * (`recordId` + `membershipUserId`).
 */
export interface SyncOutboxEntry {
  /** crypto.randomUUID — idempotency key of the intent. */
  id: string;
  projectId: string;
  /** Absent for project/membership/audit-level intents. */
  datasetId?: string;
  entity: SyncEntity;
  /** The record's own id (local UUID = cloud UUID, D-111). */
  recordId: string;
  operation: SyncOperation;
  /** Dataset version after the operation (conflict unit, D-110). */
  datasetVersion?: number;
  /** Acting user at operation time. */
  actorId: string;
  /** Epoch ms. Push ordering only — never a conflict judge (§5.1.8). */
  createdAt: number;
  attempts: number;
  /** Last named rejection, shown in the UI; absent = never rejected. */
  lastError?: string;
  /** membership-delete only: whose membership was removed. */
  membershipUserId?: string;
}

// ---------------------------------------------------------------------------
// Audit entry (§4.3, O-4, D-114/D-115) — append-only
// ---------------------------------------------------------------------------

/**
 * One audit row, written in the same transaction as the mutating
 * operation. Mirrors cloud `audit_log` (id, actor, action,
 * table_name, record_id, project_id, at, details); `datasetId` rides
 * inside `details` cloud-side, `syncedAt` / `localOnly` are local
 * transport state, never data.
 */
export interface AuditEntry {
  id: string; // crypto.randomUUID
  /** Absent only for actions with no project yet (none today). */
  projectId?: string;
  datasetId?: string;
  /** Acting user locally; cloud-side `actor` is always auth.uid(). */
  actorId: string;
  action: AuditAction;
  entity: AuditEntity;
  recordId?: string;
  /** Operation context (changeNote, versions, counts) — no full data copies, no secrets. */
  details?: Record<string, unknown>;
  /** Epoch ms of the operation. */
  at: number;
  /** Epoch ms of confirmed cloud push; absent = not yet pushed. */
  syncedAt?: number;
  /**
   * Pre-adoption `local-user` row (D-114): stays local forever,
   * declared in the UI. Pushing it under the account actor would be
   * false attribution, so the converters refuse it by name.
   */
  localOnly?: boolean;
}

// ---------------------------------------------------------------------------
// Sync state (§4.1) — local only, never synced itself
// ---------------------------------------------------------------------------

/** A declared, unresolved dataset conflict (§5.4). */
export interface DatasetConflictState {
  localVersion: number;
  cloudVersion: number;
  /** Version at last successful sync; null = never synced. */
  lastSyncedVersion: number | null;
  detectedAt: number; // epoch ms
}

export interface DatasetSyncState {
  datasetId: string;
  /** Dataset version at last FULLY confirmed sync; null = never. */
  lastSyncedVersion: number | null;
  /** Metadata+counts+content fingerprint at last full sync (§5.4). */
  fingerprint?: string;
  conflict?: DatasetConflictState;
  /**
   * Partially confirmed push (B1): some records confirmed
   * cloud-side, the dataset as a whole not. lastSyncedVersion /
   * fingerprint above keep the prior fully-synced values until
   * the dataset fully settles; this records the cloud state
   * our own confirmed records produced, for resume judgement.
   */
  partialPush?: { version: number; fingerprint: string };
  /** Declared local-only (conflict copy, M3): never scanned/pushed. */
  localOnly?: boolean;
}

/**
 * Per-project sync state. "Synced" is a definition, not a flag:
 * zero pending intents AND matching versions (§5.1.4) — derived by
 * the planner, never stored as a claim.
 */
export interface ProjectSyncState {
  /** Primary key = projectId (one state row per project). */
  id: string;
  projectId: string;
  /** Epoch ms of adoption (D-112); absent = never adopted. */
  adoptedAt?: number;
  /**
   * Epoch ms the owner explicitly declined adoption (P-06): the
   * project stays local, declared as such, and the adoption
   * offer stops nagging — declining is a decision, not an
   * oversight. Adoption remains possible afterwards.
   */
  adoptionDeclinedAt?: number;
  /**
   * Epoch ms an adoption attempt passed the cloud RPC but has
   * not finished the local rewrite (B5 half-adopted guard):
   * declared in the adoption list; retrying adoption finishes
   * it idempotently. Cleared when adoption completes.
   */
  adoptionStartedAt?: number;
  /** Project metadata fingerprint at last confirmed sync (M1). */
  projectFingerprint?: string;
  /** Membership roles at last confirmed sync, by userId (M1/M2). */
  membershipRoles?: Record<string, string>;
  /**
   * PS-18: confirmed cloud ids of project-scoped append-only
   * records (`entity:recordId` for tasks/taskEvents/
   * fieldNotes), so the first-sync scan does not re-intent
   * settled handoff history on every run. Local transport
   * state only, never synced.
   */
  confirmedProjectRecordIds?: string[];
  lastPushAt?: number; // epoch ms
  lastPullAt?: number; // epoch ms
  datasets: DatasetSyncState[];
  updatedAt: number; // epoch ms
}

// ---------------------------------------------------------------------------
// Named sync errors (§6.3: named, carrying entity + record)
// ---------------------------------------------------------------------------

export const SYNC_ERROR_CODES = [
  "invalid-local-record",
  "invalid-cloud-record",
  "local-only-audit",
  "unsupported-entity",
] as const;
export type SyncErrorCode = (typeof SYNC_ERROR_CODES)[number];

/**
 * A named sync failure. Converters throw this for a corrupt /
 * unserializable record (§5.8: named rejection before sending, no
 * silent repair, no silent skip); the push/pull engine (P-05) turns
 * it into a declared sync state.
 */
export class SyncError extends Error {
  readonly code: SyncErrorCode;
  readonly entity?: SyncEntity;
  readonly recordId?: string;

  constructor(
    code: SyncErrorCode,
    message: string,
    context?: { entity?: SyncEntity; recordId?: string },
  ) {
    super(message);
    this.name = "SyncError";
    this.code = code;
    if (context?.entity !== undefined) this.entity = context.entity;
    if (context?.recordId !== undefined) this.recordId = context.recordId;
  }
}

/** Push batch size (§5.2/§5.6, D-117): records per request. */
export const SYNC_PUSH_BATCH_SIZE = 500;
