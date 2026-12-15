/**
 * Dataset Workspace — SURVEM-PS-01 P-05 (§2.1, FR-06, FR-07, FR-10)
 * and SURVEM-PS-02 P-05 (§6.4).
 *
 * The shell for one dataset's working area. It selects the project
 * and then the dataset from the route ids, shows the Dataset Switcher
 * (FR-06), and displays the active dataset's details. The eighteen
 * panels are grouped into eight tabs (overview/points, map,
 * import/export, compute, QA/QC, terrain/volumes/cloud,
 * review/reports, assistant) instead of one long scroll: only the
 * active tab is visible, the active tab persists in the URL hash
 * (`#compute`, …) so reloads, shared links and back/forward land on
 * the same section, and every non-overview panel is lazy-loaded via
 * next/dynamic on first visit — except review/reports, which mounts
 * (hidden) from the start so printing before visiting that tab is
 * not blank (see visitedTabs). A visited tab stays mounted (hidden)
 * so in-progress form input survives switching away and back.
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

import dynamic from "next/dynamic";
import Link from "next/link";
import {
  use,
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import CreatePointForm from "../../../../../components/CreatePointForm";
import CrsPanel from "../../../../../components/CrsPanel";
import DatasetSwitcher from "../../../../../components/DatasetSwitcher";
import EditPointForm from "../../../../../components/EditPointForm";
import { Bidi, Ltr } from "../../../../../components/Iso";
import ObservationsSection from "../../../../../components/ObservationsSection";
import PointsTable from "../../../../../components/PointsTable";
import { formatDate, type MessageKey } from "../../../../../lib/i18n";
import { localizeMessage } from "../../../../../lib/i18n/errors";
import {
  DATASET_STATUS_KEYS,
  DATASET_TYPE_SHORT_KEYS,
  SOURCE_KIND_KEYS,
} from "../../../../../lib/i18n/enum-keys";
import { useT } from "../../../../../lib/i18n/provider";
import {
  selectActiveDataset,
  selectActiveProject,
  useSurvemStore,
} from "../../../../../lib/store";
import type { SurveyPoint } from "../../../../../lib/types";

/** Placeholder while a lazy panel chunk loads (first tab visit). */
function PanelLoading() {
  const { t } = useT();
  return (
    <p role="status" className="mt-6 text-sm text-neutral-400">
      {t("workspace.tabLoading")}
    </p>
  );
}

// Every non-overview panel is its own chunk, fetched only when its
// tab is first opened — the overview (points table, forms,
// observations, CRS readout) is the landing surface and stays in
// the page bundle so first paint needs no extra round trip.
const MapPanel = dynamic(
  () => import("../../../../../components/MapPanel"),
  { loading: PanelLoading },
);
const ImportWizard = dynamic(
  () => import("../../../../../components/ImportWizard"),
  { loading: PanelLoading },
);
const ExportPanel = dynamic(
  () => import("../../../../../components/ExportPanel"),
  { loading: PanelLoading },
);
const CogoPanel = dynamic(
  () => import("../../../../../components/CogoPanel"),
  { loading: PanelLoading },
);
const TraversePanel = dynamic(
  () => import("../../../../../components/TraversePanel"),
  { loading: PanelLoading },
);
const LevelingPanel = dynamic(
  () => import("../../../../../components/LevelingPanel"),
  { loading: PanelLoading },
);
const StakeoutPanel = dynamic(
  () => import("../../../../../components/StakeoutPanel"),
  { loading: PanelLoading },
);
const QaPanel = dynamic(() => import("../../../../../components/QaPanel"), {
  loading: PanelLoading,
});
const SurfacePanel = dynamic(
  () => import("../../../../../components/SurfacePanel"),
  { loading: PanelLoading },
);
const VolumePanel = dynamic(
  () => import("../../../../../components/VolumePanel"),
  { loading: PanelLoading },
);
const CloudPanel = dynamic(
  () => import("../../../../../components/CloudPanel"),
  { loading: PanelLoading },
);
const ReviewPanel = dynamic(
  () => import("../../../../../components/ReviewPanel"),
  { loading: PanelLoading },
);
const ReportPanel = dynamic(
  () => import("../../../../../components/ReportPanel"),
  { loading: PanelLoading },
);
const AssistantPanel = dynamic(
  () => import("../../../../../components/AssistantPanel"),
  { loading: PanelLoading },
);

