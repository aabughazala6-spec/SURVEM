/**
 * Sync panel — SURVEM-PS-10 P-06 (§6.4, FR-01/FR-09).
 *
 * Project-level explicit sync: declared availability
 * (unconfigured / signed-out / ready — D-118), pending counters
 * by entity, last push/pull, a previewed plan before execution
 * (D-108), progress with cancellation between batches, and the
 * run report — held records and conflicts named with their
 * reasons, never a bare spinner. Conflicted datasets offer the
 * two human resolutions (§5.4): pull over local (conflict copy
 * saved first) and, for admins, force-push. Field members see
 * pull-only (D-121) with the reason stated.
 *
 * Role gating here is display-only; the data layer enforces
 * §6.5 and cloud RLS is the authoritative gate.
 */

"use client";

import { useEffect, useState } from "react";
import { formatDateTime, type TranslateFn } from "../lib/i18n";
import { ENTITY_KEYS, ROLE_KEYS } from "../lib/i18n/enum-keys";
import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import { pendingLabel } from "../lib/sync-state";
import { useSurvemStore } from "../lib/store";

function formatStamp(
  t: TranslateFn,
  locale: "ar" | "en",
  stamp: number | undefined,
): string {
  return stamp === undefined ? t("sync.never") : formatDateTime(locale, stamp);
}

