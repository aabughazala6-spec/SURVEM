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
import { pendingLabel } from "../lib/sync-state";
import { useSurvemStore } from "../lib/store";

function formatStamp(stamp: number | undefined): string {
  return stamp === undefined
    ? "never"
    : new Date(stamp).toLocaleString();
}

export default function SyncPanel() {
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
        reason: "unresolved conflict from the last sync",
        localVersion: entry.conflict?.localVersion ?? null,
        cloudVersion: entry.conflict?.cloudVersion ?? null,
        lastSyncedVersion: entry.conflict?.lastSyncedVersion ?? null,
      })) ??
    [];

  return (
    <section
      aria-label="Cloud sync"
      className="mt-6 rounded border border-neutral-800 bg-neutral-900 p-4"
    >
      <h2 className="text-lg font-semibold">Cloud sync</h2>
      {availability === "unconfigured" && (
        <p role="status" className="mt-2 text-sm text-amber-300">
          Sync unavailable: Supabase is not configured in this
          environment. Local work continues and pending changes
          accumulate below (D-118).
        </p>
      )}
      {availability === "signed-out" && (
        <p role="status" className="mt-2 text-sm text-amber-300">
          Sync unavailable: sign in to sync. Local work continues
          and pending changes accumulate below (D-118).
        </p>
      )}
      {status?.needsAdoption === true && (
        <p role="status" className="mt-2 text-sm text-amber-300">
          This project was created locally before sign-in. Adopt
          it explicitly from the Projects page before syncing
          (D-112).
        </p>
      )}
      <p className="mt-2 text-sm text-neutral-300">
        {pendingLabel(status?.pending)} — role: {role ?? "unknown"}
      </p>
      <p className="mt-1 text-sm text-neutral-400">
        Last push: {formatStamp(status?.state?.lastPushAt)} — last
        pull: {formatStamp(status?.state?.lastPullAt)}
      </p>
      {role === "field" && (
        <p className="mt-1 text-sm text-neutral-400">
          Field members pull only; pushing is admin/engineer
          (D-121).
        </p>
      )}
      {error !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {error}
        </p>
      )}
      {progress !== null && (
        <p role="status" className="mt-2 text-sm text-neutral-300">
          {progress.label}
          {progress.total > 0
            ? ` — ${progress.done}/${progress.total}`
            : ""}
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy || availability !== "ready"}
          onClick={() => void previewSync()}
          className="rounded border border-neutral-700 px-3 py-1 text-sm disabled:opacity-50"
        >
          Preview sync plan
        </button>
        <button
          type="button"
          disabled={busy || availability !== "ready" || !canPush || preview === null}
          onClick={() => setConfirmSync("sync")}
          className="rounded bg-sky-600 px-3 py-1 text-sm text-white disabled:opacity-50"
        >
          Sync now (pull then push)
        </button>
        <button
          type="button"
          disabled={busy || availability !== "ready" || preview === null}
          onClick={() => setConfirmSync("pull-only")}
          className="rounded border border-neutral-700 px-3 py-1 text-sm disabled:opacity-50"
        >
          Pull only
        </button>
        {busy && (
          <button
            type="button"
            onClick={cancelSync}
            className="rounded border border-red-700 px-3 py-1 text-sm text-red-300"
          >
            Cancel sync
          </button>
        )}
      </div>

      {confirmSync !== null && preview !== null && (
        <div className="mt-4 rounded border border-sky-800 p-3 text-sm text-neutral-200">
          <p>
            Confirm {confirmSync === "sync" ? "sync (pull then push)" : "pull only"}:
            cloud changes overwrite local copies of pulled datasets
            {confirmSync === "sync"
              ? ", and local pending changes overwrite the cloud for pushed datasets"
              : ""}
            . Conflicted datasets are held, never overwritten.{" "}
            {pendingLabel(preview.pending)}.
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
              className="rounded bg-sky-600 px-3 py-1 text-white disabled:opacity-50"
            >
              Confirm {confirmSync === "sync" ? "sync" : "pull"}
            </button>
            <button
              type="button"
              onClick={() => setConfirmSync(null)}
              className="rounded border border-neutral-700 px-3 py-1"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {preview !== null && (
        <div className="mt-4 text-sm text-neutral-300">
          <h3 className="font-semibold">Sync plan</h3>
          <p className="mt-1">
            Cloud project: {preview.cloudExists ? "exists" : "not created yet"}
            {preview.cloudProjectArchived ? " (archived)" : ""} —{" "}
            {pendingLabel(preview.pending)}
          </p>
          <ul className="mt-2 space-y-1">
            {preview.plan.assessments.map((assessment) => (
              <li key={assessment.datasetId}>
                Dataset {assessment.datasetId}: {assessment.decision} —{" "}
                {assessment.reason}
              </li>
            ))}
          </ul>
          {preview.firstSyncScanRecords > 0 && (
            <p className="mt-1 text-amber-300">
              First-sync scan will create intents for{" "}
              {preview.firstSyncScanRecords} record(s) without
              confirmed sync state.
            </p>
          )}
          <p className="mt-1">
            Project metadata: {preview.project.decision} —{" "}
            {preview.project.reason}
          </p>
          {preview.plan.heldBack.length > 0 && (
            <p className="mt-1 text-amber-300">
              {preview.plan.heldBack.length} record(s) held back by
              conflict (FR-05).
            </p>
          )}
        </div>
      )}

      {conflicts.length > 0 && (
        <div className="mt-4 text-sm">
          <h3 className="font-semibold text-amber-300">
            Conflicts — human resolution required
          </h3>
          <ul className="mt-2 space-y-2">
            {conflicts.map((conflict) => (
              <li
                key={conflict.datasetId}
                className="rounded border border-amber-800 p-3"
              >
                <p>
                  Dataset {conflict.datasetId}: local v
                  {conflict.localVersion ?? "?"} vs cloud v
                  {conflict.cloudVersion ?? "?"} (last synced v
                  {conflict.lastSyncedVersion ?? "never"}) —{" "}
                  {conflict.reason}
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
                    className="rounded border border-neutral-700 px-3 py-1 disabled:opacity-50"
                  >
                    Pull over local (save conflict copy first)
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
                      Force-push local over cloud (admin, audited)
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
            {confirmResolution.kind === "force"
              ? `Confirm force-push: the LOCAL copy of dataset ${confirmResolution.datasetId} will OVERWRITE the cloud copy (admin, audited with both versions).`
              : `Confirm pull over local: the CLOUD copy of dataset ${confirmResolution.datasetId} will OVERWRITE the local copy, after saving a full local conflict copy of every record kind.`}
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
              Confirm{" "}
              {confirmResolution.kind === "force"
                ? "force-push overwrite"
                : "pull overwrite"}
            </button>
            <button
              type="button"
              onClick={() => setConfirmResolution(null)}
              className="rounded border border-neutral-700 px-3 py-1"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {report !== null && (
        <div className="mt-4 text-sm text-neutral-300">
          <h3 className="font-semibold">
            Last sync: {report.status} ({report.mode})
          </h3>
          <p className="mt-1">
            Pushed{" "}
            {Object.values(report.pushed).reduce((a, b) => a + b, 0)}{" "}
            record(s), pulled{" "}
            {Object.values(report.pulled).reduce((a, b) => a + b, 0)}{" "}
            record(s), pending after: {report.pendingAfter}.
          </p>
          {report.projectConflict !== undefined && (
            <p role="alert" className="mt-1 text-amber-300">
              Project conflict: {report.projectConflict}
            </p>
          )}
          {report.membershipConflicts.map((message) => (
            <p key={message} className="mt-1 text-amber-300">
              {message}
            </p>
          ))}
          {report.errors.map((message) => (
            <p key={message} role="alert" className="mt-1 text-red-400">
              {message}
            </p>
          ))}
          {report.held.length > 0 && (
            <ul className="mt-2 space-y-1 text-amber-300">
              {report.held.map((held) => (
                <li key={`${held.entity}:${held.recordId}`}>
                  Held {held.entity} {held.recordId}: {held.reason}
                </li>
              ))}
            </ul>
          )}
          {report.notes.map((note) => (
            <p key={note} className="mt-1 text-neutral-400">
              {note}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
