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
import { formatDateTime } from "../lib/i18n";
import { ENTITY_KEYS } from "../lib/i18n/enum-keys";
import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import { useSurvemStore } from "../lib/store";
import { Ltr } from "./Iso";

export default function AuditPanel() {
  const { t, locale } = useT();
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
      aria-label={t("audit.title")}
      className="mt-6 rounded-xl border border-neutral-800 bg-neutral-900 p-5 shadow-sm"
    >
      <h2 className="text-lg font-semibold">{t("audit.title")}</h2>
      {role !== undefined && role !== "admin" ? (
        <p className="mt-2 text-sm text-neutral-400">
          {t("audit.adminOnly")}
        </p>
      ) : error !== null ? (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {localizeMessage(t, error)}
        </p>
      ) : page === null ? (
        <p className="mt-2 text-sm text-neutral-400">{t("audit.loading")}</p>
      ) : (
        <>
          <p className="mt-2 text-sm text-neutral-400">
            {t(page.total === 1 ? "audit.summaryOne" : "audit.summaryMany", {
              total: page.total,
            })}
            {page.localOnlyCount > 0
              ? t(
                  page.localOnlyCount === 1
                    ? "audit.localOnlyOne"
                    : "audit.localOnlyMany",
                  { count: page.localOnlyCount },
                )
              : ""}
          </p>
          <ul className="mt-3 space-y-2 text-sm">
            {page.entries.map((entry) => (
              <li
                key={entry.id}
                className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-4"
              >
                <span className="font-medium">
                  <Ltr>{entry.action}</Ltr>
                </span>{" "}
                <span className="text-neutral-400">
                  {t("audit.entryMeta", {
                    entity: t(ENTITY_KEYS[entry.entity]),
                    record:
                      entry.recordId !== undefined
                        ? ` ${entry.recordId}`
                        : "",
                    actor: entry.actorId,
                    time: formatDateTime(locale, entry.at),
                  })}
                </span>
                {entry.localOnly === true && (
                  <span className="ms-2 rounded bg-amber-900 px-2 py-0.5 text-xs text-amber-200">
                    {t("audit.localOnlyBadge")}
                  </span>
                )}
                {entry.localOnly !== true && entry.syncedAt === undefined && (
                  <span className="ms-2 rounded bg-neutral-800 px-2 py-0.5 text-xs text-neutral-300">
                    {t("audit.pendingBadge")}
                  </span>
                )}
                {entry.details !== undefined &&
                  Object.keys(entry.details).length > 0 && (
                    <span className="mt-1 block break-all text-xs text-neutral-500">
                      <Ltr>{JSON.stringify(entry.details)}</Ltr>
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
              className="rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {t("audit.newer")}
            </button>
            <span className="text-neutral-400">
              {t("audit.range", {
                range:
                  page.total === 0
                    ? "0"
                    : `${offset + 1}–${offset + page.entries.length}`,
                total: page.total,
              })}
            </span>
            <button
              type="button"
              disabled={offset + page.entries.length >= page.total}
              onClick={() => void loadAuditLog(offset + 20)}
              className="rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {t("audit.older")}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
