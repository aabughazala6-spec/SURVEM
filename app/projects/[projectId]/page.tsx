/**
 * Project Overview — SURVEM-PS-01 P-05 (§2.1, FR-03, FR-10).
 *
 * Shows the project summary, its datasets (all of them, archived
 * included, read from the P-03 data layer for display) and basic
 * activity, plus the Dataset Switcher (FR-06).
 *
 * The store is the active-context source: the page selects the project
 * by its route id so the switcher and later screens share the same
 * context. The full dataset list is display-only; the store's own
 * `datasets` list stays the active-selection list (archived hidden).
 *
 * A missing project shows a clear error, never a misleading empty
 * page (FR-10). Editing name/description is disabled while the
 * project is archived, except for unarchiving it (FR-03).
 */

"use client";

import Link from "next/link";
import { use, useEffect, useState, type FormEvent } from "react";
import AuditPanel from "../../../components/AuditPanel";
import BackupPanel from "../../../components/BackupPanel";
import DatasetSwitcher from "../../../components/DatasetSwitcher";
import { Bidi } from "../../../components/Iso";
import { formatDate } from "../../../lib/i18n";
import { localizeMessage } from "../../../lib/i18n/errors";
import {
  keyMessage, rawMessage, renderStoredMessage, type StoredMessage,
} from "../../../lib/i18n/stored-message";
import {
  DATASET_STATUS_KEYS,
  DATASET_TYPE_SHORT_KEYS,
  PROJECT_STATUS_KEYS,
} from "../../../lib/i18n/enum-keys";
import { useT } from "../../../lib/i18n/provider";
import MembersPanel from "../../../components/MembersPanel";
import SyncPanel from "../../../components/SyncPanel";
import TasksPanel from "../../../components/TasksPanel";
import { listDatasets } from "../../../lib/datasets";
import { deleteDemoProject, isDemoProject } from "../../../lib/demo-project";
import {
  archiveProject,
  getProjectById,
  unarchiveProject,
  updateProject,
} from "../../../lib/projects";
import {
  selectActiveProject,
  useSurvemStore,
} from "../../../lib/store";
import type { Dataset, Project } from "../../../lib/types";

function ProjectEditForm({
  project,
  onSaved,
}: {
  project: Project;
  onSaved: () => void;
}) {
  const { t } = useT();
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description ?? "");
  const [error, setError] = useState<StoredMessage | null>(null);
  const [saving, setSaving] = useState(false);
  const archived = project.status === "archived";

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (name.trim().length === 0) {
      setError(keyMessage("projects.nameRequired"));
      return;
    }
    setError(null);
    setSaving(true);
    const result = await updateProject(
      project.id,
      {
        name: name.trim(),
        description:
          description.trim().length > 0 ? description.trim() : undefined,
      },
      undefined,
      actingUserId,
    );
    if (!result.ok) {
      setError(rawMessage(result.errors.join("; ")));
      setSaving(false);
      return;
    }
    setSaving(false);
    onSaved();
  }

  return (
    <form
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
      className="mt-6 rounded-xl border border-neutral-800 bg-neutral-900 p-5 shadow-sm"
    >
      <h2 className="text-lg font-semibold">{t("overview.editProject")}</h2>
      {archived && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("overview.archivedNote")}
        </p>
      )}
      <div className="mt-3">
        <label
          htmlFor="edit-project-name"
          className="mb-1 block text-sm font-medium"
        >
          {t("projects.name")}
        </label>
        <input
          id="edit-project-name"
          type="text"
          value={name}
          disabled={archived}
          onChange={(event) => setName(event.target.value)}
          className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 disabled:opacity-50"
        />
      </div>
      <div className="mt-3">
        <label
          htmlFor="edit-project-description"
          className="mb-1 block text-sm font-medium"
        >
          {t("common.description")}
        </label>
        <input
          id="edit-project-description"
          type="text"
          value={description}
          disabled={archived}
          onChange={(event) => setDescription(event.target.value)}
          className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 disabled:opacity-50"
        />
      </div>
      {error !== null && (
        <p role="alert" className="mt-3 text-sm text-red-400">
          {renderStoredMessage(t, error)}
        </p>
      )}
      <button
        type="submit"
        disabled={archived || saving}
        className="mt-4 rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-4 py-2 text-sm font-medium disabled:opacity-50"
      >
        {saving ? t("common.saving") : t("common.saveChanges")}
      </button>
    </form>
  );
}

