"use client";

import Link from "next/link";
import { useT } from "../lib/i18n/provider";

// Home placeholder. The MVP entry point is /projects (SURVEM-PS-01 §3.2).
// Client component since PS-11 so its text follows the locale.
export default function HomePage() {
  const { t } = useT();
  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
      <section className="panel mt-6 p-8 shadow-card sm:p-12">
        <h1 className="text-3xl font-bold tracking-tight text-neutral-50 sm:text-4xl">
          {t("app.title")}
        </h1>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-neutral-300">
          {t("home.tagline")}
        </p>
        <p className="mt-8">
          <Link href="/projects" className="btn-primary inline-block">
            {t("home.goProjects")}
          </Link>
        </p>
      </section>
    </main>
  );
}
