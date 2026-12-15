/**
 * Central application state — SURVEM-PS-01 P-04 (§7).
 *
 * The store holds the project list, the explicit `activeProjectId`, the
 * active project's datasets and the explicit `activeDatasetId` (§6.1).
 * It is the single place that knows "which project / dataset is active";
 * every later feature (Points, Import, COGO, QA/QC, Export) reads the
 * active dataset from here and never guesses one (FR-07).
 *
 * - The points/observations slice (PS-02 §6.4) lives in
 *   lib/points-store.ts and is merged in here, so this file stays
 *   under the 500-line rule. It shares this store's set/get: the
 *   active dataset, the acting user and `refreshDatasets` are the same
 *   ones the PS-01 actions use.
 *
 * Design rules:
 *
 * - All data flows through the P-03 modules (lib/projects.ts,
 *   lib/datasets.ts). The store never calls Dexie directly and never
 *   duplicates P-03 logic — it only orchestrates loads and switches.
 *
 * - The active project / dataset are DERIVED, never stored twice:
 *   `selectActiveProject()` / `selectActiveDataset()` compute them from
 *   the lists and the ids. A switch therefore cannot leave a stale
 *   record behind: selecting Dataset B replaces `activeDatasetId`, and
 *   the derived active dataset is B by construction (AC-04).
 *
 * - Persistence stores ONLY the two ids (persist `partialize`), never
 *   the data. On reload the ids are rehydrated and `restore()` reloads
 *   the data and validates the ids still point at live, non-archived
 *   records (AC-04: no residue after reload).
 *
 * - Failures are visible, never silent (spec §8 failure cases): a
 *   failed switch sets `error` and leaves the previous valid context
 *   untouched. Selecting a dataset of another project, or selecting
 *   without an active project, fails this way.
 *
 * - An ARCHIVED dataset is selectable (PS-06 P-07 m7, §3.2 QA
 *   journey): selection is a read; writes stay frozen exactly as
 *   before. The `datasets` list is the non-archived selection
 *   list plus the active archived record when one is selected.
 *
 * - The store is a factory (`createSurvemStore`) so tests can pass
 *   their own Dexie instance and storage. The app singleton
 *   `useSurvemStore` uses the app database and browser localStorage.
 *   Importing this module is safe during server rendering: the browser
 *   storage is resolved lazily and falls back to memory when `window`
 *   is undefined.
 *
 * - The `datasets` list keeps FULL Dataset records (name, type,
 *   status, version) so the P-05 Dataset Switcher can render the FR-06
 *   fields from this store without a second read.
 */

import { create } from "zustand";
import {
  createJSONStorage,
  persist,
  type StateStorage,
} from "zustand/middleware";
import { db, type SurvemDb } from "./db";
import { getDatasetById, listDatasets } from "./datasets";
import { LOCAL_USER_ID } from "./local-user";
import {
  createMemoryStorage,
  initialData,
  selectActiveDataset,
  selectActiveProject,
  withActiveRecord,
  type SurvemStateData,
} from "./store-base";
import type { CogoState } from "./cogo-store";
import type { CrsState } from "./crs-store";
import type { ExportState } from "./export-store";
import type { MapState } from "./map-store";
import type { ImportCrsStateActions } from "./import-crs-store";
import type { ImportState } from "./import-store";
import type { ImportFileStateActions } from "./import-file-store";
import type { ImportReportsStateActions } from "./import-reports-store";
import type { PointsState } from "./points-store";
import type { LevelingState } from "./leveling-store";
import type { TraverseState } from "./traverse-store";
import { getProjectById, listProjects } from "./projects";
import type { QaState } from "./qa-store";
import type { ReportState } from "./report-store";
import type { ReviewSliceState } from "./review-store";
import type { StakeoutSliceState } from "./stakeout-store";
import type { SurfaceSliceState } from "./surface-store";
import type { VolumeSliceState } from "./volume-store";
import type { SyncState } from "./sync-store";
import {
  createFeatureSlices,
  initialFeatureData,
} from "./store-slices";

