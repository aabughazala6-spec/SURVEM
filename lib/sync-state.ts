/**
 * Sync store state shapes — SURVEM-PS-10 P-06 (§6.4).
 *
 * Transient panel state for the active project: availability
 * (unconfigured / signed-out / ready, D-118), pending counters,
 * the previewed plan, the last run's report, audit page, and
 * the adoption / cloud-project lists. Nothing here persists —
 * the outbox and sync state in Dexie are the durable truth, and
 * this slice only mirrors them for display.
 */

import type { AdoptableProject } from "./sync-adoption";
import type { SyncPreview } from "./sync-engine";
import type { PendingSummary } from "./sync-planner";
import type {
  AuditLogPage,
  CloudProjectSummary,
  SyncStatusSummary,
} from "./sync-queries";
import type { SyncProgress, SyncReport } from "./sync-report";

export type SyncAvailability = "unconfigured" | "signed-out" | "ready";

export interface SyncStateData {
  syncAvailability: SyncAvailability;
  syncStatus: SyncStatusSummary | null;
  syncPreview: SyncPreview | null;
  syncReport: SyncReport | null;
  syncProgress: SyncProgress | null;
  syncBusy: boolean;
  syncError: string | null;
  auditPage: AuditLogPage | null;
  auditError: string | null;
  auditOffset: number;
  adoptableProjects: AdoptableProject[];
  cloudProjects: CloudProjectSummary[];
  adoptionError: string | null;
}

export function initialSyncData(): SyncStateData {
  return {
    syncAvailability: "unconfigured",
    syncStatus: null,
    syncPreview: null,
    syncReport: null,
    syncProgress: null,
    syncBusy: false,
    syncError: null,
    auditPage: null,
    auditError: null,
    auditOffset: 0,
    adoptableProjects: [],
    cloudProjects: [],
    adoptionError: null,
  };
}

/** Pending counters as a compact declared string (FR-01). */
export function pendingLabel(pending: PendingSummary | undefined): string {
  if (pending === undefined) return "pending: unknown";
  if (pending.totalRecords === 0) return "pending: 0 records";
  const parts = Object.entries(pending.recordsByEntity)
    .filter(([, count]) => count > 0)
    .map(([entity, count]) => `${entity} ${count}`);
  return `pending: ${pending.totalRecords} record(s) (${parts.join(", ")})`;
}

export interface SyncState extends SyncStateData {
  loadSyncStatus: () => Promise<void>;
  previewSync: () => Promise<void>;
  runSync: (mode: "sync" | "pull-only") => Promise<void>;
  cancelSync: () => void;
  forcePushSyncDataset: (datasetId: string) => Promise<void>;
  resolveSyncConflictPull: (datasetId: string) => Promise<void>;
  loadAuditLog: (offset?: number) => Promise<void>;
  loadAdoption: () => Promise<void>;
  adoptSyncProject: (projectId: string) => Promise<void>;
  declineSyncAdoption: (projectId: string) => Promise<void>;
  pullSyncCloudProject: (projectId: string) => Promise<void>;
}
