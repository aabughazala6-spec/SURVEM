/**
 * Dataset Switcher — SURVEM-PS-01 P-05 (FR-06).
 *
 * Visible on every project-workspace screen. It lists the active
 * project's datasets with name, type, status and version, and switches
 * the active dataset through the P-04 store (`selectDataset`, FR-07).
 *
 * Archived datasets are shown, marked as archived, and CAN be
 * selected (PS-06 P-07 m7): opening one is a read — QA
 * evaluation and saved-run reading work (§3.2), while every
 * write stays frozen (workspace disabled state + data-layer
 * F-03/F-08 guards).
 *
 * The store's `datasets` list is the active-selection list (archived
 * hidden, AC-06), so the switcher reads the FULL list — archived
 * included — from the P-03 data layer (`listDatasets` with
 * `includeArchived`) for display only. The active dataset itself always
 * comes from the store, never from this local list. The full list is
 * reloaded whenever the store's dataset list changes (for example after
 * an archive elsewhere), so the switcher never shows a stale entry.
 */

"use client";

import { useEffect, useState, type ChangeEvent } from "react";
import { listDatasets } from "../lib/datasets";
import { useSurvemStore } from "../lib/store";
import type { Dataset } from "../lib/types";

function optionLabel(dataset: Dataset): string {
  const base = `${dataset.name} — ${dataset.type} — ${dataset.status} — v${dataset.version}`;
  return dataset.status === "archived" ? `${base} (archived)` : base;
}

export default function DatasetSwitcher() {
  const activeProjectId = useSurvemStore((s) => s.activeProjectId);
  const activeDatasetId = useSurvemStore((s) => s.activeDatasetId);
  const datasets = useSurvemStore((s) => s.datasets);
  const selectDataset = useSurvemStore((s) => s.selectDataset);
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const error = useSurvemStore((s) => s.error);
  const [allDatasets, setAllDatasets] = useState<Dataset[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (activeProjectId === null) {
      setAllDatasets([]);
      setLoadError(null);
      return;
    }
    let cancelled = false;
    listDatasets(
      activeProjectId,
      { includeArchived: true },
      undefined,
      actingUserId,
    ).then((result) => {
      if (cancelled) {
        return;
      }
      if (result.ok) {
        setAllDatasets(result.value);
        setLoadError(null);
      } else {
        setLoadError(result.errors.join("; "));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeProjectId, datasets, actingUserId]);

  if (activeProjectId === null) {
    return (
      <p className="text-sm text-neutral-400">
        Select a project first — the Dataset Switcher appears once a
        project is active.
      </p>
    );
  }

  function handleChange(event: ChangeEvent<HTMLSelectElement>) {
    const nextId = event.target.value;
    if (nextId !== "") {
      void selectDataset(nextId);
    }
  }

  return (
    <div className="rounded border border-neutral-800 bg-neutral-900 p-4">
      <label
        htmlFor="dataset-switcher"
        className="mb-1 block text-sm font-medium"
      >
        Dataset
      </label>
      <select
        id="dataset-switcher"
        aria-label="Dataset"
        value={activeDatasetId ?? ""}
        onChange={handleChange}
        className="w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2"
      >
        <option value="" disabled>
          Select a dataset
        </option>
        {allDatasets.map((dataset) => (
          <option key={dataset.id} value={dataset.id}>
            {optionLabel(dataset)}
          </option>
        ))}
      </select>
      <p className="mt-1 text-xs text-neutral-400">
        The switcher shows name, type, status and version for every
        dataset (FR-06). Archived datasets can be opened for QA/QC
        evaluation and reading; their writes stay frozen.
      </p>
      {error !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {error}
        </p>
      )}
      {loadError !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {loadError}
        </p>
      )}
    </div>
  );
}
