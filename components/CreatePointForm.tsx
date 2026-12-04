/**
 * Create-point form — SURVEM-PS-02 P-05 (FR-01, FR-08, FR-09, D-06,
 * D-07, D-09).
 *
 * Code, easting and northing are required; elevation is optional (an
 * empty elevation makes a 2D point, `null`); height kind defaults to
 * `unknown` (D-09); accuracy is recorded as entered (D-08). The
 * origin is not offered here — a point created in the app is `manual`
 * by definition; Import passes `imported` (P-04).
 *
 * The dataset's CRS is shown read-only and is never an editable
 * field: the store fills the point's `crs` from the dataset (D-06).
 * A dataset with no declared CRS cannot take points (FR-09) — the
 * form says so and disables itself instead of letting the submit fail
 * mysteriously.
 *
 * Validation runs twice, both visibly: first here, client-side,
 * through the P-02 `validatePoint` (CRS range guards, code shape,
 * sibling-code clash, sigma guards), then in the data layer (atomic
 * uniqueness, freeze, version bump). Either failure is shown inline
 * and the form leaves its "saving" state (P-07 lesson).
 */

"use client";

import { useState, type FormEvent } from "react";
import { useSurvemStore } from "../lib/store";
import { HEIGHT_KINDS, type HeightKind } from "../lib/types";
import { validatePoint } from "../lib/validation-points";

const HEIGHT_KIND_LABELS: Record<HeightKind, string> = {
  orthometric: "Orthometric",
  ellipsoidal: "Ellipsoidal",
  unknown: "Unknown",
};

/** Parse a required number field: empty or non-numeric is an error. */
function parseNumber(
  raw: string,
  field: string,
  errors: string[],
): number | null {
  if (raw.trim().length === 0) {
    errors.push(`${field} is required.`);
    return null;
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    errors.push(`${field} must be a number.`);
    return null;
  }
  return value;
}

