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
  return (
    <div className="mt-3 rounded border border-neutral-800 p-3">
      <p className="text-sm font-medium text-neutral-300">
        Leg {index + 1}
      </p>
      <label
        htmlFor={`traverse-leg-${index}-from`}
        className="mb-1 mt-2 block text-sm font-medium text-neutral-300"
      >
        Leg {index + 1} from point
      </label>
      <input
        id={`traverse-leg-${index}-from`}
        className="block w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
        list="traverse-point-codes"
        value={leg.fromCode}
        disabled={disabled}
        onChange={(event) => onField("fromCode", event.target.value)}
      />
      <label
        htmlFor={`traverse-leg-${index}-to`}
        className="mb-1 mt-2 block text-sm font-medium text-neutral-300"
      >
        Leg {index + 1} to point
      </label>
      <input
        id={`traverse-leg-${index}-to`}
        className="block w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
        list="traverse-point-codes"
        value={leg.toCode}
        disabled={disabled}
        onChange={(event) => onField("toCode", event.target.value)}
      />
      <label
        htmlFor={`traverse-leg-${index}-angle`}
        className="mb-1 mt-2 block text-sm font-medium text-neutral-300"
      >
        Leg {index + 1} interior angle (°)
      </label>
      <input
        id={`traverse-leg-${index}-angle`}
        className="block w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
        value={leg.angleDeg}
        disabled={disabled}
        onChange={(event) => onField("angleDeg", event.target.value)}
      />
      <label
        htmlFor={`traverse-leg-${index}-distance`}
        className="mb-1 mt-2 block text-sm font-medium text-neutral-300"
      >
        Leg {index + 1} horizontal distance (m)
      </label>
      <input
        id={`traverse-leg-${index}-distance`}
        className="block w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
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
        Leg {index + 1} observation (optional)
      </label>
      <input
        id={`traverse-leg-${index}-observation`}
        className="block w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
        list="traverse-observation-ids"
        value={leg.observationId}
        disabled={disabled}
        onChange={(event) => onField("observationId", event.target.value)}
      />
      <label
        htmlFor={`traverse-leg-${index}-raw-reading`}
        className="mb-1 mt-2 block text-sm font-medium text-neutral-300"
      >
        Leg {index + 1} raw circle reading (°) — optional
      </label>
      <input
        id={`traverse-leg-${index}-raw-reading`}
        className="block w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
        value={leg.rawReading}
        disabled={disabled}
        onChange={(event) => onRawReading(event.target.value)}
        onBlur={onBlurRawReading}
      />
      {canRemove && (
        <button
          type="button"
          className="mt-2 rounded border border-neutral-600 px-2 py-1 text-xs text-neutral-300"
          disabled={disabled}
          onClick={onRemove}
        >
          Remove leg {index + 1}
        </button>
      )}
    </div>
  );
}