const TAB_IDS = [
  "overview",
  "map",
  "transfer",
  "compute",
  "qa",
  "terrain",
  "review",
  "assistant",
] as const;

type TabId = (typeof TAB_IDS)[number];

const TAB_LABEL_KEYS: Record<TabId, MessageKey> = {
  overview: "workspace.tab.overview",
  map: "workspace.tab.map",
  transfer: "workspace.tab.transfer",
  compute: "workspace.tab.compute",
  qa: "workspace.tab.qa",
  terrain: "workspace.tab.terrain",
  review: "workspace.tab.review",
  assistant: "workspace.tab.assistant",
};

function isTabId(value: string): value is TabId {
  return (TAB_IDS as readonly string[]).includes(value);
}

/**
 * The tab named by the URL hash, or null. `#points-table` is the
 * pre-tabs anchor the import report links to — it means the
 * overview tab, where the points table lives.
 */
function tabFromHash(): TabId | null {
  if (typeof window === "undefined") {
    return null;
  }
  const hash = window.location.hash.replace(/^#/, "");
  if (hash === "points-table") {
    return "overview";
  }
  return isTabId(hash) ? hash : null;
}

/** Wider on large screens; the panels are dense engineering tables. */
const CONTAINER_CLASS =
  "mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12 lg:max-w-7xl lg:px-8 2xl:max-w-[96rem]";

export default function DatasetWorkspacePage({
  params,
}: {
  // Next 15: route params arrive as a Promise; unwrap with React use().
  params: Promise<{ projectId: string; datasetId: string }>;
}) {
  const { t, locale, dir } = useT();
  const { projectId, datasetId } = use(params);
  const project = useSurvemStore((s) => selectActiveProject(s));
  const dataset = useSurvemStore((s) => selectActiveDataset(s));
  const loading = useSurvemStore((s) => s.loading);
  const error = useSurvemStore((s) => s.error);
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const loadReview = useSurvemStore((s) => s.loadReview);
  const loadReportRole = useSurvemStore((s) => s.loadReportRole);
  const loadReportRecords = useSurvemStore((s) => s.loadReportRecords);
  const loadReportSourceRuns = useSurvemStore(
    (s) => s.loadReportSourceRuns,
  );
  // The point being edited, or null. Reset on every dataset switch:
  // an edit form for a point of the previous dataset must never
  // survive into the new dataset's context.
  const [editingPoint, setEditingPoint] = useState<SurveyPoint | null>(
    null,
  );
  // Active tab, seeded from the URL hash. The server render and the
  // first client render both show the loading shell (no dataset in
  // the store yet), so reading the hash here cannot cause a
  // hydration mismatch — the tablist only appears once the dataset
  // has loaded, well after hydration.
  const [activeTab, setActiveTab] = useState<TabId>(
    () => tabFromHash() ?? "overview",
  );
  // Tabs opened at least once stay mounted (hidden) so typed form
  // input is not lost when switching away and back; a tab that was
  // never opened has not loaded its panel chunks either. The one
  // exception is "review": it hosts the report print view, and the
  // print stylesheet hides every direct child of <main> except the
  // review tabpanel (.report-panel-wrap) — if that panel only
  // mounted on first visit, printing (Ctrl+P) before ever opening
  // the Review tab produced a blank page. So the review tabpanel
  // is mounted (hidden) from the start; its panels load the
  // approval/review + report data on mount, and the preload effect
  // below loads the same store data tab-independently, so print
  // never waits on a lazy chunk or a first visit. Declared
  // trade-off: the Review/Report chunks load with the workspace
  // instead of on first tab visit.
  const [visitedTabs, setVisitedTabs] = useState<ReadonlySet<TabId>>(
    () => new Set([tabFromHash() ?? "overview", "review"]),
  );
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const activateTab = useCallback((tab: TabId, updateHash: boolean) => {
    setActiveTab(tab);
    setVisitedTabs((visited) =>
      visited.has(tab) ? visited : new Set(visited).add(tab),
    );
    if (updateHash && window.location.hash !== `#${tab}`) {
      // Assigning the hash pushes a history entry (back/forward
      // revisit tabs) and fires hashchange, which the listener
      // below treats idempotently. No element carries the bare tab
      // id, so the browser does not scroll-jump.
      window.location.hash = tab;
    }
  }, []);

  // Back/forward and in-page hash links (e.g. the import report's
  // #points-table) move the active tab to match the URL.
  useEffect(() => {
    function onHashChange() {
      const tab = tabFromHash();
      if (tab !== null) {
        activateTab(tab, false);
        if (window.location.hash === "#points-table") {
          document
            .getElementById("points-table")
            ?.scrollIntoView({ block: "start" });
        }
      }
    }
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [activateTab]);

  useEffect(() => {
    setEditingPoint(null);
  }, [datasetId]);

  // Print readiness, independent of tab visits: once this dataset
  // is the active context, load the approval/review data and the
  // report role/register/source runs into the store even if the
  // Review tab is never opened. The panels re-run the same loads
  // on mount (context-guarded, in-flight-claimed), so this only
  // moves the load earlier — printing from any tab then shows the
  // report panel with its approval data instead of a blank page.
  const datasetReady =
    project !== null &&
    dataset !== null &&
    project.id === projectId &&
    dataset.id === datasetId;
  useEffect(() => {
    if (!datasetReady) return;
    void loadReview();
    void loadReportRole();
    void loadReportRecords();
    void loadReportSourceRuns();
  }, [
    datasetReady,
    actingUserId,
    loadReview,
    loadReportRole,
    loadReportRecords,
    loadReportSourceRuns,
  ]);

  // Belt and braces for Ctrl+P: make sure the review tabpanel is
  // mounted and kick a data refresh. The browser does not wait for
  // async work in beforeprint, so the preload above (plus the
  // always-mounted review panel) is the actual guarantee; this
  // only covers a panel somehow unmounted and freshens the data
  // for a second print.
  useEffect(() => {
    function onBeforePrint() {
      setVisitedTabs((visited) =>
        visited.has("review") ? visited : new Set(visited).add("review"),
      );
      const store = useSurvemStore.getState();
      if (
        store.activeProjectId === projectId &&
        store.activeDatasetId === datasetId
      ) {
        void store.loadReview();
        void store.loadReportRecords();
      }
    }
    window.addEventListener("beforeprint", onBeforePrint);
    return () => window.removeEventListener("beforeprint", onBeforePrint);
  }, [projectId, datasetId]);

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
      <main className={CONTAINER_CLASS}>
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
      <main className={CONTAINER_CLASS}>
        <h1 className="text-2xl font-bold tracking-tight text-neutral-50">{t("workspace.title")}</h1>
        <p className="mt-6 text-neutral-400">
          {loading ? t("workspace.loading") : t("workspace.noneSelected")}
        </p>
      </main>
    );
  }

  const frozen =
    project.status === "archived" || dataset.status === "archived";

  // WAI-APG tabs pattern, automatic activation: arrows move focus
  // and selection together (direction-aware — in RTL the visually
  // next tab is to the left), Home/End jump to the ends. Roving
  // tabindex keeps the tablist a single Tab stop.
  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const current = TAB_IDS.indexOf(activeTab);
    let next: number | null = null;
    if (event.key === "ArrowRight") {
      next = current + (dir === "rtl" ? -1 : 1);
    } else if (event.key === "ArrowLeft") {
      next = current + (dir === "rtl" ? 1 : -1);
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = TAB_IDS.length - 1;
    }
    if (next === null) {
      return;
    }
    event.preventDefault();
    const wrapped =
      ((next % TAB_IDS.length) + TAB_IDS.length) % TAB_IDS.length;
    activateTab(TAB_IDS[wrapped], true);
    tabRefs.current[wrapped]?.focus();
  }

  function tabPanel(tab: TabId, children: ReactNode) {
    if (!visitedTabs.has(tab)) {
      return null;
    }
    return (
      <div
        role="tabpanel"
        id={`workspace-panel-${tab}`}
        aria-labelledby={`workspace-tab-${tab}`}
        hidden={activeTab !== tab}
        // The review/reports panel is the one print survivor
        // (globals.css hides every other direct child of main in
        // print), so it carries the print class even while its tab
        // is inactive-but-visited.
        className={tab === "review" ? "report-panel-wrap" : undefined}
      >
        {children}
      </div>
    );
  }

  return (
    <main className={CONTAINER_CLASS}>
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
        {t("workspace.sourceLabel")}{" "}
        {SOURCE_KIND_KEYS[dataset.source.kind] !== undefined ? (
          t(SOURCE_KIND_KEYS[dataset.source.kind])
        ) : (
          <Bidi>{dataset.source.kind}</Bidi>
        )}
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

      <div
        role="tablist"
        aria-label={t("workspace.tabsLabel")}
        className="mt-6 flex gap-1 overflow-x-auto border-b border-neutral-800"
      >
        {TAB_IDS.map((tab, index) => {
          const selected = activeTab === tab;
          return (
            <button
              key={tab}
              ref={(element) => {
                tabRefs.current[index] = element;
              }}
              type="button"
              role="tab"
              id={`workspace-tab-${tab}`}
              aria-selected={selected}
              aria-controls={`workspace-panel-${tab}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => activateTab(tab, true)}
              onKeyDown={onTabKeyDown}
              className={
                selected
                  ? "-mb-px shrink-0 whitespace-nowrap border-b-2 border-sky-400 px-3 py-2 text-sm font-semibold text-neutral-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                  : "-mb-px shrink-0 whitespace-nowrap border-b-2 border-transparent px-3 py-2 text-sm text-neutral-400 hover:text-neutral-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              }
            >
              {t(TAB_LABEL_KEYS[tab])}
            </button>
          );
        })}
      </div>

      {tabPanel(
        "overview",
        <>
          <div className="mt-6" id="points-table">
            <PointsTable disabled={frozen} onEdit={setEditingPoint} />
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
                disabled={frozen}
              />
            </div>
          )}

          <div className="mt-6">
            <CreatePointForm disabled={frozen} />
          </div>

          <div className="mt-6">
            <ObservationsSection disabled={frozen} />
          </div>
        </>,
      )}

      {tabPanel(
        "map",
        <div className="mt-6">
          {/* No freeze prop: the map is a read surface (PS-08
              D-85) — an archived dataset's map still displays and
              inspects; writes stay frozen as everywhere else. */}
          <MapPanel />
        </div>,
      )}

      {tabPanel(
        "transfer",
        <>
          <div className="mt-6">
            <ImportWizard disabled={frozen} />
          </div>

          <div className="mt-6">
            {/* No freeze prop: an archived dataset still exports and
                records (PS-07 D-71) — archiving freezes changing the
                data, not issuing its picture. */}
            <ExportPanel />
          </div>
        </>,
      )}

      {tabPanel(
        "compute",
        <>
          <div className="mt-6">
            <CogoPanel disabled={frozen} />
          </div>

          <div className="mt-6">
            <TraversePanel disabled={frozen} />
          </div>

          <div className="mt-6">
            <LevelingPanel disabled={frozen} />
          </div>

          <div className="report-no-print mt-6">
            {/* No freeze prop: archived datasets/projects show the
                stakeout history marked and refuse new runs (PS-15
                D-191). */}
            <StakeoutPanel />
          </div>
        </>,
      )}

      {tabPanel(
        "qa",
        <div className="mt-6">
          <QaPanel disabled={frozen} />
        </div>,
      )}

      {tabPanel(
        "terrain",
        <>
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
        </>,
      )}

      {tabPanel(
        "review",
        <>
          <div className="report-no-print mt-6">
            {/* No freeze prop: an archived dataset shows its review
                history marked and refuses new transitions (PS-14
                D-176). */}
            <ReviewPanel />
          </div>

          <div className="mt-6">
            {/* No freeze prop: an archived dataset still reports and
                records, marked (PS-13 D-161). */}
            <ReportPanel />
          </div>
        </>,
      )}

      {tabPanel(
        "assistant",
        <div className="report-no-print mt-6">
          {/* No freeze prop: the assistant is read/explain only
              (PS-21 D-294/D-306) — archived datasets get marked
              read-only explanation, never edit suggestions;
              admin/engineer only (D-302). */}
          <AssistantPanel />
        </div>,
      )}

      <p className="report-no-print mt-6 text-sm text-neutral-400">
        {t("workspace.scopeNote")}
      </p>
    </main>
  );
}
