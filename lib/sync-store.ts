/**
 * Sync store slice — SURVEM-PS-10 P-06 (§6.4, FR-01/FR-09).
 *
 * Every action captures its (project, actor) context and
 * re-checks it after each await (PS-06 m6): switching project
 * or signing out mid-sync must not paint the old project's
 * report, plan or error into the new context. The sync itself
 * still completes in the data layer — only the display is
 * context-bound.
 *
 * Availability is declared, never implied (D-118): unconfigured
 * environment and signed-out are named states with local work
 * continuing and the outbox accumulating; the panel shows the
 * pending counters in every state. The cloud client is built
 * from the environment only (anon key), or taken from the
 * test override seam (lib/sync-client.ts).
 */

import type { StoreApi } from "zustand";
import type { SurvemDb } from "./db";
import { LOCAL_USER_ID } from "./local-user";
import type { SurvemState } from "./store";
import { getSupabaseClient, isSupabaseConfigured } from "./supabase";
import {
  adoptProject,
  declineAdoption,
  listAdoptableProjects,
} from "./sync-adoption";
import {
  createSupabaseSyncClient,
  getSyncCloudClientOverride,
  type SyncCloudClient,
} from "./sync-client";
import { executeSyncProject, previewSyncProject } from "./sync-engine";
import {
  getSyncStatus,
  listAuditLog,
  listCloudProjects,
  pullCloudProject,
} from "./sync-queries";
import { forcePushDataset, resolveConflictPull } from "./sync-resolve";
import {
  initialSyncData,
  type SyncAvailability,
  type SyncState,
} from "./sync-state";

export { initialSyncData, type SyncState } from "./sync-state";

function resolveClient(): SyncCloudClient | null {
  const override = getSyncCloudClientOverride();
  if (override !== null) return override;
  if (!isSupabaseConfigured()) return null;
  return createSupabaseSyncClient(getSupabaseClient());
}

