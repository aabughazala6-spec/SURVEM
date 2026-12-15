/**
 * Report store slice — SURVEM-PS-13 P-04/P-05.
 *
 * Transient report state for the ACTIVE dataset only; cleared on
 * dataset/project switch including the loaded role (export P-07
 * m4 pattern). Preview is mandatory and BINDING (§5.3): parameter
 * edits clear the preview, generation passes the binding, data
 * drift refuses by name with no record. In-flight guards and
 * post-await context re-checks follow the export slice (m5/m6).
 * The slice never calls Dexie directly and enforces no roles
 * itself (display gating only).
 */

import type { StoreApi } from "zustand";
import type { SurvemDb } from "./db";
import { listClouds } from "./cloud-queries";
import { listLevelingRuns } from "./leveling-apply";
import { getMembershipRole } from "./memberships";
import { listQaRuns } from "./qa-runs";
import {
  generateReport,
  listReportRecords,
  previewReport,
  regenerateReport,
  type GeneratedReport,
} from "./report-runs";
import {
  REPORT_RECORDS_PAGE_SIZE,
  initialReportData,
  storeOrganizationName,
  type ReportSourceRunOption,
  type ReportState,
  type ReportStateData,
} from "./report-state";
import type { ReportParameters, ReportRecord } from "./report-types";
import type { SurvemState } from "./store";
import { listStakeoutRuns } from "./stakeout-runs";
import { listSurfaces } from "./surface-records";
import { listVolumes } from "./volume-records";
import { listTraverseRuns } from "./traverse-apply";

export {
  canGenerateReport,
  initialReportData,
  type ReportState,
} from "./report-state";

type Context = { projectId: string; datasetId: string };

