/**
 * Export store slice — SURVEM-PS-07 P-04 (§6.4, §7), P-07 fixes.
 *
 * Transient export state for the ACTIVE dataset only (form,
 * preview, records list, source runs); not persisted, cleared on
 * dataset/project switch (AC-03) including the loaded role
 * (P-07 m4). Every data call goes through the P-03 data layer;
 * the slice never calls Dexie directly and enforces no roles
 * itself (display gating only, data layer is the guard).
 *
 * Preview is mandatory and BINDING (D-77, P-07 M1): parameter
 * edits clear the preview, generation passes the preview's
 * binding to the data layer, and any data drift since preview
 * refuses by name with no record — what downloads is exactly
 * what was previewed. In-flight guards stop double invocation
 * writing two records or appending a page twice (P-07 m5), and
 * every async action re-checks its (project, dataset) context
 * after each await (PS-06 P-07 m6), including after the records
 * reload that follows generation. Export never bumps the
 * dataset version (D-73).
 */

import type { StoreApi } from "zustand";
import type { SurvemDb } from "./db";
import { buildExportParameters } from "./export-request";
import {
  EXPORT_PREVIEW_STALE_MESSAGE,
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
import type { ValidationResult } from "./validation";

export {
  canGenerateExport,
  initialExportData,
  type ExportState,
} from "./export-state";

type Context = { projectId: string; datasetId: string };

export function createExportState(
  dbInstance: SurvemDb,
  set: StoreApi<SurvemState>["setState"],
  get: StoreApi<SurvemState>["getState"],
): ExportState {
  function activeContext(): Context | null {
    const { activeProjectId, activeDatasetId } = get();
    if (activeProjectId === null || activeDatasetId === null) return null;
    return { projectId: activeProjectId, datasetId: activeDatasetId };
  }

  /** True while the captured context is still the active one (m6). */
  function isCurrent(context: Context): boolean {
    const current = activeContext();
    return (
      current !== null &&
      current.projectId === context.projectId &&
      current.datasetId === context.datasetId
    );
  }

  /**
   * Clear the export flow on a context switch — INCLUDING the
   * loaded role (P-07 m4): keeping it rendered the generate form
   * briefly in a project where the user is Field, until the role
   * reload landed. The panel reloads the role for the new
   * context and shows its loading state meanwhile.
   */
  function resetExportState(overrides: Partial<ExportStateData> = {}): void {
    set({ ...initialExportData(), ...overrides });
  }

  // In-flight guards (P-07 m5): double invocation in the SAME
  // context is a no-op (no two records, no page twice); keyed by
  // context so a switch never blocks the new context.
  const inFlight = new Map<string, string>();
  function claim(action: string, context: Context): boolean {
    const key = `${context.projectId}:${context.datasetId}`;
    if (inFlight.get(action) === key) return false;
    inFlight.set(action, key);
    return true;
  }
  function release(action: string, context: Context): void {
    const key = `${context.projectId}:${context.datasetId}`;
    if (inFlight.get(action) === key) inFlight.delete(action);
  }

  /** The parameters changed: the shown preview no longer matches. */
  function stalePreviewPatch(): Partial<ExportStateData> {
    return { exportPreview: null, exportLastRecord: null, exportError: null };
  }

  /** Patch form inputs and clear the now-stale preview (D-77). */
  function patchInputs(
    patch: Partial<ExportStateData["exportInputs"]>,
  ): void {
    set({
      exportInputs: { ...get().exportInputs, ...patch },
      ...stalePreviewPatch(),
    });
  }

  return {
    ...initialExportData(),

    setExportFormat: (format) =>
      // DXF hides the target-CRS selector: clear the choice
      // with the switch so it cannot become a hidden trap
      // refusing every later preview (PS-09 P-08 m2).
      patchInputs(
        format === "dxf" ? { format, targetCrs: "" } : { format },
      ),
    setExportKind: (kind) =>
      // A source run of the old kind means nothing to the new
      // one; the choice resets to "every run" (D-66). A
      // non-points kind likewise hides the target selector,
      // so the target clears with the switch (m2).
      patchInputs(
        kind === "points"
          ? { kind, runId: "" }
          : { kind, runId: "", targetCrs: "" },
      ),
    setExportIncludeArchived: (includeArchived) =>
      patchInputs({ includeArchived }),
    setExportRunId: (runId) => patchInputs({ runId }),
    setExportIncludeLabels: (includeLabels) =>
      patchInputs({ includeLabels }),
    setExportLabelHeight: (labelHeightM) => patchInputs({ labelHeightM }),
    setExportTargetCrs: (targetCrs) => patchInputs({ targetCrs }),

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
      // A switch mid-load must not install the old role (m6).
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
          exportRecordsError: null,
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
        // Records failure is its own state (P-07 m4), so the list
        // never claims "no records yet" when it could not load.
        set({
          exportRecords: [],
          exportRecordsLoaded: true,
          exportRecordsHasMore: false,
          exportRecordsError: result.errors.join("; "),
        });
        return;
      }
      set({
        exportRecords: result.value,
        exportRecordsLoaded: true,
        exportRecordsError: null,
        exportRecordsHasMore:
          result.value.length === EXPORT_RECORDS_PAGE_SIZE,
      });
    },

    loadMoreExportRecords: async () => {
      const context = activeContext();
      if (context === null || !get().exportRecordsHasMore) return;
      if (!claim("records-page", context)) return; // double call (m5)
      try {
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
          set({ exportRecordsError: result.errors.join("; ") });
          return;
        }
        const known = new Set(get().exportRecords.map((r) => r.id));
        set({
          exportRecords: [
            ...get().exportRecords,
            ...result.value.filter((r) => !known.has(r.id)),
          ],
          exportRecordsError: null,
          exportRecordsHasMore:
            result.value.length === EXPORT_RECORDS_PAGE_SIZE,
        });
      } finally {
        release("records-page", context);
      }
    },

    loadExportSourceRuns: async () => {
      const context = activeContext();
      if (context === null) {
        set({
          exportTraverseRuns: [],
          exportQaRuns: [],
          exportTraverseRunsHasMore: false,
          exportQaRunsHasMore: false,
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
      // A failed run read leaves "every run" + surfaces the error.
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
        exportTraverseRunsHasMore:
          traverse.ok && traverse.value.length === EXPORT_RECORDS_PAGE_SIZE,
        exportQaRunsHasMore:
          qa.ok && qa.value.length === EXPORT_RECORDS_PAGE_SIZE,
        exportSourceRunsLoaded: true,
        ...(errors.length > 0 ? { exportError: errors.join("; ") } : {}),
      });
    },

    loadMoreExportSourceRuns: async () => {
      const context = activeContext();
      if (context === null) return;
      const state = get();
      if (!state.exportTraverseRunsHasMore && !state.exportQaRunsHasMore) {
        return;
      }
      if (!claim("source-runs-page", context)) return; // double call (m5)
      try {
        const actor = get().actingUserId;
        const [traverse, qa] = await Promise.all([
          state.exportTraverseRunsHasMore
            ? listTraverseRuns(
                context.projectId,
                context.datasetId,
                {
                  limit: EXPORT_RECORDS_PAGE_SIZE,
                  offset: state.exportTraverseRuns.length,
                },
                dbInstance,
                actor,
              )
            : Promise.resolve(null),
          state.exportQaRunsHasMore
            ? listQaRuns(
                context.projectId,
                context.datasetId,
                {
                  limit: EXPORT_RECORDS_PAGE_SIZE,
                  offset: state.exportQaRuns.length,
                },
                dbInstance,
                actor,
              )
            : Promise.resolve(null),
        ]);
        if (!isCurrent(context)) return; // stale context (m6)
        type RunPage =
          | ValidationResult<{ id: string; name: string }[]>
          | null;
        const pageOf = (
          result: RunPage,
        ): { id: string; name: string }[] | null =>
          result !== null && result.ok
            ? result.value.map((run) => ({ id: run.id, name: run.name }))
            : null;
        const append = (
          current: { id: string; name: string }[],
          page: { id: string; name: string }[] | null,
        ) => {
          if (page === null) return current;
          const known = new Set(current.map((run) => run.id));
          return [...current, ...page.filter((run) => !known.has(run.id))];
        };
        const hasMore = (result: RunPage, current: boolean) =>
          result === null
            ? current
            : result.ok && result.value.length === EXPORT_RECORDS_PAGE_SIZE;
        const errors = [
          ...(traverse !== null && !traverse.ok ? traverse.errors : []),
          ...(qa !== null && !qa.ok ? qa.errors : []),
        ];
        set({
          exportTraverseRuns: append(get().exportTraverseRuns, pageOf(traverse)),
          exportQaRuns: append(get().exportQaRuns, pageOf(qa)),
          exportTraverseRunsHasMore: hasMore(
            traverse,
            get().exportTraverseRunsHasMore,
          ),
          exportQaRunsHasMore: hasMore(qa, get().exportQaRunsHasMore),
          ...(errors.length > 0 ? { exportError: errors.join("; ") } : {}),
        });
      } finally {
        release("source-runs-page", context);
      }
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
      if (!claim("preview", context)) return; // double call (m5)
      try {
        const inputsAtStart = JSON.stringify(get().exportInputs);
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
        if (JSON.stringify(get().exportInputs) !== inputsAtStart) {
          // Inputs changed mid-flight (P-08 m2): this preview
          // describes choices no longer on screen — never
          // install it against the changed form.
          set({ exportWorking: false, exportPreview: null });
          return;
        }
        if (!result.ok) {
          // Named data-layer error (role gate / AC-07), surfaced
          // verbatim. Eligibility problems arrive inside the
          // assessment and the preview displays them (D-68/D-77).
          set({
            exportWorking: false,
            exportError: result.errors.join("; "),
          });
          return;
        }
        set({
          exportPreview: result.value,
          exportWorking: false,
          exportError: null,
          exportLastRecord: null,
        });
      } finally {
        release("preview", context);
      }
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
      if (!claim("generate", context)) return null; // double call (m5)
      try {
        // Preview is mandatory and binding (D-77, P-07 M1):
        // parameter edits clear the preview, and generation
        // passes the preview's binding to the data layer.
        const preview = get().exportPreview;
        if (preview === null) {
          set({ exportError: "preview the export before generating it" });
          return null;
        }
        if (preview.binding === null) {
          // The preview itself was refused: surface its named
          // reasons, write nothing.
          set({
            exportError: preview.assessment.errors
              .map((error) => error.message)
              .join("; "),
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
          preview.binding,
        );
        if (!isCurrent(context)) return null; // stale context (m6)
        if (!result.ok) {
          // Named refusal (ineligible, unrepresentable, preview
          // stale, role gate): no record, no download (D-77). A
          // stale preview is cleared so re-preview is forced.
          set({
            exportWorking: false,
            exportError: result.errors.join("; "),
            ...(result.errors.includes(EXPORT_PREVIEW_STALE_MESSAGE)
              ? { exportPreview: null }
              : {}),
          });
          return null;
        }
        set({
          exportLastRecord: result.value.record,
          exportWorking: false,
          exportError: null,
        });
        await get().loadExportRecords(); // records list only (D-73)
        // Re-check context after the reload await (P-07 m5): a
        // switch during it must not hand this dataset's bytes to
        // a download in the new context. The record was
        // legitimately written; only the download is withheld.
        if (!isCurrent(context)) return null;
        return result.value;
      } finally {
        release("generate", context);
      }
    },

    clearExport: () => {
      resetExportState();
    },
  };
}
