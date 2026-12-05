/**
 * Import reports & role slice — SURVEM-PS-03 P-05 (§6.4, §6.5).
 *
 * Split out of lib/import-store.ts (Baseline rule: split a module
 * before it crosses 500 lines): the read side of the wizard — the
 * past import sessions of the active dataset, opening one report,
 * cancelling a preview session from the list, and loading the acting
 * user's role for the import entry point. The wizard flow itself
 * (file → mapping → preview → commit) lives in lib/import-store.ts;
 * both slices are merged into the store in lib/store.ts, like the
 * points slice.
 *
 * Reads are unaffected by the archived freeze (AC-06): a report
 * stays readable after the dataset or project is archived. Cancel
 * is cleanup, not a data change — it needs the import role but no
 * freeze check, so a preview can still be cancelled after the
 * dataset is archived. Every call goes through the P-04 data layer;
 * this slice never calls Dexie directly.
 */

import type { StoreApi } from "zustand";
import type { SurvemDb } from "./db";
import {
  cancelImport,
  getImport,
  listImports,
} from "./import-reports";
import {
  noActiveDatasetError,
  resolveImportContext,
} from "./import-store";
import { getMembershipRole } from "./memberships";
import type { SurvemState } from "./store";

/** The read-side import actions (merged into the store slice). */
export interface ImportReportsStateActions {
  /** Load the active dataset's past import sessions. */
  loadImportReports: () => Promise<void>;
  /** Open one past report for reading. */
  openImportReport: (sessionId: string) => Promise<void>;
  /** Close an opened past report (back to the reports list). */
  closeImportReport: () => void;
  /** Cancel one preview session from the reports list. */
  cancelImportSession: (sessionId: string) => Promise<void>;
  /** Load the acting user's role in the active project. */
  loadImportRole: () => Promise<void>;
}

/**
 * Build the reports slice bound to one Dexie instance. `set`/`get`
 * are the full SURVEM store's — the actions read the active
 * project/dataset and the acting user from them.
 */
export function createImportReportsState(
  dbInstance: SurvemDb,
  set: StoreApi<SurvemState>["setState"],
  get: StoreApi<SurvemState>["getState"],
): ImportReportsStateActions {
  return {
    loadImportReports: async () => {
      const context = resolveImportContext(get);
      if (context === null) return;
      const result = await listImports(
        context.projectId,
        context.datasetId,
        {},
        dbInstance,
        get().actingUserId,
      );
      if (!result.ok) {
        set({ importError: result.errors.join("; ") });
        return;
      }
      set({ importReports: result.value });
    },

    openImportReport: async (sessionId) => {
      const context = resolveImportContext(get);
      if (context === null) {
        set({ importError: noActiveDatasetError() });
        return;
      }
      const result = await getImport(
        context.projectId,
        context.datasetId,
        sessionId,
        dbInstance,
        get().actingUserId,
      );
      if (!result.ok) {
        set({ importError: result.errors.join("; ") });
        return;
      }
      set({
        importReportSession: result.value,
        importStep: "report",
        importError: null,
      });
    },

    closeImportReport: () => {
      set({ importReportSession: null, importStep: "idle" });
    },

    cancelImportSession: async (sessionId) => {
      const context = resolveImportContext(get);
      if (context === null) {
        set({ importError: noActiveDatasetError() });
        return;
      }
      const result = await cancelImport(
        context.projectId,
        context.datasetId,
        sessionId,
        dbInstance,
        get().actingUserId,
      );
      if (!result.ok) {
        set({ importError: result.errors.join("; ") });
        return;
      }
      await get().loadImportReports();
    },

    loadImportRole: async () => {
      const { activeProjectId, actingUserId } = get();
      if (activeProjectId === null) {
        set({ importRole: null, importRoleLoaded: true });
        return;
      }
      const role = await getMembershipRole(
        activeProjectId,
        actingUserId,
        dbInstance,
      );
      set({ importRole: role, importRoleLoaded: true });
    },
  };
}
