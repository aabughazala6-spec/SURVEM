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
 *   untouched. Switching to a dataset archived mid-session, selecting a
 *   dataset of another project, or selecting without an active project
 *   all fail this way.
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
  createCogoState,
  initialCogoData,
  type CogoState,
} from "./cogo-store";
import {
  createImportCrsState,
  type ImportCrsStateActions,
} from "./import-crs-store";
import {
  createImportState,
  initialImportData,
  type ImportState,
} from "./import-store";
import {
  createImportFileState,
  type ImportFileStateActions,
} from "./import-file-store";
import {
  createImportReportsState,
  type ImportReportsStateActions,
} from "./import-reports-store";
import {
  createPointsState,
  initialPointsData,
  type PointsState,
} from "./points-store";
import {
  createTraverseState,
  initialTraverseData,
  type TraverseState,
} from "./traverse-store";
import { getProjectById, listProjects } from "./projects";
import type { Dataset, Project } from "./types";

/** The data part of the store (ids + lists + status flags). */
export interface SurvemStateData {
  /** All projects, creation order (loaded via P-03 listProjects). */
  projects: Project[];
  /** Explicit active project id, or null when none is selected. */
  activeProjectId: string | null;
  /** Datasets of the active project, creation order, archived hidden. */
  datasets: Dataset[];
  /** Explicit active dataset id, or null when none is selected. */
  activeDatasetId: string | null;
  /**
   * The user whose memberships scope every data-layer call the store
   * makes. `LOCAL_USER_ID` while signed out (the local-only mode);
   * the session user's id while signed in (set by AuthProvider from
   * the Supabase session). Never persisted — the session re-resolves
   * it on every load, so a stale id can never survive a reload.
   * Every store action passes this value explicitly to the data layer
   * instead of relying on the data layer's own default.
   */
  actingUserId: string;
  /** True while an async load / switch is in flight. */
  loading: boolean;
  /** Last failure message, or null. Cleared by clearError() and by the next action. */
  error: string | null;
}

/** Full store state: data plus the actions that change it. */
export interface SurvemState
  extends SurvemStateData,
    PointsState,
    ImportState,
    ImportCrsStateActions,
    ImportFileStateActions,
    ImportReportsStateActions,
    CogoState,
    TraverseState {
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
   * data layer first, so a dataset archived mid-session is caught and
   * the switch fails with a clear error instead of silently landing on
   * an archived dataset. Also rejects a dataset of another project and
   * a switch with no active project. On failure the previous valid
   * context is untouched.
   */
  selectDataset: (datasetId: string) => Promise<void>;
  /**
   * Reload the active project's datasets (call after an archive, or
   * whenever the list may be stale). A dataset that disappeared from
   * the active selection — archived meanwhile — is deselected and the
   * error says why (AC-06).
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

function initialData(): SurvemStateData {
  return {
    projects: [],
    activeProjectId: null,
    datasets: [],
    activeDatasetId: null,
    actingUserId: LOCAL_USER_ID,
    loading: false,
    error: null,
  };
}

/** The active project record, or null when none is selected. */
export function selectActiveProject(state: SurvemStateData): Project | null {
  if (state.activeProjectId === null) {
    return null;
  }
  return (
    state.projects.find((p) => p.id === state.activeProjectId) ?? null
  );
}

/** The active dataset record, or null when none is selected. */
export function selectActiveDataset(state: SurvemStateData): Dataset | null {
  if (state.activeDatasetId === null) {
    return null;
  }
  return (
    state.datasets.find((d) => d.id === state.activeDatasetId) ?? null
  );
}

/** In-memory StateStorage: used in tests and as the SSR fallback. */
export function createMemoryStorage(): StateStorage {
  const map = new Map<string, string>();
  return {
    getItem: (name: string) => map.get(name) ?? null,
    setItem: (name: string, value: string) => {
      map.set(name, value);
    },
    removeItem: (name: string) => {
      map.delete(name);
    },
  };
}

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
        ...initialPointsData(),
        ...initialImportData(),
        ...initialCogoData(),
        ...initialTraverseData(),
        ...createPointsState(dbInstance, set, get),
        ...createImportState(dbInstance, set, get),
        ...createImportCrsState(dbInstance, set, get),
        ...createImportFileState(set, get),
        ...createImportReportsState(dbInstance, set, get),
        ...createCogoState(dbInstance, set, get),
        ...createTraverseState(dbInstance, set, get),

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
          if (dataset.value.status === "archived") {
            // A dataset archived mid-session cannot be selected (spec
            // §8 failure case). Previous context stays untouched.
            set({
              loading: false,
              error: `dataset ${datasetId} is archived — it cannot be selected`,
            });
            return;
          }
          set({ activeDatasetId: datasetId, loading: false, error: null });
          // A new dataset means new points: clear the old selection and
          // list, then load the dataset's first page and observations
          // (PS-02 §6.4, FR-12, AC-04). The import state goes with it:
          // a preview of the old dataset must never survive into the
          // new dataset's context (AC-03).
          get().clearPoints();
          get().clearImport();
          get().clearCogo();
          get().clearTraverse();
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
          const stillSelectable =
            activeDatasetId !== null &&
            datasets.value.some((d) => d.id === activeDatasetId);
          set({
            datasets: datasets.value,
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
          const datasetStillThere =
            activeDatasetId !== null &&
            datasets.value.some((d) => d.id === activeDatasetId);
          set({
            activeProjectId,
            datasets: datasets.value,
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
            ...initialPointsData(),
            ...initialImportData(),
            ...initialCogoData(),
            ...initialTraverseData(),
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
