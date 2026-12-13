/**
 * Central store base — SURVEM-PS-01 P-04 (§7), split out of
 * `lib/store.ts` by the 500-line rule in PS-06 P-04 (the QA slice
 * wiring pushed it over): the data shape, the initial data, the
 * derived active-record selectors and the in-memory storage.
 * `lib/store.ts` re-exports these, so import sites are unchanged.
 */

import type { StateStorage } from "zustand/middleware";
import { LOCAL_USER_ID } from "./local-user";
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

export function initialData(): SurvemStateData {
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
 * The selection list plus the active record when it is archived
 * (m7): `listDatasets` hides archived datasets, but an archived
 * ACTIVE dataset must stay derivable by `selectActiveDataset`.
 * Creation order is preserved.
 */
export function withActiveRecord(
  datasets: Dataset[],
  active: Dataset[][number] | null,
): Dataset[] {
  if (active === null || datasets.some((d) => d.id === active.id)) {
    return datasets.map((d) => (d.id === active?.id ? active : d));
  }
  return [...datasets, active].sort((a, b) => a.createdAt - b.createdAt);
}

