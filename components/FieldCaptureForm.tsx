/**
 * Field capture forms — SURVEM-PS-18 D-235–D-239: point
 * capture (manual or phone GPS), light stakeout check with
 * immediate verdict, note, local-only photo. Phone-first:
 * large targets, logical properties, LTR-isolated values.
 */
"use client";

import { useCallback, useEffect, useState } from "react";
import { db } from "../lib/db";
import { captureFieldPoint } from "../lib/field-capture";
import {
  addFieldNote,
  captureFieldCheck,
  listFieldNotes,
} from "../lib/field-capture-check";
import { phoneGpsProposal, readPhoneGps } from "../lib/field-gps";
import { addFieldPhoto, listFieldPhotos } from "../lib/field-photos";
import type {
  FieldCheckRecord,
  FieldNoteRecord,
  FieldPhotoMeta,
} from "../lib/field-types";
import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import type { TaskView } from "../lib/task-types";
import type { Dataset, PointGpsMark, SurveyPoint } from "../lib/types";
import { Bidi, Ltr } from "./Iso";

const inputClass =
  "min-h-12 w-full rounded border border-neutral-700 bg-neutral-900 px-3 py-2 text-base";
const buttonClass =
  "min-h-12 rounded bg-sky-700 px-4 font-semibold text-white disabled:opacity-50";
const ghostClass =
  "min-h-12 rounded border border-neutral-600 px-4 disabled:opacity-50";

