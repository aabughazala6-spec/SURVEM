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
import ThemeToggle from "./ThemeToggle";

export default function AppHeader() {
  const { t } = useT();
  return (
    <header className="report-no-print sticky top-0 z-40 border-b border-neutral-800 bg-neutral-950/85 backdrop-blur">
      <nav className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
        <Link
          href="/"
          className="flex items-center gap-2 font-bold tracking-tight text-neutral-50"
        >
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-[3px] bg-sky-500"
          />
          {t("app.title")}
        </Link>
        <Link
          href="/"
          className="rounded-md px-1 py-0.5 text-sm font-medium text-neutral-300 hover:text-sky-300"
        >
          {t("header.dashboard")}
        </Link>
        <Link
          href="/projects"
          className="rounded-md px-1 py-0.5 text-sm font-medium text-neutral-300 hover:text-sky-300"
        >
          {t("header.projects")}
        </Link>
        <Link
          href="/field"
          className="rounded-md px-1 py-0.5 text-sm font-medium text-neutral-300 hover:text-sky-300"
        >
          {t("field.title")}
        </Link>
        <span className="text-xs text-neutral-500" dir="ltr">
          {APP_VERSION}
        </span>
        <span className="ms-auto flex flex-wrap items-center gap-4">
          <ThemeToggle />
          <LocaleSwitcher />
          <AuthForm />
        </span>
      </nav>
    </header>
  );
}
