/**
 * QA/QC parameters form — SURVEM-PS-06 P-04 (§4.4, §6.4, D-58).
 *
 * Enabled-check toggles + the seven numeric parameters, defaults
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
import { QA_CHECK_LABELS } from "../lib/qa-result";
import { QA_CHECK_IDS, type QaCheckId } from "../lib/qa-types";

const NUMERIC_FIELDS: {
  field: QaNumericParameterField;
  label: string;
}[] = [
  { field: "proximityRadiusM", label: "Proximity radius (m)" },
  { field: "zOutlierThreshold", label: "Z-outlier threshold" },
  { field: "zOutlierMinSample", label: "Z-outlier minimum sample" },
  {
    field: "accuracyHorizontalLimitM",
    label: "Horizontal accuracy limit (m)",
  },
  { field: "accuracyVerticalLimitM", label: "Vertical accuracy limit (m)" },
  {
    field: "closureAngularArcsecPerSqrtN",
    label: "Angular closure tolerance (″/√n)",
  },
  { field: "closureLinearRatio", label: "Linear closure ratio (1:N)" },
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
  return (
    <fieldset className="mt-4">
      <legend className="text-base font-semibold">Check parameters</legend>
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
            {QA_CHECK_LABELS[checkId]}
          </label>
        ))}
      </div>
      {NUMERIC_FIELDS.map(({ field, label }) => (
        <div key={field}>
          <label
            htmlFor={`qa-param-${field}`}
            className="mb-1 mt-3 block text-sm font-medium text-neutral-300"
          >
            {label}
          </label>
          <input
            id={`qa-param-${field}`}
            className="block w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
            value={inputs[field]}
            disabled={disabled}
            onChange={(event) => onParameter(field, event.target.value)}
          />
        </div>
      ))}
      <button
        type="button"
        className="mt-3 rounded border border-neutral-600 px-3 py-1 text-sm text-neutral-300"
        disabled={disabled}
        onClick={onReset}
      >
        Reset QA parameters
      </button>
    </fieldset>
  );
}
