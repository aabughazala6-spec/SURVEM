/**
 * Export store slice — SURVEM-PS-07 P-04 (§6.4, §7).
 *
 * Transient export state for the ACTIVE dataset only (the
 * parameters form, the last preview, the export-records list,
 * the selectable source runs). It is NOT persisted —
 * `partialize` in lib/store.ts persists only the two active ids,
 * so a reload starts with no export state (§6.4: the running
 * parameters are transient and clear on reload; only the export
 * records themselves are stored, in `exports`). Switching
 * datasets clears the export state (AC-03).
 *
 * Every data call goes through the P-03 data layer
 * (`previewExport` / `generateExport` / `listExportRecords`,
 * plus the traverse/QA run reads for the source-run selector);
 * the slice never calls Dexie directly. Failures set
 * `exportError` and leave the panel out of its "working" state
 * (PS-01 P-07 lesson). The slice enforces no roles itself
 * (P-05's job): it passes the acting user explicitly, loads the
 * role for display gating only (`canGenerateExport`, on the
 * reused `createPoint` row until P-05 names `exportDataset`),
 * and surfaces data-layer errors inline. Export never bumps the
 * dataset version (D-73), so no dataset reload follows a
 * generation — only the records list gains a record.
 *
 * Preview is mandatory before generation (D-77): any parameter
 * edit clears the preview, and `generateExportAction` refuses
 * without one, so what generates is always what was previewed
 * (the data layer additionally refuses if the dataset version
 * moved since its snapshot). Generation returns the exact
 * recorded bytes to the panel for the browser download; the
 * record is already written by then (D-77) — a cancelled
 * download leaves the record as proof of generation (§4.2).
 *
 * Every async action captures its (project, dataset) context
 * and re-checks it after each await (PS-06 P-07 m6): switching
 * project/dataset clears the export state, and a slow action
 * from the previous context must not repopulate the new context
 * with the old dataset's preview, records or error — nor hand
 * its bytes to a download in the new context. The data layer
 * already prevents cross-dataset writes; this is the
 * display/isolation half of the same rule.
 */

import type { StoreApi } from "zustand";
import type { SurvemDb } from "./db";
import { buildExportParameters } from "./export-request";
import {
  generateExport,
  listExportRecords,
  previewExport,
} from "./export-runs";
import {
  EXPORT_RECORDS_PAGE_SIZE,
  initialExportData,
  type ExportState,
  type ExportStateData,
} from "./export-state";
import { getMembershipRole } from "./memberships";
import { listQaRuns } from "./qa-runs";
import type { SurvemState } from "./store";
import { listTraverseRuns } from "./traverse-apply";

export {
  canGenerateExport,
  initialExportData,
  type ExportState,
} from "./export-state";