export default function SyncPanel() {
  const { t, locale } = useT();
  const activeProjectId = useSurvemStore((s) => s.activeProjectId);
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const availability = useSurvemStore((s) => s.syncAvailability);
  const status = useSurvemStore((s) => s.syncStatus);
  const preview = useSurvemStore((s) => s.syncPreview);
  const report = useSurvemStore((s) => s.syncReport);
  const progress = useSurvemStore((s) => s.syncProgress);
  const busy = useSurvemStore((s) => s.syncBusy);
  const error = useSurvemStore((s) => s.syncError);
  const loadSyncStatus = useSurvemStore((s) => s.loadSyncStatus);
  const previewSync = useSurvemStore((s) => s.previewSync);
  const runSync = useSurvemStore((s) => s.runSync);
  const cancelSync = useSurvemStore((s) => s.cancelSync);
  const forcePush = useSurvemStore((s) => s.forcePushSyncDataset);
  const resolvePull = useSurvemStore((s) => s.resolveSyncConflictPull);
  // M7 explicit confirmations: sync requires the previewed
  // plan + a confirm step naming what overwrites what;
  // force/pull-over each name their overwrite direction.
  const [confirmSync, setConfirmSync] = useState<
    "sync" | "pull-only" | null
  >(null);
  const [confirmResolution, setConfirmResolution] = useState<{
    kind: "force" | "pull";
    datasetId: string;
  } | null>(null);

  useEffect(() => {
    void loadSyncStatus();
  }, [loadSyncStatus, activeProjectId, actingUserId]);

  if (activeProjectId === null) return null;
  const role = status?.role;
  const canPush = role === "admin" || role === "engineer";
  const conflicts =
    report?.conflicts ??
    preview?.plan.assessments.filter(
      (assessment) => assessment.decision === "conflict",
    ) ??
    status?.state?.datasets
      .filter((entry) => entry.conflict !== undefined)
      .map((entry) => ({
        datasetId: entry.datasetId,
        decision: "conflict" as const,
        reason: t("sync.unresolvedConflict"),
        localVersion: entry.conflict?.localVersion ?? null,
        cloudVersion: entry.conflict?.cloudVersion ?? null,
        lastSyncedVersion: entry.conflict?.lastSyncedVersion ?? null,
      })) ??
    [];

  return (
    <section
      aria-label={t("sync.title")}
      className="mt-6 rounded-xl border border-neutral-800 bg-neutral-900 p-5 shadow-sm"
    >
      <h2 className="text-lg font-semibold">{t("sync.title")}</h2>
      {availability === "unconfigured" && (
        <p role="status" className="mt-2 text-sm text-amber-300">
          {t("sync.unconfiguredNote")}
        </p>
      )}
      {availability === "signed-out" && (
        <p role="status" className="mt-2 text-sm text-amber-300">
          {t("sync.signedOutNote")}
        </p>
      )}
      {status?.needsAdoption === true && (
        <p role="status" className="mt-2 text-sm text-amber-300">
          {t("sync.needsAdoption")}
        </p>
      )}
      <p className="mt-2 text-sm text-neutral-300">
        {t("sync.pendingRole", {
          pending: localizeMessage(t, pendingLabel(status?.pending)),
          role: role === undefined ? t("sync.roleUnknown") : t(ROLE_KEYS[role]),
        })}
      </p>
      <p className="mt-1 text-sm text-neutral-400">
        {t("sync.lastPushPull", {
          push: formatStamp(t, locale, status?.state?.lastPushAt),
          pull: formatStamp(t, locale, status?.state?.lastPullAt),
        })}
      </p>
      {role === "field" && (
        <p className="mt-1 text-sm text-neutral-400">
          {t("sync.fieldNote")}
        </p>
      )}
      {error !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {localizeMessage(t, error)}
        </p>
      )}
      {progress !== null && (
        <p role="status" className="mt-2 text-sm text-neutral-300">
          {progress.total > 0
            ? t("sync.progress", {
                label: localizeMessage(t, progress.label),
                done: progress.done,
                total: progress.total,
              })
            : localizeMessage(t, progress.label)}
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy || availability !== "ready"}
          onClick={() => void previewSync()}
          className="rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-sm disabled:opacity-50"
        >
          {t("sync.previewPlan")}
        </button>
        <button
          type="button"
          disabled={busy || availability !== "ready" || !canPush || preview === null}
          onClick={() => setConfirmSync("sync")}
          className="rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-sm text-white disabled:opacity-50"
        >
          {t("sync.syncNow")}
        </button>
        <button
          type="button"
          disabled={busy || availability !== "ready" || preview === null}
          onClick={() => setConfirmSync("pull-only")}
          className="rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed text-sm disabled:opacity-50"
        >
          {t("sync.pullOnly")}
        </button>
        {busy && (
          <button
            type="button"
            onClick={cancelSync}
            className="rounded border border-red-700 px-3 py-1 text-sm text-red-300"
          >
            {t("sync.cancelSync")}
          </button>
        )}
      </div>

      {confirmSync !== null && preview !== null && (
        <div className="mt-4 rounded border border-sky-800 p-3 text-sm text-neutral-200">
          <p>
            {t(
              confirmSync === "sync"
                ? "sync.confirmSync"
                : "sync.confirmPull",
              { pending: localizeMessage(t, pendingLabel(preview.pending)) },
            )}
          </p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                const mode = confirmSync;
                setConfirmSync(null);
                void runSync(mode);
              }}
              className="rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-white disabled:opacity-50"
            >
              {confirmSync === "sync" ? t("sync.confirmSyncButton") : t("sync.confirmPullButton")}
            </button>
            <button
              type="button"
              onClick={() => setConfirmSync(null)}
              className="rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed"
            >
              {t("common.cancel")}
            </button>
          </div>
        </div>
      )}

      {preview !== null && (
        <div className="mt-4 text-sm text-neutral-300">
          <h3 className="font-semibold">{t("sync.plan")}</h3>
          <p className="mt-1">
            {t("sync.cloudProject", {
              exists: preview.cloudExists ? t("sync.cloudExists") : t("sync.cloudNotCreated"),
              archived: preview.cloudProjectArchived ? t("sync.cloudArchivedSuffix") : "",
              pending: localizeMessage(t, pendingLabel(preview.pending)),
            })}
          </p>
          <ul className="mt-2 space-y-1">
            {preview.plan.assessments.map((assessment) => (
              <li key={assessment.datasetId}>
                {t("sync.datasetDecision", {
                  id: assessment.datasetId,
                  decision: t(
                    `sync.decision.${assessment.decision}` as
                      | "sync.decision.in-sync"
                      | "sync.decision.push"
                      | "sync.decision.pull"
                      | "sync.decision.conflict"
                      | "sync.decision.cloud-missing"
                      | "sync.decision.local-missing",
                  ),
                  reason: localizeMessage(t, assessment.reason),
                })}
              </li>
            ))}
          </ul>
          {preview.reportsTableMissing && (
            <p className="mt-1 text-amber-300">
              {t("sync.reportsTableMissing")}
            </p>
          )}
          {preview.reviewRecordsTableMissing && (
            <p className="mt-1 text-amber-300">
              {t("sync.reviewRecordsTableMissing")}
            </p>
          )}
          {preview.stakeoutRunsTableMissing && (
            <p className="mt-1 text-amber-300">
              {t("sync.stakeoutRunsTableMissing")}
            </p>
          )}
          {preview.surfacesTableMissing && (
            <p className="mt-1 text-amber-300">
              {t("sync.surfacesTableMissing")}
            </p>
          )}
          {preview.volumesTableMissing && (
            <p className="mt-1 text-amber-300">
              {t("sync.volumesTableMissing")}
            </p>
          )}
          {preview.firstSyncScanRecords > 0 && (
            <p className="mt-1 text-amber-300">
              {t("sync.firstSyncScan", { count: preview.firstSyncScanRecords })}
            </p>
          )}
          <p className="mt-1">
            {t("sync.projectMetadata", {
              decision: t(
                `sync.decision.${preview.project.decision}` as
                  | "sync.decision.in-sync"
                  | "sync.decision.push"
                  | "sync.decision.pull"
                  | "sync.decision.conflict"
                  | "sync.decision.cloud-missing",
              ),
              reason: localizeMessage(t, preview.project.reason),
            })}
          </p>
          {preview.plan.heldBack.length > 0 && (
            <p className="mt-1 text-amber-300">
              {t("sync.heldBack", { count: preview.plan.heldBack.length })}
            </p>
          )}
        </div>
      )}

      {conflicts.length > 0 && (
        <div className="mt-4 text-sm">
          <h3 className="font-semibold text-amber-300">
            {t("sync.conflictsTitle")}
          </h3>
          <ul className="mt-2 space-y-2">
            {conflicts.map((conflict) => (
              <li
                key={conflict.datasetId}
                className="rounded border border-amber-800 p-3"
              >
                <p>
                  {t("sync.conflictLine", {
                    id: conflict.datasetId,
                    local: conflict.localVersion ?? "?",
                    cloud: conflict.cloudVersion ?? "?",
                    last: conflict.lastSyncedVersion ?? t("sync.never"),
                    reason: localizeMessage(t, conflict.reason),
                  })}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy || !canPush}
                    onClick={() =>
                      setConfirmResolution({
                        kind: "pull",
                        datasetId: conflict.datasetId,
                      })
                    }
                    className="rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {t("sync.pullOverLocal")}
                  </button>
                  {role === "admin" && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        setConfirmResolution({
                          kind: "force",
                          datasetId: conflict.datasetId,
                        })
                      }
                      className="rounded border border-red-700 px-3 py-1 text-red-300 disabled:opacity-50"
                    >
                      {t("sync.forcePush")}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {confirmResolution !== null && (
        <div className="mt-4 rounded border border-red-800 p-3 text-sm text-neutral-200">
          <p>
            {t(
              confirmResolution.kind === "force"
                ? "sync.confirmForce"
                : "sync.confirmPullOver",
              { id: confirmResolution.datasetId },
            )}
          </p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                const resolution = confirmResolution;
                setConfirmResolution(null);
                if (resolution.kind === "force") {
                  void forcePush(resolution.datasetId);
                } else {
                  void resolvePull(resolution.datasetId);
                }
              }}
              className="rounded bg-red-700 px-3 py-1 text-white disabled:opacity-50"
            >
              {confirmResolution.kind === "force"
                ? t("sync.confirmForceButton")
                : t("sync.confirmPullButton2")}
            </button>
            <button
              type="button"
              onClick={() => setConfirmResolution(null)}
              className="rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed"
            >
              {t("common.cancel")}
            </button>
          </div>
        </div>
      )}

      {report !== null && (
        <div className="mt-4 text-sm text-neutral-300">
          <h3 className="font-semibold">
            {t("sync.lastSync", {
              status: t(
                `sync.status.${report.status}` as
                  | "sync.status.completed"
                  | "sync.status.partial"
                  | "sync.status.cancelled"
                  | "sync.status.conflict",
              ),
              mode: t(report.mode === "sync" ? "sync.mode.sync" : "sync.mode.pull-only"),
            })}
          </h3>
          <p className="mt-1">
            {t("sync.reportCounts", {
              pushed: Object.values(report.pushed).reduce((a, b) => a + b, 0),
              pulled: Object.values(report.pulled).reduce((a, b) => a + b, 0),
              pending: report.pendingAfter,
            })}
          </p>
          {report.projectConflict !== undefined && (
            <p role="alert" className="mt-1 text-amber-300">
              {t("sync.projectConflict", { message: localizeMessage(t, report.projectConflict) })}
            </p>
          )}
          {report.membershipConflicts.map((message) => (
            <p key={message} className="mt-1 text-amber-300">
              {localizeMessage(t, message)}
            </p>
          ))}
          {report.errors.map((message) => (
            <p key={message} role="alert" className="mt-1 text-red-400">
              {localizeMessage(t, message)}
            </p>
          ))}
          {report.held.length > 0 && (
            <ul className="mt-2 space-y-1 text-amber-300">
              {report.held.map((held) => (
                <li key={`${held.entity}:${held.recordId}`}>
                  {t("sync.heldLine", {
                    entity: t(ENTITY_KEYS[held.entity]),
                    id: held.recordId,
                    reason: localizeMessage(t, held.reason),
                  })}
                </li>
              ))}
            </ul>
          )}
          {report.notes.map((note) => (
            <p key={note} className="mt-1 text-neutral-400">
              {localizeMessage(t, note)}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
