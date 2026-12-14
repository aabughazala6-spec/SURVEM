/**
 * Sync report shapes — SURVEM-PS-10 P-05/P-06 (§5.2, FR-01).
 *
 * A sync run always ends in a declared report, never a bare
 * success flag: what pulled, what pushed, what was held back
 * and why, which datasets conflict, and what failed by name.
 * Partial failure is a report with `status: "partial"`, not a
 * thrown error that loses the counts (§5.8: failure visible
 * and actionable). Permission / not-found / signed-out refusals
 * happen before any work and return the usual Result errors.
 */

import type { DatasetSyncAssessment } from "./sync-planner";
import { SYNC_ENTITIES, type SyncEntity } from "./sync-types";

export type SyncMode = "sync" | "pull-only";

export type SyncRunStatus =
  | "completed"
  | "partial"
  | "cancelled"
  | "conflict";

export interface SyncHeldItem {
  entity: SyncEntity;
  recordId: string;
  datasetId?: string;
  /** Why this record did not move — shown verbatim in the UI. */
  reason: string;
}

export interface SyncReport {
  projectId: string;
  mode: SyncMode;
  status: SyncRunStatus;
  /** Records applied locally from the cloud, by entity. */
  pulled: Record<SyncEntity, number>;
  /** Records confirmed cloud-side, by entity. */
  pushed: Record<SyncEntity, number>;
  /** Records deliberately not moved, each with its reason. */
  held: SyncHeldItem[];
  /** Datasets refused before any write (FR-05), with versions. */
  conflicts: DatasetSyncAssessment[];
  /** Project metadata conflict (M1), named; project row held. */
  projectConflict?: string;
  /** Membership role conflicts resolved cloud-wins (M1/D-119),
   *  each naming the rejected local change. */
  membershipConflicts: string[];
  /** Named failures that stopped or limited the run. */
  errors: string[];
  /** Declared side-notes (no-ops, kept extras, sequencing). */
  notes: string[];
  cancelled: boolean;
  /** Pending records remaining after the run (FR-01 counter). */
  pendingAfter: number;
}

export interface SyncProgress {
  phase: "pull" | "push" | "audit";
  /** Records settled so far in this phase. */
  done: number;
  /** Records planned in this phase (0 when unknown). */
  total: number;
  label: string;
}

export interface SyncRunOptions {
  /** Cancellation is honoured between batches (§5.2). */
  signal?: AbortSignal;
  onProgress?: (progress: SyncProgress) => void;
  /** Epoch ms stamp override (tests); defaults to the monotonic clock. */
  now?: number;
}

export function emptyEntityCounts(): Record<SyncEntity, number> {
  const counts = {} as Record<SyncEntity, number>;
  for (const entity of SYNC_ENTITIES) counts[entity] = 0;
  return counts;
}

export function newSyncReport(
  projectId: string,
  mode: SyncMode,
): SyncReport {
  return {
    projectId,
    mode,
    status: "completed",
    pulled: emptyEntityCounts(),
    pushed: emptyEntityCounts(),
    held: [],
    conflicts: [],
    membershipConflicts: [],
    errors: [],
    notes: [],
    cancelled: false,
    pendingAfter: 0,
  };
}

/**
 * Derive the run status from what actually happened. Held
 * records, rejected membership changes, or anything still
 * pending after the run mean the run did NOT complete (M4) —
 * "completed" is reserved for a run that settled everything
 * it declared.
 */
export function finalizeReport(report: SyncReport): SyncReport {
  if (report.cancelled) report.status = "cancelled";
  else if (report.errors.length > 0) report.status = "partial";
  else if (
    report.conflicts.length > 0 ||
    report.projectConflict !== undefined
  ) {
    report.status = "conflict";
  } else if (
    report.held.length > 0 ||
    report.membershipConflicts.length > 0 ||
    report.pendingAfter > 0
  ) {
    report.status = "partial";
  } else report.status = "completed";
  return report;
}
