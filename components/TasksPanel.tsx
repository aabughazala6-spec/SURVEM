/**
 * Office tasks panel — SURVEM-PS-18 D-233/D-234. Create,
 * assign, return, done, cancel; history is the immutable
 * event log. Field members see their tasks read-only here
 * (their work surface is /field).
 */
"use client";

import { useCallback, useEffect, useState } from "react";
import { db } from "../lib/db";
import { listDatasets } from "../lib/datasets";
import { localizeMessage } from "../lib/i18n/errors";
import {
  DATASET_TYPE_SHORT_KEYS,
  ROLE_KEYS,
  TASK_STATUS_KEYS,
} from "../lib/i18n/enum-keys";
import { useT } from "../lib/i18n/provider";
import { useSurvemStore } from "../lib/store";
import {
  createTask,
  listTasks,
  transitionTask,
} from "../lib/task-records";
import type {
  TaskDatasetLink,
  TaskLinkRole,
  TaskView,
} from "../lib/task-types";
import type { Dataset, ProjectMembership } from "../lib/types";
import { Bidi, Ltr } from "./Iso";

const inputClass =
  "min-h-11 w-full rounded border border-neutral-700 bg-neutral-900 px-3 py-2";
const buttonClass =
  "min-h-11 rounded bg-sky-700 px-4 font-semibold text-white disabled:opacity-50";
const ghostClass =
  "min-h-11 rounded border border-neutral-600 px-3 disabled:opacity-50";

