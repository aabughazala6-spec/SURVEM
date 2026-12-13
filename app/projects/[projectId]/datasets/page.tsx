/**
 * Dataset Registry — SURVEM-PS-01 P-05 (§2.1, FR-04, FR-05, FR-06,
 * FR-08, FR-10).
 *
 * Lists the project's datasets (all of them, archived included) with
 * name, type, status and version, offers the dataset creator, and lets
 * each dataset be edited (metadata only — edits never bump `version`,
 * D-03) or archived / unarchived. The Dataset Switcher sits on top
 * (FR-06).
 *
 * A project with no datasets shows the FR-10 empty state inviting
 * creation of the first dataset. A missing project shows a clear
 * error, never a misleading empty list. Archiving keeps the data and
 * only removes the dataset from the active selection (FR-08, AC-06).
 */

"use client";

import Link from "next/link";
import { use, useEffect, useState, type FormEvent } from "react";
import CreateDatasetForm from "../../../../components/CreateDatasetForm";
import DatasetSwitcher from "../../../../components/DatasetSwitcher";
import {
  archiveDataset,
  listDatasets,
  unarchiveDataset,
  updateDataset,
} from "../../../../lib/datasets";
import { listPoints } from "../../../../lib/points";
import { CRS_CATALOG, crsLabel, findCrsById } from "../../../../lib/crs";
import {
  selectActiveProject,
  useSurvemStore,
} from "../../../../lib/store";
import { DATASET_TYPES, type Dataset, type DatasetType } from "../../../../lib/types";

const TYPE_LABELS: Record<DatasetType, string> = {
  field: "Field survey",
  design: "Design",
  "as-built": "As-built",
  imported: "Imported (office)",
};

