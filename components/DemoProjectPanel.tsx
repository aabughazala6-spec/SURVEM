/**
 * Onboarding demo panel — batch6. Shown in empty states
 * (dashboard / projects with no projects yet): one button
 * seeds the labelled sample project locally and opens it.
 */

"use client";

import { useState } from "react";
import { createDemoProject } from "../lib/demo-project";
import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import { useSurvemStore } from "../lib/store";

export default function DemoProjectPanel() {
  const { t } = useT();
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onCreate() {
    setWorking(true);
    setError(null);
    const result = await createDemoProject(
      {
        projectName: t("demo.projectName"),
        projectDescription: t("demo.projectDescription"),
        datasetName: t("demo.datasetName"),
        pointDescription: t("demo.pointDescription"),
        sourceReference: t("demo.sourceReference"),
      },
      undefined,
      actingUserId,
    );
    setWorking(false);
    if (!result.ok) {
      setError(result.errors.join("; "));
      return;
    }
    window.location.assign(`/projects/${result.value.id}`);
  }

  return (
    <section className="panel mt-8 p-6 shadow-card">
      <h2 className="text-lg font-semibold text-neutral-50">
        {t("demo.title")}{" "}
        <span className="badge ms-2">{t("demo.badge")}</span>
      </h2>
      <p className="mt-2 text-neutral-300">{t("demo.body")}</p>
      <button
        type="button"
        disabled={working}
        onClick={() => void onCreate()}
        className="btn-primary mt-4"
      >
        {working ? t("demo.creating") : t("demo.create")}
      </button>
      {error !== null && (
        <p role="alert" className="mt-3 text-sm text-red-400">
          {localizeMessage(t, error)}
        </p>
      )}
    </section>
  );
}
