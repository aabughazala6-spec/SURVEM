/**
 * Export store state — SURVEM-PS-07 P-04 (§6.4).
 *
 * Split out of `lib/export-store.ts` by the 500-line rule (the
 * qa-state pattern): the state shape, the initial data and the
 * display-gating helper live here; the actions live in
 * `lib/export-store.ts`. The store slice re-exports these, so
 * `lib/store.ts` imports from one place.
 */

import {
  initialExportInputs,
  type ExportFormInputs,
} from "./export-request";
import type { ExportPreview, GeneratedExport } from "./export-runs";
import type {
  ExportFormat,
  ExportKind,
  ExportRecord,
} from "./export-types";
import { canPerform } from "./permissions";
import type { ProjectRole } from "./types";

/** One selectable source run (traverse, QA or leveling). */
export interface ExportSourceRunOption {
  id: string;
  name: string;
}

export interface ExportStateData {
  /** Parameters form (format/kind/options, label height as typed). */
  exportInputs: ExportFormInputs;
  /** The last preview assessment (D-77), or null. */
  exportPreview: ExportPreview | null;
  /** True while a preview or generate is in flight. */
  exportWorking: boolean;
  /** Last export failure (named data-layer error), or null. */
  exportError: string | null;
  /** The acting user's role in the active project (null = not a member). */
  exportRole: ProjectRole | null;
  /** True once the role has been loaded for the active project. */
  exportRoleLoaded: boolean;
  /** Export records of the active dataset, newest first. */
  exportRecords: ExportRecord[];
  /** True once the records list has been loaded for the active dataset. */
  exportRecordsLoaded: boolean;
  /** True when an older page of records exists beyond the loaded ones. */
  exportRecordsHasMore: boolean;
  /**
   * Records-load failure, or null (P-07 m4): kept separate from
   * `exportError` so the records list can say "could not load"
   * instead of the misleading "no export records yet".
   */
  exportRecordsError: string | null;
  /** The record written by the last generation, or null. */
  exportLastRecord: ExportRecord | null;
  /** Selectable traverse runs of the active dataset (run kinds). */
  exportTraverseRuns: ExportSourceRunOption[];
  /** Selectable QA runs of the active dataset (run kinds). */
  exportQaRuns: ExportSourceRunOption[];
  /** Selectable leveling runs of the active dataset (run kinds). */
  exportLevelingRuns: ExportSourceRunOption[];
  /** Selectable stakeout runs of the active dataset (PS-15). */
  exportStakeoutRuns: ExportSourceRunOption[];
  /** Selectable surfaces of the active dataset (PS-16). */
  exportSurfaces: ExportSourceRunOption[];
  /** Selectable volumes of the active dataset (PS-17). */
  exportVolumes: ExportSourceRunOption[];
  /** True once the source-run options have been loaded. */
  exportSourceRunsLoaded: boolean;
  /** True when older traverse runs exist beyond the loaded page. */
  exportTraverseRunsHasMore: boolean;
  /** True when older QA runs exist beyond the loaded page. */
  exportQaRunsHasMore: boolean;
  /** True when older leveling runs exist beyond the loaded page. */
  exportLevelingRunsHasMore: boolean;
  /** True when older stakeout runs exist beyond the loaded page. */
  exportStakeoutRunsHasMore: boolean;
  /** True when older surfaces exist beyond the loaded page. */
  exportSurfacesHasMore: boolean;
  /** True when older volumes exist beyond the loaded page. */
  exportVolumesHasMore: boolean;
}

export interface ExportStateActions {
  /** Choose the export format (clears the preview). */
  setExportFormat: (format: ExportFormat) => void;
  /** Choose the content kind (clears preview + source-run choice). */
  setExportKind: (kind: ExportKind) => void;
  /** Toggle archived inclusion (D-67; clears the preview). */
  setExportIncludeArchived: (include: boolean) => void;
  /** Choose the source run ("" = every run; clears the preview). */
  setExportRunId: (runId: string) => void;
  /** Toggle DXF code labels (D-69; clears the preview). */
  setExportIncludeLabels: (include: boolean) => void;
  /** Edit the DXF label height text (clears the preview). */
  setExportLabelHeight: (value: string) => void;
  /** Choose converted-export target CRS, "" = dataset CRS (clears preview). */
  setExportTargetCrs: (targetCrs: string) => void;
  /** Edit contour interval text, surface-contours (clears preview). */
  setExportContourInterval: (value: string) => void;
  /** Load the acting user's role in the active project. */
  loadExportRole: () => Promise<void>;
  /** Load the export records of the active dataset (newest page). */
  loadExportRecords: () => Promise<void>;
  /** Append the next older page of export records. */
  loadMoreExportRecords: () => Promise<void>;
  /** Load the selectable traverse/QA/leveling source runs. */
  loadExportSourceRuns: () => Promise<void>;
  /** Append the next older page of source runs (P-07 m6). */
  loadMoreExportSourceRuns: () => Promise<void>;
  /** Preview the export with the form parameters (D-77, no writes). */
  previewExportAction: () => Promise<void>;
  /**
   * Generate the export: the record is written first (D-77) and
   * the exact bytes are returned for the panel's browser
   * download, or null on failure / stale context (no download).
   */
  generateExportAction: () => Promise<GeneratedExport | null>;
  /** Clear all transient export state (dataset/project switch). */
  clearExport: () => void;
}

export type ExportState = ExportStateData & ExportStateActions;

/**
 * Export-records page size: newest first, one page at a time —
 * the same 100/page default as the data layer's
 * `validateListOptions` (PS-05 P-07 m5 pattern).
 */
export const EXPORT_RECORDS_PAGE_SIZE = 100;

export function initialExportData(): ExportStateData {
  return {
    exportInputs: initialExportInputs(),
    exportPreview: null,
    exportWorking: false,
    exportError: null,
    exportRole: null,
    exportRoleLoaded: false,
    exportRecords: [],
    exportRecordsLoaded: false,
    exportRecordsHasMore: false,
    exportRecordsError: null,
    exportLastRecord: null,
    exportTraverseRuns: [],
    exportQaRuns: [],
    exportLevelingRuns: [],
    exportStakeoutRuns: [],
    exportSurfaces: [],
    exportVolumes: [],
    exportSourceRunsLoaded: false,
    exportTraverseRunsHasMore: false,
    exportQaRunsHasMore: false,
    exportLevelingRunsHasMore: false,
    exportStakeoutRunsHasMore: false,
    exportSurfacesHasMore: false,
    exportVolumesHasMore: false,
  };
}

/**
 * True when the acting user may preview and generate an export
 * (Admin/Engineer, §6.5/D-72 — export is data leaving the
 * system). Display gating only — the data layer is the real
 * guard. The named `exportDataset` row (§6.5, since P-05)
 * carries D-72's role set; reading the records list stays open
 * to every member, Field included.
 */
export function canGenerateExport(role: ProjectRole | null): boolean {
  if (role === null) return false;
  return canPerform("exportDataset", role);
}
