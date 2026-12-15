/**
 * Create-dataset form — SURVEM-PS-01 P-05 (FR-04, FR-05).
 *
 * Name is required (checked here first, then by the P-02 validator);
 * type comes from the closed enum (D-02) — free-text types are not
 * offered. Owner is optional and defaults to the acting user (the
 * session user's id when signed in, the local-user placeholder while
 * signed out — see lib/local-user.ts).
 *
 * Datasets created here have no external source artifact, so their
 * source is recorded as kind "manual": created in the app, not
 * imported from a file or instrument. That keeps the §4.2 source
 * requirement honest instead of inventing a source.
 *
 * On success the store reloads the project's datasets and the caller
 * is told the new dataset's id. A duplicate name in this project is
 * rejected by the data layer (D-04) and shown inline.
 *
 * The form also declares the dataset's CRS (§4.3, closes the P-07
 * headline gap): "No CRS yet" creates the dataset without one, or
 * one of the three catalog entries (lib/crs.ts). A dataset without a
 * CRS takes no points (FR-09) — it can gain one later from the
 * registry edit.
 */

"use client";

import { useState, type FormEvent } from "react";
import { DATASET_TYPE_KEYS } from "../lib/i18n/enum-keys";
import {
  keyMessage, rawMessage, renderStoredMessage, type StoredMessage,
} from "../lib/i18n/stored-message";
import { useT } from "../lib/i18n/provider";
import { CRS_CATALOG, crsLabel, findCrsById } from "../lib/crs";
import { createDataset } from "../lib/datasets";
import { useSurvemStore } from "../lib/store";
import { DATASET_TYPES, type DatasetType } from "../lib/types";


export default function CreateDatasetForm({
  projectId,
  onCreated,
  disabled = false,
}: {
  projectId: string;
  onCreated?: (datasetId: string) => void;
  /** F-03: dataset creation is frozen while the parent project is archived. */
  disabled?: boolean;
}) {
  const { t } = useT();
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const [name, setName] = useState("");
  const [type, setType] = useState<DatasetType>("field");
  const [owner, setOwner] = useState("");
  /** "" means "No CRS yet" — the dataset is created without a `crs`. */
  const [crsId, setCrsId] = useState("");
  const [error, setError] = useState<StoredMessage | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (name.trim().length === 0) {
      setError(keyMessage("datasets.nameRequired"));
      return;
    }
    // The select only offers catalog ids, so an unknown id here
    // would mean a programming error, not user input — still guard
    // it instead of passing an undefined descriptor through.
    const selectedCrs = crsId === "" ? undefined : findCrsById(crsId);
    if (crsId !== "" && selectedCrs === undefined) {
      setError(keyMessage("datasets.unknownCrs"));
      return;
    }
    setError(null);
    setSaving(true);
    const result = await createDataset(
      {
        projectId,
        name: name.trim(),
        type,
        // The owner defaults to the acting user: the session user's
        // id when signed in, the local-user placeholder while signed
        // out. An explicit owner in the field still wins.
        ownerId:
          owner.trim().length > 0 ? owner.trim() : actingUserId,
        source: { kind: "manual" },
        ...(selectedCrs !== undefined ? { crs: selectedCrs } : {}),
      },
      undefined,
      actingUserId,
    );
    if (!result.ok) {
      setError(rawMessage(result.errors.join("; ")));
      setSaving(false);
      return;
    }
    await useSurvemStore.getState().refreshDatasets();
    setName("");
    setType("field");
    setOwner("");
    setCrsId("");
    setSaving(false);
    onCreated?.(result.value.id);
  }

  return (
    <form
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
      className="rounded-xl border border-neutral-800 bg-neutral-900 p-5 shadow-sm"
    >
      <h2 className="text-lg font-semibold">{t("datasets.new")}</h2>
      {disabled && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("datasets.createArchivedNote")}
        </p>
      )}
      <div className="mt-3">
        <label
          htmlFor="create-dataset-name"
          className="mb-1 block text-sm font-medium"
        >
          {t("datasets.name")}
        </label>
        <input
          id="create-dataset-name"
          type="text"
          value={name}
          disabled={disabled}
          onChange={(event) => setName(event.target.value)}
          className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
        />
      </div>
      <div className="mt-3">
        <label
          htmlFor="create-dataset-type"
          className="mb-1 block text-sm font-medium"
        >
          {t("common.type")}
        </label>
        <select
          id="create-dataset-type"
          aria-label={t("common.type")}
          value={type}
          disabled={disabled}
          onChange={(event) => setType(event.target.value as DatasetType)}
          className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
        >
          {DATASET_TYPES.map((datasetType) => (
            <option key={datasetType} value={datasetType}>
              {t(DATASET_TYPE_KEYS[datasetType])}
            </option>
          ))}
        </select>
      </div>
      <div className="mt-3">
        <label
          htmlFor="create-dataset-crs"
          className="mb-1 block text-sm font-medium"
        >
          {t("common.crs")}
        </label>
        <select
          id="create-dataset-crs"
          aria-label={t("common.crs")}
          value={crsId}
          disabled={disabled}
          onChange={(event) => setCrsId(event.target.value)}
          className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
        >
          <option value="">{t("datasets.noCrsYet")}</option>
          {CRS_CATALOG.map((descriptor) => (
            <option key={descriptor.id} value={descriptor.id}>
              {crsLabel(descriptor)}
            </option>
          ))}
        </select>
        <p className="mt-1 text-xs text-neutral-400">
          {t("datasets.crsHelp")}
        </p>
      </div>
      <div className="mt-3">
        <label
          htmlFor="create-dataset-owner"
          className="mb-1 block text-sm font-medium"
        >
          {t("common.ownerOptional")}
        </label>
        <input
          id="create-dataset-owner"
          type="text"
          value={owner}
          disabled={disabled}
          onChange={(event) => setOwner(event.target.value)}
          className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
        />
      </div>
      {error !== null && (
        <p role="alert" className="mt-3 text-sm text-red-400">
          {renderStoredMessage(t, error)}
        </p>
      )}
      <button
        type="submit"
        disabled={saving || disabled}
        className="mt-4 rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-4 py-2 text-sm font-medium disabled:opacity-50"
      >
        {saving ? t("common.creating") : t("datasets.create")}
      </button>
    </form>
  );
}
