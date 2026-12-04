/**
 * Observations section — SURVEM-PS-02 P-05 (FR-07, D-05, D-10, §4.6).
 *
 * Lists the observations of the active dataset, or of the selected
 * point when one is selected (the scope follows `selectedPointId`;
 * "Show all" switches back to the whole dataset). The list shows the
 * first 100 (the data layer pages at 100, FR-02) and says so when
 * there are more.
 *
 * The create form records a new observation: target code, instrument,
 * method (closed enum), raw values as `name=value` pairs (the generic
 * map of D-10 — typed per-method schemas land with the Import spec),
 * measured-at time and optional notes. When a point is selected the
 * observation is linked to it (`pointId`); otherwise it is linked by
 * `targetCode` only, which is how observations routinely precede their
 * points (§4.6).
 *
 * D-05 — observations are immutable raw-measurement evidence: there
 * is NO edit control anywhere in this section, by design. A
 * correction is a new observation. Archive/Unarchive are the only
 * mutations, and they bump the dataset version like every other
 * point/observation write.
 */

"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useSurvemStore } from "../lib/store";
import {
  OBSERVATION_METHODS,
  type ObservationMethod,
} from "../lib/types";
import { validateObservation } from "../lib/validation-points";

const METHOD_LABELS: Record<ObservationMethod, string> = {
  "total-station": "Total station",
  gnss: "GNSS",
  level: "Level",
  manual: "Manual",
  other: "Other",
};

/** "hzAngle=123.456, vAngle=89.123" -> { hzAngle: 123.456, ... } */
function parseValues(
  raw: string,
  errors: string[],
): Record<string, number> | null {
  const values: Record<string, number> = {};
  const pairs = raw
    .split(",")
    .map((pair) => pair.trim())
    .filter((pair) => pair.length > 0);
  if (pairs.length === 0) {
    errors.push("Values are required (at least one name=value pair).");
    return null;
  }
  for (const pair of pairs) {
    const equals = pair.indexOf("=");
    if (equals <= 0) {
      errors.push(
        `Values must be name=value pairs separated by commas — "${pair}" has no "=".`,
      );
      return null;
    }
    const name = pair.slice(0, equals).trim();
    const value = Number(pair.slice(equals + 1).trim());
    if (!Number.isFinite(value)) {
      errors.push(`Values.${name} must be a finite number.`);
      return null;
    }
    values[name] = value;
  }
  return values;
}

