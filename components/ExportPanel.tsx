/**
 * Export panel — SURVEM-PS-07 P-04 (§6.4, §6.5).
 *
 * Lives in the dataset workspace after the QA/QC panel (no
 * separate export route — an export without an explicit
 * `datasetId` is forbidden, §6.1). Content kind → format
 * (ineligible formats disabled with their reason, §6.4) →
 * options → mandatory preview (counts, CRS, units, version,
 * warnings, eligibility errors — D-77) → generate and download
 * → export-records list with hash/parameters/version for audit.
 *
 * Role gating is display-only: the data layer is the real guard
 * (a Field member's preview/generate fails there, a non-member
 * gets exactly the dataset not-found error, AC-07). Preview and
 * generation are Admin/Engineer only (D-72 — export is data
 * leaving the system); Field sees the explanation and the
 * records list, no form and no controls. An archived dataset
 * still exports and records (D-71) — this panel takes no
 * freeze prop, deliberately unlike the QA panel: archiving
 * freezes changing the data, not issuing its picture.
 *
 * Any failure shows a clear message and the panel exits its
 * "working" state (PS-01 P-07 lesson). The download fires only
 * with the exact bytes the data layer recorded (D-77).
 */

"use client";

import { useEffect } from "react";
import { triggerExportDownload } from "../lib/export-result";
import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import { canGenerateExport } from "../lib/export-store";
import { selectActiveDataset, useSurvemStore } from "../lib/store";
import ExportForm from "./ExportForm";
import ExportPreviewView from "./ExportPreviewView";
import ExportRecordsList from "./ExportRecordsList";

