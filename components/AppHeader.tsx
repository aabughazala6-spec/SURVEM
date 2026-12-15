/**
 * App header — SURVEM-PS-11 P-02/P-03.
 *
 * Extracted from app/layout.tsx so the header can read the locale
 * (the layout is a server component). Brand, Projects link, the
 * language switcher and the Auth form; logical Tailwind properties
 * only, so the bar mirrors correctly in RTL (D-126).
 */

"use client";

import Link from "next/link";
import { APP_VERSION } from "../lib/app-version";
import { useT } from "../lib/i18n/provider";
import AuthForm from "./AuthForm";
import LocaleSwitcher from "./LocaleSwitcher";

export default function AppHeader() {
  const { t } = useT();
  return (
    <header className="report-no-print border-b border-neutral-800">
      <nav className="mx-auto flex max-w-3xl flex-wrap items-center gap-6 px-6 py-3">
        <Link href="/" className="font-bold">
          {t("app.title")}
        </Link>
        <Link href="/projects" className="text-sm text-sky-400">
          {t("header.projects")}
        </Link>
        <Link href="/field" className="text-sm text-sky-400">
          {t("field.title")}
        </Link>
        <span className="text-xs text-neutral-500" dir="ltr">
          {APP_VERSION}
        </span>
        <span className="ms-auto flex flex-wrap items-center gap-4">
          <LocaleSwitcher />
          <AuthForm />
        </span>
      </nav>
    </header>
  );
}