export function createReportState(
  dbInstance: SurvemDb,
  set: StoreApi<SurvemState>["setState"],
  get: StoreApi<SurvemState>["getState"],
): ReportState {
  function activeContext(): Context | null {
    const { activeProjectId, activeDatasetId } = get();
    if (activeProjectId === null || activeDatasetId === null) return null;
    return { projectId: activeProjectId, datasetId: activeDatasetId };
  }

  function isCurrent(context: Context): boolean {
    const current = activeContext();
    return (
      current !== null &&
      current.projectId === context.projectId &&
      current.datasetId === context.datasetId
    );
  }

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

  function patchInputs(
    patch: Partial<ReportStateData["reportInputs"]>,
  ): void {
    set({
      reportInputs: { ...get().reportInputs, ...patch },
      reportPreview: null,
      reportError: null,
    });
  }

  function parameters(): ReportParameters {
    const inputs = get().reportInputs;
    return {
      reportType: inputs.reportType,
      sourceRecordId:
        inputs.sourceRecordId === "" ? null : inputs.sourceRecordId,
      language: inputs.language,
      includeArchived: inputs.includeArchived,
      orientation: inputs.orientation,
      ...(inputs.organizationName.trim() === ""
        ? {}
        : { organizationName: inputs.organizationName }),
      contourIntervalM: Number(inputs.contourIntervalM),
    };
  }

  async function loadRecordsPage(
    context: Context,
    offset: number,
    append: boolean,
  ): Promise<void> {
    const result = await listReportRecords(
      context.projectId,
      context.datasetId,
      { limit: REPORT_RECORDS_PAGE_SIZE, offset },
      dbInstance,
      get().actingUserId,
    );
    if (!isCurrent(context)) return;
    if (!result.ok) {
      set({
        reportRecordsLoaded: true,
        reportRecordsError: result.errors[0] ?? "could not load",
        ...(append ? {} : { reportRecords: [], reportRecordsHasMore: false }),
      });
      return;
    }
    set({
      reportRecords: append
        ? [...get().reportRecords, ...result.value]
        : result.value,
      reportRecordsLoaded: true,
      reportRecordsHasMore:
        result.value.length === REPORT_RECORDS_PAGE_SIZE,
      reportRecordsError: null,
    });
  }

  async function loadSourceRunsPage(
    context: Context,
    offset: number,
    append: boolean,
  ): Promise<void> {
    const actor = get().actingUserId;
    const page = { limit: REPORT_RECORDS_PAGE_SIZE, offset };
    const [traverse, qa, leveling, stakeout, surfaces, volumes, clouds] = await Promise.all([
      listTraverseRuns(context.projectId, context.datasetId, page, dbInstance, actor),
      listQaRuns(context.projectId, context.datasetId, page, dbInstance, actor),
      listLevelingRuns(context.projectId, context.datasetId, page, dbInstance, actor),
      listStakeoutRuns(context.projectId, context.datasetId, page, dbInstance, actor),
      listSurfaces(context.projectId, context.datasetId, page, dbInstance, actor),
      listVolumes(context.projectId, context.datasetId, page, dbInstance, actor),
      listClouds(context.projectId, context.datasetId, page, dbInstance, actor),
    ]);
    if (!isCurrent(context)) return;
    const options = (
      result: typeof traverse | typeof qa | typeof leveling,
    ): ReportSourceRunOption[] =>
      result.ok
        ? result.value.map((run) => ({ id: run.id, name: run.name }))
        : [];
    const merge = (
      current: ReportSourceRunOption[],
      next: ReportSourceRunOption[],
    ): ReportSourceRunOption[] => {
      if (!append) return next;
      const known = new Set(current.map((run) => run.id));
      return [...current, ...next.filter((run) => !known.has(run.id))];
    };
    const stakeoutOptions: ReportSourceRunOption[] = stakeout.ok
      ? stakeout.value.map((view) => ({
          id: view.run.id,
          name: `${new Date(view.run.createdAt).toISOString()} (${view.run.summary.verdict}, ${view.run.summary.matchedCount})`,
        }))
      : [];
    const surfaceOptions: ReportSourceRunOption[] = surfaces.ok
      ? surfaces.value.map((view) => ({
          id: view.surface.id,
          name: `${new Date(view.surface.createdAt).toISOString()} (${view.surface.summary.usedCount} pts, ${view.surface.heightKind})`,
        }))
      : [];
    const volumeOptions: ReportSourceRunOption[] = volumes.ok
      ? volumes.value
          .filter(
            (view) =>
              view.problems.length === 0 &&
              view.volume.datasetId === context.datasetId,
          )
          .map((view) => ({
            id: view.volume.id,
            name: `${new Date(view.volume.createdAt).toISOString()} (${view.volume.method}, ${view.volume.purpose}, net ${view.volume.results.netM3})`,
          }))
      : [];
    const cloudOptions: ReportSourceRunOption[] = clouds.ok
      ? clouds.value.map((cloud) => ({
          id: cloud.id,
          name: `${cloud.originalFileName} (${cloud.format}, ${cloud.stats.storedCount} pts, ${cloud.originalHash.slice(0, 12)}…)`,
        }))
      : [];
    const anyFull = [traverse, qa, leveling, stakeout, surfaces, volumes, clouds].some(
      (result) => result.ok && result.value.length === REPORT_RECORDS_PAGE_SIZE,
    );
    set({
      reportTraverseRuns: merge(get().reportTraverseRuns, options(traverse)),
      reportQaRuns: merge(get().reportQaRuns, options(qa)),
      reportLevelingRuns: merge(get().reportLevelingRuns, options(leveling)),
      reportStakeoutRuns: merge(get().reportStakeoutRuns, stakeoutOptions),
      reportSurfaces: merge(get().reportSurfaces, surfaceOptions),
      reportVolumes: merge(get().reportVolumes, volumeOptions),
      reportClouds: merge(get().reportClouds, cloudOptions),
      reportSourceRunsLoaded: true,
      reportSourceRunsHasMore: anyFull,
    });
  }

  return {
    ...initialReportData(),

    setReportType: (reportType) =>
      patchInputs({ reportType, sourceRecordId: "" }),
    setReportSourceRunId: (sourceRecordId) => patchInputs({ sourceRecordId }),
    setReportLanguage: (language) => patchInputs({ language }),
    setReportIncludeArchived: (includeArchived) =>
      patchInputs({ includeArchived }),
    setReportOrientation: (orientation) => patchInputs({ orientation }),
    setReportOrganizationName: (organizationName) => {
      storeOrganizationName(organizationName);
      patchInputs({ organizationName });
    },
    setReportContourInterval: (contourIntervalM) =>
      patchInputs({ contourIntervalM }),

    loadReportRole: async () => {
      const context = activeContext();
      if (context === null) return;
      const role = await getMembershipRole(
        context.projectId,
        get().actingUserId,
        dbInstance,
      );
      if (!isCurrent(context)) return;
      set({ reportRole: role, reportRoleLoaded: true });
    },

    loadReportRecords: async () => {
      const context = activeContext();
      if (context === null || !claim("records", context)) return;
      try {
        await loadRecordsPage(context, 0, false);
      } finally {
        release("records", context);
      }
    },

    loadMoreReportRecords: async () => {
      const context = activeContext();
      if (context === null || !get().reportRecordsHasMore) return;
      if (!claim("records", context)) return;
      try {
        await loadRecordsPage(context, get().reportRecords.length, true);
      } finally {
        release("records", context);
      }
    },

    loadReportSourceRuns: async () => {
      const context = activeContext();
      if (context === null || !claim("sourceRuns", context)) return;
      try {
        await loadSourceRunsPage(context, 0, false);
      } finally {
        release("sourceRuns", context);
      }
    },

    loadMoreReportSourceRuns: async () => {
      const context = activeContext();
      if (context === null || !get().reportSourceRunsHasMore) return;
      if (!claim("sourceRuns", context)) return;
      try {
        const offset = Math.max(
          get().reportTraverseRuns.length,
          get().reportQaRuns.length,
          get().reportLevelingRuns.length,
          get().reportStakeoutRuns.length,
          get().reportSurfaces.length,
          get().reportVolumes.length,
          get().reportClouds.length,
        );
        await loadSourceRunsPage(context, offset, true);
      } finally {
        release("sourceRuns", context);
      }
    },

    previewReportAction: async () => {
      const context = activeContext();
      if (context === null || !claim("preview", context)) return;
      set({ reportWorking: true, reportError: null });
      try {
        const result = await previewReport(
          context.projectId,
          context.datasetId,
          parameters(),
          dbInstance,
          get().actingUserId,
        );
        if (!isCurrent(context)) return;
        if (!result.ok) {
          set({
            reportPreview: null,
            reportError: result.errors[0] ?? "preview failed",
          });
          return;
        }
        set({ reportPreview: result.value, reportError: null });
      } finally {
        release("preview", context);
        if (isCurrent(context)) set({ reportWorking: false });
      }
    },

    generateReportAction: async (): Promise<GeneratedReport | null> => {
      const context = activeContext();
      const preview = get().reportPreview;
      if (context === null || preview === null) return null;
      if (!claim("generate", context)) return null;
      set({ reportWorking: true, reportError: null });
      try {
        const result = await generateReport(
          context.projectId,
          context.datasetId,
          parameters(),
          dbInstance,
          get().actingUserId,
          preview.binding,
        );
        if (!isCurrent(context)) return null;
        if (!result.ok) {
          set({
            reportPreview: null,
            reportError: result.errors[0] ?? "generation failed",
          });
          return null;
        }
        set({ reportPrint: result.value, reportPreview: null });
        await loadRecordsPage(context, 0, false);
        return isCurrent(context) ? result.value : null;
      } finally {
        release("generate", context);
        if (isCurrent(context)) set({ reportWorking: false });
      }
    },

    reprintReportAction: async (record: ReportRecord) => {
      const context = activeContext();
      if (context === null || !claim("reprint", context)) return;
      set({ reportWorking: true, reportError: null });
      try {
        const result = await regenerateReport(
          context.projectId,
          context.datasetId,
          record.id,
          dbInstance,
          get().actingUserId,
        );
        if (!isCurrent(context)) return;
        if (!result.ok) {
          set({ reportError: result.errors[0] ?? "reprint failed" });
          return;
        }
        set({ reportPrint: result.value, reportError: null });
      } finally {
        release("reprint", context);
        if (isCurrent(context)) set({ reportWorking: false });
      }
    },

    clearReport: () => {
      set({
        ...initialReportData(),
        // Keep the device-local letterhead + chosen language across
        // dataset switches; they are preferences, not dataset state.
        reportInputs: {
          ...initialReportData().reportInputs,
          language: get().reportInputs.language,
          organizationName: get().reportInputs.organizationName,
        },
      });
    },
  };
}
