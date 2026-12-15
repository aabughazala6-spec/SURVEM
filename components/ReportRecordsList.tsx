/**
 * Delivery register list — SURVEM-PS-13 P-05 (D-155/D-160).
 * Every member reads it; reprint (regeneration with hash check)
 * is offered only to Admin/Engineer (content production).
 */

"use client";

import {
  REPORT_LANGUAGE_KEYS,
  REPORT_ORIENTATION_KEYS,
  REPORT_TYPE_KEYS,
} from "../lib/i18n/enum-keys";
import { localizeMessage } from "../lib/i18n/errors";
import { formatDateTime } from "../lib/i18n";
import { useT } from "../lib/i18n/provider";
import type { ReportRecord } from "../lib/report-types";
import { Bidi } from "./Iso";

export default function ReportRecordsList({
  records,
  loaded,
  error,
  hasMore,
  working,
  mayReprint,
  onLoadMore,
  onReprint,
}: {
  records: ReportRecord[];
  loaded: boolean;
  error: string | null;
  hasMore: boolean;
  working: boolean;
  mayReprint: boolean;
  onLoadMore: () => void;
  onReprint: (record: ReportRecord) => void;
}) {
  const { t, locale } = useT();
  return (
    <div className="report-no-print mt-6">
      <h3 className="text-lg font-semibold">{t("report.registerTitle")}</h3>
      {!loaded && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("report.registerLoading")}
        </p>
      )}
      {loaded && error !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {t("report.registerError", {
            error: localizeMessage(t, error),
          })}
        </p>
      )}
      {loaded && error === null && records.length === 0 && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("report.registerEmpty")}
        </p>
      )}
      <ul className="mt-2 space-y-2">
        {records.map((record) => {
          // Poison-proof rendering (PS-13 P-07 M5): a malformed
          // local row (direct DB write, older shape) is declared
          // and shown defensively — it never crashes the register.
          const parameters =
            record.parameters !== null &&
            typeof record.parameters === "object"
              ? record.parameters
              : null;
          const malformed =
            parameters === null ||
            typeof record.contentHash !== "string" ||
            !Number.isFinite(record.createdAt);
          const typeKey =
            REPORT_TYPE_KEYS[record.reportType] ?? "report.title";
          const languageKey =
            REPORT_LANGUAGE_KEYS[record.language] ??
            "report.language.en";
          const orientationKey =
            parameters !== null
              ? REPORT_ORIENTATION_KEYS[parameters.orientation]
              : undefined;
          return (
            <li
              key={record.id}
              className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-4 text-sm"
            >
              <p className="font-semibold">
                {t(typeKey)}
                {parameters?.organizationName !== undefined && (
                  <>
                    {" — "}
                    <Bidi>{parameters.organizationName}</Bidi>
                  </>
                )}
              </p>
              {record.approval !== undefined && (
                <p
                  className={`mt-1 font-semibold ${
                    record.approval.status === "approved"
                      ? "text-emerald-300"
                      : "text-red-400"
                  }`}
                >
                  {record.approval.status === "approved"
                    ? t("report.approval.approved", {
                        by: record.approval.approvedBy ?? "",
                        when:
                          record.approval.approvedAt === null
                            ? ""
                            : formatDateTime(
                                locale,
                                record.approval.approvedAt,
                              ),
                        version: record.approval.datasetVersion ?? "",
                        verdict:
                          record.approval.qaVerdict === null
                            ? ""
                            : t(`qa.verdict.${record.approval.qaVerdict}`),
                      })
                    : t("report.unapprovedMark")}
                </p>
              )}
              {record.archivedDataset === true && (
                <p className="mt-1 font-semibold text-red-400">
                  {t("report.recordArchived")}
                </p>
              )}
              {malformed && (
                <p role="alert" className="mt-1 text-amber-300">
                  {t("report.recordInvalid")}
                </p>
              )}
              <p className="mt-1 text-neutral-400">
                {t("report.recordSummary", {
                  count: record.recordCount,
                  version: record.datasetVersion,
                  crs: record.crs ?? t("report.noDeclaredCrs"),
                  language: t(languageKey),
                  hash:
                    typeof record.contentHash === "string"
                      ? record.contentHash.slice(0, 12)
                      : "?",
                  by: record.createdBy,
                  when: Number.isFinite(record.createdAt)
                    ? formatDateTime(locale, record.createdAt)
                    : "?",
                })}
              </p>
              {record.sourceRecordId !== null &&
                record.sourceRecordId !== undefined && (
                  <p className="mt-1 text-neutral-400">
                    {t("report.recordSource", {
                      source: record.sourceRecordId,
                    })}
                  </p>
                )}
              {orientationKey !== undefined && (
                <p className="mt-1 text-neutral-400">
                  {t("report.recordOrientation", {
                    orientation: t(orientationKey),
                  })}
                </p>
              )}
              {mayReprint && !malformed && (
                <button
                  type="button"
                  className="mt-2 rounded bg-neutral-700 px-3 py-1 text-sm text-white disabled:opacity-50"
                  disabled={working}
                  onClick={() => onReprint(record)}
                >
                  {t("report.reprint")}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {hasMore && (
        <button
          type="button"
          className="mt-3 rounded bg-neutral-700 px-3 py-1 text-sm text-white disabled:opacity-50"
          disabled={working}
          onClick={onLoadMore}
        >
          {t("report.loadMore")}
        </button>
      )}
    </div>
  );
}
