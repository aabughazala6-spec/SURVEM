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
 * mirror the assessment's named errors (D-68/D-66, PS-12 D-148
 * for leveling XYZ) in short form;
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
import { isConvertedExportBlocked } from "./crs-definitions";
import { isCrsId, type CrsId } from "./crs-types";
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
  /**
   * Converted-export target CRS (PS-09 D-95); "" = export in
   * the dataset CRS, no conversion.
   */
  targetCrs: string;
  /** Contour interval text for surface-contours (PS-16 D-201). */
  contourIntervalM: string;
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
    targetCrs: "",
    contourIntervalM: "1",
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
      // The target selector only exists for points + non-DXF
      // (P-08 m2): a value left over from before a kind/format
      // switch is hidden state and normalizes away here too,
      // exactly like the DXF label height above. An explicit
      // target reaching the data layer for DXF/non-points is
      // still a named invalid combination there.
      ...(inputs.kind === "points" &&
      inputs.format !== "dxf" &&
      inputs.format !== "landxml" &&
      isCrsId(inputs.targetCrs)
        ? { targetCrs: inputs.targetCrs as CrsId }
        : {}),
      ...(inputs.kind === "surface-contours"
        ? { contourIntervalM: Number(inputs.contourIntervalM.trim()) }
        : {}),
    },
  };
}

/**
 * Why a format cannot be chosen for this kind + dataset CRS, or
 * null when it can (§6.4 display rule). Mirrors D-66 (DXF/KML
 * points-only; XYZ points + leveling stations, D-148) and D-68
 * (KML geographic only, DXF projected
 * metres only, tabular any CRS). The preview assessment is the
 * authority; this only explains a disabled option.
 */
export function exportFormatBlockReason(
  format: ExportFormat,
  kind: ExportKind,
  crs: CrsDescriptor | null,
  targetCrs: string = "",
): string | null {
  if (kind === "surface-contours") {
    if (format !== "dxf") {
      return `${format.toUpperCase()} export cannot carry surface contours; surface-contours exports DXF only`;
    }
  } else if (
    kind !== "points" &&
    format !== "csv" &&
    format !== "txt" &&
    !(kind === "leveling-runs" && format === "xyz")
  ) {
    // Batch5 points-only formats fall through here too:
    // LandXML/GeoJSON/XLSX carry points coordinates only.
    return kind === "leveling-runs"
      ? `${format.toUpperCase()} export is points-only; leveling-runs exports as CSV/TXT/XYZ`
      : `${format.toUpperCase()} export is points-only; ${kind} exports as CSV/TXT`;
  }
  if (format === "kml" || format === "geojson") {
    const name = format === "kml" ? "KML" : "GeoJSON";
    // PS-09 D-95: KML from a projected dataset is an explicit
    // converted export to EPSG:4326; Egypt 1907 conversion is
    // blocked before ground-truth validation (D-99).
    const effective = targetCrs !== "" ? targetCrs : crs?.id;
    if (
      crs !== null &&
      isCrsId(crs.id) &&
      isCrsId(targetCrs) &&
      isConvertedExportBlocked(crs.id, targetCrs)
    ) {
      return "Egypt 1907 parameters are not ground-truth validated — converted export touching EPSG:22992 is blocked for every role until owner ground-truth validation is approved (D-99)";
    }
    if (effective !== "EPSG:4326") {
      return crs === null
        ? `${name} requires WGS84 geographic coordinates (EPSG:4326); this dataset has no declared CRS, so there is nothing to convert from`
        : `${name} requires WGS84 geographic coordinates (EPSG:4326); this dataset is ${crs.id} — choose target CRS EPSG:4326 for an explicit converted export`;
    }
  }
  if (
    (format === "dxf" || format === "landxml") &&
    (crs === null || crs.family === "wgs84-geographic")
  ) {
    const name = format === "dxf" ? "DXF" : "LandXML";
    return crs === null
      ? `${name} requires a declared projected CRS in metres; this dataset has no declared CRS`
      : `${name} requires a projected CRS in metres; this dataset is geographic (${crs.id})`;
  }
  return null;
}