export function createSyncState(
  dbInstance: SurvemDb,
  set: StoreApi<SurvemState>["setState"],
  get: StoreApi<SurvemState>["getState"],
): SyncState {
  let abortController: AbortController | null = null;
  // M7: a run token + last context key. Switching project or
  // actor invalidates the in-flight run's right to paint state
  // AND clears busy, so the new context is never stuck behind
  // the old context's spinner.
  let runToken = 0;
  let lastContextKey = "";

  function availability(actorId: string): SyncAvailability {
    if (getSyncCloudClientOverride() === null && !isSupabaseConfigured()) {
      return "unconfigured";
    }
    if (actorId === LOCAL_USER_ID) return "signed-out";
    return "ready";
  }

  function context(): { projectId: string; actorId: string } | null {
    const { activeProjectId, actingUserId } = get();
    if (activeProjectId === null) return null;
    return { projectId: activeProjectId, actorId: actingUserId };
  }

  function isCurrent(ctx: { projectId: string; actorId: string }): boolean {
    const current = context();
    return (
      current !== null &&
      current.projectId === ctx.projectId &&
      current.actorId === ctx.actorId
    );
  }

  async function refreshStatus(ctx: {
    projectId: string;
    actorId: string;
  }): Promise<void> {
    const status = await getSyncStatus(
      dbInstance,
      ctx.projectId,
      ctx.actorId,
    );
    if (!isCurrent(ctx)) return;
    set({
      syncAvailability: availability(ctx.actorId),
      syncStatus: status.ok ? status.value : null,
      ...(status.ok ? {} : { syncError: status.errors.join("; ") }),
    });
  }

  return {
    ...initialSyncData(),

    loadSyncStatus: async () => {
      const ctx = context();
      const key =
        ctx === null ? "" : `${ctx.projectId}:${ctx.actorId}`;
      if (key !== lastContextKey) {
        lastContextKey = key;
        runToken += 1;
        abortController = null;
        set({
          ...initialSyncData(),
          syncAvailability: availability(get().actingUserId),
        });
      }
      if (ctx === null) return;
      await refreshStatus(ctx);
    },

    previewSync: async () => {
      const ctx = context();
      if (ctx === null) return;
      const client = resolveClient();
      if (client === null || ctx.actorId === LOCAL_USER_ID) {
        set({ syncAvailability: availability(ctx.actorId) });
        return;
      }
      const token = ++runToken;
      set({ syncBusy: true, syncError: null });
      const result = await previewSyncProject(
        dbInstance,
        client,
        ctx.projectId,
        ctx.actorId,
      );
      if (token !== runToken) return;
      if (!isCurrent(ctx)) {
        set({ syncBusy: false });
        return;
      }
      set({
        syncBusy: false,
        syncPreview: result.ok ? result.value : null,
        syncError: result.ok ? null : result.errors.join("; "),
      });
    },

    runSync: async (mode) => {
      const ctx = context();
      if (ctx === null || get().syncBusy) return;
      // D-108/M7: execution requires a previewed plan the user
      // confirmed — no preview, no sync.
      if (get().syncPreview === null) {
        set({
          syncError:
            "Preview the sync plan first, then confirm it — sync never runs unpreviewed (D-108)",
        });
        return;
      }
      const client = resolveClient();
      if (client === null || ctx.actorId === LOCAL_USER_ID) {
        set({ syncAvailability: availability(ctx.actorId) });
        return;
      }
      const token = ++runToken;
      abortController = new AbortController();
      set({
        syncBusy: true,
        syncError: null,
        syncReport: null,
        syncProgress: null,
      });
      const result = await executeSyncProject(
        dbInstance,
        client,
        ctx.projectId,
        ctx.actorId,
        mode,
        {
          signal: abortController.signal,
          onProgress: (progress) => {
            if (isCurrent(ctx)) set({ syncProgress: progress });
          },
        },
      );
      abortController = null;
      if (token !== runToken) return;
      if (!isCurrent(ctx)) {
        set({ syncBusy: false, syncProgress: null });
        return;
      }
      set({
        syncBusy: false,
        syncProgress: null,
        syncPreview: null,
        syncReport: result.ok ? result.value : null,
        syncError: result.ok ? null : result.errors.join("; "),
      });
      await refreshStatus(ctx);
      await get().loadAuditLog();
      await get().loadProjects();
      if (isCurrent(ctx)) await get().refreshDatasets();
    },

    cancelSync: () => {
      abortController?.abort();
    },

    forcePushSyncDataset: async (datasetId) => {
      const ctx = context();
      if (ctx === null || get().syncBusy) return;
      const client = resolveClient();
      if (client === null) return;
      const token = ++runToken;
      set({ syncBusy: true, syncError: null });
      const result = await forcePushDataset(
        dbInstance,
        client,
        ctx.projectId,
        datasetId,
        ctx.actorId,
      );
      if (token !== runToken) return;
      if (!isCurrent(ctx)) {
        set({ syncBusy: false });
        return;
      }
      set({
        syncBusy: false,
        syncPreview: null,
        syncReport: result.ok ? result.value : null,
        syncError: result.ok ? null : result.errors.join("; "),
      });
      await refreshStatus(ctx);
    },

    resolveSyncConflictPull: async (datasetId) => {
      const ctx = context();
      if (ctx === null || get().syncBusy) return;
      const client = resolveClient();
      if (client === null) return;
      const token = ++runToken;
      set({ syncBusy: true, syncError: null });
      const result = await resolveConflictPull(
        dbInstance,
        client,
        ctx.projectId,
        datasetId,
        ctx.actorId,
      );
      if (token !== runToken) return;
      if (!isCurrent(ctx)) {
        set({ syncBusy: false });
        return;
      }
      set({
        syncBusy: false,
        syncPreview: null,
        syncReport: result.ok ? result.value : null,
        syncError: result.ok ? null : result.errors.join("; "),
      });
      await refreshStatus(ctx);
      await get().refreshDatasets();
    },

    loadAuditLog: async (offset = 0) => {
      const ctx = context();
      if (ctx === null) return;
      const result = await listAuditLog(
        dbInstance,
        ctx.projectId,
        ctx.actorId,
        20,
        offset,
      );
      if (!isCurrent(ctx)) return;
      set({
        auditPage: result.ok ? result.value : null,
        auditError: result.ok ? null : result.errors.join("; "),
        auditOffset: offset,
      });
    },

    loadAdoption: async () => {
      const actorId = get().actingUserId;
      set({ syncAvailability: availability(actorId) });
      const client = resolveClient();
      if (client === null || actorId === LOCAL_USER_ID) {
        set({ adoptableProjects: [], cloudProjects: [] });
        return;
      }
      const [adoptable, cloud] = await Promise.all([
        listAdoptableProjects(dbInstance, actorId),
        listCloudProjects(client, actorId),
      ]);
      if (get().actingUserId !== actorId) return;
      set({
        adoptableProjects: adoptable.ok ? adoptable.value : [],
        cloudProjects: cloud.ok ? cloud.value : [],
        adoptionError: adoptable.ok
          ? cloud.ok
            ? null
            : cloud.errors.join("; ")
          : adoptable.errors.join("; "),
      });
    },

    adoptSyncProject: async (projectId) => {
      const actorId = get().actingUserId;
      const client = resolveClient();
      if (client === null || actorId === LOCAL_USER_ID || get().syncBusy) {
        return;
      }
      const token = ++runToken;
      set({ syncBusy: true, adoptionError: null });
      const result = await adoptProject(
        dbInstance,
        client,
        projectId,
        actorId,
        true,
      );
      if (token !== runToken) return;
      if (get().actingUserId !== actorId) {
        set({ syncBusy: false });
        return;
      }
      set({
        syncBusy: false,
        syncReport: result.ok ? result.value.sync : null,
        adoptionError: result.ok ? null : result.errors.join("; "),
      });
      await get().loadAdoption();
      await get().loadProjects();
    },

    declineSyncAdoption: async (projectId) => {
      const actorId = get().actingUserId;
      const result = await declineAdoption(dbInstance, projectId, actorId);
      if (get().actingUserId !== actorId) return;
      set({
        adoptionError: result.ok ? null : result.errors.join("; "),
      });
      await get().loadAdoption();
    },

    pullSyncCloudProject: async (projectId) => {
      const actorId = get().actingUserId;
      const client = resolveClient();
      if (client === null || actorId === LOCAL_USER_ID || get().syncBusy) {
        return;
      }
      const token = ++runToken;
      set({ syncBusy: true, adoptionError: null });
      const result = await pullCloudProject(
        dbInstance,
        client,
        projectId,
        actorId,
      );
      if (token !== runToken) return;
      if (get().actingUserId !== actorId) {
        set({ syncBusy: false });
        return;
      }
      set({
        syncBusy: false,
        syncReport: result.ok ? result.value : null,
        adoptionError: result.ok ? null : result.errors.join("; "),
      });
      await get().loadProjects();
      await get().loadAdoption();
    },
  };
}
