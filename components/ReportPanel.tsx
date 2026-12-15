/**
 * Report panel — SURVEM-PS-13 P-04/P-05 (D-151–D-164).
 *
 * Lives in the dataset workspace after the Export panel. Type →
 * source run (run reports) → language (default = UI language,
 * D-154) → options → mandatory preview bound to the snapshot
 * (§5.3) → generate (register record first, then print view) →
 * delivery register with reprint. Role gating is display-only;
 * the data layer is the guard (D-160). No freeze prop: an
 * archived dataset still reports, marked (D-161).
 */

"use client";

import { useEffect } from "react";
import {
  REPORT_LANGUAGE_KEYS,
  REPORT_ORIENTATION_KEYS,
  REPORT_TYPE_KEYS,
} from "../lib/i18n/enum-keys";
import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import {
  reportCellText,
  reportSectionTitle,
  reportSummaryLabel,
  reportTranslator,
  reportWarningText,
} from "../lib/i18n/report-labels";
import { Bidi, Ltr } from "./Iso";
import { canGenerateReport } from "../lib/report-store";
import {
  REPORT_LANGUAGES,
  REPORT_ORIENTATIONS,
  REPORT_PRINT_ROW_CAP,
  REPORT_TYPES,
  type ReportLanguage,
  type ReportOrientation,
  type ReportType,
} from "../lib/report-types";
import { useSurvemStore } from "../lib/store";
import ReportPrintView from "./ReportPrintView";
import ReportRecordsList from "./ReportRecordsList";

const inputClass =
  "mt-1 block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm text-neutral-100 disabled:opacity-50";
const labelClass = "mt-3 block text-sm text-neutral-300";

