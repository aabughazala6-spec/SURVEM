/**
 * One traverse leg row — SURVEM-PS-05 P-04 (§6.4).
 *
 * Split out of `components/TraversePanel.tsx` by the 500-line rule.
 * From/to point codes (datalist suggestions live in the panel),
 * the interior angle and horizontal distance (D-40/D-41), the
 * optional linked `total-station` observation (D-39), and the
 * optional raw circle reading that converts into the interior angle
 * on blur (D-40: θ = (360° − φ) mod 360).
 */

"use client";

import { useT } from "../lib/i18n/provider";
import type { TraverseLegDraft } from "../lib/traverse-request";

export default function TraverseLegForm({
  index,
  leg,
  disabled,
  canRemove,
  onField,
  onRawReading,
  onBlurRawReading,
  onRemove,
}: {
  index: number;
  leg: TraverseLegDraft;
  disabled: boolean;
  canRemove: boolean;
  onField: (
    field:
      | "fromCode"
      | "toCode"
      | "angleDeg"
      | "horizontalDistance"
      | "observationId",
    value: string,
  ) => void;
  onRawReading: (value: string) => void;
  onBlurRawReading: () => void;
  onRemove: () => void;
}) {
  const { t } = useT();
  return (
    <div className="mt-3 rounded-xl border border-neutral-800 bg-neutral-900/60 p-4">
      <p className="text-sm font-medium text-neutral-300">
        {t("trav.legN", { n: index + 1 })}
      </p>
      <label
        htmlFor={`traverse-leg-${index}-from`}
        className="mb-1 mt-2 block text-sm font-medium text-neutral-300"
      >
        {t("trav.legFrom", { n: index + 1 })}
      </label>
      <input
        id={`traverse-leg-${index}-from`}
        dir="ltr"
        className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
        list="traverse-point-codes"
        value={leg.fromCode}
        disabled={disabled}
        onChange={(event) => onField("fromCode", event.target.value)}
      />
      <label
        htmlFor={`traverse-leg-${index}-to`}
        className="mb-1 mt-2 block text-sm font-medium text-neutral-300"
      >
        {t("trav.legTo", { n: index + 1 })}
      </label>
      <input
        id={`traverse-leg-${index}-to`}
        dir="ltr"
        className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
        list="traverse-point-codes"
        value={leg.toCode}
        disabled={disabled}
        onChange={(event) => onField("toCode", event.target.value)}
      />
      <label
        htmlFor={`traverse-leg-${index}-angle`}
        className="mb-1 mt-2 block text-sm font-medium text-neutral-300"
      >
        {t("trav.legAngle", { n: index + 1 })}
      </label>
      <input
        id={`traverse-leg-${index}-angle`}
        inputMode="decimal"
        dir="ltr"
        className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
        value={leg.angleDeg}
        disabled={disabled}
        onChange={(event) => onField("angleDeg", event.target.value)}
      />
      <label
        htmlFor={`traverse-leg-${index}-distance`}
        className="mb-1 mt-2 block text-sm font-medium text-neutral-300"
      >
        {t("trav.legDistance", { n: index + 1 })}
      </label>
      <input
        id={`traverse-leg-${index}-distance`}
        inputMode="decimal"
        dir="ltr"
        className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
        value={leg.horizontalDistance}
        disabled={disabled}
        onChange={(event) =>
          onField("horizontalDistance", event.target.value)
        }
      />
      <label
        htmlFor={`traverse-leg-${index}-observation`}
        className="mb-1 mt-2 block text-sm font-medium text-neutral-300"
      >
        {t("trav.legObservation", { n: index + 1 })}
      </label>
      <input
        id={`traverse-leg-${index}-observation`}
        dir="ltr"
        className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
        list="traverse-observation-ids"
        value={leg.observationId}
        disabled={disabled}
        onChange={(event) => onField("observationId", event.target.value)}
      />
      <label
        htmlFor={`traverse-leg-${index}-raw-reading`}
        className="mb-1 mt-2 block text-sm font-medium text-neutral-300"
      >
        {t("trav.legRawReading", { n: index + 1 })}
      </label>
      <input
        id={`traverse-leg-${index}-raw-reading`}
        inputMode="decimal"
        dir="ltr"
        className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
        value={leg.rawReading}
        disabled={disabled}
        onChange={(event) => onRawReading(event.target.value)}
        onBlur={onBlurRawReading}
      />
      {canRemove && (
        <button
          type="button"
          className="mt-2 rounded-lg border border-neutral-600 px-2.5 py-1 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-xs text-neutral-300"
          disabled={disabled}
          onClick={onRemove}
        >
          {t("trav.removeLeg", { n: index + 1 })}
        </button>
      )}
    </div>
  );
}