/** Epoch ms -> "YYYY-MM-DDTHH:MM" for a datetime-local input. */
function toDateTimeLocal(epochMs: number): string {
  const date = new Date(epochMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function ObservationsSection({
  disabled = false,
}: {
  /** F-03/F-08: writes are frozen while the project or dataset is archived. */
  disabled?: boolean;
}) {
  const observations = useSurvemStore((s) => s.observations);
  const observationsPointId = useSurvemStore((s) => s.observationsPointId);
  const hasMoreObservations = useSurvemStore((s) => s.hasMoreObservations);
  const selectedPointId = useSurvemStore((s) => s.selectedPointId);
  const selectedPoint = useSurvemStore((s) => {
    const id = s.selectedPointId;
    return s.points.find((point) => point.id === id) ?? null;
  });
  const activeDatasetId = useSurvemStore((s) => s.activeDatasetId);
  const error = useSurvemStore((s) => s.error);
  const loadObservations = useSurvemStore((s) => s.loadObservations);
  const archiveObservation = useSurvemStore((s) => s.archiveObservation);
  const unarchiveObservation = useSurvemStore((s) =>
    s.unarchiveObservation,
  );

  const [showAll, setShowAll] = useState(false);
  const [targetCode, setTargetCode] = useState("");
  // The point id the target-code field was last pre-filled for: the
  // field is pre-filled once per selection, never re-filled on
  // reloads, so a user's own edit is never clobbered.
  const [prefilledFor, setPrefilledFor] = useState<string | null>(null);
  const [instrument, setInstrument] = useState("");
  const [method, setMethod] = useState<ObservationMethod>("total-station");
  const [valuesText, setValuesText] = useState("");
  const [measuredAt, setMeasuredAt] = useState(() =>
    toDateTimeLocal(Date.now()),
  );
  const [notes, setNotes] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // The list follows the selection: a point's observations when one
  // is selected, the dataset's otherwise — unless the user asked for
  // the whole dataset ("Show all").
  useEffect(() => {
    void loadObservations(showAll ? null : selectedPointId);
  }, [selectedPointId, activeDatasetId, showAll, loadObservations]);

  // Pre-fill the target code from the selected point, once per
  // selection — the user may still edit it (the field code is the
  // human link when the point does not exist yet, §4.6).
  useEffect(() => {
    if (selectedPoint !== null && !showAll) {
      if (prefilledFor !== selectedPoint.id) {
        setTargetCode(selectedPoint.code);
        setPrefilledFor(selectedPoint.id);
      }
    } else if (selectedPoint === null) {
      setPrefilledFor(null);
    }
  }, [selectedPoint, showAll, prefilledFor]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const datasetId = useSurvemStore.getState().activeDatasetId;
    if (datasetId === null) {
      setFormError("No active dataset.");
      return;
    }
    const parseErrors: string[] = [];
    const values = parseValues(valuesText, parseErrors);
    const measuredAtMs = Date.parse(measuredAt);
    if (!Number.isFinite(measuredAtMs)) {
      parseErrors.push("Measured at must be a valid date and time.");
    }
    if (parseErrors.length > 0) {
      setFormError(parseErrors.join(" "));
      return;
    }
    if (values === null) {
      setFormError("Values are required.");
      return;
    }
    const pointId =
      selectedPointId !== null && !showAll ? selectedPointId : undefined;
    const candidate = {
      id: crypto.randomUUID(),
      datasetId,
      ...(pointId !== undefined ? { pointId } : {}),
      targetCode: targetCode.trim(),
      instrument: instrument.trim(),
      method,
      values,
      measuredAt: measuredAtMs,
      ...(notes.trim().length > 0 ? { notes: notes.trim() } : {}),
      status: "active" as const,
      createdBy: useSurvemStore.getState().actingUserId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    const checked = validateObservation(candidate);
    if (!checked.ok) {
      setFormError(checked.errors.join("; "));
      return;
    }
    setFormError(null);
    setNotice(null);
    setSaving(true);
    const store = useSurvemStore.getState();
    await store.createObservation({
      targetCode: targetCode.trim(),
      instrument: instrument.trim(),
      method,
      values,
      measuredAt: measuredAtMs,
      ...(notes.trim().length > 0 ? { notes: notes.trim() } : {}),
      ...(pointId !== undefined ? { pointId } : {}),
    });
    const storeError = useSurvemStore.getState().error;
    if (storeError !== null) {
      setFormError(storeError);
      setSaving(false);
      return;
    }
    setTargetCode("");
    setInstrument("");
    setMethod("total-station");
    setValuesText("");
    setMeasuredAt(toDateTimeLocal(Date.now()));
    setNotes("");
    setNotice(`Observation for ${candidate.targetCode} recorded.`);
    setSaving(false);
  }

  const scopedToPoint = observationsPointId !== null;

  return (
    <section
      aria-label="Observations"
      className="rounded border border-neutral-800 bg-neutral-900 p-4"
    >
      <h2 className="text-lg font-semibold">Observations</h2>
      <p className="mt-1 text-sm text-neutral-400">
        Raw-measurement evidence (D-05): observations are never edited —
        a correction is a new observation. Archive/Unarchive are the
        only changes.
      </p>
      <p className="mt-1 text-sm text-neutral-400">
        {scopedToPoint && selectedPoint !== null
          ? `Showing observations for point ${selectedPoint.code}.`
          : "Showing observations for this dataset."}{" "}
        {scopedToPoint && (
          <button
            type="button"
            onClick={() => setShowAll(true)}
            className="text-sky-400 underline"
          >
            Show all dataset observations
          </button>
        )}
        {!scopedToPoint && selectedPoint !== null && (
          <button
            type="button"
            onClick={() => setShowAll(false)}
            className="text-sky-400 underline"
          >
            Show only point {selectedPoint.code}
          </button>
        )}
      </p>
      {disabled && (
        <p className="mt-2 text-sm text-neutral-400">
          This project or dataset is archived — observation changes are
          frozen until it is unarchived.
        </p>
      )}
      {observations.length === 0 ? (
        <p className="mt-3 text-sm text-neutral-400">
          No observations yet in this scope.
        </p>
      ) : (
        <ul className="mt-3 space-y-2">
          {observations.map((observation) => (
            <li
              key={observation.id}
              className="rounded border border-neutral-800 bg-neutral-950 p-3 text-sm"
            >
              <p>
                <strong>{observation.targetCode}</strong> —{" "}
                {METHOD_LABELS[observation.method]} —{" "}
                {observation.instrument} —{" "}
                {new Date(observation.measuredAt).toLocaleString()} —{" "}
                {observation.status}
              </p>
              <p className="mt-1 text-neutral-300">
                {Object.entries(observation.values)
                  .map(([name, value]) => `${name}=${value}`)
                  .join(", ")}
              </p>
              {observation.notes !== undefined && (
                <p className="mt-1 text-neutral-400">{observation.notes}</p>
              )}
              <div className="mt-2 flex gap-2">
                {observation.status === "archived" ? (
                  <button
                    type="button"
                    aria-label={`Unarchive observation for ${observation.targetCode}`}
                    disabled={disabled}
                    onClick={() => {
                      void unarchiveObservation(observation.id);
                    }}
                    className="rounded border border-neutral-700 px-2 py-1 text-xs disabled:opacity-50"
                  >
                    Unarchive
                  </button>
                ) : (
                  <button
                    type="button"
                    aria-label={`Archive observation for ${observation.targetCode}`}
                    disabled={disabled}
                    onClick={() => {
                      void archiveObservation(observation.id);
                    }}
                    className="rounded border border-neutral-700 px-2 py-1 text-xs disabled:opacity-50"
                  >
                    Archive
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {hasMoreObservations && (
        <p className="mt-2 text-sm text-neutral-400">
          Showing the first 100 observations in this scope.
        </p>
      )}
      {error !== null && (
        <p role="alert" className="mt-3 text-sm text-red-400">
          {error}
        </p>
      )}

      <form
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
        className="mt-4 rounded border border-neutral-800 bg-neutral-950 p-3"
      >
        <h3 className="font-semibold">New observation</h3>
        {selectedPoint !== null && !showAll && (
          <p className="mt-1 text-sm text-neutral-400">
            Linked to point {selectedPoint.code} (target code pre-filled
            below — edit it if the field code differs).
          </p>
        )}
        <div className="mt-3 grid grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="create-observation-target-code"
              className="mb-1 block text-sm font-medium"
            >
              Target code
            </label>
            <input
              id="create-observation-target-code"
              type="text"
              value={targetCode}
              disabled={disabled}
              onChange={(event) => setTargetCode(event.target.value)}
              className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
            />
          </div>
          <div>
            <label
              htmlFor="create-observation-instrument"
              className="mb-1 block text-sm font-medium"
            >
              Instrument
            </label>
            <input
              id="create-observation-instrument"
              type="text"
              value={instrument}
              disabled={disabled}
              onChange={(event) => setInstrument(event.target.value)}
              className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
            />
          </div>
          <div>
            <label
              htmlFor="create-observation-method"
              className="mb-1 block text-sm font-medium"
            >
              Method
            </label>
            <select
              id="create-observation-method"
              aria-label="Method"
              value={method}
              disabled={disabled}
              onChange={(event) =>
                setMethod(event.target.value as ObservationMethod)
              }
              className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
            >
              {OBSERVATION_METHODS.map((observationMethod) => (
                <option key={observationMethod} value={observationMethod}>
                  {METHOD_LABELS[observationMethod]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              htmlFor="create-observation-measured-at"
              className="mb-1 block text-sm font-medium"
            >
              Measured at
            </label>
            <input
              id="create-observation-measured-at"
              type="datetime-local"
              value={measuredAt}
              disabled={disabled}
              onChange={(event) => setMeasuredAt(event.target.value)}
              className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
            />
          </div>
        </div>
        <div className="mt-3">
          <label
            htmlFor="create-observation-values"
            className="mb-1 block text-sm font-medium"
          >
            Values (name=value pairs, comma-separated)
          </label>
          <input
            id="create-observation-values"
            type="text"
            placeholder="hzAngle=123.456, vAngle=89.123, slopeDist=45.67"
            value={valuesText}
            disabled={disabled}
            onChange={(event) => setValuesText(event.target.value)}
            className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
          />
        </div>
        <div className="mt-3">
          <label
            htmlFor="create-observation-notes"
            className="mb-1 block text-sm font-medium"
          >
            Notes (optional)
          </label>
          <input
            id="create-observation-notes"
            type="text"
            value={notes}
            disabled={disabled}
            onChange={(event) => setNotes(event.target.value)}
            className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
          />
        </div>
        {formError !== null && (
          <p role="alert" className="mt-3 text-sm text-red-400">
            {formError}
          </p>
        )}
        {notice !== null && (
          <p role="status" className="mt-3 text-sm text-green-400">
            {notice}
          </p>
        )}
        <button
          type="submit"
          disabled={saving || disabled}
          className="mt-4 rounded bg-sky-600 px-4 py-2 text-sm font-medium disabled:opacity-50"
        >
          {saving ? "Recording…" : "Add observation"}
        </button>
      </form>
    </section>
  );
}
