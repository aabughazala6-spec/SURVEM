/**
 * Field screen — SURVEM-PS-18 D-248/D-231/D-249: phone-first
 * /field route. My assigned tasks, checklist, start/ready,
 * capture (FieldCaptureForm), online state, pending count,
 * auto-sync toggle, storage quota/persistence, version.
 * In-app notice only — no push notifications (D-249).
 */
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { APP_VERSION } from "../lib/app-version";
import { db } from "../lib/db";
import { listDatasets } from "../lib/datasets";
import {
  autoSyncPreference,
  runAutoSync,
  setAutoSyncPreference,
  type AutoSyncPreviewSummary,
} from "../lib/field-autosync";
import { localizeMessage } from "../lib/i18n/errors";
import { TASK_STATUS_KEYS } from "../lib/i18n/enum-keys";
import { useT } from "../lib/i18n/provider";
import { listProjects } from "../lib/projects";
import { useSurvemStore } from "../lib/store";
import { listTasks, transitionTask } from "../lib/task-records";
import type { TaskView } from "../lib/task-types";
import type { Dataset, Project, ProjectRole } from "../lib/types";
import FieldCaptureForm from "./FieldCaptureForm";
import { Bidi } from "./Iso";

const inputClass =
  "min-h-12 w-full rounded border border-neutral-700 bg-neutral-900 px-3 py-2 text-base";
const buttonClass =
  "min-h-12 rounded bg-sky-700 px-4 font-semibold text-white disabled:opacity-50";
const ghostClass =
  "min-h-12 rounded border border-neutral-600 px-4 disabled:opacity-50";

