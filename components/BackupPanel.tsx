/**
 * Project backup panel — batch6.
 *
 * Export mode (project overview): download the full project
 * as one JSON backup file; the SHA-256 is shown after.
 * Import mode (projects page): pick a backup file and restore
 * it as a NEW project with new IDs (lib/project-backup.ts
 * declares the semantics); nothing existing is overwritten.
 */

"use client";

import { useRef, useState, type ChangeEvent } from "react";
import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import {
  exportProjectBackup,
  importProjectBackup,
} from "../lib/project-backup";
import { useSurvemStore } from "../lib/store";

function download(fileName: string, text: string): void {
  const url = URL.createObjectURL(
    new Blob([text], { type: "application/json;charset=utf-8" }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  // Deferred revoke (immediate can cancel the download).
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function BackupPanel({
  projectId,
}: {
  /** Export this project; omit for import-only mode. */
  projectId?: string;
}) {
  const { t } = useT();
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const loadProjects = useSurvemStore((s) => s.loadProjects);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [working, setWorking] = useState<"export" | "import" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onExport() {
    if (projectId === undefined) return;
    setWorking("export");
    setError(null);
    setNotice(null);
    const result = await exportProjectBackup(
      projectId,
      undefined,
      actingUserId,
    );
    setWorking(null);
    if (!result.ok) {
      setError(result.errors.join("; "));
      return;
    }
    download(result.value.fileName, result.value.text);
    setNotice(
      t("backup.exported", { hash: result.value.contentHash.slice(0, 16) }),
    );
  }

  async function onImportFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) return;
    setWorking("import");
    setError(null);
    setNotice(null);
    const text = await file.text();
    const result = await importProjectBackup(text, undefined, actingUserId);
    setWorking(null);
    if (!result.ok) {
      setError(result.errors.join("; "));
      return;
    }
    setNotice(t("backup.imported", { name: result.value.projectName }));
    await loadProjects();
    window.location.assign(`/projects/${result.value.projectId}`);
  }

  return (
    <section className="panel mt-6 p-5 shadow-sm">
      <h2 className="text-lg font-semibold">{t("backup.title")}</h2>
      <p className="mt-2 text-sm text-neutral-300">{t("backup.body")}</p>
      <p className="mt-1 text-sm text-neutral-400">{t("backup.note")}</p>
      <div className="mt-4 flex flex-wrap gap-3">
        {projectId !== undefined && (
          <button
            type="button"
            disabled={working !== null}
            onClick={() => void onExport()}
            className="btn-primary"
          >
            {working === "export" ? t("backup.exporting") : t("backup.export")}
          </button>
        )}
        <button
          type="button"
          disabled={working !== null}
          onClick={() => fileRef.current?.click()}
          className="btn-secondary"
        >
          {working === "import" ? t("backup.importing") : t("backup.import")}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          aria-label={t("backup.import")}
          className="hidden"
          onChange={(event) => void onImportFile(event)}
        />
      </div>
      {notice !== null && (
        <p role="status" className="mt-3 text-sm text-emerald-300">
          {notice}
        </p>
      )}
      {error !== null && (
        <p role="alert" className="mt-3 text-sm text-red-400">
          {localizeMessage(t, error)}
        </p>
      )}
    </section>
  );
}
