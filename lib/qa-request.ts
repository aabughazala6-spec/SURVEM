/**
 * QA/QC request builder — SURVEM-PS-06 P-04 (§6.4).
 *
 * Split out of `lib/qa-store.ts` by the 500-line rule, the same
 * shape as `lib/traverse-request.ts` (PS-05 P-04): the pure
 * form-inputs → `QaParameters` translation, with the light UI-level
 * validation (non-numeric parameter text). Bounds validation stays
 * in the pure layer (`validateQaParameters` — a parameter outside
 * its declared bounds is a named error before any check runs,
 * §5.3); this module only shapes what the user typed.
 */

import {
  DEFAULT_QA_PARAMETERS,
  type QaCheckId,
  type QaParameters,
} from "./qa-types";
import type { ValidationResult } from "./validation";

/** Numeric parameter fields, as typed (parsed at evaluate time). */
export type QaNumericParameterField =
  | "proximityRadiusM"
  | "zOutlierThreshold"
  | "zOutlierMinSample"
  | "accuracyHorizontalLimitM"
  | "accuracyVerticalLimitM"
  | "closureAngularArcsecPerSqrtN"
  | "closureLinearRatio"
  | "levelingToleranceMmPerSqrtKm"
  | "levelingToleranceMmPerSqrtSetup";

/** Raw form inputs: enabled checks + numeric strings as typed. */
export interface QaFormInputs {
  enabledChecks: QaCheckId[];
  proximityRadiusM: string;
  zOutlierThreshold: string;
  zOutlierMinSample: string;
  accuracyHorizontalLimitM: string;
  accuracyVerticalLimitM: string;
  closureAngularArcsecPerSqrtN: string;
  closureLinearRatio: string;
  levelingToleranceMmPerSqrtKm: string;
  levelingToleranceMmPerSqrtSetup: string;
}

/** Defaults from §4.4, as form text. */
export function initialQaInputs(): QaFormInputs {
  const d = DEFAULT_QA_PARAMETERS;
  return {
    enabledChecks: [...d.enabledChecks],
    proximityRadiusM: String(d.proximityRadiusM),
    zOutlierThreshold: String(d.zOutlierThreshold),
    zOutlierMinSample: String(d.zOutlierMinSample),
    accuracyHorizontalLimitM: String(d.accuracyHorizontalLimitM),
    accuracyVerticalLimitM: String(d.accuracyVerticalLimitM),
    closureAngularArcsecPerSqrtN: String(d.closureAngularArcsecPerSqrtN),
    closureLinearRatio: String(d.closureLinearRatio),
    levelingToleranceMmPerSqrtKm: String(d.levelingToleranceMmPerSqrtKm),
    levelingToleranceMmPerSqrtSetup: String(
      d.levelingToleranceMmPerSqrtSetup,
    ),
  };
}

const FIELD_LABELS: Record<QaNumericParameterField, string> = {
  proximityRadiusM: "proximity radius",
  zOutlierThreshold: "z-outlier threshold",
  zOutlierMinSample: "z-outlier minimum sample",
  accuracyHorizontalLimitM: "horizontal accuracy limit",
  accuracyVerticalLimitM: "vertical accuracy limit",
  closureAngularArcsecPerSqrtN: "angular closure tolerance",
  closureLinearRatio: "linear closure ratio",
  levelingToleranceMmPerSqrtKm: "leveling tolerance per sqrt km",
  levelingToleranceMmPerSqrtSetup: "leveling tolerance per sqrt setup",
};

/** Parse one numeric field, or fail with a clear message. */
function parseField(
  inputs: QaFormInputs,
  field: QaNumericParameterField,
  errors: string[],
): number {
  const text = inputs[field].trim();
  const value = Number(text);
  if (text.length === 0 || !Number.isFinite(value)) {
    errors.push(`QA parameter ${FIELD_LABELS[field]} must be a number`);
    return Number.NaN;
  }
  return value;
}

/**
 * Shape the form into `QaParameters`. Only non-numeric text fails
 * here; bounds (radius ≤ 0, min sample < 3, empty enabledChecks…)
 * are the pure layer's named `invalid QA parameter` errors (§5.3),
 * surfaced verbatim by the store — never silently corrected.
 */
export function buildQaParameters(
  inputs: QaFormInputs,
): ValidationResult<QaParameters> {
  const errors: string[] = [];
  const parameters: QaParameters = {
    enabledChecks: [...inputs.enabledChecks],
    proximityRadiusM: parseField(inputs, "proximityRadiusM", errors),
    zOutlierThreshold: parseField(inputs, "zOutlierThreshold", errors),
    zOutlierMinSample: parseField(inputs, "zOutlierMinSample", errors),
    accuracyHorizontalLimitM: parseField(
      inputs,
      "accuracyHorizontalLimitM",
      errors,
    ),
    accuracyVerticalLimitM: parseField(
      inputs,
      "accuracyVerticalLimitM",
      errors,
    ),
    closureAngularArcsecPerSqrtN: parseField(
      inputs,
      "closureAngularArcsecPerSqrtN",
      errors,
    ),
    closureLinearRatio: parseField(inputs, "closureLinearRatio", errors),
    levelingToleranceMmPerSqrtKm: parseField(
      inputs,
      "levelingToleranceMmPerSqrtKm",
      errors,
    ),
    levelingToleranceMmPerSqrtSetup: parseField(
      inputs,
      "levelingToleranceMmPerSqrtSetup",
      errors,
    ),
  };
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: parameters };
}