export default function FieldCaptureForm({
  projectId,
  view,
  datasets,
  actingUserId,
  onChanged,
}: {
  projectId: string;
  view: TaskView;
  datasets: Dataset[];
  actingUserId: string;
  onChanged: () => void;
}) {
  const { t } = useT();
  const captureDatasets = datasets.filter((dataset) =>
    view.task.linkedDatasets.some(
      (link) =>
        link.datasetId === dataset.id && link.role !== "design",
    ),
  );
  const designDatasets = datasets.filter((dataset) =>
    view.task.linkedDatasets.some(
      (link) =>
        link.datasetId === dataset.id && link.role === "design",
    ),
  );
  const [datasetId, setDatasetId] = useState(captureDatasets[0]?.id ?? "");
  const [code, setCode] = useState("");
  const [easting, setEasting] = useState("");
  const [northing, setNorthing] = useState("");
  const [elevation, setElevation] = useState("");
  const [gps, setGps] = useState<PointGpsMark | undefined>(undefined);
  const [designDatasetId, setDesignDatasetId] = useState(
    designDatasets[0]?.id ?? "",
  );
  const [designPoints, setDesignPoints] = useState<SurveyPoint[]>([]);
  const [designPointId, setDesignPointId] = useState("");
  const [toleranceH, setToleranceH] = useState("0.05");
  const [toleranceV, setToleranceV] = useState("0.05");
  const [checkComment, setCheckComment] = useState("");
  const [lastCheck, setLastCheck] = useState<FieldCheckRecord | null>(null);
  const [noteText, setNoteText] = useState("");
  const [notes, setNotes] = useState<FieldNoteRecord[]>([]);
  const [checks, setChecks] = useState<FieldCheckRecord[]>([]);
  const [photos, setPhotos] = useState<FieldPhotoMeta[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    const [noteResult, checkRows, photoResult] = await Promise.all([
      listFieldNotes(projectId, db, actingUserId),
      db.fieldChecks.where("taskId").equals(view.task.id).toArray(),
      listFieldPhotos(projectId, view.task.id, db, actingUserId),
    ]);
    if (noteResult.ok) {
      setNotes(
        noteResult.value.filter((note) => note.taskId === view.task.id),
      );
    }
    setChecks(
      checkRows.sort((a, b) => b.createdAt - a.createdAt),
    );
    if (photoResult.ok) setPhotos(photoResult.value);
  }, [projectId, view.task.id, actingUserId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (designDatasetId === "") return;
    void db.points
      .where("datasetId")
      .equals(designDatasetId)
      .toArray()
      .then((points) =>
        setDesignPoints(points.filter((p) => p.status === "active")),
      );
  }, [designDatasetId]);

  async function run<T>(
    action: () => Promise<{ ok: true; value: T } | { ok: false; errors: string[] }>,
    onOk?: (value: T) => void,
  ) {
    setBusy(true);
    setError(null);
    setSaved(null);
    // Persistent storage at first capture (D-232).
    if (
      typeof navigator !== "undefined" &&
      navigator.storage?.persist !== undefined
    ) {
      void navigator.storage.persist().catch(() => false);
    }
    const result = await action();
    setBusy(false);
    if (!result.ok) {
      setError(result.errors.join("; "));
      return;
    }
    setSaved(t("field.saved"));
    onOk?.(result.value);
    await reload();
    onChanged();
  }

  async function onGps() {
    setError(null);
    const dataset = datasets.find((d) => d.id === datasetId);
    if (dataset?.crs === undefined) {
      setError(t("field.gpsNote"));
      return;
    }
    const reading = await readPhoneGps();
    if (!reading.ok) {
      setError(reading.errors.join("; "));
      return;
    }
    const proposal = phoneGpsProposal(reading.value, dataset.crs.id);
    if (!proposal.ok) {
      setError(proposal.errors.join("; "));
      return;
    }
    setEasting(String(proposal.value.easting));
    setNorthing(String(proposal.value.northing));
    if (proposal.value.elevation !== null) {
      setElevation(String(proposal.value.elevation));
    }
    setGps(proposal.value.gps);
  }

  const captureInput = () => ({
    code,
    easting: Number(easting),
    northing: Number(northing),
    elevation: elevation === "" ? null : Number(elevation),
    heightKind: (gps !== undefined && elevation !== ""
      ? "ellipsoidal"
      : "unknown") as "ellipsoidal" | "unknown",
    ...(gps !== undefined ? { gps } : {}),
  });

  return (
    <div className="mt-3 grid gap-4">
      {error !== null && (
        <p role="alert" className="text-sm text-red-400">
          {localizeMessage(t, error)}
        </p>
      )}
      {saved !== null && <p className="text-sm text-emerald-400">{saved}</p>}

      <fieldset className="grid gap-2">
        <legend className="font-semibold">{t("field.capturePoint")}</legend>
        <label className="grid gap-1 text-sm">
          {t("field.dataset")}
          <select
            className={inputClass}
            value={datasetId}
            onChange={(e) => setDatasetId(e.target.value)}
          >
            {captureDatasets.map((dataset) => (
              <option key={dataset.id} value={dataset.id}>
                {dataset.name} ({dataset.type})
              </option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="grid gap-1 text-sm">
            {t("field.code")}
            <input
              className={inputClass}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
          <label className="grid gap-1 text-sm">
            {t("field.elevation")}
            <input
              className={inputClass}
              inputMode="decimal"
              dir="ltr"
              value={elevation}
              onChange={(e) => setElevation(e.target.value)}
            />
          </label>
          <label className="grid gap-1 text-sm">
            {t("field.easting")}
            <input
              className={inputClass}
              inputMode="decimal"
              dir="ltr"
              value={easting}
              onChange={(e) => {
                setEasting(e.target.value);
                setGps(undefined);
              }}
            />
          </label>
          <label className="grid gap-1 text-sm">
            {t("field.northing")}
            <input
              className={inputClass}
              inputMode="decimal"
              dir="ltr"
              value={northing}
              onChange={(e) => {
                setNorthing(e.target.value);
                setGps(undefined);
              }}
            />
          </label>
        </div>
        <button
          type="button"
          className={ghostClass}
          disabled={busy || datasetId === ""}
          onClick={() => void onGps()}
        >
          {t("field.myLocation")}
        </button>
        <p className="text-xs text-neutral-400">{t("field.gpsNote")}</p>
        {gps !== undefined && (
          <p className="text-sm text-amber-300">
            {t("field.gpsMark")} · {t("field.gpsAccuracy")}:{" "}
            <Ltr>{`gps.accuracyM.toFixed(1) m`}</Ltr>
          </p>
        )}
        <button
          type="button"
          className={buttonClass}
          disabled={busy || datasetId === "" || code.trim() === ""}
          onClick={() =>
            void run(() =>
              captureFieldPoint(
                projectId,
                { taskId: view.task.id, datasetId, ...captureInput() },
                db,
                actingUserId,
              ),
            )
          }
        >
          {t("field.save")}
        </button>
      </fieldset>

      {designDatasets.length > 0 && (
        <fieldset className="grid gap-2">
          <legend className="font-semibold">{t("field.checkTitle")}</legend>
          <label className="grid gap-1 text-sm">
            {t("field.checkTarget")}
            <select
              className={inputClass}
              value={designDatasetId}
              onChange={(e) => setDesignDatasetId(e.target.value)}
            >
              {designDatasets.map((dataset) => (
                <option key={dataset.id} value={dataset.id}>
                  {dataset.name}
                </option>
              ))}
            </select>
          </label>
          <select
            className={inputClass}
            value={designPointId}
            onChange={(e) => setDesignPointId(e.target.value)}
          >
            <option value="">{t("field.checkChooseTarget")}</option>
            {designPoints.map((point) => (
              <option key={point.id} value={point.id}>
                {point.code}
              </option>
            ))}
          </select>
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1 text-sm">
              {t("field.checkToleranceH")}
              <input
                className={inputClass}
                inputMode="decimal"
                dir="ltr"
                value={toleranceH}
                onChange={(e) => setToleranceH(e.target.value)}
              />
            </label>
            <label className="grid gap-1 text-sm">
              {t("field.checkToleranceV")}
              <input
                className={inputClass}
                inputMode="decimal"
                dir="ltr"
                value={toleranceV}
                onChange={(e) => setToleranceV(e.target.value)}
              />
            </label>
          </div>
          <input
            className={inputClass}
            placeholder={t("field.checkComment")}
            value={checkComment}
            onChange={(e) => setCheckComment(e.target.value)}
          />
          <button
            type="button"
            className={buttonClass}
            disabled={
              busy || datasetId === "" || designPointId === "" ||
              code.trim() === ""
            }
            onClick={() =>
              void run(
                () =>
                  captureFieldCheck(
                    projectId,
                    {
                      taskId: view.task.id,
                      datasetId,
                      designDatasetId,
                      designPointId,
                      capture: captureInput(),
                      tolerances: {
                        horizontalM: Number(toleranceH),
                        verticalM: Number(toleranceV),
                      },
                      ...(checkComment.trim() !== ""
                        ? { comment: checkComment }
                        : {}),
                    },
                    db,
                    actingUserId,
                  ),
                (outcome) => setLastCheck(outcome.check),
              )
            }
          >
            {t("field.checkSave")}
          </button>
          {lastCheck !== null && (
            <p
              className={
                lastCheck.verdict === "within"
                  ? "text-emerald-400"
                  : "text-red-400"
              }
            >
              {lastCheck.verdict === "within"
                ? t("field.checkWithin")
                : t("field.checkOutside")}{" "}
              · {t("field.checkDeviation")}:{" "}
              <Ltr>{`lastCheck.horizontalM.toFixed(3) m`}</Ltr>
              {lastCheck.horizontalOnly &&
                ` · ${t("field.checkHorizontalOnly")}`}
            </p>
          )}
          <ul className="grid gap-1 text-sm text-neutral-300">
            {checks.map((check) => (
              <li key={check.id}>
                <Ltr>{check.design.code}</Ltr> →{" "}
                <Ltr>{check.asBuilt.code}</Ltr>:{" "}
                <Ltr>{`check.horizontalM.toFixed(3) m`}</Ltr> (
                {check.verdict === "within"
                  ? t("field.checkWithin")
                  : t("field.checkOutside")}
                )
              </li>
            ))}
          </ul>
        </fieldset>
      )}

      <fieldset className="grid gap-2">
        <legend className="font-semibold">{t("field.noteTitle")}</legend>
        <textarea
          className={inputClass}
          maxLength={2000}
          value={noteText}
          onChange={(e) => setNoteText(e.target.value)}
        />
        <button
          type="button"
          className={ghostClass}
          disabled={busy || noteText.trim() === ""}
          onClick={() =>
            void run(
              () =>
                addFieldNote(
                  projectId,
                  {
                    taskId: view.task.id,
                    ...(datasetId !== "" ? { datasetId } : {}),
                    text: noteText,
                  },
                  db,
                  actingUserId,
                ),
              () => setNoteText(""),
            )
          }
        >
          {t("field.noteAdd")}
        </button>
        <ul className="grid gap-1 text-sm text-neutral-300">
          {notes.map((note) => (
            <li key={note.id}>
              <Bidi>{note.text}</Bidi>
            </li>
          ))}
        </ul>
      </fieldset>

      <fieldset className="grid gap-2">
        <legend className="font-semibold">{t("field.photoTitle")}</legend>
        <p className="text-sm text-amber-300">{t("field.photoLocalOnly")}</p>
        <label className="grid gap-1 text-sm">
          {t("field.photoAdd")}
          <input
            type="file"
            accept="image/*"
            className={inputClass}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file === undefined) return;
              void (async () => {
                const estimate =
                  typeof navigator !== "undefined" &&
                  navigator.storage?.estimate !== undefined
                    ? await navigator.storage
                        .estimate()
                        .catch(() => undefined)
                    : undefined;
                await run(() =>
                  addFieldPhoto(
                    projectId,
                    {
                      taskId: view.task.id,
                      fileName: file.name,
                      mimeType: file.type,
                      blob: file,
                      ...(estimate !== undefined
                        ? { storageEstimate: estimate }
                        : {}),
                    },
                    db,
                    actingUserId,
                  ),
                );
              })();
            }}
          />
        </label>
        <p className="text-sm text-neutral-300">
          {t("field.photoCount")}: <Ltr>{photos.length}</Ltr> (
          {t("field.photoLocalOnly")})
        </p>
      </fieldset>
    </div>
  );
}
