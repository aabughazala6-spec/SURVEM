/**
 * Report print view — SURVEM-PS-13 P-04 (D-152/D-157–D-159/D-164).
 *
 * Renders the deterministic content model as a printable A4
 * document in the REPORT language (dir/lang follow the model, not
 * the UI): unified header, warnings, summary, tables (print-capped
 * at REPORT_PRINT_ROW_CAP rows with a declared notice, D-163),
 * signature block (prepared/reviewed/approved, D-159), and the
 * content hash footer. Page numbers come from CSS @page counters
 * (app/globals.css). Engineering values render LTR-isolated with
 * Western digits; user text renders direction-auto isolated.
 */

"use client";

import { formatDateTime } from "../lib/i18n";
import {
  datasetStatusLabel,
  datasetTypeLabel,
  reportCellText,
  reportColumnLabel,
  reportSectionTitle,
  reportSummaryLabel,
  reportTranslator,
  reportTypeLabel,
  reportWarningText,
} from "../lib/i18n/report-labels";
import type { GeneratedReport } from "../lib/report-runs";
import { REPORT_PRINT_ROW_CAP } from "../lib/report-types";
import { Bidi, Ltr } from "./Iso";

/** Columns carrying free user text (direction follows content). */
const TEXT_COLUMNS = new Set([
  "description",
  "resolutionNote",
  "affected",
  "note",
  "intermediates",
  "resolvedBy",
]);

