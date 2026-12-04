/**
 * Edit-point form — SURVEM-PS-02 P-05 (FR-04, §4.5).
 *
 * Edits the fields the §4.5 state machine allows editing: code,
 * easting, northing, elevation, height kind, accuracy and description.
 * The point's CRS and origin are never editable (a point's CRS is
 * fixed at creation, its origin never changes), and its status is
 * changed only through Archive/Unarchive in the table.
 *
 * An archived point cannot be edited — the table disables Edit for
 * archived rows, and the data layer rejects it too (F-08). Validation
 * runs through the P-02 `validatePoint` first (sibling codes exclude
 * this point itself, so renaming to its own code in a different case
 * is allowed), then the data layer re-checks atomically; either
 * failure is shown inline.
 *
 * Accuracy limitation, stated plainly: when every accuracy field is
 * left empty the existing accuracy is kept (the data layer treats an
 * omitted `accuracy` as "unchanged"). Clearing accuracy entirely is
 * not offered here — there is no "no accuracy" value in the model.
 */

"use client";

import { useState, type FormEvent } from "react";
import { useSurvemStore } from "../lib/store";
import {
  HEIGHT_KINDS,
  type HeightKind,
  type SurveyPoint,
} from "../lib/types";
import { validatePoint } from "../lib/validation-points";

const HEIGHT_KIND_LABELS: Record<HeightKind, string> = {
  orthometric: "Orthometric",
  ellipsoidal: "Ellipsoidal",
  unknown: "Unknown",
};

function parseOptionalNumber(
  raw: string,
  field: string,
  errors: string[],
): number | null | undefined {
  if (raw.trim().length === 0) {
    return undefined;
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    errors.push(`${field} must be a number.`);
    return null;
  }
  return value;
}

