/**
 * Export source-run loading — SURVEM-PS-07 P-04, split out of
 * `lib/export-store.ts` in PS-12 P-05 by the 500-line rule
 * (the store crossed it when the leveling kind landed).
 *
 * Loads the selectable traverse/QA/leveling source runs for
 * the run kinds, newest page first, appending older pages on
 * demand (P-07 m6) so a source run beyond the first page
 * stays selectable. A failed run read leaves "every run"
 * selectable and surfaces the error. Context guards (m5/m6)
 * are the store's, passed in: double invocation in the same
 * context is a no-op, and a context switch mid-load never
 * installs the old dataset's runs.
 */

import type { StoreApi } from "zustand";
import type { SurvemDb } from "./db";
import {
  EXPORT_RECORDS_PAGE_SIZE,
  type ExportSourceRunOption,
} from "./export-state";
import { listLevelingRuns } from "./leveling-apply";
import { listQaRuns } from "./qa-runs";
import type { SurvemState } from "./store";
import { listStakeoutRuns } from "./stakeout-runs";
import { listSurfaces } from "./surface-records";
import { listVolumes } from "./volume-records";
import { listTraverseRuns } from "./traverse-apply";
import type { ValidationResult } from "./validation";

export interface ExportSourceRunContext {
  projectId: string;
  datasetId: string;
}

type RunPage = ValidationResult<ExportSourceRunOption[]> | null;

function pageOf(result: RunPage): ExportSourceRunOption[] | null {
  return result !== null && result.ok
    ? result.value.map((run) => ({ id: run.id, name: run.name }))
    : null;
}

function appendPage(
  current: ExportSourceRunOption[],
  page: ExportSourceRunOption[] | null,
): ExportSourceRunOption[] {
  if (page === null) return current;
  const known = new Set(current.map((run) => run.id));
  return [...current, ...page.filter((run) => !known.has(run.id))];
}

function hasMorePage(result: RunPage, current: boolean): boolean {
  return result === null
    ? current
    : result.ok && result.value.length === EXPORT_RECORDS_PAGE_SIZE;
}