export default function ExportPanel() {
  const { t } = useT();
  const activeProjectId = useSurvemStore((s) => s.activeProjectId);
  const activeDatasetId = useSurvemStore((s) => s.activeDatasetId);
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const dataset = useSurvemStore((s) => selectActiveDataset(s));
  const exportInputs = useSurvemStore((s) => s.exportInputs);
  const exportPreview = useSurvemStore((s) => s.exportPreview);
  const exportWorking = useSurvemStore((s) => s.exportWorking);
  const exportError = useSurvemStore((s) => s.exportError);
  const exportRole = useSurvemStore((s) => s.exportRole);
  const exportRoleLoaded = useSurvemStore((s) => s.exportRoleLoaded);
  const exportRecords = useSurvemStore((s) => s.exportRecords);
  const exportRecordsLoaded = useSurvemStore(
    (s) => s.exportRecordsLoaded,
  );
  const exportRecordsHasMore = useSurvemStore(
    (s) => s.exportRecordsHasMore,
  );
  const exportRecordsError = useSurvemStore(
    (s) => s.exportRecordsError,
  );
  const exportTraverseRunsHasMore = useSurvemStore(
    (s) => s.exportTraverseRunsHasMore,
  );
  const exportQaRunsHasMore = useSurvemStore(
    (s) => s.exportQaRunsHasMore,
  );
  const exportLevelingRunsHasMore = useSurvemStore(
    (s) => s.exportLevelingRunsHasMore,
  );
  const exportLastRecord = useSurvemStore((s) => s.exportLastRecord);
  const exportTraverseRuns = useSurvemStore(
    (s) => s.exportTraverseRuns,
  );
  const exportQaRuns = useSurvemStore((s) => s.exportQaRuns);
  const exportLevelingRuns = useSurvemStore(
    (s) => s.exportLevelingRuns,
  );
  const exportStakeoutRuns = useSurvemStore(
    (s) => s.exportStakeoutRuns,
  );
  const exportStakeoutRunsHasMore = useSurvemStore(
    (s) => s.exportStakeoutRunsHasMore,
  );
  const exportSurfaces = useSurvemStore((s) => s.exportSurfaces);
  const exportSurfacesHasMore = useSurvemStore(
    (s) => s.exportSurfacesHasMore,
  );
  const exportVolumes = useSurvemStore((s) => s.exportVolumes);
  const exportVolumesHasMore = useSurvemStore(
    (s) => s.exportVolumesHasMore,
  );
  const exportSourceRunsLoaded = useSurvemStore(
    (s) => s.exportSourceRunsLoaded,
  );
  const setExportFormat = useSurvemStore((s) => s.setExportFormat);
  const setExportKind = useSurvemStore((s) => s.setExportKind);
  const setExportIncludeArchived = useSurvemStore(
    (s) => s.setExportIncludeArchived,
  );
  const setExportRunId = useSurvemStore((s) => s.setExportRunId);
  const setExportIncludeLabels = useSurvemStore(
    (s) => s.setExportIncludeLabels,
  );
  const setExportLabelHeight = useSurvemStore(
    (s) => s.setExportLabelHeight,
  );
  const setExportTargetCrs = useSurvemStore(
    (s) => s.setExportTargetCrs,
  );
  const setExportContourInterval = useSurvemStore(
    (s) => s.setExportContourInterval,
  );
  const loadExportRole = useSurvemStore((s) => s.loadExportRole);
  const loadExportRecords = useSurvemStore((s) => s.loadExportRecords);
  const loadMoreExportRecords = useSurvemStore(
    (s) => s.loadMoreExportRecords,
  );
  const loadExportSourceRuns = useSurvemStore(
    (s) => s.loadExportSourceRuns,
  );
  const loadMoreExportSourceRuns = useSurvemStore(
    (s) => s.loadMoreExportSourceRuns,
  );
  const previewExportAction = useSurvemStore(
    (s) => s.previewExportAction,
  );
  const generateExportAction = useSurvemStore(
    (s) => s.generateExportAction,
  );

  useEffect(() => {
    if (activeProjectId === null || activeDatasetId === null) return;
    void loadExportRole();
    void loadExportRecords();
    void loadExportSourceRuns();
    // Reload the role, records and source runs when the dataset
    // or the acting user changes; the store actions read the ids
    // themselves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProjectId, activeDatasetId, actingUserId]);

  const mayGenerate = canGenerateExport(exportRole);
  const previewRefused =
    exportPreview !== null &&
    exportPreview.assessment.errors.length > 0;

  async function onGenerate() {
    const generated = await generateExportAction();
    // Null = refused, failed, or the context switched mid-flight
    // (m6): no download in any of those cases (D-77).
    if (generated !== null) {
      triggerExportDownload(generated);
    }
  }

  return (
    <section aria-label={t("export.title")}>
      <h2 className="text-lg font-semibold tracking-tight text-neutral-100">{t("export.title")}</h2>

      {!exportRoleLoaded && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("export.loadingAccess")}
        </p>
      )}

      {exportRoleLoaded && exportRole === null && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("import.notMember")}
        </p>
      )}

      {exportRoleLoaded && exportRole === "field" && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("export.fieldNote")}
        </p>
      )}

      {exportError !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {localizeMessage(t, exportError)}
        </p>
      )}

      {exportWorking && (
        <p role="status" className="mt-2 text-sm text-neutral-300">
          {t("export.working")}
        </p>
      )}

      {mayGenerate && (
        <>
          <ExportForm
            inputs={exportInputs}
            crs={dataset?.crs ?? null}
            traverseRuns={exportTraverseRuns}
            qaRuns={exportQaRuns}
            levelingRuns={exportLevelingRuns}
            stakeoutRuns={exportStakeoutRuns}
            surfaces={exportSurfaces}
            volumes={exportVolumes}
            sourceRunsLoaded={exportSourceRunsLoaded}
            sourceRunsHasMore={
              exportInputs.kind === "traverse-runs"
                ? exportTraverseRunsHasMore
                : exportInputs.kind === "leveling-runs"
                  ? exportLevelingRunsHasMore
                  : exportInputs.kind === "stakeout-runs"
                    ? exportStakeoutRunsHasMore
                    : exportInputs.kind === "surface-triangles" ||
                        exportInputs.kind === "surface-contours"
                      ? exportSurfacesHasMore
                      : exportInputs.kind === "volume-records"
                        ? exportVolumesHasMore
                        : exportQaRunsHasMore
            }
            onLoadMoreSourceRuns={() =>
              void loadMoreExportSourceRuns()
            }
            disabled={exportWorking}
            onFormat={setExportFormat}
            onKind={setExportKind}
            onIncludeArchived={setExportIncludeArchived}
            onRunId={setExportRunId}
            onIncludeLabels={setExportIncludeLabels}
            onLabelHeight={setExportLabelHeight}
            onTargetCrs={setExportTargetCrs}
            onContourInterval={setExportContourInterval}
          />

          <button
            type="button"
            className="mt-4 block rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-sm text-white disabled:opacity-50"
            disabled={exportWorking}
            onClick={() => void previewExportAction()}
          >
            {t("export.preview")}
          </button>

          {exportPreview !== null && (
            <ExportPreviewView preview={exportPreview} />
          )}

          <button
            type="button"
            className="mt-4 block rounded bg-emerald-600 px-3 py-1 text-sm text-white disabled:opacity-50"
            disabled={
              exportWorking || exportPreview === null || previewRefused
            }
            onClick={() => void onGenerate()}
          >
            {t("export.generate")}
          </button>
          {exportPreview === null && (
            <p className="mt-1 text-xs text-neutral-500">
              {t("export.previewFirstNote")}
            </p>
          )}

          {exportLastRecord !== null && (
            <p role="status" className="mt-2 text-sm text-emerald-300">
              {t("export.exported", {
                file: exportLastRecord.fileName,
                hash: exportLastRecord.fileHash.slice(0, 12),
              })}
            </p>
          )}
        </>
      )}

      <ExportRecordsList
        records={exportRecords}
        loaded={exportRecordsLoaded}
        error={exportRecordsError}
        hasMore={exportRecordsHasMore}
        working={exportWorking}
        onLoadMore={() => void loadMoreExportRecords()}
      />
    </section>
  );
}
