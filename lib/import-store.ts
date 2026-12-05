/**
 * Import store slice — SURVEM-PS-03 P-05 (§6.4, §7).
 *
 * Transient import state for the ACTIVE dataset only (wizard step,
 * picked file, mapping, preview, progress, reports). It is NOT
 * persisted — `partialize` in lib/store.ts persists only the two
 * active ids, so a reload starts with no import state (AC-04). The
 * session itself lives in Dexie (`imports` table); the preview's
 * candidate points are transient caller state passed back to
 * `commitImport(sessionId, points)` — never written before commit
 * (P-04: the session is a proof record, not a staging area).
 *
 * The slice reads the active project/dataset and the acting user
 * from the same store the PS-01/PS-02 actions use (FR-07); switching
 * datasets clears the import state (AC-03). Every data call goes
 * through the P-04 data layer; the slice never calls Dexie directly.
 * The read side lives in lib/import-reports-store.ts, the file intake
 * in lib/import-file.ts; all three merge in lib/store.ts, like the
 * points slice. Failures set `importError` and leave the wizard out
 * of its "working" state (P-07 lesson); progress is a phase label
 * plus the row count — the frozen P-04 signatures carry no progress
 * callback, and the data layer itself chunks at 1,000 rows (§6.3).
 * The slice enforces no roles itself (P-06's job).
 */

import type { StoreApi } from "zustand";
import { findCrsById } from "./crs";
import { updateDataset } from "./datasets";
import type { SurvemDb } from "./db";
import { commitImport, previewImport } from "./import";
import { readPickedFile } from "./import-file";
import { cancelImport } from "./import-reports";
import type {
  ImportMapping,
  ImportPickedFile,
  ImportPreview,
  ImportSession,
} from "./import-types";
import { canPerform } from "./permissions";
import type { SurvemState } from "./store";
import type { ProjectRole } from "./types";

/** The wizard steps (§6.4): file → mapping → preview → report. */
export type ImportWizardStep =
  | "idle"
  | "file"
  | "mapping"
  | "preview"
  | "report";

/** Visible progress: a phase label plus the known row count. */
export interface ImportProgress {
  label: string;
  totalRows: number | null;
}

export interface ImportStateData {
  /** Current wizard step; "idle" means no import in progress. */
  importStep: ImportWizardStep;
  /** The picked file, or null before step 1 completes. */
  importFile: ImportPickedFile | null;
  /** Header cells when the file has one, else null (positional). */
  importHeaders: string[] | null;
  /** Column count: headers.length, or the first row's field count. */
  importFieldCount: number;
  /** Data rows in the file (header and blank lines excluded). */
  importRowCount: number;
  /** Current column mapping (auto-detected, user-correctable). */
  importMapping: ImportMapping | null;
  /** The preview result (session + candidate points + warnings). */
  importPreview: ImportPreview | null;
  /** Past import sessions of the active dataset, newest last. */
  importReports: ImportSession[];
  /** An opened past report, or null when none is open. */
  importReportSession: ImportSession | null;
  /** The acting user's role in the active project (null = not a member). */
  importRole: ProjectRole | null;
  /** True once the role has been loaded for the active project. */
  importRoleLoaded: boolean;
  /** True while an async import action is in flight. */
  importWorking: boolean;
  /** Current progress, or null when idle. */
  importProgress: ImportProgress | null;
  /** Last import failure, or null. */
  importError: string | null;
  /** True when the last preview failure was the CRS-less dataset case (§4.7). */
  importNeedsCrsAdoption: boolean;
}

export interface ImportStateActions {
  /** Start a fresh import (clears any previous transient state). */
  startImport: () => void;
  /** Leave the wizard without importing (file/mapping/report steps). */
  closeImportWizard: () => void;
  /** Move the wizard to a step (backwards only — mapping → file). */
  setImportStep: (step: ImportWizardStep) => void;
  /** Read a picked file: detect format, parse headers, detect mapping. */
  pickImportFile: (file: File) => Promise<void>;
  /** Declare the file CRS for step 1 (must be a catalog id). */
  setImportFileCrs: (crsId: string) => void;
  /** Replace the current mapping (user correction in step 2). */
  setImportMapping: (mapping: ImportMapping) => void;
  /** Continue from step 1 to step 2 (file + file CRS must be set). */
  goToImportMapping: () => void;
  /** Run the dry-run preview (step 2 → step 3). */
  runImportPreview: () => Promise<void>;
  /** Confirm the preview: atomic commit (step 3 → step 4). */
  commitImportPreview: () => Promise<void>;
  /** Cancel the current preview session and leave the wizard. */
  cancelImportPreview: () => Promise<void>;
  /** Adopt the file CRS on a CRS-less dataset (§4.7), then continue. */
  adoptImportCrs: () => Promise<void>;
  /** Decline the CRS adoption: the import is rejected (FR-09). */
  declineImportCrs: () => void;
  /** Clear all transient import state (dataset/project switch, reset). */
  clearImport: () => void;
}

export type ImportState = ImportStateData & ImportStateActions;

