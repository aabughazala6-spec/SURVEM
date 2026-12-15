/**
 * Traverse adjustment-method selector + least-squares sigma
 * inputs — batch7. Split out of TraversePanel by the 500-line
 * rule; the panel owns the store wiring, this renders the fields.
 */

"use client";

import { useT } from "../lib/i18n/provider";
import type { TraverseFormInputs } from "../lib/traverse-request";
import {
  TRAVERSE_ADJUSTMENT_METHODS,
  type TraverseAdjustmentMethod,
} from "../lib/traverse-types";

const SIGMA_FIELDS = [
  ["traverse-lsq-sigma-angle", "trav.lsqSigmaAngle", "lsqAngleSigmaArcsec"],
  [
    "traverse-lsq-sigma-distance-mm",
    "trav.lsqSigmaDistanceMm",
    "lsqDistanceSigmaMm",
  ],
  [
    "traverse-lsq-sigma-distance-ppm",
    "trav.lsqSigmaDistancePpm",
    "lsqDistanceSigmaPpm",
  ],
] as const;

export default function TraverseMethodForm({
  inputs,
  disabled,
  onMethod,
  onSigma,
}: {
  inputs: TraverseFormInputs;
  disabled: boolean;
  onMethod: (method: TraverseAdjustmentMethod) => void;
  onSigma: (
    field:
      | "lsqAngleSigmaArcsec"
      | "lsqDistanceSigmaMm"
      | "lsqDistanceSigmaPpm",
    value: string,
  ) => void;
}) {
  const { t } = useT();
  return (
    <>
      <label
        htmlFor="traverse-method"
        className="mb-1 mt-4 block text-sm font-medium text-neutral-300"
      >
        {t("trav.method")}
      </label>
      <select
        id="traverse-method"
        dir="ltr"
        className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
        value={inputs.adjustmentMethod}
        disabled={disabled}
        onChange={(event) =>
          onMethod(event.target.value as TraverseAdjustmentMethod)
        }
      >
        {TRAVERSE_ADJUSTMENT_METHODS.map((method) => (
          <option key={method} value={method}>
            {t(
              method === "compass"
                ? "trav.method.compass"
                : "trav.method.leastSquares",
            )}
          </option>
        ))}
      </select>

      {inputs.adjustmentMethod === "least-squares" && (
        <>
          <p className="mt-1 text-sm text-neutral-400">{t("trav.lsqNote")}</p>
          {SIGMA_FIELDS.map(([id, labelKey, field]) => (
            <div key={id}>
              <label
                htmlFor={id}
                className="mb-1 mt-3 block text-sm font-medium text-neutral-300"
              >
                {t(labelKey)}
              </label>
              <input
                id={id}
                inputMode="decimal"
                dir="ltr"
                className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
                value={inputs[field]}
                disabled={disabled}
                onChange={(event) => onSigma(field, event.target.value)}
              />
            </div>
          ))}
        </>
      )}
    </>
  );
}
