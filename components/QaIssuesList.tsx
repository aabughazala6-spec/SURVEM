/**
 * QA/QC stored-issues list — SURVEM-PS-06 P-04 (§6.4, D-59).
 *
 * Split out of `components/QaPanel.tsx` by the 500-line rule. The
 * selected saved run's issues in the evaluation's deterministic
 * order (§4.1), filterable by severity/status, one page at a
 * time. Resolve controls (status move + note, D-59) are
 * display-gated to Admin/Engineer and frozen while the project or
 * dataset is archived; the data layer is the real guard (§6.5).
 * Issue content never edits — only the status moves.
 */

"use client";

import {
  QA_ISSUE_STATUS_KEYS,
  QA_SEVERITY_KEYS,
} from "../lib/i18n/enum-keys";
import { useT } from "../lib/i18n/provider";
import type {
  QaSeverityFilter,
  QaStatusFilter,
} from "../lib/qa-state";
import {
  QA_ISSUE_STATUSES,
  QA_SEVERITIES,
  type QaIssue,
  type QaIssueStatus,
} from "../lib/qa-types";
import QaIssueCard from "./QaIssueCard";

export default function QaIssuesList({
  issues,
  loaded,
  hasMore,
  fullPrecision,
  mayWrite,
  frozen,
  working,
  severityFilter,
  statusFilter,
  resolveIssueId,
  resolveStatus,
  resolveNote,
  onSeverityFilter,
  onStatusFilter,
  onLoadMore,
  onOpenResolve,
  onCloseResolve,
  onResolveStatus,
  onResolveNote,
  onResolve,
}: {
  issues: QaIssue[];
  loaded: boolean;
  /** Another page exists beyond the loaded issues. */
  hasMore: boolean;
  fullPrecision: boolean;
  mayWrite: boolean;
  /** Resolving frozen while project/dataset is archived. */
  frozen: boolean;
  working: boolean;
  severityFilter: QaSeverityFilter;
  statusFilter: QaStatusFilter;
  resolveIssueId: string | null;
  resolveStatus: QaIssueStatus;
  resolveNote: string;
  onSeverityFilter: (filter: QaSeverityFilter) => void;
  onStatusFilter: (filter: QaStatusFilter) => void;
  onLoadMore: () => void;
  onOpenResolve: (issue: QaIssue) => void;
  onCloseResolve: () => void;
  onResolveStatus: (status: QaIssueStatus) => void;
  onResolveNote: (note: string) => void;
  onResolve: () => void;
}) {
  const { t } = useT();
  return (
    <>
      <h4 className="mt-4 text-sm font-semibold">{t("qa.storedIssues")}</h4>
      <label
        htmlFor="qa-issue-severity-filter"
        className="mb-1 mt-3 block text-sm font-medium text-neutral-300"
      >
        {t("qa.severityFilter")}
      </label>
      <select
        id="qa-issue-severity-filter"
        className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
        value={severityFilter}
        disabled={working}
        onChange={(event) =>
          onSeverityFilter(event.target.value as QaSeverityFilter)
        }
      >
        <option value="all">{t("qa.allSeverities")}</option>
        {QA_SEVERITIES.map((severity) => (
          <option key={severity} value={severity}>
            {t(QA_SEVERITY_KEYS[severity])}
          </option>
        ))}
      </select>
      <label
        htmlFor="qa-issue-status-filter"
        className="mb-1 mt-3 block text-sm font-medium text-neutral-300"
      >
        {t("qa.statusFilter")}
      </label>
      <select
        id="qa-issue-status-filter"
        className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
        value={statusFilter}
        disabled={working}
        onChange={(event) =>
          onStatusFilter(event.target.value as QaStatusFilter)
        }
      >
        <option value="all">{t("qa.allStatuses")}</option>
        {QA_ISSUE_STATUSES.map((status) => (
          <option key={status} value={status}>
            {t(QA_ISSUE_STATUS_KEYS[status])}
          </option>
        ))}
      </select>

      {!loaded && (
        <p className="mt-2 text-sm text-neutral-400">{t("qa.loadingIssues")}</p>
      )}
      {loaded && issues.length === 0 && (
        <p className="mt-2 text-sm text-neutral-400">
          {t("qa.noIssuesMatch")}
        </p>
      )}
      {issues.length > 0 && (
        <ul className="mt-2 space-y-2">
          {issues.map((issue) => (
            <QaIssueCard
              key={issue.id}
              checkId={issue.checkId}
              severity={issue.severity}
              affected={issue.affected}
              measured={issue.measured}
              fullPrecision={fullPrecision}
              status={issue.status}
              resolutionNote={issue.resolutionNote}
              resolvedBy={issue.resolvedBy}
              resolvedAt={issue.resolvedAt}
            >
              {mayWrite && !frozen && resolveIssueId !== issue.id && (
                <button
                  type="button"
                  className="mt-2 rounded-lg border border-neutral-600 px-2.5 py-1 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-xs text-neutral-300"
                  disabled={working}
                  onClick={() => onOpenResolve(issue)}
                >
                  {t("qa.resolveIssue")}
                </button>
              )}
              {mayWrite && frozen && (
                <p className="mt-2 text-sm text-neutral-400">
                  {t("qa.resolveFrozen")}
                </p>
              )}
              {resolveIssueId === issue.id && (
                <div className="mt-3">
                  <label
                    htmlFor={`qa-resolve-status-${issue.id}`}
                    className="mb-1 block text-sm font-medium text-neutral-300"
                  >
                    {t("qa.newStatus")}
                  </label>
                  <select
                    id={`qa-resolve-status-${issue.id}`}
                    className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
                    value={resolveStatus}
                    disabled={working}
                    onChange={(event) =>
                      onResolveStatus(
                        event.target.value as QaIssueStatus,
                      )
                    }
                  >
                    {QA_ISSUE_STATUSES.filter(
                      (status) => status !== issue.status,
                    ).map((status) => (
                      <option key={status} value={status}>
                        {t(QA_ISSUE_STATUS_KEYS[status])}
                      </option>
                    ))}
                  </select>
                  <label
                    htmlFor={`qa-resolve-note-${issue.id}`}
                    className="mb-1 mt-3 block text-sm font-medium text-neutral-300"
                  >
                    {t("qa.resolutionNote")}
                  </label>
                  <input
                    id={`qa-resolve-note-${issue.id}`}
                    className="block w-full rounded-lg border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50 text-sm"
                    value={resolveNote}
                    disabled={working}
                    onChange={(event) =>
                      onResolveNote(event.target.value)
                    }
                  />
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      className="rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-2 py-1 text-xs text-white disabled:opacity-50"
                      disabled={working}
                      onClick={onResolve}
                    >
                      {t("qa.confirmResolution")}
                    </button>
                    <button
                      type="button"
                      className="rounded-lg border border-neutral-600 px-2.5 py-1 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-xs text-neutral-300"
                      disabled={working}
                      onClick={onCloseResolve}
                    >
                      {t("qa.cancelResolution")}
                    </button>
                  </div>
                </div>
              )}
            </QaIssueCard>
          ))}
        </ul>
      )}
      {hasMore && (
        <button
          type="button"
          className="mt-3 rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-sm text-neutral-300"
          disabled={working}
          onClick={onLoadMore}
        >
          {t("qa.showMoreIssues")}
        </button>
      )}
    </>
  );
}
