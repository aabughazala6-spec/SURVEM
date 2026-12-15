/**
 * QA/QC display helpers — SURVEM-PS-06 P-04 (§5.4, §6.4).
 *
 * Labels for the catalogue/verdict/severity/status enums and the
 * rounded display of measured values. Rounding is display-only
 * (§5.4): distances and sigmas 3 decimals, modified z-score 2,
 * angular misclosure in arc-seconds with 1 decimal, relative
 * precision as an integer ratio. The full stored value shows on
 * request (`fullPrecision`), exactly the traverse-result pattern.
 * A skipped check is always shown with its declared reason — the
 * panel never claims a check that did not run (PS-05 P-07 m3
 * lesson, invariant 6).
 */

import type {
  QaAffectedRecord,
  QaCheckId,
  QaCheckStatus,
  QaIssueStatus,
  QaMeasured,
  QaMeasuredValue,
  QaParameters,
  QaSeverity,
  QaVerdict,
} from "./qa-types";

export const QA_CHECK_LABELS: Record<QaCheckId, string> = {
  "coordinate-range": "Coordinate range",
  "attribute-completeness": "Attribute completeness",
  "duplicate-proximity": "Duplicate proximity",
  "z-outlier": "Elevation z-outlier (MAD)",
  "height-kind-mix": "Height-kind mix",
  "traverse-closure": "Traverse closure",
  "accuracy-verdict": "Accuracy verdict",
  "unit-crs": "Units / CRS consistency",
  "observation-consistency": "Observation consistency",
  "leveling-closure": "Leveling closure",
  "asbuilt-deviation": "As-built deviation",
  "surface-coverage": "Surface coverage",
  "volume-consistency": "Volume consistency",
  "field-handoff": "Field handoff",
};

export const QA_VERDICT_LABELS: Record<QaVerdict, string> = {
  pass: "Pass",
  "pass-with-warnings": "Pass with warnings",
  fail: "Fail",
};

export const QA_CHECK_STATUS_LABELS: Record<QaCheckStatus, string> = {
  pass: "Pass",
  warning: "Warning",
  fail: "Fail",
  skipped: "Skipped",
};

export const QA_SEVERITY_LABELS: Record<QaSeverity, string> = {
  error: "Error",
  warning: "Warning",
  info: "Info",
};

export const QA_ISSUE_STATUS_LABELS: Record<QaIssueStatus, string> = {
  open: "Open",
  acknowledged: "Acknowledged",
  resolved: "Resolved",
};

/** Decimals for a measured key under §5.4, or null = show as-is. */
function decimalsForKey(key: string): number | null {
  if (key === "modifiedZScore" || key === "threshold") return 2;
  if (key.endsWith("Arcsec")) return 1;
  if (
    key.endsWith("M") ||
    key === "easting" ||
    key === "northing" ||
    key === "elevation"
  ) {
    return 3;
  }
  return null;
}

/** One measured value, rounded per §5.4 or full on request. */
export function formatQaMeasuredValue(
  key: string,
  value: QaMeasuredValue,
  fullPrecision: boolean,
): string {
  if (value === null) {
    // An unbounded modified z-score (MAD = 0) is stored as null +
    // madZero (§5.2) — say so instead of showing a bare "null".
    return key === "modifiedZScore" ? "unbounded (MAD = 0)" : "—";
  }
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value !== "number") return String(value);
  if (key === "relativePrecision") {
    // §5.4 display is the integer ratio; full precision shows
    // the stored ratio itself (P-07 m2 — rounding first made
    // "Show full precision" a lie for this key).
    return fullPrecision
      ? `1:${value}`
      : `1:${Math.round(value).toLocaleString("en-US")}`;
  }
  if (fullPrecision) return String(value);
  const decimals = decimalsForKey(key);
  return decimals === null ? String(value) : value.toFixed(decimals);
}

/** `key: value` pairs for an issue's measured object, in key order. */
export function formatQaMeasured(
  measured: QaMeasured,
  fullPrecision: boolean,
): string {
  return Object.entries(measured)
    .map(
      ([key, value]) =>
        `${key}: ${formatQaMeasuredValue(key, value, fullPrecision)}`,
    )
    .join(" • ");
}

/** One affected record as text: `point A1`, `traverse run TR-01`… */
export function formatQaAffected(affected: QaAffectedRecord): string {
  if (affected.kind === "dataset") return "dataset";
  const kindLabel =
    affected.kind === "traverseRun"
      ? "traverse run"
      : affected.kind === "levelingRun"
        ? "leveling run"
        : affected.kind;
  return affected.code !== undefined
    ? `${kindLabel} ${affected.code}`
    : `${kindLabel} ${affected.id ?? ""}`.trim();
}

/**
 * Staleness line (D-61): the dataset version the run was computed
 * on vs the dataset's current version. A stale verdict is never
 * presented as current.
 */
export function qaStalenessText(
  runDatasetVersion: number,
  currentDatasetVersion: number | null,
): string {
  if (
    currentDatasetVersion === null ||
    currentDatasetVersion === runDatasetVersion
  ) {
    return `computed on dataset v${runDatasetVersion}`;
  }
  return `computed on dataset v${runDatasetVersion} — dataset is now v${currentDatasetVersion}`;
}

/**
 * The parameters that produced a verdict, as one audit line
 * (§4.1, P-07 m2): a saved run's context is stored in the
 * record, and the panel must show it — a reviewer should not
 * need to inspect storage to audit the verdict.
 */
export function formatQaParameters(parameters: QaParameters): string {
  const enabled = parameters.enabledChecks
    .map((checkId) => QA_CHECK_LABELS[checkId])
    .join(", ");
  const parts = [
    `checks: ${enabled}`,
    `proximity radius ${parameters.proximityRadiusM} m`,
    `z threshold ${parameters.zOutlierThreshold}`,
    `z min sample ${parameters.zOutlierMinSample}`,
    `horizontal sigma limit ${parameters.accuracyHorizontalLimitM} m`,
    `vertical sigma limit ${parameters.accuracyVerticalLimitM} m`,
    `closure angular ${parameters.closureAngularArcsecPerSqrtN}″√n`,
    `closure linear 1:${parameters.closureLinearRatio.toLocaleString("en-US")}`,
  ];
  // PS-12 AC-10: a stored pre-PS-12 run carries no leveling
  // coefficients — its audit line omits them rather than
  // printing undefined for parameters that never existed.
  if (
    parameters.levelingToleranceMmPerSqrtKm !== undefined &&
    parameters.levelingToleranceMmPerSqrtSetup !== undefined
  ) {
    parts.push(
      `leveling tolerance ${parameters.levelingToleranceMmPerSqrtKm}mm√K / ${parameters.levelingToleranceMmPerSqrtSetup}mm√n`,
    );
  }
  return parts.join(" • ");
}
