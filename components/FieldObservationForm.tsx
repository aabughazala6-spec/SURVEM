/**
 * Field observation capture form — SURVEM-PS-18 review M13.
 * Split from FieldCaptureForm by the 500-line rule. Values
 * are entered as name=value lines and judged by the same
 * validateObservation schemas as office entry.
 */
"use client";

import { useState } from "react";
import { db } from "../lib/db";
import { captureFieldObservation } from "../lib/field-capture";
import { OBSERVATION_METHOD_KEYS } from "../lib/i18n/enum-keys";
import { useT } from "../lib/i18n/provider";
import {
  OBSERVATION_METHODS,
  type ObservationMethod,
} from "../lib/types";

const inputClass =
  "min-h-12 w-full rounded border border-neutral-700 bg-neutral-900 px-3 py-2 text-base";
const buttonClass =
  "min-h-12 rounded bg-sky-700 px-4 font-semibold text-white disabled:opacity-50";

export default function FieldObservationForm({
  projectId,
  taskId,
  datasetId,
  actingUserId,
  disabled,
  run,
}: {
  projectId: string;
  taskId: string;
  datasetId: string;
  actingUserId: string;
  disabled: boolean;
  run: (
    action: () => Promise<
      { ok: true; value: unknown } | { ok: false; errors: string[] }
    >,
  ) => Promise<void>;
}) {
  const { t } = useT();
  const [target, setTarget] = useState("");
  const [instrument, setInstrument] = useState("");
  const [method, setMethod] =
    useState<ObservationMethod>("total-station");
  const [valuesText, setValuesText] = useState("");
  const [notes, setNotes] = useState("");
  return (
    <fieldset className="grid gap-2">
      <legend className="font-semibold">
        {t("field.captureObservation")}
      </legend>
      <div className="grid grid-cols-2 gap-2">
        <label className="grid gap-1 text-sm">
          {t("field.obsTargetCode")}
          <input className={inputClass} value={target} disabled={disabled}
            onChange={(e) => setTarget(e.target.value)} />
        </label>
        <label className="grid gap-1 text-sm">
          {t("field.obsInstrument")}
          <input className={inputClass} value={instrument} disabled={disabled}
            onChange={(e) => setInstrument(e.target.value)} />
        </label>
      </div>
      <label className="grid gap-1 text-sm">
        {t("field.obsMethod")}
        <select className={inputClass} value={method} disabled={disabled}
          onChange={(e) => setMethod(e.target.value as ObservationMethod)}>
          {OBSERVATION_METHODS.map((m) => (
            <option key={m} value={m}>
              {t(OBSERVATION_METHOD_KEYS[m])}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-sm">
        {t("field.obsValues")}
        <textarea className={inputClass} value={valuesText} disabled={disabled}
          dir="ltr" onChange={(e) => setValuesText(e.target.value)} />
      </label>
      <label className="grid gap-1 text-sm">
        {t("field.obsNotes")}
        <input className={inputClass} value={notes} disabled={disabled}
          onChange={(e) => setNotes(e.target.value)} />
      </label>
      <button type="button" className={buttonClass}
        disabled={disabled || datasetId === "" || target.trim() === "" || instrument.trim() === ""}
        onClick={() => {
          const values: Record<string, number> = {};
          for (const line of valuesText.split("\n")) {
            const [name, raw] = line.split("=").map((x) => x.trim());
            if (name && raw) values[name] = Number(raw);
          }
          void run(() => captureFieldObservation(projectId, {
            taskId, datasetId, targetCode: target,
            instrument, method, values, measuredAt: Date.now(),
            ...(notes.trim() !== "" ? { notes } : {}),
          }, db, actingUserId));
        }}>
        {t("field.obsSave")}
      </button>
    </fieldset>
  );
}
