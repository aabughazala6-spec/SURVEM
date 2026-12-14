/**
 * Language switcher — SURVEM-PS-11 (FR-01, FR-12).
 *
 * Two buttons, each language named in itself (العربية / English) so
 * the way back is always readable. Instant switch, no reload, no
 * state loss; keyboard reachable like every other control.
 */

"use client";

import { useT } from "../lib/i18n/provider";
import type { Locale } from "../lib/i18n";

const OPTIONS: readonly { locale: Locale; label: string }[] = [
  { locale: "ar", label: "العربية" },
  { locale: "en", label: "English" },
];

export default function LocaleSwitcher() {
  const { locale, setLocale, t } = useT();
  return (
    <span
      role="group"
      aria-label={t("header.language")}
      className="flex items-center gap-1 text-sm"
    >
      {OPTIONS.map((option) => (
        <button
          key={option.locale}
          type="button"
          lang={option.locale}
          aria-pressed={locale === option.locale}
          onClick={() => setLocale(option.locale)}
          className={
            locale === option.locale
              ? "rounded border border-sky-600 bg-sky-950 px-2.5 py-1.5 font-medium text-sky-300"
              : "rounded border border-neutral-700 px-2.5 py-1.5 text-neutral-300"
          }
        >
          {option.label}
        </button>
      ))}
    </span>
  );
}