export default function CreatePointForm({
  disabled = false,
}: {
  /** F-03/F-08: writes are frozen while the project or dataset is archived. */
  disabled?: boolean;
}) {
  const dataset = useSurvemStore((s) => {
    const activeDatasetId = s.activeDatasetId;
    return (
      s.datasets.find((d) => d.id === activeDatasetId) ?? null
    );
  });
  const points = useSurvemStore((s) => s.points);
  const actingUserId = useSurvemStore((s) => s.actingUserId);

  const [code, setCode] = useState("");
  const [easting, setEasting] = useState("");
  const [northing, setNorthing] = useState("");
  const [elevation, setElevation] = useState("");
  const [heightKind, setHeightKind] = useState<HeightKind>("unknown");
  const [description, setDescription] = useState("");
  const [sigmaE, setSigmaE] = useState("");
  const [sigmaN, setSigmaN] = useState("");
  const [sigmaH, setSigmaH] = useState("");
  const [fix, setFix] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const noCrs = dataset?.crs === undefined;
  const frozen = disabled || noCrs;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (dataset === null || dataset.crs === undefined) {
      setError("No active dataset with a declared CRS.");
      return;
    }
    const parseErrors: string[] = [];
    const eastingValue = parseNumber(easting, "Easting", parseErrors);
    const northingValue = parseNumber(northing, "Northing", parseErrors);
    let elevationValue: number | null = null;
    if (elevation.trim().length > 0) {
      const parsed = Number(elevation);
      if (!Number.isFinite(parsed)) {
        parseErrors.push("Elevation must be a number.");
      } else {
        elevationValue = parsed;
      }
    }
    // Optional accuracy fields: empty means "not recorded".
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
      if (raw.trim().length > 0) {
        const parsed = Number(raw);
        if (!Number.isFinite(parsed)) {
          parseErrors.push(`${key} must be a number.`);
        } else {
          accuracy[key] = parsed;
        }
      }
    }
    if (fix.trim().length > 0) {
      accuracy.fix = fix.trim();
    }
    if (parseErrors.length > 0) {
      setError(parseErrors.join(" "));
      return;
    }
    if (eastingValue === null || northingValue === null) {
      // parseNumber already recorded the error.
      setError(parseErrors.join(" "));
      return;
    }
    // Client-side validation through the P-02 validator, against the
    // dataset's CRS family and the codes already in the table: the
    // same checks the data layer runs, shown before the submit.
    const candidate = {
      id: crypto.randomUUID(),
      datasetId: dataset.id,
      code: code.trim(),
      easting: eastingValue,
      northing: northingValue,
      elevation: elevationValue,
      heightKind,
      crs: dataset.crs.id,
      ...(description.trim().length > 0
        ? { description: description.trim() }
        : {}),
      ...(Object.keys(accuracy).length > 0 ? { accuracy } : {}),
      origin: "manual" as const,
      status: "active" as const,
      createdBy: actingUserId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    const checked = validatePoint(candidate, {
      crsFamily: dataset.crs.family,
      siblingCodes: points.map((point) => point.code),
    });
    if (!checked.ok) {
      setError(checked.errors.join("; "));
      return;
    }
    setError(null);
    setNotice(null);
    setSaving(true);
    const store = useSurvemStore.getState();
    await store.createPoint({
      code: code.trim(),
      easting: eastingValue,
      northing: northingValue,
      elevation: elevationValue,
      heightKind,
      ...(description.trim().length > 0
        ? { description: description.trim() }
        : {}),
      ...(Object.keys(accuracy).length > 0 ? { accuracy } : {}),
    });
    const storeError = useSurvemStore.getState().error;
    if (storeError !== null) {
      setError(storeError);
      setSaving(false);
      return;
    }
    setCode("");
    setEasting("");
    setNorthing("");
    setElevation("");
    setHeightKind("unknown");
    setDescription("");
    setSigmaE("");
    setSigmaN("");
    setSigmaH("");
    setFix("");
    setNotice(`Point ${code.trim()} created.`);
    setSaving(false);
  }

  return (
    <form
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
      className="rounded border border-neutral-800 bg-neutral-900 p-4"
    >
      <h2 className="text-lg font-semibold">New point</h2>
      {dataset?.crs !== undefined ? (
        <p className="mt-1 text-sm text-neutral-400">
          CRS: {dataset.crs.id} — {dataset.crs.name} (read-only; points
          record the dataset&apos;s CRS, D-06)
        </p>
      ) : (
        <p className="mt-1 text-sm text-neutral-400">
          This dataset has no declared CRS — declare it before adding
          points (FR-09).
        </p>
      )}
      {disabled && (
        <p className="mt-1 text-sm text-neutral-400">
          This project or dataset is archived — point changes are frozen
          until it is unarchived.
        </p>
      )}
      <div className="mt-3 grid grid-cols-2 gap-3">
        <div>
          <label
            htmlFor="create-point-code"
            className="mb-1 block text-sm font-medium"
          >
            Code
          </label>
          <input
            id="create-point-code"
            type="text"
            value={code}
            disabled={frozen}
            onChange={(event) => setCode(event.target.value)}
            className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
          />
        </div>
        <div>
          <label
            htmlFor="create-point-height-kind"
            className="mb-1 block text-sm font-medium"
          >
            Height kind
          </label>
          <select
            id="create-point-height-kind"
            aria-label="Height kind"
            value={heightKind}
            disabled={frozen}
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
            htmlFor="create-point-easting"
            className="mb-1 block text-sm font-medium"
          >
            Easting
          </label>
          <input
            id="create-point-easting"
            type="text"
            inputMode="decimal"
            value={easting}
            disabled={frozen}
            onChange={(event) => setEasting(event.target.value)}
            className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
          />
        </div>
        <div>
          <label
            htmlFor="create-point-northing"
            className="mb-1 block text-sm font-medium"
          >
            Northing
          </label>
          <input
            id="create-point-northing"
            type="text"
            inputMode="decimal"
            value={northing}
            disabled={frozen}
            onChange={(event) => setNorthing(event.target.value)}
            className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
          />
        </div>
        <div>
          <label
            htmlFor="create-point-elevation"
            className="mb-1 block text-sm font-medium"
          >
            Elevation (m, optional)
          </label>
          <input
            id="create-point-elevation"
            type="text"
            inputMode="decimal"
            value={elevation}
            disabled={frozen}
            onChange={(event) => setElevation(event.target.value)}
            className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
          />
        </div>
        <div>
          <label
            htmlFor="create-point-description"
            className="mb-1 block text-sm font-medium"
          >
            Description (optional)
          </label>
          <input
            id="create-point-description"
            type="text"
            value={description}
            disabled={frozen}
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
              htmlFor="create-point-sigma-e"
              className="mb-1 block text-sm"
            >
              σE
            </label>
            <input
              id="create-point-sigma-e"
              type="text"
              inputMode="decimal"
              value={sigmaE}
              disabled={frozen}
              onChange={(event) => setSigmaE(event.target.value)}
              className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
            />
          </div>
          <div>
            <label
              htmlFor="create-point-sigma-n"
              className="mb-1 block text-sm"
            >
              σN
            </label>
            <input
              id="create-point-sigma-n"
              type="text"
              inputMode="decimal"
              value={sigmaN}
              disabled={frozen}
              onChange={(event) => setSigmaN(event.target.value)}
              className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
            />
          </div>
          <div>
            <label
              htmlFor="create-point-sigma-h"
              className="mb-1 block text-sm"
            >
              σH
            </label>
            <input
              id="create-point-sigma-h"
              type="text"
              inputMode="decimal"
              value={sigmaH}
              disabled={frozen}
              onChange={(event) => setSigmaH(event.target.value)}
              className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
            />
          </div>
          <div>
            <label
              htmlFor="create-point-fix"
              className="mb-1 block text-sm"
            >
              Fix
            </label>
            <input
              id="create-point-fix"
              type="text"
              value={fix}
              disabled={frozen}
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
      {notice !== null && (
        <p role="status" className="mt-3 text-sm text-green-400">
          {notice}
        </p>
      )}
      <button
        type="submit"
        disabled={saving || frozen}
        className="mt-4 rounded bg-sky-600 px-4 py-2 text-sm font-medium disabled:opacity-50"
      >
        {saving ? "Adding…" : "Add point"}
      </button>
    </form>
  );
}
