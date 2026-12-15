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
import { Bidi, Ltr } from "../../../../components/Iso";
import { formatDate } from "../../../../lib/i18n";
import { localizeMessage } from "../../../../lib/i18n/errors";
import { keyMessage, rawMessage, renderStoredMessage, type StoredMessage } from "../../../../lib/i18n/stored-message";
import { DATASET_STATUS_KEYS, DATASET_TYPE_KEYS, DATASET_TYPE_SHORT_KEYS } from "../../../../lib/i18n/enum-keys";
import { useT } from "../../../../lib/i18n/provider";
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
  const { t, locale } = useT();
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
  const [error, setError] = useState<StoredMessage | null>(null);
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
      setError(keyMessage("datasets.nameRequired"));
      return;
    }
    // Same guard as the create form: the select only offers catalog
    // ids, but never pass an undefined descriptor through.
    const selectedCrs = crsId === "" ? undefined : findCrsById(crsId);
    if (crsId !== "" && selectedCrs === undefined) {
      setError(keyMessage("datasets.unknownCrs"));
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
      setError(rawMessage(result.errors.join("; ")));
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
      setError(rawMessage(result.errors.join("; ")));
      return;
    }
    onChanged();
  }

  return (
    <li className="rounded-xl border border-neutral-800 bg-neutral-900 p-5 shadow-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Link
          href={`/projects/${projectId}/datasets/${dataset.id}`}
          className="text-lg font-medium text-sky-400 underline"
        >
          <Bidi>{dataset.name}</Bidi>
        </Link>
        <span className="text-sm text-neutral-400">
          {t("datasets.rowMeta", {
            type: t(DATASET_TYPE_SHORT_KEYS[dataset.type]),
            status: t(DATASET_STATUS_KEYS[dataset.status]),
            version: dataset.version,
          })}
        </span>
      </div>
      <p className="mt-1 text-sm text-neutral-400">
        {t("common.ownerLabel")} <Ltr>{dataset.ownerId}</Ltr>{" "}
        {t("datasets.createdOn", { date: formatDate(locale, dataset.createdAt) })}
      </p>
      <p className="mt-1 text-sm text-neutral-400">
        {dataset.crs !== undefined ? (
          <Ltr>{t("datasets.crsLine", { crs: crsLabel(dataset.crs) })}</Ltr>
        ) : (
          <>
            {t("common.crs")}: {t("datasets.crsNotDeclared")}
          </>
        )}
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
              {t("datasets.name")}
            </label>
            <input
              id={`edit-dataset-name-${dataset.id}`}
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
            />
          </div>
          <div>
            <label
              htmlFor={`edit-dataset-type-${dataset.id}`}
              className="mb-1 block text-sm font-medium"
            >
              {t("common.type")}
            </label>
            <select
              id={`edit-dataset-type-${dataset.id}`}
              aria-label={t("common.type")}
              value={type}
              onChange={(event) =>
                setType(event.target.value as DatasetType)
              }
              className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
            >
              {DATASET_TYPES.map((datasetType) => (
                <option key={datasetType} value={datasetType}>
                  {t(DATASET_TYPE_KEYS[datasetType])}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              htmlFor={`edit-dataset-owner-${dataset.id}`}
              className="mb-1 block text-sm font-medium"
            >
              {t("common.owner")}
            </label>
            <input
              id={`edit-dataset-owner-${dataset.id}`}
              type="text"
              value={owner}
              onChange={(event) => setOwner(event.target.value)}
              className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
            />
          </div>
          {dataset.crs !== undefined && hasPoints === true ? (
            <p className="text-sm text-neutral-400">
              {t("datasets.crsFrozen", { crs: crsLabel(dataset.crs) })}
            </p>
          ) : (
            <div>
              <label
                htmlFor={`edit-dataset-crs-${dataset.id}`}
                className="mb-1 block text-sm font-medium"
              >
                {t("common.crs")}
              </label>
              <select
                id={`edit-dataset-crs-${dataset.id}`}
                aria-label={t("common.crs")}
                value={crsId}
                onChange={(event) => setCrsId(event.target.value)}
                className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
              >
                {dataset.crs === undefined && (
                  <option value="">{t("datasets.noCrsYet")}</option>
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
              {renderStoredMessage(t, error)}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1.5 text-sm font-medium disabled:opacity-50"
            >
              {busy ? t("common.saving") : t("common.save")}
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
              className="rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50 text-sm"
            >
              {t("common.cancel")}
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
            className="rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50 text-sm"
          >
            {t("common.edit")}
          </button>
          <button
            type="button"
            disabled={projectArchived}
            onClick={() => {
              void handleArchiveToggle();
            }}
            className="rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50 text-sm"
          >
            {archived ? t("common.unarchive") : t("common.archive")}
          </button>
        </div>
      )}
      {projectArchived && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("datasets.projectArchivedNote")}
        </p>
      )}
      {!editing && error !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {renderStoredMessage(t, error)}
        </p>
      )}
      {archived && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("datasets.archivedNote")}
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
  const { t } = useT();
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
      <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
        <h1 className="text-2xl font-bold tracking-tight text-neutral-50">{t("datasets.title")}</h1>
        <p role="alert" className="mt-6 text-red-400">
          {t("common.couldNotOpenProject", { error: localizeMessage(t, error) })}
        </p>
        <p className="mt-4">
          <Link href="/projects" className="text-sky-400 underline">
            {t("common.backToProjects")}
          </Link>
        </p>
      </main>
    );
  }

  if (project === null) {
    return (
      <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
        <h1 className="text-2xl font-bold tracking-tight text-neutral-50">{t("datasets.title")}</h1>
        <p className="mt-6 text-neutral-400">
          {loading
            ? t("common.loadingProject")
            : t("common.noProjectSelected")}
        </p>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
      <p className="text-sm text-neutral-400">
        <Link href="/projects" className="text-sky-400 underline">
          {t("projects.title")}
        </Link>{" "}
        /{" "}
        <Link
          href={`/projects/${project.id}`}
          className="text-sky-400 underline"
        >
          <Bidi>{project.name}</Bidi>
        </Link>{" "}
        / {t("datasets.title")}
      </p>
      <h1 className="mt-2 text-2xl font-bold tracking-tight text-neutral-50">
        {t("datasets.title")} — <Bidi>{project.name}</Bidi>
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
          {localizeMessage(t, listError)}
        </p>
      )}

      {allDatasets === null ? (
        <p className="mt-6 text-neutral-400">{t("common.loadingDatasets")}</p>
      ) : allDatasets.length === 0 ? (
        <p className="mt-6 rounded-xl border border-neutral-800 bg-neutral-900 p-5 shadow-sm text-neutral-300">
          {t("datasets.empty")}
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
