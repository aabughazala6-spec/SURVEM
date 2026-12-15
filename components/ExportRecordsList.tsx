/**
 * Export records list — SURVEM-PS-07 P-04 (§6.4).
 *
 * Split out of `components/ExportPanel.tsx` by the 500-line
 * rule (the QaRunsList pattern). Lists the active dataset's
 * export records, newest first, one page at a time: "Show older
 * export records" appends the next page, so records beyond the
 * first page stay reachable. Each record shows its file name,
 * parameters, count, dataset version, short hash and who/when
 * (§6.4) — governance information every member may read,
 * Field included (D-72). Records never edit and never delete
 * (§4.2), so there are no controls here.
 */

"use client";

import {
  exportParameters,
  exportRecordSummary,
} from "../lib/i18n/display";
import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import { Ltr } from "./Iso";
import type { ExportRecord } from "../lib/export-types";

export default function ExportRecordsList({
  records,
  loaded,
  error,
  hasMore,
  working,
  onLoadMore,
}: {
  records: ExportRecord[];
  loaded: boolean;
  /** Load failure (P-07 m4): shown instead of the empty state. */
  error: string | null;
  /** An older page exists beyond the loaded records. */
  hasMore: boolean;
  working: boolean;
  onLoadMore: () => void;
}) {
  const { t } = useT();
  return (
    <>
      <h3 className="mt-6 text-base font-semibold">{t("export.records")}</h3>
      {!loaded && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("export.loadingRecords")}
        </p>
      )}
      {loaded && error !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {t("export.recordsError", {
            error: localizeMessage(t, error),
          })}
        </p>
      )}
      {loaded && error === null && records.length === 0 && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("export.noRecords")}
        </p>
      )}
      {records.length > 0 && (
        <ul className="mt-2 space-y-2">
          {records.map((record) => (
            <li
              key={record.id}
              className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-4 text-sm"
            >
              <p className="font-medium"><Ltr>{record.fileName}</Ltr></p>
              <p className="mt-1 text-neutral-400">
                {exportParameters(t, record.parameters)}
              </p>
              <p className="mt-1 text-neutral-400">
                {exportRecordSummary(t, record)}
              </p>
              {record.parameters.approval !== undefined && (
                <p
                  className={`mt-1 font-semibold ${
                    record.parameters.approval.status === "approved"
                      ? "text-emerald-300"
                      : "text-red-400"
                  }`}
                >
                  {record.parameters.approval.status === "approved"
                    ? t("review.status.approved")
                    : t("report.unapprovedMark")}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {hasMore && (
        <button
          type="button"
          className="mt-3 rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-sm text-neutral-300 disabled:opacity-50"
          disabled={working}
          onClick={onLoadMore}
        >
          {t("export.showOlderRecords")}
        </button>
      )}
    </>
  );
}