export {
  createMemoryStorage,
  selectActiveDataset,
  selectActiveProject,
  type SurvemStateData,
} from "./store-base";

/** Full store state: data plus the actions that change it. */
export interface SurvemState
  extends SurvemStateData,
    PointsState,
    ImportState,
    ImportCrsStateActions,
    ImportFileStateActions,
    ImportReportsStateActions,
    CogoState,
    TraverseState,
    LevelingState,
    QaState,
    ExportState,
    ReportState,
    ReviewSliceState,
    StakeoutSliceState,
    SurfaceSliceState,
    VolumeSliceState,
    MapState,
    CrsState,
    SyncState {
  /** Load all projects into `projects`. */
  loadProjects: () => Promise<void>;
  /**
   * Select a project: loads its datasets, sets `activeProjectId`, and
   * clears `activeDatasetId` (a new project has no active dataset yet).
   * Fails with `error` set and the previous context untouched when the
   * project does not exist.
   */
  selectProject: (projectId: string) => Promise<void>;
  /**
   * Switch the active dataset (FR-07). Re-reads the dataset from the
   * data layer first. An archived dataset IS selectable (PS-06
   * P-07 m7 — QA evaluation and saved-run reading on archived
   * data, §3.2); its writes stay frozen by the workspace disabled
   * state and the data-layer freeze guards. Rejects a dataset of
   * another project and a switch with no active project. On
   * failure the previous valid context is untouched.
   */
  selectDataset: (datasetId: string) => Promise<void>;
  /**
   * Reload the active project's datasets (call after an archive, or
   * whenever the list may be stale). An active dataset archived
   * meanwhile stays selected (m7 — archived is openable, writes
   * frozen); one that disappeared entirely (missing or membership
   * lost) is deselected and the error says why (AC-06).
   */
  refreshDatasets: () => Promise<void>;
  /**
   * Restore the session after a reload: loads the projects, then
   * re-selects the persisted active project and dataset when they
   * still exist and are selectable. A persisted dataset that is no
   * longer available to you is deselected with a clear error; a
   * persisted project that is no longer available to you clears
   * both ids. The wording deliberately does not say why — archived,
   * missing, or membership loss all read the same (P-08 F-04):
   * distinguishing them would leak whether the record exists to
   * someone who lost access (AC-07 discipline).
   */
  restore: () => Promise<void>;
  /** Clear the last error. */
  clearError: () => void;
  /**
   * Set the acting user for every data-layer call (called by
   * AuthProvider when the session changes). A blank id falls back to
   * the local-user placeholder. This only changes who the store acts
   * as — it does not reload anything; the caller resets and reloads
   * after switching users.
   */
  setActingUserId: (userId: string) => void;
  /**
   * Reset to the initial empty state (also clears the persisted ids).
   * Intended for sign-out and for tests, not for normal navigation.
   * The acting user is preserved: switching sessions is exactly when
   * the store is reset, so wiping the actor here would undo the
   * switch that caused the reset.
   */
  reset: () => void;
}

export type SurvemStore = ReturnType<typeof createSurvemStore>;

/**
 * Build a SURVEM store bound to one Dexie instance and one storage.
 * The store persists ONLY the two active ids (never the data) under
 * the key "survem-store", schema version 1.
 */
