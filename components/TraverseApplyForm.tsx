/**
 * Traverse apply form — SURVEM-PS-05 P-04 (§4.4, §6.4).
 *
 * For one saved run: one code input per intermediate station
 * (prefilled with the `<station>-ADJ` suggestion, user-editable),
 * the shared description, and the confirm button. Control points
 * are never listed here — they are never applied (D-46). The data
 * layer re-checks every code in-transaction (clashes, freeze,
 * membership); a failure leaves zero points and zero version bump
 * (AC-08).
 */

"use client";

import { intermediateStations } from "../lib/traverse-result";
import type { ApplyTraverseResult } from "../lib/traverse-runs";
import type { TraverseRun } from "../lib/traverse-types";

export default function TraverseApplyForm({
  run,
  codes,
  description,
  onCodeChange,
  onDescriptionChange,
  onApply,
  applying,
  appliedResult,
  onClose,
}: {
  run: TraverseRun;
  codes: Record<string, string>;
  description: string;
  onCodeChange: (stationCode: string, code: string) => void;
  onDescriptionChange: (description: string) => void;
  onApply: () => void;
  applying: boolean;
  appliedResult: ApplyTraverseResult | null;
  onClose: () => void;
}) {
  const stations = intermediateStations(run);
  return (
    <div className="mt-4 rounded border border-neutral-700 p-3">
      <h3 className="text-base font-semibold">
        Apply run {run.name} as adjusted points
      </h3>
      <p className="mt-1 text-sm text-neutral-400">
        {stations.length} intermediate station
        {stations.length === 1 ? "" : "s"} — the start and closing
        control points are never applied (D-46).
      </p>

      {stations.map((stationCode) => (
        <div key={stationCode} className="mt-3">
          <label
            htmlFor={`traverse-apply-code-${stationCode}`}
            className="mb-1 block text-sm font-medium text-neutral-300"
          >
            Code for station {stationCode}
          </label>
          <input
            id={`traverse-apply-code-${stationCode}`}
            className="block w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
            value={codes[stationCode] ?? ""}
            disabled={applying}
            onChange={(event) =>
              onCodeChange(stationCode, event.target.value)
            }
          />
        </div>
      ))}

      <label
        htmlFor="traverse-apply-description"
        className="mb-1 mt-3 block text-sm font-medium text-neutral-300"
      >
        Description for the adjusted points
      </label>
      <input
        id="traverse-apply-description"
        className="block w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-sm"
        value={description}
        disabled={applying}
        onChange={(event) => onDescriptionChange(event.target.value)}
      />

      <div className="mt-3 flex gap-2">
        <button
          type="button"
          className="rounded bg-sky-600 px-3 py-1 text-sm text-white disabled:opacity-50"
          disabled={applying}
          onClick={onApply}
        >
          Apply adjusted points
        </button>
        <button
          type="button"
          className="rounded border border-neutral-600 px-3 py-1 text-sm text-neutral-300"
          disabled={applying}
          onClick={onClose}
        >
          Cancel
        </button>
      </div>

      {appliedResult !== null && (
        <p className="mt-2 text-sm text-green-400">
          Applied {appliedResult.points.length} adjusted point
          {appliedResult.points.length === 1 ? "" : "s"}:{" "}
          {appliedResult.points.map((point) => point.code).join(", ")} —
          dataset v{appliedResult.datasetVersion}
        </p>
      )}
    </div>
  );
}
