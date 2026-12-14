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
import DatasetSwitcher from "../../../components/DatasetSwitcher";
import SyncPanel from "../../../components/SyncPanel";
import { listDatasets } from "../../../lib/datasets";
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
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const archived = project.status === "archived";

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (name.trim().length === 0) {
      setError("Project name is required.");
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
      setError(result.errors.join("; "));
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
      className="mt-6 rounded border border-neutral-800 bg-neutral-900 p-4"
    >
      <h2 className="text-lg font-semibold">Edit project</h2>
      {archived && (
        <p className="mt-2 text-sm text-neutral-400">
          This project is archived — unarchive it before editing (FR-03).
        </p>
      )}
      <div className="mt-3">
        <label
          htmlFor="edit-project-name"
          className="mb-1 block text-sm font-medium"
        >
          Project name
        </label>
        <input
          id="edit-project-name"
          type="text"
          value={name}
          disabled={archived}
          onChange={(event) => setName(event.target.value)}
          className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2 disabled:opacity-50"
        />
      </div>
      <div className="mt-3">
        <label
          htmlFor="edit-project-description"
          className="mb-1 block text-sm font-medium"
        >
          Description
        </label>
        <input
          id="edit-project-description"
          type="text"
          value={description}
          disabled={archived}
          onChange={(event) => setDescription(event.target.value)}
          className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2 disabled:opacity-50"
        />
      </div>
      {error !== null && (
        <p role="alert" className="mt-3 text-sm text-red-400">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={archived || saving}
        className="mt-4 rounded bg-sky-600 px-4 py-2 text-sm font-medium disabled:opacity-50"
      >
        {saving ? "Saving…" : "Save changes"}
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
      <main className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="text-2xl font-bold">Project Overview</h1>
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
        <h1 className="text-2xl font-bold">Project Overview</h1>
        <p className="mt-6 text-neutral-400">
          {loading ? "Loading project…" : "No project selected."}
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
    <main className="mx-auto max-w-3xl px-6 py-16">
      <p className="text-sm text-neutral-400">
        <Link href="/projects" className="text-sky-400 underline">
          Projects
        </Link>{" "}
        / {project.name}
      </p>
      <h1 className="mt-2 text-2xl font-bold">{project.name}</h1>
      {project.description !== undefined && (
        <p className="mt-2 text-neutral-300">{project.description}</p>
      )}
      <p className="mt-2 text-sm text-neutral-400">
        Status: {project.status} — created{" "}
        {new Date(project.createdAt).toLocaleDateString()} — last updated{" "}
        {new Date(project.updatedAt).toLocaleDateString()}
      </p>
      <button
        type="button"
        onClick={() => {
          void handleArchiveToggle();
        }}
        className="mt-4 rounded border border-neutral-700 px-4 py-2 text-sm"
      >
        {project.status === "archived"
          ? "Unarchive project"
          : "Archive project"}
      </button>

      <div className="mt-6">
        <DatasetSwitcher />
      </div>

      <section className="mt-6 rounded border border-neutral-800 bg-neutral-900 p-4">
        <h2 className="text-lg font-semibold">Datasets</h2>
        {listError !== null && (
          <p role="alert" className="mt-2 text-sm text-red-400">
            {listError}
          </p>
        )}
        {allDatasets === null ? (
          <p className="mt-2 text-neutral-400">Loading datasets…</p>
        ) : allDatasets.length === 0 ? (
          <p className="mt-2 text-neutral-400">
            This project has no datasets yet.{" "}
            <Link
              href={`/projects/${project.id}/datasets`}
              className="text-sky-400 underline"
            >
              Create the first dataset
            </Link>
            .
          </p>
        ) : (
          <>
            <p className="mt-2 text-sm text-neutral-400">
              {counts.total} dataset(s): {counts.draft} draft,{" "}
              {counts.active} active, {counts.archived} archived.
            </p>
            <ul className="mt-3 space-y-2">
              {allDatasets.map((dataset) => (
                <li key={dataset.id} className="text-sm">
                  <Link
                    href={`/projects/${project.id}/datasets/${dataset.id}`}
                    className="text-sky-400 underline"
                  >
                    {dataset.name}
                  </Link>{" "}
                  — {dataset.type} — {dataset.status} — v{dataset.version}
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
            Open the Dataset Registry
          </Link>
        </p>
      </section>

      <SyncPanel />

      <AuditPanel />

      <ProjectEditForm
        project={project}
        onSaved={() => {
          void refreshAfterChange();
        }}
      />
    </main>
  );
}