export function createExportSourceRunActions(
  dbInstance: SurvemDb,
  set: StoreApi<SurvemState>["setState"],
  get: StoreApi<SurvemState>["getState"],
  guards: {
    activeContext: () => ExportSourceRunContext | null;
    isCurrent: (context: ExportSourceRunContext) => boolean;
    claim: (action: string, context: ExportSourceRunContext) => boolean;
    release: (action: string, context: ExportSourceRunContext) => void;
  },
): {
  loadExportSourceRuns: () => Promise<void>;
  loadMoreExportSourceRuns: () => Promise<void>;
} {
  const { activeContext, isCurrent, claim, release } = guards;
  const page = { limit: EXPORT_RECORDS_PAGE_SIZE };

  async function loadPage(
    context: ExportSourceRunContext,
    offsets: { traverse: number; qa: number; leveling: number; stakeout: number; surface: number; volume: number },
    only: { traverse: boolean; qa: boolean; leveling: boolean; stakeout: boolean; surface: boolean; volume: boolean },
  ): Promise<{ traverse: RunPage; qa: RunPage; leveling: RunPage; stakeout: RunPage; surface: RunPage; volume: RunPage }> {
    const actor = get().actingUserId;
    const [traverse, qa, leveling, stakeout, surface, volume] = await Promise.all([
      only.traverse
        ? listTraverseRuns(
            context.projectId,
            context.datasetId,
            { ...page, offset: offsets.traverse },
            dbInstance,
            actor,
          )
        : Promise.resolve(null),
      only.qa
        ? listQaRuns(
            context.projectId,
            context.datasetId,
            { ...page, offset: offsets.qa },
            dbInstance,
            actor,
          )
        : Promise.resolve(null),
      only.leveling
        ? listLevelingRuns(
            context.projectId,
            context.datasetId,
            { ...page, offset: offsets.leveling },
            dbInstance,
            actor,
          )
        : Promise.resolve(null),
      only.stakeout
        ? listStakeoutRuns(
            context.projectId,
            context.datasetId,
            { ...page, offset: offsets.stakeout },
            dbInstance,
            actor,
          ).then((result) =>
            result.ok
              ? {
                  ok: true as const,
                  value: result.value.map((view) => ({
                    id: view.run.id,
                    name: `${new Date(view.run.createdAt).toISOString()} (${view.run.summary.verdict}, ${view.run.summary.matchedCount})`,
                  })),
                }
              : result,
          )
        : Promise.resolve(null),
      only.surface
        ? listSurfaces(
            context.projectId,
            context.datasetId,
            { ...page, offset: offsets.surface },
            dbInstance,
            actor,
          ).then((result) =>
            result.ok
              ? {
                  ok: true as const,
                  value: result.value.map((view) => ({
                    id: view.surface.id,
                    name: `${new Date(view.surface.createdAt).toISOString()} (${view.surface.summary.usedCount}, ${view.surface.heightKind})`,
                  })),
                }
              : result,
          )
        : Promise.resolve(null),
      only.volume
        ? listVolumes(
            context.projectId,
            context.datasetId,
            { ...page, offset: offsets.volume },
            dbInstance,
            actor,
          ).then((result) =>
            result.ok
              ? {
                  ok: true as const,
                  value: result.value
                    .filter(
                      (view) =>
                        view.problems.length === 0 &&
                        view.volume.datasetId === context.datasetId,
                    )
                    .map((view) => ({
                      id: view.volume.id,
                      name: `${new Date(view.volume.createdAt).toISOString()} (${view.volume.method}, ${view.volume.purpose}, net ${view.volume.results.netM3})`,
                    })),
                }
              : result,
          )
        : Promise.resolve(null),
    ]);
    return { traverse, qa, leveling, stakeout, surface, volume };
  }

  function errorsOf(pages: {
    traverse: RunPage;
    qa: RunPage;
    leveling: RunPage;
    stakeout: RunPage;
    surface: RunPage;
    volume: RunPage;
  }): string[] {
    return [pages.traverse, pages.qa, pages.leveling, pages.stakeout, pages.surface, pages.volume].flatMap((result) =>
      result !== null && !result.ok ? result.errors : [],
    );
  }

  return {
    loadExportSourceRuns: async () => {
      const context = activeContext();
      if (context === null) {
        set({
          exportTraverseRuns: [],
          exportQaRuns: [],
          exportLevelingRuns: [],
          exportStakeoutRuns: [],
          exportSurfaces: [],
          exportVolumes: [],
          exportTraverseRunsHasMore: false,
          exportQaRunsHasMore: false,
          exportLevelingRunsHasMore: false,
          exportStakeoutRunsHasMore: false,
          exportSurfacesHasMore: false,
          exportVolumesHasMore: false,
          exportSourceRunsLoaded: true,
        });
        return;
      }
      const pages = await loadPage(
        context,
        { traverse: 0, qa: 0, leveling: 0, stakeout: 0, surface: 0, volume: 0 },
        { traverse: true, qa: true, leveling: true, stakeout: true, surface: true, volume: true },
      );
      if (!isCurrent(context)) return; // stale context (m6)
      const errors = errorsOf(pages);
      set({
        exportTraverseRuns: pageOf(pages.traverse) ?? [],
        exportQaRuns: pageOf(pages.qa) ?? [],
        exportLevelingRuns: pageOf(pages.leveling) ?? [],
        exportStakeoutRuns: pageOf(pages.stakeout) ?? [],
        exportSurfaces: pageOf(pages.surface) ?? [],
        exportVolumes: pageOf(pages.volume) ?? [],
        exportTraverseRunsHasMore: hasMorePage(pages.traverse, false),
        exportQaRunsHasMore: hasMorePage(pages.qa, false),
        exportLevelingRunsHasMore: hasMorePage(pages.leveling, false),
        exportStakeoutRunsHasMore: hasMorePage(pages.stakeout, false),
        exportSurfacesHasMore: hasMorePage(pages.surface, false),
        exportVolumesHasMore: hasMorePage(pages.volume, false),
        exportSourceRunsLoaded: true,
        ...(errors.length > 0 ? { exportError: errors.join("; ") } : {}),
      });
    },

    loadMoreExportSourceRuns: async () => {
      const context = activeContext();
      if (context === null) return;
      const state = get();
      if (
        !state.exportTraverseRunsHasMore &&
        !state.exportQaRunsHasMore &&
        !state.exportLevelingRunsHasMore &&
        !state.exportStakeoutRunsHasMore &&
        !state.exportSurfacesHasMore &&
        !state.exportVolumesHasMore
      ) {
        return;
      }
      if (!claim("source-runs-page", context)) return; // double call (m5)
      try {
        const pages = await loadPage(
          context,
          {
            traverse: state.exportTraverseRuns.length,
            qa: state.exportQaRuns.length,
            leveling: state.exportLevelingRuns.length,
            stakeout: state.exportStakeoutRuns.length,
            surface: state.exportSurfaces.length,
            volume: state.exportVolumes.length,
          },
          {
            traverse: state.exportTraverseRunsHasMore,
            qa: state.exportQaRunsHasMore,
            leveling: state.exportLevelingRunsHasMore,
            stakeout: state.exportStakeoutRunsHasMore,
            surface: state.exportSurfacesHasMore,
            volume: state.exportVolumesHasMore,
          },
        );
        if (!isCurrent(context)) return; // stale context (m6)
        const errors = errorsOf(pages);
        set({
          exportTraverseRuns: appendPage(
            get().exportTraverseRuns,
            pageOf(pages.traverse),
          ),
          exportQaRuns: appendPage(get().exportQaRuns, pageOf(pages.qa)),
          exportLevelingRuns: appendPage(
            get().exportLevelingRuns,
            pageOf(pages.leveling),
          ),
          exportStakeoutRuns: appendPage(
            get().exportStakeoutRuns,
            pageOf(pages.stakeout),
          ),
          exportSurfaces: appendPage(
            get().exportSurfaces,
            pageOf(pages.surface),
          ),
          exportVolumes: appendPage(
            get().exportVolumes,
            pageOf(pages.volume),
          ),
          exportTraverseRunsHasMore: hasMorePage(
            pages.traverse,
            get().exportTraverseRunsHasMore,
          ),
          exportQaRunsHasMore: hasMorePage(
            pages.qa,
            get().exportQaRunsHasMore,
          ),
          exportLevelingRunsHasMore: hasMorePage(
            pages.leveling,
            get().exportLevelingRunsHasMore,
          ),
          exportStakeoutRunsHasMore: hasMorePage(
            pages.stakeout,
            get().exportStakeoutRunsHasMore,
          ),
          exportSurfacesHasMore: hasMorePage(
            pages.surface,
            get().exportSurfacesHasMore,
          ),
          exportVolumesHasMore: hasMorePage(
            pages.volume,
            get().exportVolumesHasMore,
          ),
          ...(errors.length > 0 ? { exportError: errors.join("; ") } : {}),
        });
      } finally {
        release("source-runs-page", context);
      }
    },
  };
}
