/**
 * Create-project form — SURVEM-PS-01 P-05 (FR-01).
 *
 * Name is required (checked here in the UI first, then again by the
 * P-02 validator at the data layer); description is optional. On
 * success the store's project list is reloaded and the caller is told
 * the new project's id (the Projects page navigates to its overview).
 * Failures are shown inline, never swallowed.
 */

"use client";

import { useState, type FormEvent } from "react";
import { useT } from "../lib/i18n/provider";
import {
  keyMessage, rawMessage, renderStoredMessage, type StoredMessage,
} from "../lib/i18n/stored-message";
import { createProject } from "../lib/projects";
import { useSurvemStore } from "../lib/store";

export default function CreateProjectForm({
  onCreated,
}: {
  onCreated?: (projectId: string) => void;
}) {
  const { t } = useT();
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<StoredMessage | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (name.trim().length === 0) {
      setError(keyMessage("projects.nameRequired"));
      return;
    }
    setError(null);
    setSaving(true);
    const result = await createProject(
      {
        name: name.trim(),
        description:
          description.trim().length > 0 ? description.trim() : undefined,
        // The creator is the acting user: the session user's id when
        // signed in, the local-user placeholder while signed out.
        createdBy: actingUserId,
      },
      undefined,
      actingUserId,
    );
    if (!result.ok) {
      setError(rawMessage(result.errors.join("; ")));
      setSaving(false);
      return;
    }
    await useSurvemStore.getState().loadProjects();
    setName("");
    setDescription("");
    setSaving(false);
    onCreated?.(result.value.id);
  }

  return (
    <form
      id="new"
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
      className="rounded-xl border border-neutral-800 bg-neutral-900 p-5 shadow-sm"
    >
      <h2 className="text-lg font-semibold">{t("projects.new")}</h2>
      <div className="mt-3">
        <label
          htmlFor="create-project-name"
          className="mb-1 block text-sm font-medium"
        >
          {t("projects.name")}
        </label>
        <input
          id="create-project-name"
          type="text"
          value={name}
          onChange={(event) => setName(event.target.value)}
          className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
        />
      </div>
      <div className="mt-3">
        <label
          htmlFor="create-project-description"
          className="mb-1 block text-sm font-medium"
        >
          {t("common.descriptionOptional")}
        </label>
        <input
          id="create-project-description"
          type="text"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          className="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500/50"
        />
      </div>
      {error !== null && (
        <p role="alert" className="mt-3 text-sm text-red-400">
          {renderStoredMessage(t, error)}
        </p>
      )}
      <button
        type="submit"
        disabled={saving}
        className="mt-4 rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-4 py-2 text-sm font-medium disabled:opacity-50"
      >
        {saving ? t("common.creating") : t("projects.create")}
      </button>
    </form>
  );
}
