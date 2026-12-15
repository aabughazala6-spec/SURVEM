/**
 * Optional auto-sync — SURVEM-PS-18 D-231/D-249.
 *
 * Per-device preference (localStorage), default ON for Field
 * members and OFF for office roles until chosen. When on,
 * the field screen syncs the selected project on open and on
 * reconnect (`online` event) — no Realtime, no polling, no
 * push notifications. Manual sync always remains.
 *
 * Declared deviation from D-108 preview-confirm: enabling
 * the toggle IS the standing consent; auto-sync still runs
 * the same preview computation first and executes only the
 * ordinary `sync` mode (never force), so conflicts hold by
 * name exactly as manual sync.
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

export const AUTO_SYNC_STORAGE_KEY = "survem.autoSync";

export function autoSyncPreference(
  role: ProjectRole | null,
  storage: Pick<Storage, "getItem"> | undefined =
    typeof localStorage === "undefined" ? undefined : localStorage,
): boolean {
  const stored = storage?.getItem(AUTO_SYNC_STORAGE_KEY);
  if (stored === "on") return true;
  if (stored === "off") return false;
  return role === "field";
}

export function setAutoSyncPreference(
  enabled: boolean,
  storage: Pick<Storage, "setItem"> | undefined =
    typeof localStorage === "undefined" ? undefined : localStorage,
): void {
  storage?.setItem(AUTO_SYNC_STORAGE_KEY, enabled ? "on" : "off");
}

let running = false;

/** One auto-sync pass; concurrent calls collapse to one. */
export async function runAutoSync(
  projectId: string,
  actorId: string,
  dbInstance: SurvemDb = db,
): Promise<{ ok: boolean; errors: string[] }> {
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
    const result = await executeSyncProject(
      dbInstance,
      client,
      projectId,
      actorId,
      "sync",
    );
    return result.ok
      ? { ok: true, errors: [] }
      : { ok: false, errors: result.errors };
  } finally {
    running = false;
  }
}
