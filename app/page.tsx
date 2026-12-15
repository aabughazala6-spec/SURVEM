"use client";

/**
 * Dashboard — root page. Counts, recent projects, quick actions and
 * cloud-sync summary from the local replica (Dexie) + auth state.
 */

import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuth } from "../components/AuthProvider";
import { Bidi } from "../components/Iso";
import {
  deriveDashboard,
  deriveSyncSummary,
  type DashboardSummary,
} from "../lib/dashboard";
import { db } from "../lib/db";
import { formatDate } from "../lib/i18n";
import { useT } from "../lib/i18n/provider";

export default function DashboardPage() {
  const { t, locale } = useT();
  const { user, configured } = useAuth();
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [pending, setPending] = useState(0);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const [projects, datasets, pointCount, pendingCount] =
        await Promise.all([
          db.projects.toArray(),
          db.datasets.toArray(),
          db.points.count(),
          db.syncOutbox.count(),
        ]);
      if (!alive) return;
      setSummary(deriveDashboard(projects, datasets, pointCount));
      setPending(pendingCount);
    })();
    return () => {
      alive = false;
    };
  }, [user]);

  const syncKind = deriveSyncSummary(configured, user !== null, pending);
  const syncText =
    syncKind === "not-configured"
      ? t("dashboard.syncNotConfigured")
      : syncKind === "signed-out"
        ? t("dashboard.syncSignedOut")
        : syncKind === "pending"
          ? t("dashboard.syncPending", { count: pending })
          : t("dashboard.syncUpToDate");

  const cards = [
    { label: t("dashboard.projects"), value: summary?.projectCount },
    { label: t("dashboard.datasets"), value: summary?.datasetCount },
    { label: t("dashboard.points"), value: summary?.pointCount },
  ];

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
      <h1 className="text-3xl font-bold tracking-tight text-neutral-50">
        {t("dashboard.greeting")}
      </h1>
      <p className="mt-2 text-neutral-300">{t("home.tagline")}</p>

      <section className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-3">
        {cards.map((card) => (
          <div key={card.label} className="panel p-6 shadow-card">
            <p className="text-sm text-neutral-400">{card.label}</p>
            <p className="mt-2 text-3xl font-bold text-neutral-50" dir="ltr">
              {card.value ?? "—"}
            </p>
          </div>
        ))}
      </section>
      {summary !== null && summary.archivedProjectCount > 0 && (
        <p className="mt-3 text-sm text-neutral-500">
          {t("dashboard.archived", { count: summary.archivedProjectCount })}
        </p>
      )}

      <section className="mt-8 flex flex-wrap gap-3">
        <Link href="/projects" className="btn-primary inline-block">
          {t("dashboard.newProject")}
        </Link>
        <Link href="/field" className="btn-secondary inline-block">
          {t("dashboard.openField")}
        </Link>
        <Link href="/projects" className="btn-secondary inline-block">
          {t("home.goProjects")}
        </Link>
      </section>

      <section className="panel mt-8 p-6 shadow-card">
        <h2 className="text-lg font-semibold text-neutral-50">
          {t("dashboard.sync")}
        </h2>
        <p className="mt-2 text-neutral-300">{syncText}</p>
      </section>

      <section className="panel mt-8 p-6 shadow-card">
        <h2 className="text-lg font-semibold text-neutral-50">
          {t("dashboard.recent")}
        </h2>
        {summary === null ? (
          <p className="mt-3 text-neutral-400">—</p>
        ) : summary.recentProjects.length === 0 ? (
          <p className="mt-3 text-neutral-400">{t("dashboard.noProjects")}</p>
        ) : (
          <ul className="mt-3 divide-y divide-neutral-800">
            {summary.recentProjects.map((project) => (
              <li key={project.id} className="py-3">
                <Link
                  href={`/projects/${project.id}`}
                  className="font-medium text-sky-300 hover:text-sky-200"
                >
                  <Bidi>{project.name}</Bidi>
                </Link>
                <span className="ms-3 text-sm text-neutral-500">
                  {formatDate(locale, project.updatedAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
