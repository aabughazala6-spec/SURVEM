/**
 * Audit panel — SURVEM-PS-10 P-06 (§5.5, O-4, D-114/D-115).
 *
 * Admin-only read of the append-only audit log. Non-admins see
 * the declared reason, not an empty list pretending to be the
 * log. Pre-adoption local-only rows are badged as such (they
 * never sync, D-114). There is deliberately no edit or delete
 * control anywhere in this panel.
 */

"use client";

import { useEffect } from "react";
import { useSurvemStore } from "../lib/store";

export default function AuditPanel() {
  const activeProjectId = useSurvemStore((s) => s.activeProjectId);
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const role = useSurvemStore((s) => s.syncStatus?.role);
  const page = useSurvemStore((s) => s.auditPage);
  const offset = useSurvemStore((s) => s.auditOffset);
  const error = useSurvemStore((s) => s.auditError);
  const loadAuditLog = useSurvemStore((s) => s.loadAuditLog);

  useEffect(() => {
    void loadAuditLog();
  }, [loadAuditLog, activeProjectId, actingUserId]);

  if (activeProjectId === null) return null;

  return (
    <section
      aria-label="Audit log"
      className="mt-6 rounded border border-neutral-800 bg-neutral-900 p-4"
    >
      <h2 className="text-lg font-semibold">Audit log</h2>
      {role !== undefined && role !== "admin" ? (
        <p className="mt-2 text-sm text-neutral-400">
          Audit read is admin-only (D-115).
        </p>
      ) : error !== null ? (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {error}
        </p>
      ) : page === null ? (
        <p className="mt-2 text-sm text-neutral-400">Loading audit log…</p>
      ) : (
        <>
          <p className="mt-2 text-sm text-neutral-400">
            {page.total} entr{page.total === 1 ? "y" : "ies"}, newest
            first. Append-only: entries cannot be edited or deleted.
            {page.localOnlyCount > 0
              ? ` ${page.localOnlyCount} entr${page.localOnlyCount === 1 ? "y stays" : "ies stay"} local-only by declaration (pre-adoption D-114 / Field pull M4).`
              : ""}
          </p>
          <ul className="mt-3 space-y-2 text-sm">
            {page.entries.map((entry) => (
              <li
                key={entry.id}
                className="rounded border border-neutral-800 p-3"
              >
                <span className="font-medium">{entry.action}</span>{" "}
                <span className="text-neutral-400">
                  {entry.entity}
                  {entry.recordId !== undefined
                    ? ` ${entry.recordId}`
                    : ""}{" "}
                  by {entry.actorId} —{" "}
                  {new Date(entry.at).toLocaleString()}
                </span>
                {entry.localOnly === true && (
                  <span className="ml-2 rounded bg-amber-900 px-2 py-0.5 text-xs text-amber-200">
                    local-only (declared)
                  </span>
                )}
                {entry.localOnly !== true && entry.syncedAt === undefined && (
                  <span className="ml-2 rounded bg-neutral-800 px-2 py-0.5 text-xs text-neutral-300">
                    pending sync
                  </span>
                )}
                {entry.details !== undefined &&
                  Object.keys(entry.details).length > 0 && (
                    <span className="mt-1 block break-all text-xs text-neutral-500">
                      {JSON.stringify(entry.details)}
                    </span>
                  )}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex items-center gap-2 text-sm">
            <button
              type="button"
              disabled={offset === 0}
              onClick={() => void loadAuditLog(Math.max(0, offset - 20))}
              className="rounded border border-neutral-700 px-3 py-1 disabled:opacity-50"
            >
              Newer audit entries
            </button>
            <span className="text-neutral-400">
              {page.total === 0
                ? "0"
                : `${offset + 1}–${offset + page.entries.length}`}{" "}
              of {page.total}
            </span>
            <button
              type="button"
              disabled={offset + page.entries.length >= page.total}
              onClick={() => void loadAuditLog(offset + 20)}
              className="rounded border border-neutral-700 px-3 py-1 disabled:opacity-50"
            >
              Older audit entries
            </button>
          </div>
        </>
      )}
    </section>
  );
}
