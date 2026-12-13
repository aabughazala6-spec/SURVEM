/**
 * Export request builder — SURVEM-PS-07 P-04 (§6.4).
 *
 * Split out of `lib/export-store.ts` by the 500-line rule, the
 * same shape as `lib/qa-request.ts` (PS-06 P-04): the pure
 * form-inputs → `ExportParameters` translation, with the light
 * UI-level validation (non-numeric label-height text). Bounds and
 * combination validation stay in the pure layer (`assessExport` —
 * a parameter outside its declared bounds or an invalid
 * format/kind combination is a named error at preview, §5.6);
 * this module only shapes what the user chose.
 *
 * It also carries the format-eligibility display rule (§6.4):
 * formats ineligible for the dataset CRS or the chosen kind are
 * shown DISABLED with their reason, never hidden. The reasons
 * mirror the assessment's named errors (D-68/D-66) in short form;
 * the preview remains the authority — disabling here is display
 * only, and a stale CRS read can never let an ineligible export
 * through, because `previewExport` re-checks eligibility in the
 * data layer.
 */

import {
  DEFAULT_EXPORT_PARAMETERS,
  type ExportFormat,
  type ExportKind,
  type ExportParameters,
} from "./export-types";
import type { CrsDescriptor } from "./types";
import type { ValidationResult } from "./validation";

/** Raw form inputs: choices as selected, label height as typed. */
export interface ExportFormInputs {
  format: ExportFormat;
  kind: ExportKind;
  includeArchived: boolean;
  /** Source run id for the run kinds; "" = every run (D-66). */
  runId: string;
  includeLabels: boolean;
  labelHeightM: string;
}

/** Defaults from §4.3, as form inputs. */
export function initialExportInputs(): ExportFormInputs {
  const d = DEFAULT_EXPORT_PARAMETERS;
  return {
    format: d.format,
    kind: d.kind,
    includeArchived: d.includeArchived,
    runId: "",
    includeLabels: d.includeLabels,
    labelHeightM: String(d.labelHeightM),
  };
}

/**
 * Shape the form into `ExportParameters`. Only non-numeric label
 * height fails here; bounds (≤ 0, over the cap) and invalid
 * combinations are the pure layer's named errors (§5.6), surfaced
 * verbatim at preview — never silently corrected.
 */
export function buildExportParameters(
  inputs: ExportFormInputs,
): ValidationResult<ExportParameters> {
  // The height text is parsed only where it affects content
  // (DXF with labels on, P-07 m7): garbage typed before switching
  // format must not become an invisible trap in a hidden input.
  const heightApplies = inputs.format === "dxf" && inputs.includeLabels;
  const text = inputs.labelHeightM.trim();
  const labelHeightM = heightApplies
    ? Number(text)
    : DEFAULT_EXPORT_PARAMETERS.labelHeightM;
  if (
    heightApplies &&
    (text.length === 0 || !Number.isFinite(labelHeightM))
  ) {
    return {
      ok: false,
      errors: ["export parameter DXF label height must be a number"],
    };
  }
  return {
    ok: true,
    value: {
      format: inputs.format,
      kind: inputs.kind,
      includeArchived: inputs.includeArchived,
      ...(inputs.runId.length > 0 ? { runId: inputs.runId } : {}),
      includeLabels: inputs.includeLabels,
      labelHeightM,
    },
  };
}

/**
 * Why a format cannot be chosen for this kind + dataset CRS, or
 * null when it can (§6.4 display rule). Mirrors D-66 (DXF/KML/XYZ
 * are points-only) and D-68 (KML geographic only, DXF projected
 * metres only, tabular any CRS). The preview assessment is the
 * authority; this only explains a disabled option.
 */
export function exportFormatBlockReason(
  format: ExportFormat,
  kind: ExportKind,
  crs: CrsDescriptor | null,
): string | null {
  if (kind !== "points" && format !== "csv" && format !== "txt") {
    return `${format.toUpperCase()} export is points-only; ${kind} exports as CSV/TXT`;
  }
  if (format === "kml" && crs?.family !== "wgs84-geographic") {
    return crs === null
      ? "KML requires a declared WGS84 geographic CRS (EPSG:4326); this dataset has no declared CRS and export never converts coordinates"
      : `KML requires WGS84 geographic coordinates (EPSG:4326); this dataset is ${crs.id} and export never converts coordinates`;
  }
  if (
    format === "dxf" &&
    (crs === null || crs.family === "wgs84-geographic")
  ) {
    return crs === null
      ? "DXF requires a declared projected CRS in metres; this dataset has no declared CRS"
      : `DXF requires a projected CRS in metres; this dataset is geographic (${crs.id})`;
  }
  return null;
}
