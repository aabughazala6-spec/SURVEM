/**
 * QA/QC parameters form — SURVEM-PS-06 P-04 (§4.4, §6.4, D-58).
 *
 * Enabled-check toggles + the numeric parameters, defaults
 * from §4.4. Editing any parameter clears the shown result in the
 * store (the result no longer matches the inputs). Bounds are not
 * enforced here: an out-of-bounds parameter is the pure layer's
 * named `invalid QA parameter` error (§5.3), surfaced verbatim —
 * never silently corrected in the form.
 */

"use client";

import type {
  QaFormInputs,
  QaNumericParameterField,
} from "../lib/qa-request";
import { QA_CHECK_KEYS } from "../lib/i18n/enum-keys";
import { useT } from "../lib/i18n/provider";
import { QA_CHECK_IDS, type QaCheckId } from "../lib/qa-types";

const NUMERIC_FIELDS: {
  field: QaNumericParameterField;
  labelKey:
    | "qa.param.proximityRadiusM"
    | "qa.param.zOutlierThreshold"
    | "qa.param.zOutlierMinSample"
    | "qa.param.accuracyHorizontalLimitM"
    | "qa.param.accuracyVerticalLimitM"
    | "qa.param.closureAngular"
    | "qa.param.closureLinearRatio"
    | "qa.param.levelingToleranceKm"
    | "qa.param.levelingToleranceSetup";
}[] = [
  { field: "proximityRadiusM", labelKey: "qa.param.proximityRadiusM" },
  { field: "zOutlierThreshold", labelKey: "qa.param.zOutlierThreshold" },
  { field: "zOutlierMinSample", labelKey: "qa.param.zOutlierMinSample" },
  {
    field: "accuracyHorizontalLimitM",
    labelKey: "qa.param.accuracyHorizontalLimitM",
  },
  {
    field: "accuracyVerticalLimitM",
    labelKey: "qa.param.accuracyVerticalLimitM",
  },
  {
    field: "closureAngularArcsecPerSqrtN",
    labelKey: "qa.param.closureAngular",
  },
  { field: "closureLinearRatio", labelKey: "qa.param.closureLinearRatio" },
  {
    field: "levelingToleranceMmPerSqrtKm",
    labelKey: "qa.param.levelingToleranceKm",
  },
  {
    field: "levelingToleranceMmPerSqrtSetup",
    labelKey: "qa.param.levelingToleranceSetup",
  },
];

export default function QaParametersForm({
  inputs,
  disabled,
  onCheckEnabled,
  onParameter,
  onReset,
}: {
  inputs: QaFormInputs;
  disabled: boolean;
  onCheckEnabled: (checkId: QaCheckId, enabled: boolean) => void;
  onParameter: (field: QaNumericParameterField, value: string) => void;
  onReset: () => void;
}) {
  const { t } = useT();
  return (
    <fieldset className="mt-4">
      <legend className="text-base font-semibold">{t("qa.checkParameters")}</legend>
      <div className="mt-2 space-y-1">
        {QA_CHECK_IDS.map((checkId) => (
          <label
            key={checkId}
            htmlFor={`qa-check-${checkId}`}
            className="flex items-center gap-2 text-sm text-neutral-300"
          >
            <input
              id={`qa-check-${checkId}`}
              type="checkbox"
              checked={inputs.enabledChecks.includes(checkId)}
              disabled={disabled}
              onChange={(event) =>
                onCheckEnabled(checkId, event.target.checked)
              }
            />
            {t(QA_CHECK_KEYS[checkId])}
          </label>
        ))}
      </div>
      {NUMERIC_FIELDS.map(({ field, labelKey }) => (
        <div key={field}>
          <label
            htmlFor={`qa-param-${field}`}
            className="mb-1 mt-3 block text-sm font-medium text-neutral-300"
          >
            {t(labelKey)}
          </label>
          <input
            id={`qa-param-${field}`}
            dir="ltr"
            inputMode="decimal"
            className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
            value={inputs[field]}
            disabled={disabled}
            onChange={(event) => onParameter(field, event.target.value)}
          />
        </div>
      ))}
      <button
        type="button"
        className="mt-3 rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-sm text-neutral-300"
        disabled={disabled}
        onClick={onReset}
      >
        {t("qa.resetParameters")}
      </button>
    </fieldset>
  );
}