export default function ProjectOverviewPage({
  params,
}: {
  // Next 15: route params arrive as a Promise; unwrap with React use().
  params: Promise<{ projectId: string }>;
}) {
  const { t, locale } = useT();
  const { projectId } = use(params);
  const project = useSurvemStore((s) => selectActiveProject(s));
  const loading = useSurvemStore((s) => s.loading);
  const error = useSurvemStore((s) => s.error);
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const [allDatasets, setAllDatasets] = useState<Dataset[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);

  async function reloadLists() {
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
    // reloadLists is stable by construction (it only closes over
    // projectId, which is the effect's dependency).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  async function refreshAfterChange() {
    await useSurvemStore.getState().loadProjects();
    await useSurvemStore.getState().selectProject(projectId);
    await reloadLists();
  }

  async function handleArchiveToggle() {
    // Re-read the project first so the toggle cannot act on stale state.
    const current = await getProjectById(
      projectId,
      undefined,
      actingUserId,
    );
    if (!current.ok) {
      return;
    }
    const result =
      current.value.status === "archived"
        ? await unarchiveProject(projectId, undefined, actingUserId)
        : await archiveProject(projectId, undefined, actingUserId);
    if (!result.ok) {
      return;
    }
    await refreshAfterChange();
  }

  if (error !== null && project === null) {
    return (
      <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
        <h1 className="text-2xl font-bold tracking-tight text-neutral-50">{t("overview.title")}</h1>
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
        <h1 className="text-2xl font-bold tracking-tight text-neutral-50">{t("overview.title")}</h1>
        <p className="mt-6 text-neutral-400">
          {loading
            ? t("common.loadingProject")
            : t("common.noProjectSelected")}
        </p>
      </main>
    );
  }

  const counts = {
    total: allDatasets?.length ?? 0,
    draft: allDatasets?.filter((d) => d.status === "draft").length ?? 0,
    active: allDatasets?.filter((d) => d.status === "active").length ?? 0,
    archived:
      allDatasets?.filter((d) => d.status === "archived").length ?? 0,
  };

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
      <p className="text-sm text-neutral-400">
        <Link href="/projects" className="text-sky-400 underline">
          {t("projects.title")}
        </Link>{" "}
        / <Bidi>{project.name}</Bidi>
      </p>
      <h1 className="mt-2 text-2xl font-bold tracking-tight text-neutral-50">
        <Bidi>{project.name}</Bidi>
        {isDemoProject(project) && (
          <span className="badge ms-3 align-middle">{t("demo.badge")}</span>
        )}
      </h1>
      {project.description !== undefined && (
        <p className="mt-2 text-neutral-300">
          <Bidi>{project.description}</Bidi>
        </p>
      )}
      <p className="mt-2 text-sm text-neutral-400">
        {t("overview.meta", {
          status: t(PROJECT_STATUS_KEYS[project.status]),
          created: formatDate(locale, project.createdAt),
          updated: formatDate(locale, project.updatedAt),
        })}
      </p>
      <button
        type="button"
        onClick={() => {
          void handleArchiveToggle();
        }}
        className="mt-4 rounded border border-neutral-700 px-4 py-2 text-sm"
      >
        {project.status === "archived"
          ? t("overview.unarchiveProject")
          : t("overview.archiveProject")}
      </button>
      {isDemoProject(project) && (
        <button
          type="button"
          onClick={() => {
            if (!window.confirm(t("demo.deleteConfirm"))) return;
            void (async () => {
              const result = await deleteDemoProject(
                project.id,
                undefined,
                actingUserId,
              );
              if (result.ok) {
                await useSurvemStore.getState().loadProjects();
                window.location.assign("/projects");
              }
            })();
          }}
          className="ms-3 mt-4 rounded border border-red-800 px-4 py-2 text-sm text-red-300"
        >
          {t("demo.delete")}
        </button>
      )}

      <div className="mt-6">
        <DatasetSwitcher />
      </div>

      <section className="mt-6 rounded-xl border border-neutral-800 bg-neutral-900 p-5 shadow-sm">
        <h2 className="text-lg font-semibold">{t("overview.datasets")}</h2>
        {listError !== null && (
          <p role="alert" className="mt-2 text-sm text-red-400">
            {localizeMessage(t, listError)}
          </p>
        )}
        {allDatasets === null ? (
          <p className="mt-2 text-neutral-400">{t("common.loadingDatasets")}</p>
        ) : allDatasets.length === 0 ? (
          <p className="mt-2 text-neutral-400">
            {t("overview.noDatasetsPrefix")}
            <Link
              href={`/projects/${project.id}/datasets`}
              className="text-sky-400 underline"
            >
              {t("overview.createFirstDataset")}
            </Link>
            {t("overview.noDatasetsSuffix")}
          </p>
        ) : (
          <>
            <p className="mt-2 text-sm text-neutral-400">
              {t("overview.counts", counts)}
            </p>
            <ul className="mt-3 space-y-2">
              {allDatasets.map((dataset) => (
                <li key={dataset.id} className="text-sm">
                  <Link
                    href={`/projects/${project.id}/datasets/${dataset.id}`}
                    className="text-sky-400 underline"
                  >
                    <Bidi>{dataset.name}</Bidi>
                  </Link>{" "}
                  {t("overview.datasetMeta", {
                    type: t(DATASET_TYPE_SHORT_KEYS[dataset.type]),
                    status: t(DATASET_STATUS_KEYS[dataset.status]),
                    version: dataset.version,
                  })}
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="mt-4 text-sm">
          <Link
            href={`/projects/${project.id}/datasets`}
            className="text-sky-400 underline"
          >
            {t("overview.openRegistry")}
          </Link>
        </p>
      </section>

      <TasksPanel projectId={project.id} />

      <MembersPanel projectId={project.id} />

      <SyncPanel />

      <AuditPanel />

      <BackupPanel projectId={project.id} />

      <ProjectEditForm
        project={project}
        onSaved={() => {
          void refreshAfterChange();
        }}
      />
    </main>
  );
}
