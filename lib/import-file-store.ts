/**
 * Import file-step slice — SURVEM-PS-03 P-05 (§6.4), split out
 * in the P-08 fixes (m8).
 *
 * Split out of lib/import-store.ts (Baseline rule: split a module
 * before it crosses 500 lines): the wizard's step-1 actions —
 * picking a file, declaring its CRS, and overriding its delimiter.
 * The wizard flow itself (mapping → preview → commit) lives in
 * lib/import-store.ts; the CRS adoption in
 * lib/import-crs-store.ts; the read side in
 * lib/import-reports-store.ts; all slices merge in lib/store.ts,
 * like the points slice.
 *
 * These actions never touch Dexie: the file is read and parsed
 * locally (lib/import-file.ts), and the mapping suggestion comes
 * from the parse. The data layer re-parses the same bytes in
 * `previewImport`, so this local parse is only ever a preview of
 * the real one.
 */

import type { StoreApi } from "zustand";
import { findCrsById } from "./crs";
import { readPickedFile, reparseWithDelimiter } from "./import-file";
import type { ImportDelimiter } from "./import-parse";
import type { SurvemState } from "./store";

/** The file-step import actions (merged into the store slice). */
export interface ImportFileStateActions {
  /** Read a picked file: detect format, parse headers, detect mapping. */
  pickImportFile: (file: File) => Promise<void>;
  /** Declare the file CRS for step 1 (must be a catalog id). */
  setImportFileCrs: (crsId: string) => void;
  /**
   * Override the delimiter for step 1 (M3, §4.5); null means
   * auto-detect. Re-parses the picked file with the new delimiter
   * (or stores the choice when no file is picked yet).
   */
  setImportDelimiter: (delimiter: ImportDelimiter | null) => Promise<void>;
}

/**
 * Build the file-step slice. `set`/`get` are the full SURVEM
 * store's — the actions read and write the import state fields
 * defined in lib/import-store.ts.
 */
export function createImportFileState(
  set: StoreApi<SurvemState>["setState"],
  get: StoreApi<SurvemState>["getState"],
): ImportFileStateActions {
  return {
    pickImportFile: async (file) => {
      // A new file discards any previous preview/report.
      set({
        importWorking: true,
        importProgress: { label: "Reading file…", totalRows: null },
        importError: null,
        importPreview: null,
        importReportSession: null,
      });
      // The delimiter override (M3) survives a new pick within the
      // same import run — the user is importing a batch of similar
      // files; a fresh run resets it via `resetImportState`.
      const read = await readPickedFile(
        file,
        get().importDelimiter ?? undefined,
      );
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
        importDetectedDelimiter: read.value.delimiter,
        importSampleRows: read.value.sampleRows,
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

    setImportDelimiter: async (delimiter) => {
      const {
        importFile,
        importHeaders,
        importFieldCount,
        importRowCount,
        importMapping,
        importDetectedDelimiter,
        importSampleRows,
      } = get();
      set({ importDelimiter: delimiter });
      if (importFile === null || importMapping === null) {
        // No file picked yet: the choice applies at pick time.
        return;
      }
      // Re-parse the stored bytes with the new override (M3): the
      // user can correct a misdetection without re-picking the
      // file. The mapping is re-suggested — a new parse invalidates
      // any mapping from the old one — and the file CRS is kept.
      const reparsed = reparseWithDelimiter(
        {
          file: importFile,
          headers: importHeaders,
          fieldCount: importFieldCount,
          rowCount: importRowCount,
          mapping: importMapping,
          delimiter: importDetectedDelimiter,
          sampleRows: importSampleRows,
        },
        delimiter,
      );
      if (!reparsed.ok) {
        // Keep the previous (still valid) parse; the user can pick
        // another delimiter.
        set({ importError: reparsed.errors.join("; ") });
        return;
      }
      set({
        importFile: reparsed.value.file,
        importHeaders: reparsed.value.headers,
        importFieldCount: reparsed.value.fieldCount,
        importRowCount: reparsed.value.rowCount,
        importMapping: reparsed.value.mapping,
        importDetectedDelimiter: reparsed.value.delimiter,
        importSampleRows: reparsed.value.sampleRows,
        importPreview: null,
        importError: null,
      });
    },
  };
}