export function createExportState(
  dbInstance: SurvemDb,
  set: StoreApi<SurvemState>["setState"],
  get: StoreApi<SurvemState>["getState"],
): ExportState {
  function activeContext(): {
    projectId: string;
    datasetId: string;
  } | null {
    const { activeProjectId, activeDatasetId } = get();
    if (activeProjectId === null || activeDatasetId === null) {
      return null;
    }
    return { projectId: activeProjectId, datasetId: activeDatasetId };
  }

  /** True while the captured context is still the active one (m6). */
  function isCurrent(context: {
    projectId: string;
    datasetId: string;
  }): boolean {
    const current = activeContext();
    return (
      current !== null &&
      current.projectId === context.projectId &&
      current.datasetId === context.datasetId
    );
  }

  /**
   * Clear the export flow while KEEPING the loaded role: the role
   * belongs to the (project, actor) context, not to one export —
   * same reason as the QA slice's `resetQaState`.
   */
  function resetExportState(
    overrides: Partial<ExportStateData> = {},
  ): void {
    const { exportRole, exportRoleLoaded } = get();
    set({
      ...initialExportData(),
      exportRole,
      exportRoleLoaded,
      ...overrides,
    });
  }

  /** The parameters changed: the shown preview no longer matches. */
  function stalePreviewPatch(): Partial<ExportStateData> {
    return { exportPreview: null, exportLastRecord: null, exportError: null };
  }

  return {
    ...initialExportData(),

    setExportFormat: (format) => {
      set({
        exportInputs: { ...get().exportInputs, format },
        ...stalePreviewPatch(),
      });
    },

    setExportKind: (kind) => {
      // A source run of the old kind means nothing to the new
      // one; the choice resets to "every run" (D-66).
      set({
        exportInputs: { ...get().exportInputs, kind, runId: "" },
        ...stalePreviewPatch(),
      });
    },

    setExportIncludeArchived: (includeArchived) => {
      set({
        exportInputs: { ...get().exportInputs, includeArchived },
        ...stalePreviewPatch(),
      });
    },

    setExportRunId: (runId) => {
      set({
        exportInputs: { ...get().exportInputs, runId },
        ...stalePreviewPatch(),
      });
    },

    setExportIncludeLabels: (includeLabels) => {
      set({
        exportInputs: { ...get().exportInputs, includeLabels },
        ...stalePreviewPatch(),
      });
    },

    setExportLabelHeight: (labelHeightM) => {
      set({
        exportInputs: { ...get().exportInputs, labelHeightM },
        ...stalePreviewPatch(),
      });
    },

    loadExportRole: async () => {
      const { activeProjectId, actingUserId } = get();
      if (activeProjectId === null) {
        set({ exportRole: null, exportRoleLoaded: true });
        return;
      }
      const role = await getMembershipRole(
        activeProjectId,
        actingUserId,
        dbInstance,
      );
      // A project/actor switch mid-load must not install the
      // previous project's role (m6).
      if (
        get().activeProjectId !== activeProjectId ||
        get().actingUserId !== actingUserId
      ) {
        return;
      }
      set({ exportRole: role, exportRoleLoaded: true });
    },

    loadExportRecords: async () => {
      const context = activeContext();
      if (context === null) {
        set({
          exportRecords: [],
          exportRecordsLoaded: true,
          exportRecordsHasMore: false,
        });
        return;
      }
      const result = await listExportRecords(
        context.projectId,
        context.datasetId,
        { limit: EXPORT_RECORDS_PAGE_SIZE, offset: 0 },
        dbInstance,
        get().actingUserId,
      );
      if (!isCurrent(context)) return; // stale context (m6)
      if (!result.ok) {
        set({
          exportRecords: [],
          exportRecordsLoaded: true,
          exportRecordsHasMore: false,
          exportError: result.errors.join("; "),
        });
        return;
      }
      set({
        exportRecords: result.value,
        exportRecordsLoaded: true,
        exportRecordsHasMore:
          result.value.length === EXPORT_RECORDS_PAGE_SIZE,
      });
    },

    loadMoreExportRecords: async () => {
      const context = activeContext();
      if (context === null || !get().exportRecordsHasMore) return;
      const result = await listExportRecords(
        context.projectId,
        context.datasetId,
        {
          limit: EXPORT_RECORDS_PAGE_SIZE,
          offset: get().exportRecords.length,
        },
        dbInstance,
        get().actingUserId,
      );
      if (!isCurrent(context)) return; // stale context (m6)
      if (!result.ok) {
        set({ exportError: result.errors.join("; ") });
        return;
      }
      set({
        exportRecords: [...get().exportRecords, ...result.value],
        exportRecordsHasMore:
          result.value.length === EXPORT_RECORDS_PAGE_SIZE,
      });
    },

    loadExportSourceRuns: async () => {
      const context = activeContext();
      if (context === null) {
        set({
          exportTraverseRuns: [],
          exportQaRuns: [],
          exportSourceRunsLoaded: true,
        });
        return;
      }
      const actor = get().actingUserId;
      const [traverse, qa] = await Promise.all([
        listTraverseRuns(
          context.projectId,
          context.datasetId,
          { limit: EXPORT_RECORDS_PAGE_SIZE, offset: 0 },
          dbInstance,
          actor,
        ),
        listQaRuns(
          context.projectId,
          context.datasetId,
          { limit: EXPORT_RECORDS_PAGE_SIZE, offset: 0 },
          dbInstance,
          actor,
        ),
      ]);
      if (!isCurrent(context)) return; // stale context (m6)
      // A failed run read (e.g. membership lost) leaves the
      // selector at "every run" and surfaces the error; the
      // preview/generate gates remain the authority.
      const errors = [
        ...(traverse.ok ? [] : traverse.errors),
        ...(qa.ok ? [] : qa.errors),
      ];
      set({
        exportTraverseRuns: traverse.ok
          ? traverse.value.map((run) => ({ id: run.id, name: run.name }))
          : [],
        exportQaRuns: qa.ok
          ? qa.value.map((run) => ({ id: run.id, name: run.name }))
          : [],
        exportSourceRunsLoaded: true,
        ...(errors.length > 0
          ? { exportError: errors.join("; ") }
          : {}),
      });
    },

    previewExportAction: async () => {
      const context = activeContext();
      if (context === null) {
        set({
          exportError:
            "no active dataset — select a dataset before previewing an export",
        });
        return;
      }
      const parameters = buildExportParameters(get().exportInputs);
      if (!parameters.ok) {
        set({ exportError: parameters.errors.join("; ") });
        return;
      }
      set({ exportWorking: true, exportError: null });
      const result = await previewExport(
        context.projectId,
        context.datasetId,
        parameters.value,
        dbInstance,
        get().actingUserId,
      );
      if (!isCurrent(context)) return; // stale context (m6)
      if (!result.ok) {
        // Named data-layer error (role gate / AC-07), surfaced
        // verbatim — no internal details to leak. Eligibility
        // problems are not errors here: they arrive inside the
        // assessment and the preview displays them (D-68/D-77).
        set({ exportWorking: false, exportError: result.errors.join("; ") });
        return;
      }
      set({
        exportPreview: result.value,
        exportWorking: false,
        exportError: null,
        exportLastRecord: null,
      });
    },

    generateExportAction: async () => {
      const context = activeContext();
      if (context === null) {
        set({
          exportError:
            "no active dataset — select a dataset before generating an export",
        });
        return null;
      }
      // Preview is mandatory (D-77): parameter edits clear the
      // preview, so a present preview always matches the form.
      if (get().exportPreview === null) {
        set({
          exportError: "preview the export before generating it",
        });
        return null;
      }
      const parameters = buildExportParameters(get().exportInputs);
      if (!parameters.ok) {
        set({ exportError: parameters.errors.join("; ") });
        return null;
      }
      set({ exportWorking: true, exportError: null });
      const result = await generateExport(
        context.projectId,
        context.datasetId,
        parameters.value,
        dbInstance,
        get().actingUserId,
      );
      if (!isCurrent(context)) return null; // stale context (m6)
      if (!result.ok) {
        // Named refusal (ineligible, unrepresentable, version
        // moved, role gate): no record, no download (D-77).
        set({ exportWorking: false, exportError: result.errors.join("; ") });
        return null;
      }
      set({
        exportLastRecord: result.value.record,
        exportWorking: false,
        exportError: null,
      });
      // No version bump to reflect (D-73) — only the records
      // list gained a record.
      await get().loadExportRecords();
      return result.value;
    },

    clearExport: () => {
      resetExportState();
    },
  };
}
