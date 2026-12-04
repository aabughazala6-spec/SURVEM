/**
 * Dataset versioning rule — SURVEM-PS-01 §4.2 / §5.2.
 *
 * Approved decision D-03 (2026-12-03, human owner):
 * `Dataset.version` increments ONLY on a DOCUMENTED MATERIAL CHANGE to
 * the engineering data — i.e. the data the dataset holds actually
 * changed: points added / modified / removed, a new import, or derived
 * results. Metadata-only edits (name, description, owner) MUST NOT bump
 * the version.
 *
 * Why: every Calculation and QA/QC result records `datasetId` +
 * `datasetVersion` (§4.3). If the version moved on every save, the number
 * would stop meaning "which data did this result run against" and
 * reproducibility would be lost (AC-08).
 *
 * F-04 (owner decision 2026-12-04): "documented" is boundary-only —
 * the changeNote is required and validated at the edit boundary (see
 * validateDatasetEdit, called from lib/datasets.ts) but is not stored;
 * a version-history table is deferred to a later spec.
 *
 * The data-layer (P-03) and store (P-04) must route every Dataset edit
 * through `nextVersion()` — never increment the version anywhere else.
 */

/** What changed in a Dataset edit. */
export interface DatasetEdit {
  /**
   * True when the engineering data itself changed (points, import,
   * derived results). False / absent for metadata-only edits.
   */
  dataChanged?: boolean;
  /**
   * Human-readable note describing the material change, e.g.
   * "imported 1,240 points from total-station file TS-014".
   * REQUIRED whenever dataChanged is true — a material change must be
   * documented (D-03), otherwise the edit is rejected.
   */
  changeNote?: string;
}

export type EditValidation =
  | { ok: true }
  | { ok: false; errors: string[] };

/**
 * A material change without a documenting note is not a valid edit.
 * Metadata-only edits need no note.
 */
export function validateDatasetEdit(edit: DatasetEdit): EditValidation {
  if (edit.dataChanged === true) {
    if (typeof edit.changeNote !== "string" || edit.changeNote.trim().length === 0) {
      return {
        ok: false,
        errors: [
          "a material change to a Dataset must be documented with a changeNote (D-03)",
        ],
      };
    }
  }
  return { ok: true };
}

/** True only when the edit changed the engineering data (D-03). */
export function isMaterialChange(edit: DatasetEdit): boolean {
  return edit.dataChanged === true;
}

/**
 * The single place that computes the next version.
 * Material change -> current + 1. Anything else -> unchanged.
 */
export function nextVersion(currentVersion: number, edit: DatasetEdit): number {
  return isMaterialChange(edit) ? currentVersion + 1 : currentVersion;
}