export default function FieldPanel() {
  const { t } = useT();
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState("");
  const [role, setRole] = useState<ProjectRole | null>(null);
  const [tasks, setTasks] = useState<TaskView[]>([]);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [pending, setPending] = useState(0);
  const [online, setOnline] = useState(true);
  const [autoSync, setAutoSync] = useState(false);
  const [quota, setQuota] = useState<{ usage: string; quota: string } | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const seenTaskIds = useRef<Set<string> | null>(null);
  const seenReturnedIds = useRef<Set<string>>(new Set());
  const [held, setHeld] = useState(0);
  const [previewSummary, setPreviewSummary] =
    useState<AutoSyncPreviewSummary | null>(null);

  const reload = useCallback(async () => {
    const projectRows = await listProjects(db, actingUserId);
    setProjects(projectRows);
    if (projectId === "" && projectRows.length > 0) {
      setProjectId(projectRows[0].id);
    }
    if (projectId === "") return;
    const [taskResult, datasetResult, member, outboxRows] =
      await Promise.all([
        listTasks(projectId, db, actingUserId),
        listDatasets(projectId, { includeArchived: true }, db, actingUserId),
        db.memberships
          .where("[projectId+userId]")
          .equals([projectId, actingUserId])
          .first(),
        db.syncOutbox.where("projectId").equals(projectId).toArray(),
      ]);
    if (taskResult.ok) {
      const mine = taskResult.value.filter(
        (view) =>
          member?.role !== "field" ||
          view.assigneeId === actingUserId ||
          view.assigneeId === null,
      );
      // In-app notice for newly arrived/returned tasks (D-249).
      const ids = new Set(mine.map((view) => view.task.id));
      if (seenTaskIds.current !== null) {
        const fresh = mine.filter(
          (view) => !seenTaskIds.current?.has(view.task.id),
        );
        // Returned notice fires once per returned event.
        const returned = mine.filter((view) =>
          view.events.some(
            (event) =>
              event.kind === "returned" &&
              !seenReturnedIds.current.has(event.id),
          ),
        );
        for (const view of mine) {
          for (const event of view.events) {
            if (event.kind === "returned") {
              seenReturnedIds.current.add(event.id);
            }
          }
        }
        const titles = [
          ...fresh.map((view) => view.task.title),
          ...returned.map(
            (view) => `${t("field.returnedNotice")}: ${view.task.title}`,
          ),
        ];
        if (titles.length > 0) setNotice(titles.join(" · "));
      } else {
        for (const view of mine) {
          for (const event of view.events) {
            if (event.kind === "returned") {
              seenReturnedIds.current.add(event.id);
            }
          }
        }
      }
      seenTaskIds.current = ids;
      setTasks(mine);
    } else {
      setError(taskResult.errors.join("; "));
    }
    if (datasetResult.ok) setDatasets(datasetResult.value);
    setRole(member?.role ?? null);
    // Pending excludes permanent holds (named refusals that
    // will not move without office action); held shown apart.
    const permanent = outboxRows.filter(
      (row) =>
        row.lastError !== undefined &&
        /field push refused|not field work|Admin\/Engineer only/.test(
          row.lastError,
        ),
    ).length;
    setHeld(permanent);
    setPending(outboxRows.length - permanent);
  }, [projectId, actingUserId, t]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    setOnline(navigator.onLine);
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    if (navigator.storage?.estimate !== undefined) {
      void navigator.storage
        .estimate()
        .then((estimate) => {
          if (estimate.quota !== undefined) {
            const usedMb = ((estimate.usage ?? 0) / 1048576).toFixed(1);
            const quotaMb = (estimate.quota / 1048576).toFixed(0);
            setQuota({ usage: `${usedMb} MB`, quota: `${quotaMb} MB` });
          }
        })
        .catch(() => undefined);
    }
    if (navigator.storage?.persisted !== undefined) {
      void navigator.storage
        .persisted()
        .then(setPersisted)
        .catch(() => undefined);
    }
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    setAutoSync(autoSyncPreference(role, actingUserId, projectId));
  }, [role, actingUserId, projectId]);

  const syncNow = useCallback(async () => {
    if (projectId === "") return;
    setSyncing(true);
    setError(null);
    const result = await runAutoSync(projectId, actingUserId);
    setSyncing(false);
    if (result.previewSummary !== undefined) {
      setPreviewSummary(result.previewSummary);
    }
    if (!result.ok) setError(result.errors.join("; "));
    await reload();
  }, [projectId, actingUserId, reload]);

  // Auto-sync on open + reconnect (D-231); manual stays.
  useEffect(() => {
    if (!autoSync || !online || projectId === "") return;
    void syncNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSync, online, projectId, actingUserId, syncNow]);

  async function transition(
    view: TaskView,
    kind: "started" | "ready" | "checklist",
    checkedItemIds?: string[],
  ) {
    const result = await transitionTask(
      projectId,
      view.task.id,
      {
        kind,
        ...(checkedItemIds !== undefined ? { checkedItemIds } : {}),
      },
      db,
      actingUserId,
    );
    if (!result.ok) setError(result.errors.join("; "));
    await reload();
  }

  return (
    <main className="mx-auto max-w-2xl px-4 py-6">
      <h1 className="text-2xl font-bold tracking-tight text-neutral-50">{t("field.title")}</h1>
      <p className="mt-1 text-sm text-neutral-400">
        {online ? t("field.online") : t("field.offline")} ·{" "}
        {t("field.pendingCount", { count: pending })} ·{" "}
        {t("field.version", { version: APP_VERSION })}
      </p>
      {quota !== null && (
        <p className="text-sm text-neutral-400">
          {t("field.storageQuota", quota)}
          {persisted !== null &&
            ` · ${persisted ? t("field.storagePersisted") : t("field.storageNotPersisted")}`}
        </p>
      )}
      {notice !== null && (
        <p role="status" className="mt-2 rounded bg-sky-950 p-3 text-sm">
          <Bidi>{notice}</Bidi>
        </p>
      )}
      {error !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {localizeMessage(t, error)}
        </p>
      )}

      <label className="mt-4 grid gap-1 text-sm">
        {t("field.chooseProject")}
        <select
          className={inputClass}
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
        >
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </select>
      </label>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={buttonClass}
          disabled={syncing || projectId === ""}
          onClick={() => void syncNow()}
        >
          {syncing ? t("field.syncing") : t("field.syncNow")}
        </button>
        <label className="flex min-h-12 items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="h-6 w-6"
            checked={autoSync}
            onChange={(e) => {
              setAutoSync(e.target.checked);
              setAutoSyncPreference(
                e.target.checked, actingUserId, projectId,
              );
            }}
          />
          {t("field.autoSync")}
        </label>
      </div>
      <p className="text-xs text-neutral-400">{t("field.autoSyncNote")}</p>
      {previewSummary !== null && (
        <p className="text-xs text-neutral-400">
          {t("field.previewSummary")}:{" "}
          {t("field.previewSummaryValue", {
            pending: previewSummary.pending,
            conflicts: previewSummary.conflicts,
            cloud: previewSummary.cloudExists
              ? t("field.cloudExists")
              : t("field.cloudAbsent"),
          })}
        </p>
      )}
      {held > 0 && (
        <p className="text-xs text-amber-300">
          {t("field.heldCount", { count: held })}
        </p>
      )}

      <h2 className="mt-6 text-lg font-bold">{t("field.myTasks")}</h2>
      {tasks.length === 0 && (
        <p className="mt-2 text-sm text-neutral-400">
          {role === "field" ? t("field.noAssignedTasks") : t("field.noTasks")}
        </p>
      )}
      <div className="mt-3 grid gap-4">
        {tasks.map((view) => (
          <article
            key={view.task.id}
            className="rounded border border-neutral-800 p-4"
          >
            <div className="flex flex-wrap items-center gap-3">
              <strong className="text-lg">
                <Bidi>{view.task.title}</Bidi>
              </strong>
              <span className="rounded bg-neutral-800 px-2 py-1 text-xs">
                {t(TASK_STATUS_KEYS[view.status])}
              </span>
            </div>
            {view.task.description !== undefined && (
              <p className="mt-1 text-sm text-neutral-300">
                <Bidi>{view.task.description}</Bidi>
              </p>
            )}
            {view.assigneeId === null && (
              <p className="mt-1 text-sm text-amber-300">
                {t("field.teamQueue")}
              </p>
            )}
            {view.task.checklist.length > 0 && (
              <fieldset className="mt-3 grid gap-2">
                <legend className="text-sm font-semibold">
                  {t("field.checklist")}
                </legend>
                {view.task.checklist.map((item) => (
                  <label
                    key={item.id}
                    className="flex min-h-12 items-center gap-3 text-base"
                  >
                    <input
                      type="checkbox"
                      className="h-6 w-6"
                      disabled={
                        view.status === "done" ||
                        view.status === "cancelled" ||
                        (role === "field" &&
                          view.assigneeId !== actingUserId)
                      }
                      checked={view.checkedItemIds.includes(item.id)}
                      onChange={(e) => {
                        const next = e.target.checked
                          ? [...view.checkedItemIds, item.id]
                          : view.checkedItemIds.filter(
                              (id) => id !== item.id,
                            );
                        void transition(view, "checklist", next);
                      }}
                    />
                    <Bidi>{item.label}</Bidi>
                  </label>
                ))}
              </fieldset>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                className={ghostClass}
                disabled={
                  (view.status !== "assigned" &&
                    view.status !== "returned") ||
                  (role === "field" &&
                    view.assigneeId !== actingUserId)
                }
                onClick={() => void transition(view, "started")}
              >
                {t("field.start")}
              </button>
              <button
                type="button"
                className={buttonClass}
                disabled={
                  view.status !== "started" ||
                  (role === "field" &&
                    view.assigneeId !== actingUserId)
                }
                onClick={() => void transition(view, "ready")}
              >
                {t("field.ready")}
              </button>
            </div>
            <FieldCaptureForm
              projectId={projectId}
              view={view}
              datasets={datasets}
              actingUserId={actingUserId}
              onChanged={() => void reload()}
            />
          </article>
        ))}
      </div>
    </main>
  );
}
