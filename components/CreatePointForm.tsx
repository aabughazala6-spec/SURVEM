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
import type { MessageKey } from "../lib/i18n";
import {
  keyMessage,
  listMessage,
  rawMessage,
  renderStoredMessage,
  type StoredMessage,
} from "../lib/i18n/stored-message";
import { HEIGHT_KIND_KEYS } from "../lib/i18n/enum-keys";
import { useT } from "../lib/i18n/provider";
import { useSurvemStore } from "../lib/store";
import { HEIGHT_KINDS, type HeightKind } from "../lib/types";
import { validatePoint } from "../lib/validation-points";

/** Parse a required number field: empty or non-numeric is an error. */
function parseNumber(
  raw: string,
  fieldKey: MessageKey,
  errors: StoredMessage[],
): number | null {
  if (raw.trim().length === 0) {
    errors.push(
      keyMessage("points.fieldRequired", {
        field: { messageKey: fieldKey },
      }),
    );
    return null;
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    errors.push(
      keyMessage("points.fieldMustBeNumber", {
        field: { messageKey: fieldKey },
      }),
    );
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
  const { t } = useT();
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
  const [error, setError] = useState<StoredMessage | null>(null);
  const [notice, setNotice] = useState<StoredMessage | null>(null);
  const [saving, setSaving] = useState(false);

  const noCrs = dataset?.crs === undefined;
  const frozen = disabled || noCrs;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (dataset === null || dataset.crs === undefined) {
      setError(keyMessage("points.noActiveDatasetCrs"));
      return;
    }
    const parseErrors: StoredMessage[] = [];
    const eastingValue = parseNumber(easting, "common.easting", parseErrors);
    const northingValue = parseNumber(northing, "common.northing", parseErrors);
    let elevationValue: number | null = null;
    if (elevation.trim().length > 0) {
      const parsed = Number(elevation);
      if (!Number.isFinite(parsed)) {
        parseErrors.push(
          keyMessage("points.fieldMustBeNumber", {
            field: { messageKey: "common.elevation" },
          }),
        );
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
    for (const [raw, key, labelKey] of [
      [sigmaE, "sigmaE", "common.sigmaE"],
      [sigmaN, "sigmaN", "common.sigmaN"],
      [sigmaH, "sigmaH", "common.sigmaH"],
    ] as const) {
      if (raw.trim().length > 0) {
        const parsed = Number(raw);
        if (!Number.isFinite(parsed)) {
          parseErrors.push(
            keyMessage("points.fieldMustBeNumber", {
              field: { messageKey: labelKey },
            }),
          );
        } else {
          accuracy[key] = parsed;
        }
      }
    }
    if (fix.trim().length > 0) {
      accuracy.fix = fix.trim();
    }
    if (parseErrors.length > 0) {
      setError(listMessage(parseErrors, " "));
      return;
    }
    if (eastingValue === null || northingValue === null) {
      // parseNumber already recorded the error.
      setError(listMessage(parseErrors, " "));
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
      setError(rawMessage(checked.errors.join("; ")));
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
      setError(rawMessage(storeError));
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
    setNotice(keyMessage("points.createdNotice", { code: code.trim() }));
    setSaving(false);
  }

  return (
    <form
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
      className="rounded-xl border border-neutral-800 bg-neutral-900 p-5 shadow-sm"
    >
      <h2 className="text-lg font-semibold">{t("points.new")}</h2>
      {dataset?.crs !== undefined ? (
        <p className="mt-1 text-sm text-neutral-400">
          {t("points.crsReadOnly", {
            id: dataset.crs.id,
            name: dataset.crs.name,
          })}
        </p>
      ) : (
        <p className="mt-1 text-sm text-neutral-400">
          {t("points.noCrsNote")}
        </p>
      )}
      {disabled && (
        <p className="mt-1 text-sm text-neutral-400">
          {t("common.pointsFrozenNote")}
        </p>
      )}
      <div className="mt-3 grid grid-cols-2 gap-3">
        <div>
          <label
            htmlFor="create-point-code"
            className="mb-1 block text-sm font-medium"
          >
            {t("common.code")}
          </label>
          <input
            id="create-point-code"
            type="text"
            dir="ltr"
            value={code}
            disabled={frozen}
            onChange={(event) => setCode(event.target.value)}
            className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
          />
        </div>
        <div>
          <label
            htmlFor="create-point-height-kind"
            className="mb-1 block text-sm font-medium"
          >
            {t("common.heightKind")}
          </label>
          <select
            id="create-point-height-kind"
            aria-label={t("common.heightKind")}
            value={heightKind}
            disabled={frozen}
            onChange={(event) =>
              setHeightKind(event.target.value as HeightKind)
            }
            className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
          >
            {HEIGHT_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(HEIGHT_KIND_KEYS[kind])}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label
            htmlFor="create-point-easting"
            className="mb-1 block text-sm font-medium"
          >
            {t("common.easting")}
          </label>
          <input
            id="create-point-easting"
            type="text"
            dir="ltr"
            inputMode="decimal"
            value={easting}
            disabled={frozen}
            onChange={(event) => setEasting(event.target.value)}
            className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
          />
        </div>
        <div>
          <label
            htmlFor="create-point-northing"
            className="mb-1 block text-sm font-medium"
          >
            {t("common.northing")}
          </label>
          <input
            id="create-point-northing"
            type="text"
            dir="ltr"
            inputMode="decimal"
            value={northing}
            disabled={frozen}
            onChange={(event) => setNorthing(event.target.value)}
            className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
          />
        </div>
        <div>
          <label
            htmlFor="create-point-elevation"
            className="mb-1 block text-sm font-medium"
          >
            {t("points.elevationOptional")}
          </label>
          <input
            id="create-point-elevation"
            type="text"
            dir="ltr"
            inputMode="decimal"
            value={elevation}
            disabled={frozen}
            onChange={(event) => setElevation(event.target.value)}
            className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
          />
        </div>
        <div>
          <label
            htmlFor="create-point-description"
            className="mb-1 block text-sm font-medium"
          >
            {t("common.descriptionOptional")}
          </label>
          <input
            id="create-point-description"
            type="text"
            value={description}
            disabled={frozen}
            onChange={(event) => setDescription(event.target.value)}
            className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
          />
        </div>
      </div>
      <fieldset className="mt-3">
        <legend className="text-sm font-medium">
          {t("points.accuracyLegend")}
        </legend>
        <div className="mt-2 grid grid-cols-4 gap-3">
          <div>
            <label
              htmlFor="create-point-sigma-e"
              className="mb-1 block text-sm"
            >
              {t("common.sigmaE")}
            </label>
            <input
              id="create-point-sigma-e"
              type="text"
            dir="ltr"
              inputMode="decimal"
              value={sigmaE}
              disabled={frozen}
              onChange={(event) => setSigmaE(event.target.value)}
              className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
            />
          </div>
          <div>
            <label
              htmlFor="create-point-sigma-n"
              className="mb-1 block text-sm"
            >
              {t("common.sigmaN")}
            </label>
            <input
              id="create-point-sigma-n"
              type="text"
            dir="ltr"
              inputMode="decimal"
              value={sigmaN}
              disabled={frozen}
              onChange={(event) => setSigmaN(event.target.value)}
              className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
            />
          </div>
          <div>
            <label
              htmlFor="create-point-sigma-h"
              className="mb-1 block text-sm"
            >
              {t("common.sigmaH")}
            </label>
            <input
              id="create-point-sigma-h"
              type="text"
            dir="ltr"
              inputMode="decimal"
              value={sigmaH}
              disabled={frozen}
              onChange={(event) => setSigmaH(event.target.value)}
              className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
            />
          </div>
          <div>
            <label
              htmlFor="create-point-fix"
              className="mb-1 block text-sm"
            >
              {t("common.fix")}
            </label>
            <input
              id="create-point-fix"
              type="text"
            dir="ltr"
              value={fix}
              disabled={frozen}
              onChange={(event) => setFix(event.target.value)}
              className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
            />
          </div>
        </div>
      </fieldset>
      {error !== null && (
        <p role="alert" className="mt-3 text-sm text-red-400">
          {renderStoredMessage(t, error)}
        </p>
      )}
      {notice !== null && (
        <p role="status" className="mt-3 text-sm text-green-400">
          {renderStoredMessage(t, notice)}
        </p>
      )}
      <button
        type="submit"
        disabled={saving || frozen}
        className="mt-4 rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-4 py-2 text-sm font-medium disabled:opacity-50"
      >
        {saving ? t("points.adding") : t("points.add")}
      </button>
    </form>
  );
}
