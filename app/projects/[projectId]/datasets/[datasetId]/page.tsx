/**
 * Dataset Workspace — SURVEM-PS-01 P-05 (§2.1, FR-06, FR-07, FR-10)
 * and SURVEM-PS-02 P-05 (§6.4).
 *
 * The shell for one dataset's working area. It selects the project
 * and then the dataset from the route ids, shows the Dataset Switcher
 * (FR-06), and displays the active dataset's details. The Points
 * table and forms, the Map panel right after the table (PS-08,
 * map/table linking), the Observations section, the Import wizard
 * and the COGO, Traverse, QA/QC and Export panels live here
 * (PS-02–PS-08).
 *
 * A dataset id that does not exist or belongs to another project
 * fails with a clear error (FR-10, §8 failure cases) — the page
 * never shows another project's dataset in this project's
 * context. An archived dataset opens read-only (PS-06 P-07 m7):
 * QA/QC evaluation and saved-run reading work (§3.2), while all
 * writes are disabled (F-03/F-08) — the data layer is the real
 * guard; the disabled state just explains why.
 */

"use client";

import Link from "next/link";
import { use, useEffect, useState } from "react";
import CogoPanel from "../../../../../components/CogoPanel";
import CreatePointForm from "../../../../../components/CreatePointForm";
import DatasetSwitcher from "../../../../../components/DatasetSwitcher";
import { Bidi, Ltr } from "../../../../../components/Iso";
import { formatDate } from "../../../../../lib/i18n";
import { localizeMessage } from "../../../../../lib/i18n/errors";
import {
  DATASET_STATUS_KEYS,
  DATASET_TYPE_SHORT_KEYS,
} from "../../../../../lib/i18n/enum-keys";
import { useT } from "../../../../../lib/i18n/provider";
import CrsPanel from "../../../../../components/CrsPanel";
import ExportPanel from "../../../../../components/ExportPanel";
import EditPointForm from "../../../../../components/EditPointForm";
import ImportWizard from "../../../../../components/ImportWizard";
import MapPanel from "../../../../../components/MapPanel";
import ObservationsSection from "../../../../../components/ObservationsSection";
import PointsTable from "../../../../../components/PointsTable";
import LevelingPanel from "../../../../../components/LevelingPanel";
import QaPanel from "../../../../../components/QaPanel";
import ReportPanel from "../../../../../components/ReportPanel";
import ReviewPanel from "../../../../../components/ReviewPanel";
import StakeoutPanel from "../../../../../components/StakeoutPanel";
import SurfacePanel from "../../../../../components/SurfacePanel";
import VolumePanel from "../../../../../components/VolumePanel";
import CloudPanel from "../../../../../components/CloudPanel";
import AssistantPanel from "../../../../../components/AssistantPanel";
import TraversePanel from "../../../../../components/TraversePanel";
import {
  selectActiveDataset,
  selectActiveProject,
  useSurvemStore,
} from "../../../../../lib/store";
import type { SurveyPoint } from "../../../../../lib/types";

