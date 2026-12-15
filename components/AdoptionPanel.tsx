/**
 * Adoption + cloud-project panel — SURVEM-PS-10 P-06 (§5.3,
 * D-112/D-118). Lives on the Projects page, because local-user
 * projects are not in the signed-in user's project list until
 * adopted, and cloud projects are not local until pulled.
 *
 * Adoption is per project with an explicit button — no silent
 * absorption; keeping a project local is an equally explicit,
 * recorded decision. Declared unavailable states (unconfigured
 * / signed-out) render as reasons, not dead buttons.
 */

"use client";

import { useEffect } from "react";
import { PROJECT_STATUS_KEYS, ROLE_KEYS } from "../lib/i18n/enum-keys";
import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import { useSurvemStore } from "../lib/store";
import { Bidi } from "./Iso";

export default function AdoptionPanel() {
  const { t } = useT();
  const actingUserId = useSurvemStore((s) => s.actingUserId);
  const availability = useSurvemStore((s) => s.syncAvailability);
  const adoptable = useSurvemStore((s) => s.adoptableProjects);
  const cloudProjects = useSurvemStore((s) => s.cloudProjects);
  const busy = useSurvemStore((s) => s.syncBusy);
  const error = useSurvemStore((s) => s.adoptionError);
  const loadAdoption = useSurvemStore((s) => s.loadAdoption);
  const adopt = useSurvemStore((s) => s.adoptSyncProject);
  const decline = useSurvemStore((s) => s.declineSyncAdoption);
  const pullCloud = useSurvemStore((s) => s.pullSyncCloudProject);
  const projects = useSurvemStore((s) => s.projects);
  const localProjectIds = projects.map((project) => project.id);

  useEffect(() => {
    void loadAdoption();
  }, [loadAdoption, actingUserId]);

  if (availability !== "ready") {
    return (
      <section
        aria-label={t("sync.adoptionLabel")}
        className="mt-6 rounded-xl border border-neutral-800 bg-neutral-900 p-5 shadow-sm"
      >
        <h2 className="text-lg font-semibold">{t("sync.title")}</h2>
        <p role="status" className="mt-2 text-sm text-amber-300">
          {availability === "unconfigured"
            ? t("adopt.unconfigured")
            : t("adopt.signedOut")}
        </p>
      </section>
    );
  }

  const pullable = cloudProjects.filter(
    (entry) => !localProjectIds.includes(entry.project.id),
  );
  if (adoptable.length === 0 && pullable.length === 0 && error === null) {
    return null;
  }

  return (
    <section
      aria-label={t("sync.adoptionLabel")}
      className="mt-6 rounded-xl border border-neutral-800 bg-neutral-900 p-5 shadow-sm"
    >
      <h2 className="text-lg font-semibold">{t("sync.title")}</h2>
      {error !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {localizeMessage(t, error)}
        </p>
      )}
      {adoptable.length > 0 && (
        <>
          <h3 className="mt-3 font-semibold">
            {t("adopt.awaiting")}
          </h3>
          <p className="mt-1 text-sm text-neutral-400">
            {t("adopt.note")}
          </p>
          <ul className="mt-3 space-y-2">
            {adoptable.map((entry) => (
              <li
                key={entry.projectId}
                className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-4 text-sm"
              >
                <span className="font-medium"><Bidi>{entry.name}</Bidi></span>{" "}
                <span className="text-neutral-400">
                  {t("adopt.entryMeta", {
                    status: t(
                      entry.status === "archived"
                        ? PROJECT_STATUS_KEYS.archived
                        : PROJECT_STATUS_KEYS.active,
                    ),
                    datasets: entry.datasetCount,
                    records: entry.recordCount,
                    declined: entry.declined
                      ? t("adopt.declinedSuffix")
                      : "",
                    started: entry.started
                      ? t("adopt.startedSuffix")
                      : "",
                  })}
                </span>
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void adopt(entry.projectId)}
                    className="rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1 text-white disabled:opacity-50"
                  >
                    {t("adopt.adopt", { name: entry.name })}
                  </button>
                  {!entry.declined && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void decline(entry.projectId)}
                      className="rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {t("adopt.keepLocal")}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {pullable.length > 0 && (
        <>
          <h3 className="mt-4 font-semibold">{t("adopt.cloudProjects")}</h3>
          <ul className="mt-3 space-y-2">
            {pullable.map((entry) => (
              <li
                key={entry.project.id}
                className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-4 text-sm"
              >
                <span className="font-medium"><Bidi>{entry.project.name}</Bidi></span>{" "}
                <span className="text-neutral-400">
                  {t("adopt.cloudMeta", {
                    status: t(PROJECT_STATUS_KEYS[entry.project.status]),
                    role: t(ROLE_KEYS[entry.role]),
                  })}
                </span>
                <div className="mt-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void pullCloud(entry.project.id)}
                    className="rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {t("adopt.pullToDevice", { name: entry.project.name })}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