export default function ReportPanel() {
  const { t, locale } = useT();
  const activeProjectId = useSurvemStore((s) => s.activeProjectId);
  const activeDatasetId = useSurvemStore((s) => s.activeDatasetId);
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const inputs = useSurvemStore((s) => s.reportInputs);
  const preview = useSurvemStore((s) => s.reportPreview);
  const working = useSurvemStore((s) => s.reportWorking);
  const error = useSurvemStore((s) => s.reportError);
  const role = useSurvemStore((s) => s.reportRole);
  const roleLoaded = useSurvemStore((s) => s.reportRoleLoaded);
  const records = useSurvemStore((s) => s.reportRecords);
  const recordsLoaded = useSurvemStore((s) => s.reportRecordsLoaded);
  const recordsHasMore = useSurvemStore((s) => s.reportRecordsHasMore);
  const recordsError = useSurvemStore((s) => s.reportRecordsError);
  const print = useSurvemStore((s) => s.reportPrint);
  const traverseRuns = useSurvemStore((s) => s.reportTraverseRuns);
  const qaRuns = useSurvemStore((s) => s.reportQaRuns);
  const levelingRuns = useSurvemStore((s) => s.reportLevelingRuns);
  const stakeoutRuns = useSurvemStore((s) => s.reportStakeoutRuns);
  const surfaces = useSurvemStore((s) => s.reportSurfaces);
  const volumes = useSurvemStore((s) => s.reportVolumes);
  const clouds = useSurvemStore((s) => s.reportClouds);
  const sourceRunsLoaded = useSurvemStore((s) => s.reportSourceRunsLoaded);
  const sourceRunsHasMore = useSurvemStore((s) => s.reportSourceRunsHasMore);
  const setReportType = useSurvemStore((s) => s.setReportType);
  const setReportSourceRunId = useSurvemStore((s) => s.setReportSourceRunId);
  const setReportLanguage = useSurvemStore((s) => s.setReportLanguage);
  const setReportIncludeArchived = useSurvemStore(
    (s) => s.setReportIncludeArchived,
  );
  const setReportOrientation = useSurvemStore((s) => s.setReportOrientation);
  const setReportOrganizationName = useSurvemStore(
    (s) => s.setReportOrganizationName,
  );
  const setReportContourInterval = useSurvemStore(
    (s) => s.setReportContourInterval,
  );
  const loadReportRole = useSurvemStore((s) => s.loadReportRole);
  const loadReportRecords = useSurvemStore((s) => s.loadReportRecords);
  const loadMoreReportRecords = useSurvemStore(
    (s) => s.loadMoreReportRecords,
  );
  const loadReportSourceRuns = useSurvemStore((s) => s.loadReportSourceRuns);
  const loadMoreReportSourceRuns = useSurvemStore(
    (s) => s.loadMoreReportSourceRuns,
  );
  const previewReportAction = useSurvemStore((s) => s.previewReportAction);
  const generateReportAction = useSurvemStore((s) => s.generateReportAction);
  const reprintReportAction = useSurvemStore((s) => s.reprintReportAction);

  useEffect(() => {
    if (activeProjectId === null || activeDatasetId === null) return;
    void loadReportRole();
    void loadReportRecords();
    void loadReportSourceRuns();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProjectId, activeDatasetId, actingUserId]);

  // D-154: report language defaults to the UI language. Following
  // the UI switch only until a preview exists keeps an explicit
  // choice (and its binding) stable afterwards.
  useEffect(() => {
    if (preview === null && inputs.language !== locale) {
      setReportLanguage(locale);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale]);

  const mayGenerate = canGenerateReport(role);
  const sourceRuns =
    inputs.reportType === "qa"
      ? qaRuns
      : inputs.reportType === "traverse"
        ? traverseRuns
        : inputs.reportType === "leveling"
          ? levelingRuns
          : inputs.reportType === "stakeout"
            ? stakeoutRuns
            : inputs.reportType === "surface"
              ? surfaces
              : inputs.reportType === "volume"
                ? volumes
                : inputs.reportType === "point-cloud"
                  ? clouds
                  : [];
  const needsSource =
    inputs.reportType !== "coordinate-table" &&
    inputs.reportType !== "field-day";

  return (
    <section aria-label={t("report.title")}>
      <div className="report-no-print">
        <h2 className="text-lg font-semibold tracking-tight text-neutral-100">{t("report.title")}</h2>

        {!roleLoaded && (
          <p className="mt-2 text-sm text-neutral-400">
            {t("report.loadingAccess")}
          </p>
        )}
        {roleLoaded && role === null && (
          <p className="mt-2 text-sm text-neutral-400">
            {t("import.notMember")}
          </p>
        )}
        {roleLoaded && role === "field" && (
          <p className="mt-2 text-sm text-neutral-400">
            {t("report.fieldNote")}
          </p>
        )}
        {error !== null && (
          <p role="alert" className="mt-2 text-sm text-red-400">
            {localizeMessage(t, error)}
          </p>
        )}
        {working && (
          <p role="status" className="mt-2 text-sm text-neutral-300">
            {t("report.working")}
          </p>
        )}

        {mayGenerate && (
          <>
            <label className={labelClass}>
              {t("report.type")}
              <select
                className={inputClass}
                value={inputs.reportType}
                disabled={working}
                onChange={(event) =>
                  setReportType(event.target.value as ReportType)
                }
              >
                {REPORT_TYPES.map((reportType) => (
                  <option key={reportType} value={reportType}>
                    {t(REPORT_TYPE_KEYS[reportType])}
                  </option>
                ))}
              </select>
            </label>

            {needsSource && (
              <label className={labelClass}>
                {t("report.sourceRun")}
                <select
                  className={inputClass}
                  value={inputs.sourceRecordId}
                  disabled={working}
                  onChange={(event) =>
                    setReportSourceRunId(event.target.value)
                  }
                >
                  <option value="">{t("report.sourceRunNone")}</option>
                  {sourceRuns.map((run) => (
                    <option key={run.id} value={run.id}>
                      {run.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {needsSource && sourceRunsLoaded && sourceRuns.length === 0 && (
              <p className="mt-1 text-xs text-neutral-500">
                {t("report.noSourceRuns")}
              </p>
            )}
            {needsSource && sourceRunsHasMore && (
              <button
                type="button"
                className="mt-2 rounded bg-neutral-700 px-3 py-1 text-sm text-white disabled:opacity-50"
                disabled={working}
                onClick={() => void loadMoreReportSourceRuns()}
              >
                {t("report.loadMoreRuns")}
              </button>
            )}

            <label className={labelClass}>
              {t("report.language")}
              <select
                className={inputClass}
                value={inputs.language}
                disabled={working}
                onChange={(event) =>
                  setReportLanguage(event.target.value as ReportLanguage)
                }
              >
                {REPORT_LANGUAGES.map((language) => (
                  <option key={language} value={language}>
                    {t(REPORT_LANGUAGE_KEYS[language])}
                  </option>
                ))}
              </select>
            </label>

            {inputs.reportType === "coordinate-table" && (
              <>
                <label className="mt-3 flex items-center gap-2 text-sm text-neutral-300">
                  <input
                    type="checkbox"
                    checked={inputs.includeArchived}
                    disabled={working}
                    onChange={(event) =>
                      setReportIncludeArchived(event.target.checked)
                    }
                  />
                  {t("report.includeArchived")}
                </label>
                <label className={labelClass}>
                  {t("report.orientation")}
                  <select
                    className={inputClass}
                    value={inputs.orientation}
                    disabled={working}
                    onChange={(event) =>
                      setReportOrientation(
                        event.target.value as ReportOrientation,
                      )
                    }
                  >
                    {REPORT_ORIENTATIONS.map((orientation) => (
                      <option key={orientation} value={orientation}>
                        {t(REPORT_ORIENTATION_KEYS[orientation])}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}

            {inputs.reportType === "surface" && (
              <label className={labelClass}>
                {t("surface.contourInterval")}
                <input
                  className={inputClass}
                  value={inputs.contourIntervalM}
                  disabled={working}
                  inputMode="decimal"
                  dir="ltr"
                  onChange={(event) =>
                    setReportContourInterval(event.target.value)
                  }
                />
              </label>
            )}

            <label className={labelClass}>
              {t("report.organization")}
              <input
                className={inputClass}
                value={inputs.organizationName}
                disabled={working}
                maxLength={120}
                onChange={(event) =>
                  setReportOrganizationName(event.target.value)
                }
              />
            </label>

            <button
              type="button"
              className="mt-4 block rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-sm text-white disabled:opacity-50"
              disabled={
                working || (needsSource && inputs.sourceRecordId === "")
              }
              onClick={() => void previewReportAction()}
            >
              {t("report.preview")}
            </button>

            {preview !== null && (
              <div className="mt-3 text-sm text-neutral-300">
                <p>
                  {t("report.previewSummary", {
                    count: preview.model.recordCount,
                    version: preview.datasetVersion,
                    crs: preview.crs ?? t("report.noDeclaredCrs"),
                    hash: preview.binding.contentHash.slice(0, 12),
                  })}
                </p>
                {preview.printCapped && (
                  <p className="mt-1 text-amber-300">
                    {t("report.printCappedWarning", {
                      cap: REPORT_PRINT_ROW_CAP,
                      total: Math.max(
                        ...preview.model.sections.map(
                          (section) => section.totalRows,
                        ),
                      ),
                    })}
                  </p>
                )}
                {preview.archivedDataset && (
                  <p className="mt-1 font-semibold text-red-400">
                    {t("report.archivedMark")}
                  </p>
                )}
                {/* M2: the preview shows the bound content itself
                    (summary incl. verdict, warnings, table totals
                    + sample rows) in the report language — the
                    exact model the binding hash covers. */}
                <div
                  className="mt-3 rounded-xl border border-neutral-800 bg-neutral-900/60 p-4"
                  dir={preview.model.language === "ar" ? "rtl" : "ltr"}
                  lang={preview.model.language}
                >
                  <p className="font-semibold">
                    {t("report.previewContent")}
                  </p>
                  <table className="mt-2 w-full text-sm">
                    <tbody>
                      {preview.model.summary.map((entry) => (
                        <tr
                          key={entry.label}
                          className="border-b border-neutral-800"
                        >
                          <th className="py-1 pe-4 text-start font-medium">
                            {reportSummaryLabel(
                              reportTranslator(preview.model.language),
                              entry.label,
                            )}
                          </th>
                          <td className="py-1">
                            <Ltr>
                              {reportCellText(
                                reportTranslator(preview.model.language),
                                entry.value,
                              )}
                            </Ltr>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {preview.model.warnings.length > 0 && (
                    <ul className="mt-2 list-disc ps-5 text-amber-300">
                      {preview.model.warnings.map((warning, index) => (
                        <li key={index}>
                          <Bidi>
                            {reportWarningText(
                              reportTranslator(preview.model.language),
                              warning,
                            )}
                          </Bidi>
                        </li>
                      ))}
                    </ul>
                  )}
                  {preview.model.sections.map((section) => (
                    <div key={section.title} className="mt-3">
                      <p className="font-medium">
                        {t("report.previewSection", {
                          section: reportSectionTitle(
                            reportTranslator(preview.model.language),
                            section.title,
                          ),
                          total: section.totalRows,
                        })}
                      </p>
                      <ul className="mt-1 space-y-0.5 text-xs text-neutral-400">
                        {section.rows.slice(0, 5).map((row, rowIndex) => (
                          <li key={rowIndex}>
                            <Ltr>
                              {row
                                .map((cell) =>
                                  reportCellText(
                                    reportTranslator(preview.model.language),
                                    cell,
                                  ),
                                )
                                .join(" · ")}
                            </Ltr>
                          </li>
                        ))}
                      </ul>
                      {section.totalRows > 5 && (
                        <p className="mt-1 text-xs text-neutral-500">
                          {t("report.previewMoreRows", {
                            count: section.totalRows - 5,
                          })}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <button
              type="button"
              className="mt-4 block rounded bg-emerald-600 px-3 py-1 text-sm text-white disabled:opacity-50"
              disabled={working || preview === null}
              onClick={() => void generateReportAction()}
            >
              {t("report.generate")}
            </button>
            {preview === null && (
              <p className="mt-1 text-xs text-neutral-500">
                {t("report.previewFirstNote")}
              </p>
            )}

            {print !== null && (
              <>
                <p role="status" className="mt-2 text-sm text-emerald-300">
                  {t("report.generated", {
                    hash: print.record.contentHash.slice(0, 12),
                  })}
                </p>
                <button
                  type="button"
                  className="mt-2 rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-sm text-white"
                  onClick={() => window.print()}
                >
                  {t("report.print")}
                </button>
              </>
            )}
          </>
        )}
      </div>

      {print !== null && mayGenerate && (
        <ReportPrintView generated={print} />
      )}

      <ReportRecordsList
        records={records}
        loaded={recordsLoaded}
        error={recordsError}
        hasMore={recordsHasMore}
        working={working}
        mayReprint={mayGenerate}
        onLoadMore={() => void loadMoreReportRecords()}
        onReprint={(record) => void reprintReportAction(record)}
      />
    </section>
  );
}