export default function DatasetWorkspacePage({
  params,
}: {
  // Next 15: route params arrive as a Promise; unwrap with React use().
  params: Promise<{ projectId: string; datasetId: string }>;
}) {
  const { t, locale } = useT();
  const { projectId, datasetId } = use(params);
  const project = useSurvemStore((s) => selectActiveProject(s));
  const dataset = useSurvemStore((s) => selectActiveDataset(s));
  const loading = useSurvemStore((s) => s.loading);
  const error = useSurvemStore((s) => s.error);
  // The point being edited, or null. Reset on every dataset switch:
  // an edit form for a point of the previous dataset must never
  // survive into the new dataset's context.
  const [editingPoint, setEditingPoint] = useState<SurveyPoint | null>(
    null,
  );

  useEffect(() => {
    setEditingPoint(null);
  }, [datasetId]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const store = useSurvemStore.getState();
      // The store may already hold this exact context (in-app
      // navigation): re-selecting would clear the transient COGO /
      // import state under the user's fingers — the re-select is
      // async, so input typed before it lands gets wiped. Skip the
      // load when the context is already present; a fresh load (no
      // dataset record yet) still runs the full chain below, and the
      // panel only mounts after it. The data layer stays the guard
      // for writes on a dataset archived meanwhile (F-03/F-08).
      if (
        store.activeProjectId === projectId &&
        store.activeDatasetId === datasetId &&
        selectActiveDataset(store) !== null
      ) {
        return;
      }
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
      <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
        <h1 className="text-2xl font-bold tracking-tight text-neutral-50">{t("workspace.title")}</h1>
        <p role="alert" className="mt-6 text-red-400">
          {t("workspace.couldNotOpen", { error: localizeMessage(t, error) })}
        </p>
        <p className="mt-4">
          <Link
            href={`/projects/${projectId}/datasets`}
            className="text-sky-400 underline"
          >
            {t("workspace.backToRegistry")}
          </Link>
        </p>
      </main>
    );
  }

  if (project === null || dataset === null) {
    return (
      <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
        <h1 className="text-2xl font-bold tracking-tight text-neutral-50">{t("workspace.title")}</h1>
        <p className="mt-6 text-neutral-400">
          {loading ? t("workspace.loading") : t("workspace.noneSelected")}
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
        /{" "}
        <Link
          href={`/projects/${project.id}/datasets`}
          className="text-sky-400 underline"
        >
          {t("datasets.title")}
        </Link>{" "}
        / <Bidi>{dataset.name}</Bidi>
      </p>
      <h1 className="mt-2 text-2xl font-bold tracking-tight text-neutral-50">
        <Bidi>{dataset.name}</Bidi>
      </h1>
      <p className="mt-2 text-sm text-neutral-400">
        {t("workspace.meta", {
          type: t(DATASET_TYPE_SHORT_KEYS[dataset.type]),
          status: t(DATASET_STATUS_KEYS[dataset.status]),
          version: dataset.version,
        })}
      </p>
      <p className="mt-1 text-sm text-neutral-400">
        {t("common.ownerLabel")} <Ltr>{dataset.ownerId}</Ltr>{" "}
        {t("workspace.sourceLabel")} <Ltr>{dataset.source.kind}</Ltr>
        {dataset.source.reference !== undefined ? (
          <>
            {" ("}
            <Bidi>{dataset.source.reference}</Bidi>
            {")"}
          </>
        ) : (
          ""
        )}{" "}
        {t("workspace.createdOn", {
          date: formatDate(locale, dataset.createdAt),
        })}
      </p>

      <div className="mt-6">
        <DatasetSwitcher />
      </div>

      <div className="mt-6" id="points-table">
        <PointsTable
          disabled={
            project.status === "archived" || dataset.status === "archived"
          }
          onEdit={setEditingPoint}
        />
      </div>

      <div className="mt-6">
        {/* No freeze prop: the map is a read surface (PS-08
            D-85) — an archived dataset's map still displays and
            inspects; writes stay frozen as everywhere else. */}
        <MapPanel />
      </div>

      <div className="mt-6">
        {/* No freeze prop: converted readout is a read surface
            (PS-09 D-102) — an archived dataset still reads;
            Egypt 1907 readout carries its permanent warning. */}
        <CrsPanel />
      </div>

      {editingPoint !== null && (
        <div className="mt-6">
          <EditPointForm
            point={editingPoint}
            onDone={() => setEditingPoint(null)}
            disabled={
              project.status === "archived" ||
              dataset.status === "archived"
            }
          />
        </div>
      )}

      <div className="mt-6">
        <CreatePointForm
          disabled={
            project.status === "archived" || dataset.status === "archived"
          }
        />
      </div>

      <div className="mt-6">
        <ObservationsSection
          disabled={
            project.status === "archived" || dataset.status === "archived"
          }
        />
      </div>

      <div className="mt-6">
        <ImportWizard
          disabled={
            project.status === "archived" || dataset.status === "archived"
          }
        />
      </div>

      <div className="mt-6">
        <CogoPanel
          disabled={
            project.status === "archived" || dataset.status === "archived"
          }
        />
      </div>

      <div className="mt-6">
        <TraversePanel
          disabled={
            project.status === "archived" || dataset.status === "archived"
          }
        />
      </div>

      <div className="mt-6">
        <LevelingPanel
          disabled={
            project.status === "archived" || dataset.status === "archived"
          }
        />
      </div>

      <div className="mt-6">
        <QaPanel
          disabled={
            project.status === "archived" || dataset.status === "archived"
          }
        />
      </div>

      <div className="mt-6">
        {/* No freeze prop: an archived dataset still exports and
            records (PS-07 D-71) — archiving freezes changing the
            data, not issuing its picture. */}
        <ExportPanel />
      </div>

      <div className="report-panel-wrap mt-6">
        {/* No freeze prop: an archived dataset still reports and
            records, marked (PS-13 D-161). */}
        <ReportPanel />
      </div>

      <div className="report-no-print mt-6">
        {/* No freeze prop: an archived dataset shows its review
            history marked and refuses new transitions (PS-14
            D-176). */}
        <ReviewPanel />
      </div>

      <div className="report-no-print mt-6">
        {/* No freeze prop: archived datasets/projects show the
            stakeout history marked and refuse new runs (PS-15
            D-191). */}
        <StakeoutPanel />
      </div>

      <div className="report-no-print mt-6">
        {/* No freeze prop: archived datasets/projects show the
            surface history marked and refuse new surfaces
            (PS-16 D-208). */}
        <SurfacePanel />
      </div>

      <div className="report-no-print mt-6">
        {/* No freeze prop: archived datasets/projects show the
            volume history marked and refuse new volumes
            (PS-17 D-225). */}
        <VolumePanel />
      </div>

      <div className="report-no-print mt-6">
        {/* No freeze prop: archived datasets/projects show the
            cloud history marked and refuse new import/derive
            (PS-20 D-286); non-point-cloud datasets get the
            declared empty state (D-270). */}
        <CloudPanel />
      </div>

      <div className="report-no-print mt-6">
        {/* No freeze prop: the assistant is read/explain only
            (PS-21 D-294/D-306) — archived datasets get marked
            read-only explanation, never edit suggestions;
            admin/engineer only (D-302). */}
        <AssistantPanel />
      </div>


      <p className="report-no-print mt-6 text-sm text-neutral-400">
        {t("workspace.scopeNote")}
      </p>
    </main>
  );
}