export default function ReportPrintView({
  generated,
}: {
  generated: GeneratedReport;
}) {
  const { record, model } = generated;
  const isRunReport = model.reportType !== "coordinate-table";
  const currentDiffers =
    isRunReport &&
    (generated.currentDatasetVersion !== model.header.datasetVersion ||
      generated.currentCrs !== model.header.crs);
  const t = reportTranslator(model.language);
  const header = model.header;
  const headerRows: { label: string; value: string; ltr?: boolean }[] = [
    ...(header.organizationName !== null
      ? [{ label: header.organizationName, value: "" }]
      : []),
    { label: t("report.print.project"), value: header.projectName },
    { label: t("report.print.dataset"), value: header.datasetName },
    {
      label: t("report.print.datasetType"),
      value: datasetTypeLabel(t, header.datasetType),
    },
    {
      // M4: primary version/CRS are the content's own (run
      // compute context for run reports, hash-bound).
      label: t(
        isRunReport
          ? "report.print.sourceVersion"
          : "report.print.datasetVersion",
      ),
      value: String(header.datasetVersion),
      ltr: true,
    },
    {
      label: t(isRunReport ? "report.print.sourceCrs" : "report.print.crs"),
      value: header.crs ?? t("report.noDeclaredCrs"),
      ltr: header.crs !== null,
    },
    ...(header.sourceName !== null
      ? [{ label: t("report.print.source"), value: header.sourceName }]
      : []),
    ...(header.sourceComputedAt !== null
      ? [
          {
            label: t("report.print.sourceComputedAt"),
            value: formatDateTime(model.language, header.sourceComputedAt),
          },
        ]
      : []),
    // Secondary current context (outside the hash, M4): the
    // dataset as it stands at generation/reprint.
    {
      label: t("report.print.currentVersion"),
      value: String(generated.currentDatasetVersion),
      ltr: true,
    },
    {
      label: t("report.print.currentCrs"),
      value: generated.currentCrs ?? t("report.noDeclaredCrs"),
      ltr: generated.currentCrs !== null,
    },
    {
      label: t("report.print.currentStatus"),
      value: datasetStatusLabel(t, generated.currentDatasetStatus),
    },
    {
      // PS-14 D-171/D-173 approval proof or declared mark.
      label: t("report.print.approval"),
      value:
        header.approval.status === "approved"
          ? t("report.approval.approved", {
              by: header.approval.approvedBy ?? "",
              when:
                header.approval.approvedAt === null
                  ? ""
                  : formatDateTime(
                      model.language,
                      header.approval.approvedAt,
                    ),
              version: header.approval.datasetVersion ?? "",
              verdict:
                header.approval.qaVerdict === null
                  ? ""
                  : t(`qa.verdict.${header.approval.qaVerdict}`),
            }) +
            (header.approval.selfApproval
              ? ` • ${t("report.approval.selfApproval")}`
              : "")
          : header.approval.previousVersionApproval
            ? t("report.approval.previousVersion", {
                version: header.approval.previousVersion ?? "",
              })
            : t("report.approval.unapproved"),
    },
    {
      label: t("report.print.generatedAt"),
      value: formatDateTime(model.language, record.createdAt),
    },
    { label: t("report.print.generatedBy"), value: record.createdBy, ltr: true },
    {
      label: t("report.print.contentHash"),
      value: record.contentHash,
      ltr: true,
    },
  ];

  const showWarnings = [
    model.warnings.length !== 0,
    record.archivedDataset === true,
    currentDiffers,
  ].some(Boolean);

  return (
    <article
      className={`report-print mt-4 rounded bg-white p-6 text-neutral-900 ${
        model.orientation === "landscape" ? "report-landscape" : ""
      }`}
      dir={model.language === "ar" ? "rtl" : "ltr"}
      lang={model.language}
      aria-label={reportTypeLabel(t, model.reportType)}
    >
      <h3 className="text-center text-lg font-bold">
        {reportTypeLabel(t, model.reportType)}
      </h3>
      {record.archivedDataset === true && (
        <p className="mt-1 text-center font-bold text-red-700">
          {t("report.archivedMark")}
        </p>
      )}
      {header.approval.status === "unapproved" && (
        <p className="mt-1 text-center font-bold text-red-700">
          {t("report.unapprovedMark")}
        </p>
      )}

      <table className="mt-4 w-full border-collapse text-sm">
        <tbody>
          {headerRows.map((row, index) => (
            <tr key={index} className="border-b border-neutral-300">
              <th className="py-1 pe-4 text-start font-semibold">
                {row.label}
              </th>
              <td className="py-1">
                {row.ltr === true ? (
                  <Ltr>{row.value}</Ltr>
                ) : (
                  <Bidi>{row.value}</Bidi>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {showWarnings && (
        <ul className="mt-3 list-disc ps-5 text-sm text-amber-800">
          {record.archivedDataset === true && (
            <li>
              <Bidi>{t("report.warning.archived-dataset")}</Bidi>
            </li>
          )}
          {currentDiffers && (
            <li>
              <Bidi>{t("report.warning.source-version-differs")}</Bidi>
            </li>
          )}
          {model.warnings.map((warning, index) => (
            <li key={index}>
              <Bidi>{reportWarningText(t, warning)}</Bidi>
            </li>
          ))}
        </ul>
      )}

      <table className="mt-4 w-full border-collapse text-sm">
        <tbody>
          {model.summary.map((entry) => (
            <tr key={entry.label} className="border-b border-neutral-200">
              <th className="py-1 pe-4 text-start font-semibold">
                {reportSummaryLabel(t, entry.label)}
              </th>
              <td className="py-1">
                <Ltr>{reportCellText(t, entry.value)}</Ltr>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {model.sections.map((section) => {
        const shown = section.rows.slice(0, REPORT_PRINT_ROW_CAP);
        return (
          <div key={section.title} className="mt-5">
            <h4 className="font-semibold">
              {reportSectionTitle(t, section.title)}
            </h4>
            {section.totalRows > REPORT_PRINT_ROW_CAP && (
              <p className="mt-1 text-sm font-semibold text-amber-800">
                {t("report.print.truncated", {
                  shown: REPORT_PRINT_ROW_CAP,
                  total: section.totalRows,
                })}
              </p>
            )}
            <table className="mt-2 w-full border-collapse text-sm">
              <thead>
                <tr>
                  {section.columns.map((column) => (
                    <th
                      key={column}
                      className="border border-neutral-400 bg-neutral-100 px-2 py-1 text-start"
                    >
                      {reportColumnLabel(t, column)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {row.map((cell, cellIndex) => {
                      const column = section.columns[cellIndex] ?? "";
                      const text = reportCellText(t, cell);
                      return (
                        <td
                          key={cellIndex}
                          className="border border-neutral-300 px-2 py-1"
                        >
                          {TEXT_COLUMNS.has(column) ? (
                            <Bidi>{text}</Bidi>
                          ) : (
                            <Ltr>{text}</Ltr>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}

      {header.approval.status === "approved" ? (
        // PS-14 D-173: the recorded system approval replaces
        // the paper signature block when present.
        <div className="report-signature mt-10 text-sm">
          <p className="font-semibold">
            {t("report.approvalBlock.title")}
          </p>
          <p className="mt-2">
            <Bidi>
              {t("report.approval.approved", {
                by: header.approval.approvedBy ?? "",
                when:
                  header.approval.approvedAt === null
                    ? ""
                    : formatDateTime(
                        model.language,
                        header.approval.approvedAt,
                      ),
                version: header.approval.datasetVersion ?? "",
                verdict:
                  header.approval.qaVerdict === null
                    ? ""
                    : t(`qa.verdict.${header.approval.qaVerdict}`),
              })}
              {header.approval.selfApproval
                ? ` • ${t("report.approval.selfApproval")}`
                : ""}
            </Bidi>
          </p>
        </div>
      ) : (
      <div className="report-signature mt-10 grid grid-cols-3 gap-6 text-sm">
        {(
          [
            "report.signature.prepared",
            "report.signature.reviewed",
            "report.signature.approved",
          ] as const
        ).map((key) => (
          <div key={key}>
            <p className="font-semibold">{t(key)}</p>
            <p className="mt-8 border-b border-neutral-400 pb-1">
              {t("report.signature.name")}
            </p>
            <p className="mt-8 border-b border-neutral-400 pb-1">
              {t("report.signature.signature")}
            </p>
            <p className="mt-8 border-b border-neutral-400 pb-1">
              {t("report.signature.date")}
            </p>
          </div>
        ))}
      </div>
      )}
    </article>
  );
}
