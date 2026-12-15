"use client";

/**
 * Dashboard — root page. Counts, recent projects, quick actions and
 * cloud-sync summary from the local replica (Dexie) + auth state.
 * Loading and failure are shown as themselves — never an eternal
 * placeholder — and no sync state is claimed before the session
 * and the local outbox have actually been read.
 */

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../components/AuthProvider";
import DemoProjectPanel from "../components/DemoProjectPanel";
import InviteBanner from "../components/InviteBanner";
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
  const { user, configured, loading: authLoading } = useAuth();
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [pending, setPending] = useState(0);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">(
    "loading",
  );

  const load = useCallback(async () => {
    setLoadState("loading");
    try {
      const [projects, datasets, points, pendingCount] = await Promise.all([
        db.projects.toArray(),
        db.datasets.toArray(),
        db.points.toArray(),
        db.syncOutbox.count(),
      ]);
      setSummary(deriveDashboard(projects, datasets, points));
      setPending(pendingCount);
      setLoadState("ready");
    } catch {
      setSummary(null);
      setLoadState("error");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, user]);

  const syncKind = deriveSyncSummary(
    configured,
    user !== null,
    pending,
    !authLoading && loadState === "ready",
  );
  const syncText =
    syncKind === "checking"
      ? t("dashboard.syncChecking")
      : syncKind === "not-configured"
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
  const archivedTotal =
    summary === null
      ? 0
      : summary.archivedProjectCount +
        summary.archivedDatasetCount +
        summary.archivedPointCount;

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
      <h1 className="text-3xl font-bold tracking-tight text-neutral-50">
        {t("dashboard.greeting")}
      </h1>
      <p className="mt-2 text-neutral-300">{t("home.tagline")}</p>

      <InviteBanner />

      {loadState === "error" ? (
        <section className="panel mt-8 p-6 shadow-card">
          <p role="alert" className="text-red-300">
            {t("dashboard.loadError")}
          </p>
          <button
            type="button"
            onClick={() => void load()}
            className="btn-secondary mt-4 inline-block"
          >
            {t("dashboard.retry")}
          </button>
        </section>
      ) : (
        <>
          <section className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-3">
            {cards.map((card) => (
              <div key={card.label} className="panel p-6 shadow-card">
                <p className="text-sm text-neutral-400">{card.label}</p>
                <p
                  className="mt-2 text-3xl font-bold text-neutral-50"
                  dir="ltr"
                >
                  {loadState === "loading" ? "…" : card.value}
                </p>
              </div>
            ))}
          </section>
          {loadState === "loading" && (
            <p role="status" className="mt-3 text-sm text-neutral-400">
              {t("dashboard.loading")}
            </p>
          )}
          {summary !== null && archivedTotal > 0 && (
            <p className="mt-3 text-sm text-neutral-500">
              {t("dashboard.archivedCounts", {
                projects: summary.archivedProjectCount,
                datasets: summary.archivedDatasetCount,
                points: summary.archivedPointCount,
              })}
            </p>
          )}
        </>
      )}

      {loadState === "ready" && summary?.projectCount === 0 && (
        <DemoProjectPanel />
      )}

      <section className="mt-8 flex flex-wrap gap-3">
        <Link href="/projects#new" className="btn-primary inline-block">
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
        {loadState === "loading" ? (
          <p role="status" className="mt-3 text-neutral-400">
            {t("dashboard.loading")}
          </p>
        ) : loadState === "error" || summary === null ? (
          <p className="mt-3 text-neutral-400">{t("dashboard.loadError")}</p>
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
