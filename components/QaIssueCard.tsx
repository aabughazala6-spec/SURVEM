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

import {
  formatQaAffected,
  formatQaMeasured,
  QA_CHECK_LABELS,
  QA_ISSUE_STATUS_LABELS,
  QA_SEVERITY_LABELS,
} from "../lib/qa-result";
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
  return (
    <li className="rounded border border-neutral-800 p-3 text-sm">
      <p className="font-medium">
        {QA_CHECK_LABELS[checkId]} — {QA_SEVERITY_LABELS[severity]}
        {status !== undefined
          ? ` • ${QA_ISSUE_STATUS_LABELS[status]}`
          : ""}
      </p>
      <p className="mt-1 text-neutral-400">
        Affected: {affected.map(formatQaAffected).join(", ")}
      </p>
      <p className="mt-1 text-neutral-400">
        {formatQaMeasured(measured, fullPrecision)}
      </p>
      {status !== undefined && resolvedBy !== undefined && (
        <p className="mt-1 text-neutral-400">
          {QA_ISSUE_STATUS_LABELS[status]} by {resolvedBy}
          {resolvedAt !== undefined
            ? ` — ${new Date(resolvedAt).toLocaleString()}`
            : ""}
          {resolutionNote !== undefined && resolutionNote.length > 0
            ? `: ${resolutionNote}`
            : ""}
        </p>
      )}
      {children}
    </li>
  );
}
