/**
 * Import CRS-adoption slice — SURVEM-PS-03 P-05 (§4.7), split out
 * in the P-08 fixes (m8).
 *
 * Split out of lib/import-store.ts (Baseline rule: split a module
 * before it crosses 500 lines): adopting the file CRS on a
 * CRS-less dataset — a metadata edit, no version bump — and
 * declining it. The wizard flow itself (file → mapping → preview
 * → commit) lives in lib/import-store.ts; the read side in
 * lib/import-reports-store.ts; all slices merge in lib/store.ts,
 * like the points slice.
 */

import type { StoreApi } from "zustand";
import { findCrsById } from "./crs";
import { updateDataset } from "./datasets";
import type { SurvemDb } from "./db";
import {
  noActiveDatasetError,
  resolveImportContext,
} from "./import-store";
import type { SurvemState } from "./store";

/** The CRS-adoption import actions (merged into the store slice). */
export interface ImportCrsStateActions {
  /** Adopt the file CRS on a CRS-less dataset (§4.7), then continue. */
  adoptImportCrs: () => Promise<void>;
  /** Decline the CRS adoption: the import is rejected (FR-09). */
  declineImportCrs: () => void;
}

/**
 * Build the CRS slice bound to one Dexie instance. `set`/`get`
 * are the full SURVEM store's — the actions read the active
 * project/dataset and the acting user from them.
 */
export function createImportCrsState(
  dbInstance: SurvemDb,
  set: StoreApi<SurvemState>["setState"],
  get: StoreApi<SurvemState>["getState"],
): ImportCrsStateActions {
  return {
    adoptImportCrs: async () => {
      const context = resolveImportContext(get);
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
  };
}