export function createSurvemStore(
  dbInstance: SurvemDb,
  storage: StateStorage,
) {
  return create<SurvemState>()(
    persist(
      (set, get) => ({
        ...initialData(),
        ...initialFeatureData(),
        ...createFeatureSlices(dbInstance, set, get),

        loadProjects: async () => {
          set({ loading: true, error: null });
          try {
            const projects = await listProjects(
              dbInstance,
              get().actingUserId,
            );
            set({ projects, loading: false });
          } catch (caught) {
            set({
              loading: false,
              error: `failed to load projects: ${
                caught instanceof Error ? caught.message : String(caught)
              }`,
            });
          }
        },

        selectProject: async (projectId) => {
          set({ loading: true, error: null });
          const actor = get().actingUserId;
          const project = await getProjectById(projectId, dbInstance, actor);
          if (!project.ok) {
            // Previous context is untouched: only loading/error change.
            set({ loading: false, error: project.errors.join("; ") });
            return;
          }
          const datasets = await listDatasets(
            projectId,
            {},
            dbInstance,
            actor,
          );
          if (!datasets.ok) {
            set({ loading: false, error: datasets.errors.join("; ") });
            return;
          }
          // Selecting a project clears the active dataset (FR-07): the
          // new project's datasets replace the list wholesale (AC-04).
          // Its points, selection and observations go with it.
          set({
            activeProjectId: projectId,
            datasets: datasets.value,
            activeDatasetId: null,
            loading: false,
            error: null,
          });
          get().clearPoints();
          get().clearImport();
          get().clearCogo();
          get().clearTraverse();
          get().clearLeveling();
          get().clearQa();
          get().clearExport();
          get().clearReport();
          get().clearReview();
          get().clearStakeout();
          get().clearSurface(); get().clearVolume();
          get().clearMap();
          get().clearCrs();
        },

        selectDataset: async (datasetId) => {
          const { activeProjectId } = get();
          if (activeProjectId === null) {
            set({
              error:
                "no active project — select a project before selecting a dataset",
            });
            return;
          }
          set({ loading: true, error: null });
          const dataset = await getDatasetById(
            activeProjectId,
            datasetId,
            dbInstance,
            get().actingUserId,
          );
          if (!dataset.ok) {
            // Wrong-project ids fail here exactly like missing ones
            // (P-03 scoped read, AC-03 safe errors).
            set({ loading: false, error: dataset.errors.join("; ") });
            return;
          }
          // Archived is selectable (m7): QA evaluation and
          // saved-run reading work on archived data (§3.2);
          // every write stays frozen (workspace disabled props,
          // data-layer F-03/F-08). Keep the record derivable.
          set({
            datasets: withActiveRecord(get().datasets, dataset.value),
            activeDatasetId: datasetId,
            loading: false,
            error: null,
          });
          // A new dataset means new points: clear the old selection and
          // list, then load the dataset's first page and observations
          // (PS-02 §6.4, FR-12, AC-04). The import state goes with it:
          // a preview of the old dataset must never survive into the
          // new dataset's context (AC-03).
          get().clearPoints();
          get().clearImport();
          get().clearCogo();
          get().clearTraverse();
          get().clearLeveling();
          get().clearQa();
          get().clearExport();
          get().clearReport();
          get().clearReview();
          get().clearStakeout();
          get().clearSurface(); get().clearVolume();
          get().clearMap();
          get().clearCrs();
          await get().loadPoints(0, false);
          await get().loadObservations(null);
        },

        refreshDatasets: async () => {
          const { activeProjectId, activeDatasetId } = get();
          if (activeProjectId === null) {
            set({ error: "no active project — nothing to refresh" });
            return;
          }
          set({ loading: true, error: null });
          const datasets = await listDatasets(
            activeProjectId,
            {},
            dbInstance,
            get().actingUserId,
          );
          if (!datasets.ok) {
            set({ loading: false, error: datasets.errors.join("; ") });
            return;
          }
          // Missing from the fresh (non-archived) list may mean
          // archived now (still selectable, m7) or gone entirely
          // (deselect, AC-06); one scoped read distinguishes them
          // without leaking existence (same not-found either way).
          let activeRecord =
            activeDatasetId === null
              ? null
              : (datasets.value.find((d) => d.id === activeDatasetId) ??
                null);
          if (activeDatasetId !== null && activeRecord === null) {
            const found = await getDatasetById(
              activeProjectId,
              activeDatasetId,
              dbInstance,
              get().actingUserId,
            );
            activeRecord = found.ok ? found.value : null;
          }
          const stillSelectable = activeRecord !== null;
          set({
            datasets: withActiveRecord(datasets.value, activeRecord),
            activeDatasetId: stillSelectable ? activeDatasetId : null,
            loading: false,
            error:
              activeDatasetId !== null && !stillSelectable
                ? "the active dataset is no longer available to you and was deselected"
                : null,
          });
          if (activeDatasetId !== null && !stillSelectable) {
            get().clearPoints();
            get().clearCogo();
            get().clearTraverse();
            get().clearLeveling();
            get().clearQa();
            get().clearExport();
            get().clearReport();
            get().clearReview();
          get().clearStakeout();
          get().clearSurface(); get().clearVolume();
            get().clearMap();
            get().clearCrs();
          }
        },

        restore: async () => {
          // activeProjectId / activeDatasetId were rehydrated from
          // storage at store creation (persist); the data itself was
          // NOT persisted, so it must be reloaded and the ids
          // validated before the context counts as restored (AC-04).
          const { activeProjectId, activeDatasetId } = get();
          await get().loadProjects();
          if (activeProjectId === null) {
            return;
          }
          const actor = get().actingUserId;
          const project = await getProjectById(
            activeProjectId,
            dbInstance,
            actor,
          );
          if (!project.ok) {
            set({
              activeProjectId: null,
              activeDatasetId: null,
              datasets: [],
              loading: false,
              error: `saved project ${activeProjectId} is no longer available to you`,
            });
            return;
          }
          const datasets = await listDatasets(
            activeProjectId,
            {},
            dbInstance,
            actor,
          );
          if (!datasets.ok) {
            set({ loading: false, error: datasets.errors.join("; ") });
            return;
          }
          // A saved dataset archived meanwhile still restores
          // (m7 — archived is openable for QA/reads, writes
          // frozen); only a missing / foreign / membership-lost
          // dataset is dropped, with the same generic wording
          // either way (P-08 F-04).
          let activeRecord =
            activeDatasetId === null
              ? null
              : (datasets.value.find((d) => d.id === activeDatasetId) ??
                null);
          if (activeDatasetId !== null && activeRecord === null) {
            const found = await getDatasetById(
              activeProjectId,
              activeDatasetId,
              dbInstance,
              actor,
            );
            activeRecord = found.ok ? found.value : null;
          }
          const datasetStillThere = activeRecord !== null;
          set({
            activeProjectId,
            datasets: withActiveRecord(datasets.value, activeRecord),
            activeDatasetId: datasetStillThere ? activeDatasetId : null,
            loading: false,
            error:
              activeDatasetId !== null && !datasetStillThere
                ? "the saved dataset is no longer available to you and was deselected"
                : null,
          });
          if (datasetStillThere) {
            // The ids were rehydrated, the data was not: reload the
            // dataset's points and observations. The point selection
            // stays empty (PS-02 §6.4 — it is never persisted).
            await get().loadPoints(0, false);
            await get().loadObservations(null);
          }
        },

        clearError: () => {
          set({ error: null });
        },

        setActingUserId: (userId) => {
          set({
            actingUserId:
              userId.trim().length > 0 ? userId : LOCAL_USER_ID,
          });
        },

        reset: () => {
          // Preserve the acting user: a session switch resets the
          // store, and wiping the actor would undo that switch.
          const { actingUserId } = get();
          set({
            ...initialData(),
            ...initialFeatureData(),
            actingUserId,
          });
        },
      }),
      {
        name: "survem-store",
        version: 1,
        storage: createJSONStorage(() => storage),
        // Persist ONLY the two ids — never the project/dataset data.
        partialize: (state) => ({
          activeProjectId: state.activeProjectId,
          activeDatasetId: state.activeDatasetId,
        }),
      },
    ),
  );
}

function browserStorage(): StateStorage {
  if (typeof window === "undefined") {
    return createMemoryStorage();
  }
  return window.localStorage;
}

/**
 * App store: the Dexie singleton plus browser localStorage persistence.
 * Only ever imported from client components ("use client" in P-05).
 */
export const useSurvemStore = createSurvemStore(db, browserStorage());
