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
import { formatDateTime } from "../lib/i18n";
import { localizeMessage } from "../lib/i18n/errors";
import {
  keyMessage,
  listMessage,
  rawMessage,
  renderStoredMessage,
  type StoredMessage,
} from "../lib/i18n/stored-message";
import {
  OBSERVATION_METHOD_KEYS,
  POINT_STATUS_KEYS,
} from "../lib/i18n/enum-keys";
import { useT } from "../lib/i18n/provider";
import { useSurvemStore } from "../lib/store";
import { Bidi, Ltr } from "./Iso";
import {
  OBSERVATION_METHODS,
  type ObservationMethod,
} from "../lib/types";
import { validateObservation } from "../lib/validation-points";

/** "hzAngle=123.456, vAngle=89.123" -> { hzAngle: 123.456, ... } */
function parseValues(
  raw: string,
  errors: StoredMessage[],
): Record<string, number> | null {
  const values: Record<string, number> = {};
  const pairs = raw
    .split(",")
    .map((pair) => pair.trim())
    .filter((pair) => pair.length > 0);
  if (pairs.length === 0) {
    errors.push(keyMessage("obs.valuesRequiredPair"));
    return null;
  }
  for (const pair of pairs) {
    const equals = pair.indexOf("=");
    if (equals <= 0) {
      errors.push(keyMessage("obs.valuesPairError", { pair }));
      return null;
    }
    const name = pair.slice(0, equals).trim();
    const value = Number(pair.slice(equals + 1).trim());
    if (!Number.isFinite(value)) {
      errors.push(keyMessage("obs.valuesFinite", { name }));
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
  const { t, locale } = useT();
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
  const [formError, setFormError] = useState<StoredMessage | null>(null);
  const [notice, setNotice] = useState<StoredMessage | null>(null);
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
      setFormError(keyMessage("obs.noActiveDataset"));
      return;
    }
    const parseErrors: StoredMessage[] = [];
    const values = parseValues(valuesText, parseErrors);
    const measuredAtMs = Date.parse(measuredAt);
    if (!Number.isFinite(measuredAtMs)) {
      parseErrors.push(keyMessage("obs.measuredAtInvalid"));
    }
    if (parseErrors.length > 0) {
      setFormError(listMessage(parseErrors, " "));
      return;
    }
    if (values === null) {
      setFormError(keyMessage("obs.valuesRequired"));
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
      setFormError(rawMessage(checked.errors.join("; ")));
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
      setFormError(rawMessage(storeError));
      setSaving(false);
      return;
    }
    setTargetCode("");
    setInstrument("");
    setMethod("total-station");
    setValuesText("");
    setMeasuredAt(toDateTimeLocal(Date.now()));
    setNotes("");
    setNotice(keyMessage("obs.recordedNotice", { code: candidate.targetCode }));
    setSaving(false);
  }

  const scopedToPoint = observationsPointId !== null;

  return (
    <section
      aria-label={t("obs.title")}
      className="rounded-xl border border-neutral-800 bg-neutral-900 p-5 shadow-sm"
    >
      <h2 className="text-lg font-semibold">{t("obs.title")}</h2>
      <p className="mt-1 text-sm text-neutral-400">
        {t("obs.intro")}
      </p>
      <p className="mt-1 text-sm text-neutral-400">
        {scopedToPoint && selectedPoint !== null
          ? t("obs.showingForPoint", { code: selectedPoint.code })
          : t("obs.showingForDataset")}{" "}
        {scopedToPoint && (
          <button
            type="button"
            onClick={() => setShowAll(true)}
            className="text-sky-400 underline"
          >
            {t("obs.showAll")}
          </button>
        )}
        {!scopedToPoint && selectedPoint !== null && (
          <button
            type="button"
            onClick={() => setShowAll(false)}
            className="text-sky-400 underline"
          >
            {t("obs.showOnlyPoint", { code: selectedPoint.code })}
          </button>
        )}
      </p>
      {disabled && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("obs.frozenNote")}
        </p>
      )}
      {observations.length === 0 ? (
        <p className="mt-3 text-sm text-neutral-400">
          {t("obs.empty")}
        </p>
      ) : (
        <ul className="mt-3 space-y-2">
          {observations.map((observation) => (
            <li
              key={observation.id}
              className="rounded border border-neutral-800 bg-neutral-950 p-3 text-sm"
            >
              <p>
                <strong>
                  <Ltr>{observation.targetCode}</Ltr>
                </strong>{" "}
                — {t(OBSERVATION_METHOD_KEYS[observation.method])} —{" "}
                <Bidi>{observation.instrument}</Bidi> —{" "}
                {formatDateTime(locale, observation.measuredAt)} —{" "}
                {t(POINT_STATUS_KEYS[observation.status])}
              </p>
              <p className="mt-1 text-neutral-300">
                <Ltr>
                  {Object.entries(observation.values)
                    .map(([name, value]) => `${name}=${value}`)
                    .join(", ")}
                </Ltr>
              </p>
              {observation.notes !== undefined && (
                <p className="mt-1 text-neutral-400">
                  <Bidi>{observation.notes}</Bidi>
                </p>
              )}
              <div className="mt-2 flex gap-2">
                {observation.status === "archived" ? (
                  <button
                    type="button"
                    aria-label={t("obs.unarchiveAria", { code: observation.targetCode })}
                    disabled={disabled}
                    onClick={() => {
                      void unarchiveObservation(observation.id);
                    }}
                    className="rounded-lg border border-neutral-600 px-2.5 py-1 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-xs disabled:opacity-50"
                  >
                    {t("common.unarchive")}
                  </button>
                ) : (
                  <button
                    type="button"
                    aria-label={t("obs.archiveAria", { code: observation.targetCode })}
                    disabled={disabled}
                    onClick={() => {
                      void archiveObservation(observation.id);
                    }}
                    className="rounded-lg border border-neutral-600 px-2.5 py-1 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-xs disabled:opacity-50"
                  >
                    {t("common.archive")}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {hasMoreObservations && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("obs.first100")}
        </p>
      )}
      {error !== null && (
        <p role="alert" className="mt-3 text-sm text-red-400">
          {localizeMessage(t, error)}
        </p>
      )}

      <form
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
        className="mt-4 rounded border border-neutral-800 bg-neutral-950 p-3"
      >
        <h3 className="font-semibold">{t("obs.new")}</h3>
        {selectedPoint !== null && !showAll && (
          <p className="mt-1 text-sm text-neutral-400">
            {t("obs.linkedNote", { code: selectedPoint.code })}
          </p>
        )}
        <div className="mt-3 grid grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="create-observation-target-code"
              className="mb-1 block text-sm font-medium"
            >
              {t("obs.targetCode")}
            </label>
            <input
              id="create-observation-target-code"
              type="text"
              dir="ltr"
              value={targetCode}
              disabled={disabled}
              onChange={(event) => setTargetCode(event.target.value)}
              className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
            />
          </div>
          <div>
            <label
              htmlFor="create-observation-instrument"
              className="mb-1 block text-sm font-medium"
            >
              {t("obs.instrument")}
            </label>
            <input
              id="create-observation-instrument"
              type="text"
              value={instrument}
              disabled={disabled}
              onChange={(event) => setInstrument(event.target.value)}
              className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
            />
          </div>
          <div>
            <label
              htmlFor="create-observation-method"
              className="mb-1 block text-sm font-medium"
            >
              {t("obs.method")}
            </label>
            <select
              id="create-observation-method"
              aria-label={t("obs.method")}
              value={method}
              disabled={disabled}
              onChange={(event) =>
                setMethod(event.target.value as ObservationMethod)
              }
              className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
            >
              {OBSERVATION_METHODS.map((observationMethod) => (
                <option key={observationMethod} value={observationMethod}>
                  {t(OBSERVATION_METHOD_KEYS[observationMethod])}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              htmlFor="create-observation-measured-at"
              className="mb-1 block text-sm font-medium"
            >
              {t("obs.measuredAt")}
            </label>
            <input
              id="create-observation-measured-at"
              type="datetime-local"
              dir="ltr"
              value={measuredAt}
              disabled={disabled}
              onChange={(event) => setMeasuredAt(event.target.value)}
              className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
            />
          </div>
        </div>
        <div className="mt-3">
          <label
            htmlFor="create-observation-values"
            className="mb-1 block text-sm font-medium"
          >
            {t("obs.valuesLabel")}
          </label>
          <input
            id="create-observation-values"
            type="text"
            placeholder={t("obs.valuesPlaceholder")}
            dir="ltr"
            value={valuesText}
            disabled={disabled}
            onChange={(event) => setValuesText(event.target.value)}
            className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
          />
        </div>
        <div className="mt-3">
          <label
            htmlFor="create-observation-notes"
            className="mb-1 block text-sm font-medium"
          >
            {t("obs.notesOptional")}
          </label>
          <input
            id="create-observation-notes"
            type="text"
            value={notes}
            disabled={disabled}
            onChange={(event) => setNotes(event.target.value)}
            className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
          />
        </div>
        {formError !== null && (
          <p role="alert" className="mt-3 text-sm text-red-400">
            {renderStoredMessage(t, formError)}
          </p>
        )}
        {notice !== null && (
          <p role="status" className="mt-3 text-sm text-green-400">
            {renderStoredMessage(t, notice)}
          </p>
        )}
        <button
          type="submit"
          disabled={saving || disabled}
          className="mt-4 rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-4 py-2 text-sm font-medium disabled:opacity-50"
        >
          {saving ? t("obs.recording") : t("obs.add")}
        </button>
      </form>
    </section>
  );
}