export default function TasksPanel({ projectId }: { projectId: string }) {
  const { t } = useT();
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const [tasks, setTasks] = useState<TaskView[]>([]);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [members, setMembers] = useState<ProjectMembership[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [checklist, setChecklist] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [links, setLinks] = useState<Record<string, TaskLinkRole | "">>({});
  const [comment, setComment] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [projectArchived, setProjectArchived] = useState(false);
  const myRole = members.find((m) => m.userId === actingUserId)?.role;
  const office = myRole === "admin" || myRole === "engineer";

  const reload = useCallback(async () => {
    const [taskResult, datasetResult, memberRows, project] =
      await Promise.all([
        listTasks(projectId, db, actingUserId),
        listDatasets(projectId, { includeArchived: true }, db, actingUserId),
        db.memberships.where("projectId").equals(projectId).toArray(),
        db.projects.get(projectId),
      ]);
    setProjectArchived(project?.status === "archived");
    if (taskResult.ok) setTasks(taskResult.value);
    else setError(taskResult.errors.join("; "));
    if (datasetResult.ok) setDatasets(datasetResult.value);
    setMembers(memberRows);
  }, [projectId, actingUserId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function run(action: () => Promise<{ ok: boolean; errors?: string[] }>) {
    setBusy(true);
    setError(null);
    const result = await action();
    setBusy(false);
    if (!result.ok) {
      setError((result.errors ?? []).join("; "));
      return false;
    }
    await reload();
    return true;
  }

  async function onCreate() {
    const linkedDatasets: TaskDatasetLink[] = Object.entries(links)
      .filter((entry): entry is [string, TaskLinkRole] => entry[1] !== "")
      .map(([datasetId, role]) => ({ datasetId, role }));
    const ok = await run(() =>
      createTask(
        projectId,
        {
          title,
          ...(description.trim() !== "" ? { description } : {}),
          assigneeId: assigneeId === "" ? null : assigneeId,
          linkedDatasets,
          checklistLabels: checklist
            .split("\n")
            .map((line) => line.trim())
            .filter((line) => line !== ""),
          ...(dueAt !== "" ? { dueAt: new Date(dueAt).getTime() } : {}),
        },
        db,
        actingUserId,
      ),
    );
    if (ok) {
      setTitle("");
      setDescription("");
      setChecklist("");
      setDueAt("");
      setLinks({});
    }
  }

  return (
    <section className="mt-8 rounded border border-neutral-800 p-4">
      <h2 className="text-lg font-bold">{t("task.title")}</h2>
      <p className="mt-1 text-sm text-neutral-400">{t("task.fieldNote")}</p>
      {error !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {localizeMessage(t, error)}
        </p>
      )}

      {(!office || projectArchived) && (
        <p className="mt-2 text-sm text-amber-300">
          {projectArchived ? t("task.archivedMark") : t("task.fieldNote")}
        </p>
      )}
      <div className="mt-4 grid gap-3" hidden={!office || projectArchived}>
        <label className="grid gap-1 text-sm">
          {t("task.newTitle")}
          <input
            className={inputClass}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label className="grid gap-1 text-sm">
          {t("task.description")}
          <textarea
            className={inputClass}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <label className="grid gap-1 text-sm">
          {t("task.assignee")}
          <select
            className={inputClass}
            value={assigneeId}
            onChange={(e) => setAssigneeId(e.target.value)}
          >
            <option value="">{t("task.unassigned")}</option>
            {members.map((member) => (
              <option key={member.id} value={member.userId}>
                {member.userId} ({t(ROLE_KEYS[member.role])})
              </option>
            ))}
          </select>
        </label>
        <fieldset className="grid gap-2 text-sm">
          <legend>{t("task.linkedDatasets")}</legend>
          {datasets
            .filter((dataset) => dataset.status !== "archived")
            .map((dataset) => (
            <label key={dataset.id} className="flex items-center gap-3">
              <span className="min-w-40">
                <Bidi>{dataset.name}</Bidi>{" "}
                <span className="text-neutral-500">
                  {t(DATASET_TYPE_SHORT_KEYS[dataset.type])}
                </span>
              </span>
              <select
                className="min-h-11 rounded border border-neutral-700 bg-neutral-900 px-2"
                value={links[dataset.id] ?? ""}
                onChange={(e) =>
                  setLinks({
                    ...links,
                    [dataset.id]: e.target.value as TaskLinkRole | "",
                  })
                }
              >
                <option value="">—</option>
                <option value="design" disabled={dataset.type !== "design"}>
                  {t("task.linkRole.design")}
                </option>
                <option
                  value="as-built"
                  disabled={
                    dataset.type !== "field" &&
                    dataset.type !== "as-built"
                  }
                >
                  {t("task.linkRole.as-built")}
                </option>
                <option value="other">{t("task.linkRole.other")}</option>
              </select>
            </label>
          ))}
        </fieldset>
        <label className="grid gap-1 text-sm">
          {t("task.checklistLabels")}
          <textarea
            className={inputClass}
            value={checklist}
            onChange={(e) => setChecklist(e.target.value)}
          />
        </label>
        <label className="grid gap-1 text-sm">
          {t("task.dueAt")}
          <input
            type="date"
            className={inputClass}
            value={dueAt}
            onChange={(e) => setDueAt(e.target.value)}
          />
        </label>
        <button
          type="button"
          className={buttonClass}
          disabled={busy || title.trim() === ""}
          onClick={() => void onCreate()}
        >
          {t("task.create")}
        </button>
      </div>

      <div className="mt-6 grid gap-3">
        {tasks.length === 0 && (
          <p className="text-sm text-neutral-400">{t("task.empty")}</p>
        )}
        {tasks.map((view) => {
          const terminal =
            view.status === "done" || view.status === "cancelled";
          const controlsDisabled = busy || !office || terminal || projectArchived;
          return (
          <article
            key={view.task.id}
            className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-4"
          >
            <div className="flex flex-wrap items-center gap-3">
              <strong>
                <Bidi>{view.task.title}</Bidi>
              </strong>
              <span className="rounded bg-neutral-800 px-2 py-1 text-xs">
                {t(TASK_STATUS_KEYS[view.status])}
              </span>
              <span className="text-sm text-neutral-400">
                {t("task.assignee")}:{" "}
                {view.assigneeId === null ? (
                  t("task.unassigned")
                ) : (
                  <Ltr>{view.assigneeId}</Ltr>
                )}
              </span>
              <span className="text-sm text-neutral-400">
                {t("field.checklist")}:{" "}
                <Ltr>
                  {view.checkedItemIds.length}/{view.task.checklist.length}
                </Ltr>
              </span>
            </div>
            {view.task.description !== undefined && (
              <p className="mt-1 text-sm text-neutral-300">
                <Bidi>{view.task.description}</Bidi>
              </p>
            )}
            <input
              disabled={controlsDisabled}
              className={`${inputClass} mt-3`}
              placeholder={t("task.comment")}
              value={comment[view.task.id] ?? ""}
              onChange={(e) =>
                setComment({ ...comment, [view.task.id]: e.target.value })
              }
            />
            <div className="mt-2 flex flex-wrap gap-2">
              <select
                className="min-h-11 rounded border border-neutral-700 bg-neutral-900 px-2"
                defaultValue=""
                disabled={controlsDisabled}
                onChange={(e) => {
                  const value = e.target.value;
                  if (value === "") return;
                  void run(() =>
                    transitionTask(
                      projectId,
                      view.task.id,
                      {
                        kind: "assigned",
                        assigneeId: value === "__unassign__" ? null : value,
                      },
                      db,
                      actingUserId,
                    ),
                  );
                }}
              >
                <option value="">{t("task.assign")}</option>
                <option value="__unassign__">{t("task.unassign")}</option>
                {members.map((member) => (
                  <option key={member.id} value={member.userId}>
                    {member.userId} ({t(ROLE_KEYS[member.role])})
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={ghostClass}
                disabled={
                  controlsDisabled ||
                  (view.status !== "ready" && view.status !== "started")
                }
                onClick={() =>
                  void run(() =>
                    transitionTask(
                      projectId,
                      view.task.id,
                      {
                        kind: "returned",
                        comment: comment[view.task.id] ?? "",
                      },
                      db,
                      actingUserId,
                    ),
                  )
                }
              >
                {t("task.return")}
              </button>
              <button
                type="button"
                className={buttonClass}
                disabled={controlsDisabled || view.status !== "ready"}
                onClick={() =>
                  void run(() =>
                    transitionTask(
                      projectId,
                      view.task.id,
                      { kind: "done" },
                      db,
                      actingUserId,
                    ),
                  )
                }
              >
                {t("task.done")}
              </button>
              <button
                type="button"
                className={ghostClass}
                disabled={controlsDisabled}
                onClick={() =>
                  void run(() =>
                    transitionTask(
                      projectId,
                      view.task.id,
                      {
                        kind: "cancelled",
                        comment: comment[view.task.id] ?? "",
                      },
                      db,
                      actingUserId,
                    ),
                  )
                }
              >
                {t("task.cancel")}
              </button>
            </div>
            <details className="mt-2 text-sm text-neutral-400">
              <summary>{t("task.history")}</summary>
              <ul className="mt-1 grid gap-1">
                {view.events.map((event) => (
                  <li key={event.id}>
                    <Ltr>
                      {new Date(event.createdAt).toISOString()}
                    </Ltr>{" "}
                    {event.kind === "checklist"
                      ? t("task.event.checklist")
                      : t(TASK_STATUS_KEYS[event.kind])}{" "}
                    — <Ltr>{event.createdBy}</Ltr>
                    {event.comment !== undefined && (
                      <>
                        {": "}
                        <Bidi>{event.comment}</Bidi>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          </article>
          );
        })}
      </div>
    </section>
  );
}