function DatasetRow({
  dataset,
  projectId,
  projectArchived,
  onChanged,
}: {
  dataset: Dataset;
  projectId: string;
  /** F-03: dataset writes are frozen while the parent project is archived. */
  projectArchived: boolean;
  onChanged: () => void;
}) {
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(dataset.name);
  const [type, setType] = useState<DatasetType>(dataset.type);
  const [owner, setOwner] = useState(dataset.ownerId);
  /** "" means "No CRS yet" — only offered when the dataset has none. */
  const [crsId, setCrsId] = useState(dataset.crs?.id ?? "");
  /**
   * Whether the dataset already has points. Null while the check is
   * still running. Decides if the CRS field is editable (empty
   * dataset) or frozen read-only (D-06) — a UX guard only: the data
   * layer rejects any CRS set/change on a dataset with points, and
   * the form surfaces that rejection inline.
   */
  const [hasPoints, setHasPoints] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const archived = dataset.status === "archived";

  async function handleEditClick() {
    setEditing(true);
    // P-08 F-03: count ALL points, not just active ones — the data
    // layer counts all points for the CRS rule (§4.3: a dataset that
    // already has points), so an all-archived dataset must show the
    // CRS as frozen too, not offer an edit it cannot complete.
    const result = await listPoints(
      projectId,
      dataset.id,
      { limit: 1, includeArchived: true },
      undefined,
      actingUserId,
    );
    setHasPoints(result.ok && result.value.length > 0);
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    if (name.trim().length === 0) {
      setError("Dataset name is required.");
      return;
    }
    // Same guard as the create form: the select only offers catalog
    // ids, but never pass an undefined descriptor through.
    const selectedCrs = crsId === "" ? undefined : findCrsById(crsId);
    if (crsId !== "" && selectedCrs === undefined) {
      setError("Unknown CRS selected.");
      return;
    }
    // Frozen datasets (has points) never send a CRS change. A
    // changed CRS on an empty dataset is a metadata edit — no
    // version bump, decided by the data layer.
    const crsChanged =
      hasPoints !== true &&
      (selectedCrs?.id ?? "") !== (dataset.crs?.id ?? "");
    setError(null);
    setBusy(true);
    const result = await updateDataset(
      projectId,
      dataset.id,
      {
        name: name.trim(),
        type,
        ownerId: owner.trim().length > 0 ? owner.trim() : dataset.ownerId,
        ...(crsChanged && selectedCrs !== undefined
          ? { crs: selectedCrs }
          : {}),
      },
      undefined,
      actingUserId,
    );
    setBusy(false);
    if (!result.ok) {
      setError(result.errors.join("; "));
      return;
    }
    setEditing(false);
    onChanged();
  }

  async function handleArchiveToggle() {
    setError(null);
    const result =
      dataset.status === "archived"
        ? await unarchiveDataset(
            projectId,
            dataset.id,
            undefined,
            actingUserId,
          )
        : await archiveDataset(
            projectId,
            dataset.id,
            undefined,
            actingUserId,
          );
    if (!result.ok) {
      setError(result.errors.join("; "));
      return;
    }
    onChanged();
  }

  return (
    <li className="rounded border border-neutral-800 bg-neutral-900 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Link
          href={`/projects/${projectId}/datasets/${dataset.id}`}
          className="text-lg font-medium text-sky-400 underline"
        >
          {dataset.name}
        </Link>
        <span className="text-sm text-neutral-400">
          {dataset.type} — {dataset.status} — v{dataset.version}
        </span>
      </div>
      <p className="mt-1 text-sm text-neutral-400">
        Owner: {dataset.ownerId} — created{" "}
        {new Date(dataset.createdAt).toLocaleDateString()}
      </p>
      <p className="mt-1 text-sm text-neutral-400">
        CRS:{" "}
        {dataset.crs !== undefined
          ? crsLabel(dataset.crs)
          : "not declared — points cannot be added yet (FR-09)"}
      </p>
      {editing ? (
        <form
          onSubmit={(event) => {
            void handleSave(event);
          }}
          className="mt-3 space-y-3"
        >
          <div>
            <label
              htmlFor={`edit-dataset-name-${dataset.id}`}
              className="mb-1 block text-sm font-medium"
            >
              Dataset name
            </label>
            <input
              id={`edit-dataset-name-${dataset.id}`}
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
            />
          </div>
          <div>
            <label
              htmlFor={`edit-dataset-type-${dataset.id}`}
              className="mb-1 block text-sm font-medium"
            >
              Type
            </label>
            <select
              id={`edit-dataset-type-${dataset.id}`}
              aria-label="Type"
              value={type}
              onChange={(event) =>
                setType(event.target.value as DatasetType)
              }
              className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
            >
              {DATASET_TYPES.map((datasetType) => (
                <option key={datasetType} value={datasetType}>
                  {TYPE_LABELS[datasetType]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              htmlFor={`edit-dataset-owner-${dataset.id}`}
              className="mb-1 block text-sm font-medium"
            >
              Owner
            </label>
            <input
              id={`edit-dataset-owner-${dataset.id}`}
              type="text"
              value={owner}
              onChange={(event) => setOwner(event.target.value)}
              className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
            />
          </div>
          {dataset.crs !== undefined && hasPoints === true ? (
            <p className="text-sm text-neutral-400">
              CRS: {crsLabel(dataset.crs)} — frozen while this dataset
              has points (D-06).
            </p>
          ) : (
            <div>
              <label
                htmlFor={`edit-dataset-crs-${dataset.id}`}
                className="mb-1 block text-sm font-medium"
              >
                CRS
              </label>
              <select
                id={`edit-dataset-crs-${dataset.id}`}
                aria-label="CRS"
                value={crsId}
                onChange={(event) => setCrsId(event.target.value)}
                className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
              >
                {dataset.crs === undefined && (
                  <option value="">No CRS yet</option>
                )}
                {CRS_CATALOG.map((descriptor) => (
                  <option key={descriptor.id} value={descriptor.id}>
                    {crsLabel(descriptor)}
                  </option>
                ))}
              </select>
            </div>
          )}
          {error !== null && (
            <p role="alert" className="text-sm text-red-400">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy}
              className="rounded bg-sky-600 px-3 py-1.5 text-sm font-medium disabled:opacity-50"
            >
              {busy ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                setError(null);
                setName(dataset.name);
                setType(dataset.type);
                setOwner(dataset.ownerId);
                setCrsId(dataset.crs?.id ?? "");
                setHasPoints(null);
              }}
              className="rounded border border-neutral-700 px-3 py-1.5 text-sm"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={archived || projectArchived}
            onClick={() => {
              void handleEditClick();
            }}
            className="rounded border border-neutral-700 px-3 py-1.5 text-sm disabled:opacity-50"
          >
            Edit
          </button>
          <button
            type="button"
            disabled={projectArchived}
            onClick={() => {
              void handleArchiveToggle();
            }}
            className="rounded border border-neutral-700 px-3 py-1.5 text-sm disabled:opacity-50"
          >
            {archived ? "Unarchive" : "Archive"}
          </button>
        </div>
      )}
      {projectArchived && (
        <p className="mt-2 text-sm text-neutral-400">
          Project is archived — dataset changes are frozen until it is
          unarchived.
        </p>
      )}
      {!editing && error !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {error}
        </p>
      )}
      {archived && (
        <p className="mt-2 text-sm text-neutral-400">
          Archived — its data is kept, but it cannot be selected as the
          active dataset.
        </p>
      )}
    </li>
  );
}

export default function DatasetRegistryPage({
  params,
}: {
  // Next 15: route params arrive as a Promise; unwrap with React use().
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = use(params);
  const project = useSurvemStore((s) => selectActiveProject(s));
  const error = useSurvemStore((s) => s.error);
  const loading = useSurvemStore((s) => s.loading);
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const [allDatasets, setAllDatasets] = useState<Dataset[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);

  async function reloadLists() {
    await useSurvemStore.getState().refreshDatasets();
    const result = await listDatasets(
      projectId,
      {
        includeArchived: true,
      },
      undefined,
      actingUserId,
    );
    if (result.ok) {
      setAllDatasets(result.value);
      setListError(null);
    } else {
      setListError(result.errors.join("; "));
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function load() {
      await useSurvemStore.getState().loadProjects();
      if (cancelled) {
        return;
      }
      await useSurvemStore.getState().selectProject(projectId);
      if (cancelled) {
        return;
      }
      await reloadLists();
    }
    void load();
    return () => {
      cancelled = true;
    };
    // reloadLists only closes over projectId, the effect dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  if (error !== null && project === null) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="text-2xl font-bold">Datasets</h1>
        <p role="alert" className="mt-6 text-red-400">
          Could not open this project: {error}
        </p>
        <p className="mt-4">
          <Link href="/projects" className="text-sky-400 underline">
            Back to Projects
          </Link>
        </p>
      </main>
    );
  }

  if (project === null) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="text-2xl font-bold">Datasets</h1>
        <p className="mt-6 text-neutral-400">
          {loading ? "Loading project…" : "No project selected."}
        </p>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <p className="text-sm text-neutral-400">
        <Link href="/projects" className="text-sky-400 underline">
          Projects
        </Link>{" "}
        /{" "}
        <Link
          href={`/projects/${project.id}`}
          className="text-sky-400 underline"
        >
          {project.name}
        </Link>{" "}
        / Datasets
      </p>
      <h1 className="mt-2 text-2xl font-bold">
        Datasets — {project.name}
      </h1>

      <div className="mt-6">
        <DatasetSwitcher />
      </div>

      <div className="mt-6">
        <CreateDatasetForm
          projectId={project.id}
          disabled={project.status === "archived"}
          onCreated={() => {
            void reloadLists();
          }}
        />
      </div>

      {listError !== null && (
        <p role="alert" className="mt-6 text-sm text-red-400">
          {listError}
        </p>
      )}

      {allDatasets === null ? (
        <p className="mt-6 text-neutral-400">Loading datasets…</p>
      ) : allDatasets.length === 0 ? (
        <p className="mt-6 rounded border border-neutral-800 bg-neutral-900 p-4 text-neutral-300">
          This project has no datasets yet — create the first one with
          the form above.
        </p>
      ) : (
        <ul className="mt-6 space-y-3">
          {allDatasets.map((dataset) => (
            <DatasetRow
              key={dataset.id}
              dataset={dataset}
              projectId={project.id}
              projectArchived={project.status === "archived"}
              onChanged={() => {
                void reloadLists();
              }}
            />
          ))}
        </ul>
      )}
    </main>
  );
}
