/**
 * Dataset Workspace — SURVEM-PS-01 P-05 (§2.1, FR-06, FR-07, FR-10).
 *
 * The shell for one dataset's working area. It selects the project
 * and then the dataset from the route ids, shows the Dataset Switcher
 * (FR-06), and displays the active dataset's details. The work itself
 * — Points, Import, Map — lands in later specs; this page is the shell
 * only, and it says so instead of pretending the features exist.
 *
 * A dataset id that does not exist, is archived, or belongs to another
 * project fails with a clear error (FR-10, §8 failure cases) — the
 * page never shows another project's dataset in this project's
 * context.
 */

"use client";

import Link from "next/link";
import { useEffect } from "react";
import DatasetSwitcher from "../../../../../components/DatasetSwitcher";
import {
  selectActiveDataset,
  selectActiveProject,
  useSurvemStore,
} from "../../../../../lib/store";

export default function DatasetWorkspacePage({
  params,
}: {
  params: { projectId: string; datasetId: string };
}) {
  const projectId = params.projectId;
  const datasetId = params.datasetId;
  const project = useSurvemStore((s) => selectActiveProject(s));
  const dataset = useSurvemStore((s) => selectActiveDataset(s));
  const loading = useSurvemStore((s) => s.loading);
  const error = useSurvemStore((s) => s.error);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const store = useSurvemStore.getState();
      await store.loadProjects();
      if (cancelled) {
        return;
      }
      await useSurvemStore.getState().selectProject(projectId);
      if (cancelled) {
        return;
      }
      // Only select the dataset when the project context is the one
      // the URL names; otherwise the switch would run against a stale
      // or foreign project.
      if (
        useSurvemStore.getState().activeProjectId === projectId
      ) {
        await useSurvemStore.getState().selectDataset(datasetId);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [projectId, datasetId]);

  if (error !== null && (project === null || dataset === null)) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="text-2xl font-bold">Dataset Workspace</h1>
        <p role="alert" className="mt-6 text-red-400">
          Could not open this dataset: {error}
        </p>
        <p className="mt-4">
          <Link
            href={`/projects/${projectId}/datasets`}
            className="text-sky-400 underline"
          >
            Back to the Dataset Registry
          </Link>
        </p>
      </main>
    );
  }

  if (project === null || dataset === null) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-16">
        <h1 className="text-2xl font-bold">Dataset Workspace</h1>
        <p className="mt-6 text-neutral-400">
          {loading ? "Loading dataset…" : "No dataset selected."}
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
        /{" "}
        <Link
          href={`/projects/${project.id}/datasets`}
          className="text-sky-400 underline"
        >
          Datasets
        </Link>{" "}
        / {dataset.name}
      </p>
      <h1 className="mt-2 text-2xl font-bold">{dataset.name}</h1>
      <p className="mt-2 text-sm text-neutral-400">
        Type: {dataset.type} — Status: {dataset.status} — Version: v
        {dataset.version}
      </p>
      <p className="mt-1 text-sm text-neutral-400">
        Owner: {dataset.ownerId} — Source: {dataset.source.kind}
        {dataset.source.reference !== undefined
          ? ` (${dataset.source.reference})`
          : ""}{" "}
        — created {new Date(dataset.createdAt).toLocaleDateString()}
      </p>

      <div className="mt-6">
        <DatasetSwitcher />
      </div>

      <section className="mt-6 rounded border border-neutral-800 bg-neutral-900 p-4">
        <h2 className="text-lg font-semibold">Dataset Workspace</h2>
        <p className="mt-2 text-neutral-300">
          This is the workspace shell for dataset{" "}
          <strong>{dataset.name}</strong>. Points, Import and Map land
          in later specs — this page is the shell only, ready to host
          them without implementing them.
        </p>
        <p className="mt-2 text-sm text-neutral-400">
          Every operation here runs against this dataset only
          (dataset-scoped by construction, FR-07). No dataset-scoped
          operation may run from a route without an explicit datasetId
          (§6.1).
        </p>
      </section>
    </main>
  );
}
