/**
 * Localized display lines composed from data-layer values —
 * SURVEM-PS-11 P-06. English output is byte-identical to the
 * lib/qa-result.ts helpers they mirror (qaStalenessText,
 * formatQaParameters); those helpers stay untouched for their
 * other callers/tests, and only the panel display localizes.
 */

import type { QaParameters } from "../qa-types";
import { QA_CHECK_KEYS } from "./enum-keys";
import type { TranslateFn } from "./index";

export function qaStaleness(
  t: TranslateFn,
  runDatasetVersion: number,
  currentDatasetVersion: number | null,
): string {
  if (
    currentDatasetVersion === null ||
    currentDatasetVersion === runDatasetVersion
  ) {
    return t("qa.stalenessCurrent", { version: runDatasetVersion });
  }
  return t("qa.stalenessStale", {
    version: runDatasetVersion,
    current: currentDatasetVersion,
  });
}

export function qaParameters(t: TranslateFn, parameters: QaParameters): string {
  const checks = parameters.enabledChecks
    .map((checkId) => t(QA_CHECK_KEYS[checkId]))
    .join(", ");
  const parts = [
    t("qa.paramsChecks", { checks }),
    t("qa.paramsProximity", { value: parameters.proximityRadiusM }),
    t("qa.paramsZThreshold", { value: parameters.zOutlierThreshold }),
    t("qa.paramsZMinSample", { value: parameters.zOutlierMinSample }),
    t("qa.paramsHorizontal", { value: parameters.accuracyHorizontalLimitM }),
    t("qa.paramsVertical", { value: parameters.accuracyVerticalLimitM }),
    t("qa.paramsClosureAngular", {
      value: parameters.closureAngularArcsecPerSqrtN,
    }),
    t("qa.paramsClosureLinear", {
      value: parameters.closureLinearRatio.toLocaleString("en-US"),
    }),
  ];
  // PS-12 AC-10: stored pre-PS-12 runs carry no leveling
  // coefficients — omit them, never print undefined.
  if (
    parameters.levelingToleranceMmPerSqrtKm !== undefined &&
    parameters.levelingToleranceMmPerSqrtSetup !== undefined
  ) {
    parts.push(
      t("qa.paramsLeveling", {
        km: parameters.levelingToleranceMmPerSqrtKm,
        setup: parameters.levelingToleranceMmPerSqrtSetup,
      }),
    );
  }
  return parts.join(" • ");
}

import type { ExportParameters, ExportRecord } from "../export-types";
import {
  EXPORT_FORMAT_KEYS,
  EXPORT_KIND_KEYS,
  VALIDATION_STATUS_KEYS,
} from "./enum-keys";

/** Mirror of formatExportParameters (lib/export-result.ts). */
export function exportParameters(
  t: TranslateFn,
  parameters: ExportParameters,
): string {
  const parts = [
    t(EXPORT_KIND_KEYS[parameters.kind]),
    t(EXPORT_FORMAT_KEYS[parameters.format]),
  ];
  if (
    parameters.includeArchived &&
    (parameters.kind === "points" || parameters.kind === "observations")
  ) {
    parts.push(t("export.paramsArchived"));
  }
  if (parameters.runId !== undefined && parameters.runId !== null) {
    parts.push(t("export.paramsSourceRun", { id: parameters.runId }));
  }
  if (parameters.conversion !== undefined) {
    const c = parameters.conversion;
    parts.push(
      t("export.paramsConverted", {
        source: c.sourceCrs,
        target: c.targetCrs,
        version: c.parameterSetVersion,
        status: t(VALIDATION_STATUS_KEYS[c.validationStatus]),
      }),
    );
  } else if (parameters.targetCrs !== undefined) {
    parts.push(t("export.paramsTargetCrs", { crs: parameters.targetCrs }));
  }
  if (parameters.format === "dxf") {
    parts.push(
      parameters.includeLabels
        ? t("export.paramsLabels", { height: parameters.labelHeightM })
        : t("export.paramsNoLabels"),
    );
  }
  return parts.join(" • ");
}

/** Mirror of exportRecordSummary; the ISO timestamp stays LTR data. */
export function exportRecordSummary(
  t: TranslateFn,
  record: ExportRecord,
): string {
  return t("export.recordSummary", {
    count: record.recordCount,
    version: record.datasetVersion,
    crs: record.crs ?? t("export.noDeclaredCrs"),
    bytes: record.fileSizeBytes,
    hash: record.fileHash.slice(0, 12),
    by: record.createdBy,
    when: new Date(record.createdAt).toISOString(),
  });
}
