/**
 * Route error boundary — localized, RTL-aware.
 *
 * Rendered inside the root layout, so LocaleProvider is
 * mounted and `useT` gives the current language; <html dir>
 * already follows it. The raw error message is never shown
 * (it can carry internal detail); retry re-renders the route.
 */
"use client";

import Link from "next/link";
import { useT } from "../lib/i18n/provider";

export default function ErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const { t } = useT();
  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
      <h1 className="text-3xl font-bold tracking-tight text-neutral-50">
        {t("common.errorTitle")}
      </h1>
      <p role="alert" className="mt-2 text-neutral-300">
        {t("common.errorBody")}
      </p>
      <section className="mt-8 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => reset()}
          className="btn-primary inline-block"
        >
          {t("common.errorRetry")}
        </button>
        <Link href="/" className="btn-secondary inline-block">
          {t("common.goDashboard")}
        </Link>
      </section>
    </main>
  );
}