export default function EditPointForm({
  point,
  onDone,
  disabled = false,
}: {
  /** The point being edited (its fields pre-fill the form). */
  point: SurveyPoint;
  /** Called when the edit succeeds or the user cancels. */
  onDone: () => void;
  /** F-03/F-08: writes are frozen while the project or dataset is archived. */
  disabled?: boolean;
}) {
  const dataset = useSurvemStore((s) => {
    const activeDatasetId = s.activeDatasetId;
    return s.datasets.find((d) => d.id === activeDatasetId) ?? null;
  });
  const points = useSurvemStore((s) => s.points);

  const [code, setCode] = useState(point.code);
  const [easting, setEasting] = useState(String(point.easting));
  const [northing, setNorthing] = useState(String(point.northing));
  const [elevation, setElevation] = useState(
    point.elevation === null ? "" : String(point.elevation),
  );
  const [heightKind, setHeightKind] = useState<HeightKind>(point.heightKind);
  const [description, setDescription] = useState(point.description ?? "");
  const [sigmaE, setSigmaE] = useState(
    point.accuracy?.sigmaE === undefined
      ? ""
      : String(point.accuracy.sigmaE),
  );
  const [sigmaN, setSigmaN] = useState(
    point.accuracy?.sigmaN === undefined
      ? ""
      : String(point.accuracy.sigmaN),
  );
  const [sigmaH, setSigmaH] = useState(
    point.accuracy?.sigmaH === undefined
      ? ""
      : String(point.accuracy.sigmaH),
  );
  const [fix, setFix] = useState(point.accuracy?.fix ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (dataset === null || dataset.crs === undefined) {
      setError("No active dataset with a declared CRS.");
      return;
    }
    const parseErrors: string[] = [];
    const eastingValue = parseOptionalNumber(
      easting,
      "Easting",
      parseErrors,
    );
    const northingValue = parseOptionalNumber(
      northing,
      "Northing",
      parseErrors,
    );
    const elevationValue = parseOptionalNumber(
      elevation,
      "Elevation",
      parseErrors,
    );
    const accuracy: {
      sigmaE?: number;
      sigmaN?: number;
      sigmaH?: number;
      fix?: string;
    } = {};
    for (const [raw, key] of [
      [sigmaE, "sigmaE"],
      [sigmaN, "sigmaN"],
      [sigmaH, "sigmaH"],
    ] as const) {
      const parsed = parseOptionalNumber(raw, key, parseErrors);
      if (parsed !== undefined && parsed !== null) {
        accuracy[key] = parsed;
      }
    }
    if (fix.trim().length > 0) {
      accuracy.fix = fix.trim();
    }
    if (parseErrors.length > 0) {
      setError(parseErrors.join(" "));
      return;
    }
    if (
      eastingValue === undefined ||
      eastingValue === null ||
      northingValue === undefined ||
      northingValue === null
    ) {
      setError("Easting and Northing are required.");
      return;
    }
    const candidate: SurveyPoint = {
      ...point,
      code: code.trim(),
      easting: eastingValue,
      northing: northingValue,
      // An empty elevation field means "keep the current value" here
      // (the create form is where a 2D point is made); an explicit
      // number replaces it.
      elevation:
        elevationValue === undefined ? point.elevation : elevationValue,
      heightKind,
      description: description.trim(),
      ...(Object.keys(accuracy).length > 0
        ? { accuracy }
        : { accuracy: point.accuracy }),
      updatedAt: Date.now(),
    };
    const checked = validatePoint(candidate, {
      crsFamily: dataset.crs.family,
      siblingCodes: points
        .filter((sibling) => sibling.id !== point.id)
        .map((sibling) => sibling.code),
    });
    if (!checked.ok) {
      setError(checked.errors.join("; "));
      return;
    }
    setError(null);
    setSaving(true);
    const store = useSurvemStore.getState();
    await store.updatePoint(point.id, {
      code: code.trim(),
      easting: eastingValue,
      northing: northingValue,
      elevation:
        elevationValue === undefined ? point.elevation : elevationValue,
      heightKind,
      description: description.trim(),
      ...(Object.keys(accuracy).length > 0
        ? { accuracy }
        : { accuracy: point.accuracy }),
    });
    const storeError = useSurvemStore.getState().error;
    if (storeError !== null) {
      setError(storeError);
      setSaving(false);
      return;
    }
    setSaving(false);
    onDone();
  }

  return (
    <form
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
      className="rounded border border-neutral-800 bg-neutral-900 p-4"
    >
      <h2 className="text-lg font-semibold">Edit point {point.code}</h2>
      <p className="mt-1 text-sm text-neutral-400">
        CRS and origin are not editable; status changes through
        Archive/Unarchive in the table.
      </p>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <div>
          <label
            htmlFor="edit-point-code"
            className="mb-1 block text-sm font-medium"
          >
            Code
          </label>
          <input
            id="edit-point-code"
            type="text"
            value={code}
            disabled={disabled}
            onChange={(event) => setCode(event.target.value)}
            className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
          />
        </div>
        <div>
          <label
            htmlFor="edit-point-height-kind"
            className="mb-1 block text-sm font-medium"
          >
            Height kind
          </label>
          <select
            id="edit-point-height-kind"
            aria-label="Height kind"
            value={heightKind}
            disabled={disabled}
            onChange={(event) =>
              setHeightKind(event.target.value as HeightKind)
            }
            className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
          >
            {HEIGHT_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {HEIGHT_KIND_LABELS[kind]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label
            htmlFor="edit-point-easting"
            className="mb-1 block text-sm font-medium"
          >
            Easting
          </label>
          <input
            id="edit-point-easting"
            type="text"
            inputMode="decimal"
            value={easting}
            disabled={disabled}
            onChange={(event) => setEasting(event.target.value)}
            className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
          />
        </div>
        <div>
          <label
            htmlFor="edit-point-northing"
            className="mb-1 block text-sm font-medium"
          >
            Northing
          </label>
          <input
            id="edit-point-northing"
            type="text"
            inputMode="decimal"
            value={northing}
            disabled={disabled}
            onChange={(event) => setNorthing(event.target.value)}
            className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
          />
        </div>
        <div>
          <label
            htmlFor="edit-point-elevation"
            className="mb-1 block text-sm font-medium"
          >
            Elevation (m)
          </label>
          <input
            id="edit-point-elevation"
            type="text"
            inputMode="decimal"
            value={elevation}
            disabled={disabled}
            onChange={(event) => setElevation(event.target.value)}
            className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
          />
        </div>
        <div>
          <label
            htmlFor="edit-point-description"
            className="mb-1 block text-sm font-medium"
          >
            Description (optional)
          </label>
          <input
            id="edit-point-description"
            type="text"
            value={description}
            disabled={disabled}
            onChange={(event) => setDescription(event.target.value)}
            className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
          />
        </div>
      </div>
      <fieldset className="mt-3">
        <legend className="text-sm font-medium">
          Accuracy as recorded (optional, metres)
        </legend>
        <div className="mt-2 grid grid-cols-4 gap-3">
          <div>
            <label
              htmlFor="edit-point-sigma-e"
              className="mb-1 block text-sm"
            >
              σE
            </label>
            <input
              id="edit-point-sigma-e"
              type="text"
              inputMode="decimal"
              value={sigmaE}
              disabled={disabled}
              onChange={(event) => setSigmaE(event.target.value)}
              className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
            />
          </div>
          <div>
            <label
              htmlFor="edit-point-sigma-n"
              className="mb-1 block text-sm"
            >
              σN
            </label>
            <input
              id="edit-point-sigma-n"
              type="text"
              inputMode="decimal"
              value={sigmaN}
              disabled={disabled}
              onChange={(event) => setSigmaN(event.target.value)}
              className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
            />
          </div>
          <div>
            <label
              htmlFor="edit-point-sigma-h"
              className="mb-1 block text-sm"
            >
              σH
            </label>
            <input
              id="edit-point-sigma-h"
              type="text"
              inputMode="decimal"
              value={sigmaH}
              disabled={disabled}
              onChange={(event) => setSigmaH(event.target.value)}
              className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
            />
          </div>
          <div>
            <label
              htmlFor="edit-point-fix"
              className="mb-1 block text-sm"
            >
              Fix
            </label>
            <input
              id="edit-point-fix"
              type="text"
              value={fix}
              disabled={disabled}
              onChange={(event) => setFix(event.target.value)}
              className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
            />
          </div>
        </div>
      </fieldset>
      {error !== null && (
        <p role="alert" className="mt-3 text-sm text-red-400">
          {error}
        </p>
      )}
      <div className="mt-4 flex gap-3">
        <button
          type="submit"
          disabled={saving || disabled}
          className="rounded bg-sky-600 px-4 py-2 text-sm font-medium disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save changes"}
        </button>
        <button
          type="button"
          onClick={onDone}
          className="rounded border border-neutral-700 px-4 py-2 text-sm"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
