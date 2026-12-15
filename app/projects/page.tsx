/**
 * Project list — SURVEM-PS-01 P-05 (FR-01, FR-02).
 *
 * Lists the projects from the P-04 store and offers the create-project
 * form. Creating a project navigates to its overview (§3.2 journey).
 *
 * FR-02 note: the list currently shows every project. User-scoped
 * filtering (only the current user's projects, §6.3) lands in P-06
 * with the membership model — this page shows what the data layer
 * returns, it does not pretend a filter exists.
 */

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import AdoptionPanel from "../../components/AdoptionPanel";
import BackupPanel from "../../components/BackupPanel";
import DemoProjectPanel from "../../components/DemoProjectPanel";
import CreateProjectForm from "../../components/CreateProjectForm";
import { Bidi } from "../../components/Iso";
import { formatDate } from "../../lib/i18n";
import { localizeMessage } from "../../lib/i18n/errors";
import { PROJECT_STATUS_KEYS } from "../../lib/i18n/enum-keys";
import { useT } from "../../lib/i18n/provider";
import { isDemoProject } from "../../lib/demo-project";
import { useSurvemStore } from "../../lib/store";

export default function ProjectsPage() {
  const { t, locale } = useT();
  const projects = useSurvemStore((s) => s.projects);
  const loading = useSurvemStore((s) => s.loading);
  const error = useSurvemStore((s) => s.error);
  const loadProjects = useSurvemStore((s) => s.loadProjects);
  const router = useRouter();

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  // /projects#new (dashboard "New project"): bring the create
  // form into view and focus its first field, on arrival and
  // on a later hash change to #new.
  useEffect(() => {
    const openNew = () => {
      if (window.location.hash !== "#new") return;
      document
        .getElementById("new")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
      document.getElementById("create-project-name")?.focus();
    };
    openNew();
    window.addEventListener("hashchange", openNew);
    return () => window.removeEventListener("hashchange", openNew);
  }, []);

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
      <h1 className="text-2xl font-bold tracking-tight text-neutral-50">{t("projects.title")}</h1>

      <AdoptionPanel />

      <div className="mt-6">
        <CreateProjectForm
          onCreated={(projectId) => router.push(`/projects/${projectId}`)}
        />
      </div>

      {!loading && projects.length === 0 && <DemoProjectPanel />}

      <BackupPanel />

      {error !== null && (
        <p role="alert" className="mt-6 text-sm text-red-400">
          {localizeMessage(t, error)}
        </p>
      )}

      {loading && projects.length === 0 ? (
        <p className="mt-6 text-neutral-400">{t("projects.loading")}</p>
      ) : projects.length === 0 ? (
        <p className="mt-6 text-neutral-400">{t("projects.empty")}</p>
      ) : (
        <ul className="mt-6 space-y-3">
          {projects.map((project) => (
            <li
              key={project.id}
              className="rounded-xl border border-neutral-800 bg-neutral-900 p-5 shadow-sm"
            >
              <Link
                href={`/projects/${project.id}`}
                className="text-lg font-medium text-sky-400 underline"
              >
                <Bidi>{project.name}</Bidi>
              </Link>
              <p className="mt-1 text-sm text-neutral-400">
                {t("projects.meta", {
                  status: t(PROJECT_STATUS_KEYS[project.status]),
                  date: formatDate(locale, project.createdAt),
                })}
              </p>
              {project.description !== undefined && (
                <p className="mt-1 text-sm text-neutral-300">
                  <Bidi>{project.description}</Bidi>
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
