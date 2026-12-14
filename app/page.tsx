"use client";

import Link from "next/link";
import { useT } from "../lib/i18n/provider";

// Home placeholder. The MVP entry point is /projects (SURVEM-PS-01 §3.2).
// Client component since PS-11 so its text follows the locale.
export default function HomePage() {
  const { t } = useT();
  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <h1 className="text-3xl font-bold">{t("app.title")}</h1>
      <p className="mt-4 text-neutral-300">{t("home.tagline")}</p>
      <p className="mt-6">
        <Link href="/projects" className="text-sky-400 underline">
          {t("home.goProjects")}
        </Link>
      </p>
    </main>
  );
}
