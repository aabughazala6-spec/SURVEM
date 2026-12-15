/**
 * QA/QC issue card — SURVEM-PS-06 P-04 (§4.3, §6.4).
 *
 * One issue: check, severity, affected records, measured value
 * and the limit it was judged against (rounded per §5.4, full
 * value on request). Used for fresh evaluation drafts (no status
 * yet) and stored issues (with resolution status + note/who/when,
 * D-59). Content is display-only — it never edits (D-59).
 */

"use client";

import { formatDateTime } from "../lib/i18n";
import {
  QA_CHECK_KEYS,
  QA_ISSUE_STATUS_KEYS,
  QA_SEVERITY_KEYS,
} from "../lib/i18n/enum-keys";
import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import { formatQaAffected, formatQaMeasured } from "../lib/qa-result";
import type {
  QaAffectedRecord,
  QaCheckId,
  QaIssueStatus,
  QaMeasured,
  QaSeverity,
} from "../lib/qa-types";

export default function QaIssueCard({
  checkId,
  severity,
  affected,
  measured,
  fullPrecision,
  status,
  resolutionNote,
  resolvedBy,
  resolvedAt,
  children,
}: {
  checkId: QaCheckId;
  severity: QaSeverity;
  affected: QaAffectedRecord[];
  measured: QaMeasured;
  fullPrecision: boolean;
  /** Stored issues only; drafts have no lifecycle yet. */
  status?: QaIssueStatus;
  resolutionNote?: string;
  resolvedBy?: string;
  resolvedAt?: number;
  /** Resolve controls (stored issues, writers only). */
  children?: React.ReactNode;
}) {
  const { t, locale } = useT();
  return (
    <li className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-4 text-sm">
      <p className="font-medium">
        {status !== undefined
          ? t("qa.issueTitleStatus", {
              check: t(QA_CHECK_KEYS[checkId]),
              severity: t(QA_SEVERITY_KEYS[severity]),
              status: t(QA_ISSUE_STATUS_KEYS[status]),
            })
          : t("qa.issueTitle", {
              check: t(QA_CHECK_KEYS[checkId]),
              severity: t(QA_SEVERITY_KEYS[severity]),
            })}
      </p>
      <p className="mt-1 text-neutral-400">
        {t("qa.affected", {
          affected: affected
            .map((record) => localizeMessage(t, formatQaAffected(record)))
            .join(", "),
        })}
      </p>
      <p className="mt-1 text-neutral-400">
        {localizeMessage(t, formatQaMeasured(measured, fullPrecision))}
      </p>
      {status !== undefined && resolvedBy !== undefined && (
        <p className="mt-1 text-neutral-400">
          {t(
            resolvedAt !== undefined
              ? resolutionNote !== undefined && resolutionNote.length > 0
                ? "qa.resolvedByAtNote"
                : "qa.resolvedByAt"
              : resolutionNote !== undefined && resolutionNote.length > 0
                ? "qa.resolvedByNote"
                : "qa.resolvedBy",
            {
              status: t(QA_ISSUE_STATUS_KEYS[status]),
              by: resolvedBy,
              time:
                resolvedAt !== undefined
                  ? formatDateTime(locale, resolvedAt)
                  : "",
              note: resolutionNote ?? "",
            },
          )}
        </p>
      )}
      {children}
    </li>
  );
}
