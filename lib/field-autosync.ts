/**
 * Optional auto-sync — SURVEM-PS-18 D-231/D-249, review M12.
 *
 * Per-device preference (localStorage), keyed per
 * user+project. First run is explicit opt-in for EVERY role
 * including Field: no stored choice = OFF, and enabling the
 * toggle is the consent act (declared deviation from D-108
 * preview-confirm). When on, the field screen syncs the
 * selected project on open and on reconnect (`online`
 * event) — no Realtime, no polling, no push notifications.
 * Manual sync always remains. Each pass still computes the
 * preview first and surfaces its summary; execution is the
 * ordinary `sync` mode only (never force), conflicts hold
 * by name exactly as manual sync.
 */
import { db, type SurvemDb } from "./db";
import { LOCAL_USER_ID } from "./local-user";
import { getSupabaseClient, isSupabaseConfigured } from "./supabase";
import {
  createSupabaseSyncClient,
  getSyncCloudClientOverride,
} from "./sync-client";
import { executeSyncProject, previewSyncProject } from "./sync-engine";
import type { ProjectRole } from "./types";

/** Legacy unkeyed preference (pre-M12); read-only fallback
 *  is deliberately NOT honoured: a stored legacy "on" was
 *  not a per-user+project consent, so first run under the
 *  keyed scheme asks again. */
export const AUTO_SYNC_STORAGE_KEY = "survem.autoSync";

export function autoSyncStorageKey(
  userId: string,
  projectId: string,
): string {
  return `${AUTO_SYNC_STORAGE_KEY}.${userId}.${projectId}`;
}

export function autoSyncPreference(
  role: ProjectRole | null,
  userId?: string,
  projectId?: string,
  storage: Pick<Storage, "getItem"> | undefined =
    typeof localStorage === "undefined" ? undefined : localStorage,
): boolean {
  void role; // M12: no role-based default; opt-in for all.
  if (userId === undefined || projectId === undefined || projectId === "") {
    return false;
  }
  return storage?.getItem(autoSyncStorageKey(userId, projectId)) === "on";
}

export function setAutoSyncPreference(
  enabled: boolean,
  userId?: string,
  projectId?: string,
  storage: Pick<Storage, "setItem"> | undefined =
    typeof localStorage === "undefined" ? undefined : localStorage,
): void {
  if (userId === undefined || projectId === undefined || projectId === "") {
    return;
  }
  storage?.setItem(
    autoSyncStorageKey(userId, projectId),
    enabled ? "on" : "off",
  );
}

let running = false;

/** Structured preview facts; the UI localizes them. */
export interface AutoSyncPreviewSummary {
  pending: number;
  conflicts: number;
  cloudExists: boolean;
}

export interface AutoSyncOutcome {
  ok: boolean;
  errors: string[];
  /** Preview summary surfaced before execution (M12). */
  previewSummary?: AutoSyncPreviewSummary;
}

/** One auto-sync pass; concurrent calls collapse to one. */
export async function runAutoSync(
  projectId: string,
  actorId: string,
  dbInstance: SurvemDb = db,
): Promise<AutoSyncOutcome> {
  if (running) return { ok: true, errors: [] };
  if (actorId === LOCAL_USER_ID) {
    return { ok: false, errors: ["auto-sync: signed out"] };
  }
  const override = getSyncCloudClientOverride();
  const client =
    override ??
    (isSupabaseConfigured()
      ? createSupabaseSyncClient(getSupabaseClient())
      : null);
  if (client === null) {
    return { ok: false, errors: ["auto-sync: cloud not configured"] };
  }
  running = true;
  try {
    const preview = await previewSyncProject(
      dbInstance,
      client,
      projectId,
      actorId,
    );
    if (!preview.ok) return { ok: false, errors: preview.errors };
    const pending = preview.value.pending.totalRecords;
    const conflicts = preview.value.plan.assessments.filter(
      (assessment) => assessment.decision === "conflict",
    ).length;
    const previewSummary: AutoSyncPreviewSummary = {
      pending,
      conflicts,
      cloudExists: preview.value.cloudExists,
    };
    const result = await executeSyncProject(
      dbInstance,
      client,
      projectId,
      actorId,
      "sync",
    );
    return result.ok
      ? { ok: true, errors: [], previewSummary }
      : { ok: false, errors: result.errors, previewSummary };
  } finally {
    running = false;
  }
}
