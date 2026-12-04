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
 */

"use client";

import { useState, type FormEvent } from "react";
import { createDataset } from "../lib/datasets";
import { useSurvemStore } from "../lib/store";
import { DATASET_TYPES, type DatasetType } from "../lib/types";

const TYPE_LABELS: Record<DatasetType, string> = {
  field: "Field survey",
  design: "Design",
  "as-built": "As-built",
  imported: "Imported (office)",
};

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
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const [name, setName] = useState("");
  const [type, setType] = useState<DatasetType>("field");
  const [owner, setOwner] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (name.trim().length === 0) {
      setError("Dataset name is required.");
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
      },
      undefined,
      actingUserId,
    );
    if (!result.ok) {
      setError(result.errors.join("; "));
      setSaving(false);
      return;
    }
    await useSurvemStore.getState().refreshDatasets();
    setName("");
    setType("field");
    setOwner("");
    setSaving(false);
    onCreated?.(result.value.id);
  }

  return (
    <form
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
      className="rounded border border-neutral-800 bg-neutral-900 p-4"
    >
      <h2 className="text-lg font-semibold">New dataset</h2>
      {disabled && (
        <p className="mt-2 text-sm text-neutral-400">
          This project is archived — unarchive it to create datasets.
        </p>
      )}
      <div className="mt-3">
        <label
          htmlFor="create-dataset-name"
          className="mb-1 block text-sm font-medium"
        >
          Dataset name
        </label>
        <input
          id="create-dataset-name"
          type="text"
          value={name}
          disabled={disabled}
          onChange={(event) => setName(event.target.value)}
          className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
        />
      </div>
      <div className="mt-3">
        <label
          htmlFor="create-dataset-type"
          className="mb-1 block text-sm font-medium"
        >
          Type
        </label>
        <select
          id="create-dataset-type"
          aria-label="Type"
          value={type}
          disabled={disabled}
          onChange={(event) => setType(event.target.value as DatasetType)}
          className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
        >
          {DATASET_TYPES.map((datasetType) => (
            <option key={datasetType} value={datasetType}>
              {TYPE_LABELS[datasetType]}
            </option>
          ))}
        </select>
      </div>
      <div className="mt-3">
        <label
          htmlFor="create-dataset-owner"
          className="mb-1 block text-sm font-medium"
        >
          Owner (optional)
        </label>
        <input
          id="create-dataset-owner"
          type="text"
          value={owner}
          disabled={disabled}
          onChange={(event) => setOwner(event.target.value)}
          className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
        />
      </div>
      {error !== null && (
        <p role="alert" className="mt-3 text-sm text-red-400">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={saving || disabled}
        className="mt-4 rounded bg-sky-600 px-4 py-2 text-sm font-medium disabled:opacity-50"
      >
        {saving ? "Creating…" : "Create dataset"}
      </button>
    </form>
  );
}