export function initialImportData(): ImportStateData {
  return {
    importStep: "idle",
    importFile: null,
    importHeaders: null,
    importFieldCount: 0,
    importRowCount: 0,
    importMapping: null,
    importPreview: null,
    importReports: [],
    importReportSession: null,
    importRole: null,
    importRoleLoaded: false,
    importWorking: false,
    importProgress: null,
    importError: null,
    importNeedsCrsAdoption: false,
  };
}

/** The active (project, dataset) pair, or null when none is selected. */
export function resolveImportContext(
  get: StoreApi<SurvemState>["getState"],
): { projectId: string; datasetId: string } | null {
  const { activeProjectId, activeDatasetId } = get();
  if (activeProjectId === null || activeDatasetId === null) {
    return null;
  }
  return { projectId: activeProjectId, datasetId: activeDatasetId };
}

/** Shared wording for actions that need an active dataset. */
export function noActiveDatasetError(): string {
  return "no active dataset — select a dataset before importing";
}

/**
 * Build the import slice bound to one Dexie instance. `set`/`get`
 * are the full SURVEM store's — the slice reads the active
 * project/dataset and the acting user from them, and calls the
 * store's own `loadPoints` / `refreshDatasets` after mutations.
 */
export function createImportState(
  dbInstance: SurvemDb,
  set: StoreApi<SurvemState>["setState"],
  get: StoreApi<SurvemState>["getState"],
): ImportState {
  function activeContext(): {
    projectId: string;
    datasetId: string;
  } | null {
    return resolveImportContext(get);
  }

  /**
   * Clear the wizard flow while KEEPING the loaded role: the role
   * belongs to the (project, actor) context, not to one import run.
   * Resetting it would leave the wizard stuck on "Loading import
   * access…" — the wizard effect only reloads the role when the
   * project, dataset or actor changes, and none of those change on
   * cancel/close. A project switch still reloads it via that effect.
   */
  function resetImportState(
    overrides: Partial<ImportStateData> = {},
  ): void {
    const { importRole, importRoleLoaded } = get();
    set({
      ...initialImportData(),
      importRole,
      importRoleLoaded,
      ...overrides,
    });
  }

  /** The dataset record for the active dataset, or null. */
  function activeDataset() {
    const { activeDatasetId, datasets } = get();
    if (activeDatasetId === null) return null;
    return datasets.find((d) => d.id === activeDatasetId) ?? null;
  }

  return {
    ...initialImportData(),

    startImport: () => {
      resetImportState({ importStep: "file" });
    },

    closeImportWizard: () => {
      resetImportState();
    },

    setImportStep: (step) => {
      set({ importStep: step, importError: null });
    },

    pickImportFile: async (file) => {
      // A new file discards any previous preview/report.
      set({
        importWorking: true,
        importProgress: { label: "Reading file…", totalRows: null },
        importError: null,
        importPreview: null,
        importReportSession: null,
      });
      const read = await readPickedFile(file);
      if (!read.ok) {
        set({
          importWorking: false,
          importProgress: null,
          importError: read.errors.join("; "),
        });
        return;
      }
      set({
        importFile: read.value.file,
        importHeaders: read.value.headers,
        importFieldCount: read.value.fieldCount,
        importRowCount: read.value.rowCount,
        importMapping: read.value.mapping,
        importWorking: false,
        importProgress: null,
        importError: null,
      });
    },

    setImportFileCrs: (crsId) => {
      if (findCrsById(crsId) === undefined) {
        set({ importError: `unknown CRS "${crsId}" — pick one from the catalog` });
        return;
      }
      const { importFile } = get();
      if (importFile === null) return;
      set({ importFile: { ...importFile, fileCrs: crsId }, importError: null });
    },

    setImportMapping: (mapping) => {
      set({ importMapping: mapping, importError: null });
    },

    goToImportMapping: () => {
      const { importFile } = get();
      if (importFile === null) {
        set({ importError: "choose a file before continuing" });
        return;
      }
      if (importFile.fileCrs === "") {
        set({ importError: "declare the file CRS before continuing (D-18)" });
        return;
      }
      const dataset = activeDataset();
      if (dataset !== null && dataset.crs === undefined) {
        // The dataset has no CRS yet (§4.7): the wizard offers the
        // adoption in step 1 instead of letting the preview fail.
        set({
          importNeedsCrsAdoption: true,
          importError:
            `dataset ${dataset.name} has no declared CRS — adopt the file CRS ${importFile.fileCrs} as a metadata edit before importing (FR-09, §4.7)`,
        });
        return;
      }
      set({ importStep: "mapping", importError: null });
    },

    runImportPreview: async () => {
      const context = activeContext();
      if (context === null) {
        set({ importError: noActiveDatasetError() });
        return;
      }
      const { importFile, importMapping, importRowCount } = get();
      if (importFile === null || importMapping === null) {
        set({ importError: "choose a file and a mapping before previewing" });
        return;
      }
      if (importFile.fileCrs === "") {
        set({ importError: "declare the file CRS before previewing (D-18)" });
        return;
      }
      const dataset = activeDataset();
      if (dataset !== null && dataset.crs === undefined) {
        // Pre-check mirrors the data layer (FR-09).
        set({
          importNeedsCrsAdoption: true,
          importError:
            `dataset ${dataset.name} has no declared CRS — adopt the file CRS ${importFile.fileCrs} as a metadata edit before importing (FR-09, §4.7)`,
        });
        return;
      }
      set({
        importWorking: true,
        importProgress: {
          label: `Validating ${importRowCount} rows…`,
          totalRows: importRowCount,
        },
        importError: null,
      });
      const result = await previewImport(
        context.projectId,
        context.datasetId,
        {
          fileName: importFile.fileName,
          fileSizeBytes: importFile.fileSizeBytes,
          bytes: importFile.bytes,
          format: importFile.format,
          fileCrs: importFile.fileCrs,
          mapping: importMapping,
        },
        dbInstance,
        get().actingUserId,
      );
      if (!result.ok) {
        const message = result.errors.join("; ");
        set({
          importWorking: false,
          importProgress: null,
          importError: message,
          // Backstop: if the data layer rejected a CRS-less dataset,
          // surface the adoption offer instead of a bare failure.
          importNeedsCrsAdoption: message.includes("has no declared CRS"),
        });
        return;
      }
      set({
        importPreview: result.value,
        importStep: "preview",
        importWorking: false,
        importProgress: null,
        importError: null,
      });
    },

    commitImportPreview: async () => {
      const context = activeContext();
      if (context === null) {
        set({ importError: noActiveDatasetError() });
        return;
      }
      const { importPreview } = get();
      if (importPreview === null) {
        set({ importError: "no preview to commit — run the preview first" });
        return;
      }
      set({
        importWorking: true,
        importProgress: {
          label: `Committing ${importPreview.points.length} points…`,
          totalRows: importPreview.points.length,
        },
        importError: null,
      });
      const result = await commitImport(
        context.projectId,
        context.datasetId,
        importPreview.session.id,
        importPreview.points,
        dbInstance,
        get().actingUserId,
      );
      if (!result.ok) {
        // The session stays `preview` and nothing was written (§5.2).
        set({
          importWorking: false,
          importProgress: null,
          importError: result.errors.join("; "),
        });
        return;
      }
      set({
        importPreview: {
          session: result.value.session,
          points: result.value.points,
          warnings: importPreview.warnings,
        },
        importStep: "report",
        importWorking: false,
        importProgress: null,
        importError: null,
      });
      // Reload the first page and the dataset list, then the reports.
      await get().loadPoints(0, false);
      await get().refreshDatasets();
      await get().loadImportReports();
    },

    cancelImportPreview: async () => {
      const context = activeContext();
      const { importPreview } = get();
      if (context === null || importPreview === null) {
        resetImportState();
        return;
      }
      set({ importWorking: true, importError: null });
      const result = await cancelImport(
        context.projectId,
        context.datasetId,
        importPreview.session.id,
        dbInstance,
        get().actingUserId,
      );
      if (!result.ok) {
        // The session could not be cancelled (already committed, or
        // a role error): say so and stay on the preview.
        set({
          importWorking: false,
          importError: result.errors.join("; "),
        });
        return;
      }
      resetImportState();
      await get().loadImportReports();
    },

    adoptImportCrs: async () => {
      const context = activeContext();
      if (context === null) {
        set({ importError: noActiveDatasetError() });
        return;
      }
      const { importFile } = get();
      if (importFile === null || importFile.fileCrs === "") {
        set({ importError: "choose the file CRS first, then adopt it" });
        return;
      }
      const crs = findCrsById(importFile.fileCrs);
      if (crs === undefined) {
        set({
          importError: `unknown CRS "${importFile.fileCrs}" — pick one from the catalog`,
        });
        return;
      }
      set({ importWorking: true, importError: null });
      const result = await updateDataset(
        context.projectId,
        context.datasetId,
        { crs },
        dbInstance,
        get().actingUserId,
      );
      if (!result.ok) {
        set({
          importWorking: false,
          importError: result.errors.join("; "),
        });
        return;
      }
      // A CRS adoption is a metadata edit: no version bump (§4.7 —
      // `updateDataset` only bumps on `dataChanged: true`).
      await get().refreshDatasets();
      set({
        importWorking: false,
        importNeedsCrsAdoption: false,
        importError: null,
      });
    },

    declineImportCrs: () => {
      const { importFile } = get();
      set({
        importNeedsCrsAdoption: false,
        importError:
          importFile === null
            ? "this dataset has no declared CRS — importing is rejected until one is declared (FR-09)"
            : `this dataset has no declared CRS — importing is rejected until the file CRS ${importFile.fileCrs} is declared (FR-09)`,
      });
    },

    clearImport: () => {
      resetImportState();
    },
  };
}

/** True when the acting user may start an import (Admin/Engineer, §6.5). */
export function canStartImport(role: ProjectRole | null): boolean {
  if (role === null) return false;
  return canPerform("importPoints", role);
}
