/**
 * i18n core — SURVEM-PS-11 (D-123..D-128, D-132).
 *
 * Hand-rolled typed dictionaries, zero dependencies, no locale URL
 * routing (D-124). Arabic is the first-open default (D-123); the
 * choice persists in localStorage only (D-132) — it is a display
 * preference, never synced, never written to a record or the audit
 * log. Digits are Western everywhere (D-127); dates follow the UI
 * language explicitly with Latin numbering (D-128).
 */

import { ar } from "./ar";
import { en, type MessageKey, type Messages } from "./en";

export type { MessageKey, Messages };

export type Locale = "ar" | "en";

export const LOCALES: readonly Locale[] = ["ar", "en"];

/** First-open default (D-123). */
export const DEFAULT_LOCALE: Locale = "ar";

/** The one declared localStorage key for the language choice (D-132). */
export const LOCALE_STORAGE_KEY = "survem.locale";

export const DICTIONARIES: Record<Locale, Messages> = { ar, en };

export function isLocale(value: unknown): value is Locale {
  return value === "ar" || value === "en";
}

export function dirForLocale(locale: Locale): "rtl" | "ltr" {
  return locale === "ar" ? "rtl" : "ltr";
}

/**
 * Read the persisted choice, falling back to the Arabic default.
 * Safe on the server and when storage is unavailable (private mode,
 * disabled storage): any failure means "no stored choice", never a
 * crash before first paint.
 */
export function readStoredLocale(): Locale {
  try {
    if (typeof window === "undefined") {
      return DEFAULT_LOCALE;
    }
    const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    return isLocale(stored) ? stored : DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

export function storeLocale(locale: Locale): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    }
  } catch {
    // Storage unavailable: the choice still applies for this session.
  }
}

export type TranslateParams = Record<string, string | number>;

/**
 * Bidi isolation (PS-11 P-07 M3/M4). Interpolated values inside an
 * Arabic sentence — negative numbers, °/″-suffixed angles,
 * coordinate pairs, ranges, file names, and raw user content (run
 * names, notes, actors) — must not be reordered by, or reorder, the
 * surrounding RTL text, and a name carrying bidi controls
 * (U+202E & friends) must not spoof the UI around it. In Arabic,
 * every param whose value contains a Latin letter, a digit, or a
 * bidi control is wrapped in FSI…PDI (U+2068/U+2069): the isolate
 * takes its direction from its first strong character, so
 * engineering values stay LTR and Arabic user content stays RTL,
 * each sealed from the sentence. Pure-Arabic params (already
 * translated labels) need no seal and stay bare. English output is
 * never wrapped, so pinned-English rendering is byte-identical.
 */
export const FSI = "\u2068";
export const PDI = "\u2069";
/** LRI…PDI: forced-LTR isolate for engineering values/file names. */
export const LRI = "\u2066";

const NEEDS_ISOLATION = /[A-Za-z0-9\u202A-\u202E\u2066-\u2069]/;

/** Wrap one value in FSI…PDI (user content / mixed direction). */
export function isolateUser(value: string): string {
  return value.length === 0 || value.startsWith(FSI)
    ? value
    : `${FSI}${value}${PDI}`;
}

/** Wrap one value in LRI…PDI (engineering value / file name). */
export function isolateValue(value: string): string {
  return value.length === 0 || value.startsWith(LRI)
    ? value
    : `${LRI}${value}${PDI}`;
}

function isolateParam(locale: Locale, value: string): string {
  if (locale !== "ar" || value.trim().length === 0) {
    return value;
  }
  if (value.startsWith(FSI) || value.startsWith(LRI)) {
    return value;
  }
  return NEEDS_ISOLATION.test(value) ? isolateUser(value) : value;
}

/**
 * Look up `key` in `locale` and fill `{param}` placeholders.
 * A placeholder with no supplied param is left visible (`{count}`)
 * rather than silently blanked — a missing param is a bug that
 * should be seen. The parity test keeps placeholder sets identical
 * across dictionaries. Arabic params are bidi-isolated (above).
 */
export function translate(
  locale: Locale,
  key: MessageKey,
  params?: TranslateParams,
): string {
  const template = DICTIONARIES[locale][key];
  if (params === undefined) {
    return template;
  }
  return template.replace(
    /\{(\w+)\}([°″′]?)/g,
    (match, name: string, suffix: string) => {
      const value = params[name];
      if (value === undefined) {
        return match;
      }
      const text = String(value);
      // A °/″ suffix belongs to the engineering value: absorb it
      // into the isolate so the unit reads LTR (45.0000°) inside
      // the Arabic sentence instead of flipping to its left (M3).
      if (locale === "ar" && suffix.length > 0 && NEEDS_ISOLATION.test(text)) {
        return isolateUser(`${text}${suffix}`);
      }
      return isolateParam(locale, text) + suffix;
    },
  );
}

/**
 * Remove internal decision codes (D-xxx) from a user-facing
 * string at display time. Dictionary values no longer carry
 * them; this covers verbatim fallbacks (unmatched data-layer
 * messages, stored report warnings) without touching the
 * stored text or the data layer's refusal semantics. Only
 * decision-code contexts are removed (parentheticals and
 * dash-trailing codes); a bare user code like a point named
 * "D-123" is preserved. Codes stay in code comments and
 * docs, where they belong.
 */
export function stripDecisionCodes(text: string): string {
  if (!/D-\d/.test(text)) return text;
  const code = String.raw`D-\d+[a-z]?`;
  return text
    .replace(
      new RegExp(String.raw`\s*\(\s*${code}(?:\s*[/,،–—-]\s*${code})*\s*\)`, "g"),
      "",
    )
    // "(D-272 cap)" — code plus one qualifier word.
    .replace(new RegExp(String.raw`\s*\(\s*${code}\s+\w+\s*\)`, "g"), "")
    // "(D-286 freeze; …)" — code leading a longer parenthetical.
    .replace(new RegExp(String.raw`\(\s*${code}\s+`, "g"), "(")
    .replace(new RegExp(String.raw`[,،]\s*${code}(?=\s*\))`, "g"), "")
    .replace(new RegExp(String.raw`\(\s*${code}[,،]\s*`, "g"), "(")
    .replace(
      new RegExp(String.raw`\s*[—–]\s*${code}(?=[\s).,;:،؛]|$)`, "g"),
      "",
    )
    .replace(/  +/g, " ")
    .replace(/ ([.,:;،؛)])(?=[\s).,;:،؛]|$)/g, "$1")
    .replace(/\( /g, "(")
    .replace(/([,،])\)/g, ")")
    .trim();
}

export type TranslateFn = (
  key: MessageKey,
  params?: TranslateParams,
) => string;

export function translatorFor(locale: Locale): TranslateFn {
  return (key, params) => translate(locale, key, params);
}

/**
 * Date in the UI language with Western digits (D-127/D-128):
 * `ar-EG` with `numberingSystem: "latn"`, never the browser's
 * language and never Eastern Arabic numerals.
 */
export function formatDate(locale: Locale, epochMs: number): string {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en", {
    numberingSystem: "latn",
  }).format(new Date(epochMs));
}

/** Date + time, same rules as formatDate. */
export function formatDateTime(locale: Locale, epochMs: number): string {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en", {
    numberingSystem: "latn",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(epochMs));
}

/**
 * Inline pre-paint script for app/layout.tsx (AC-09, P-07 M5).
 * The server renders the Arabic default, and LocaleProvider's
 * first client render matches it exactly (no hydration mismatch).
 * For a stored-English user this script — which runs before the
 * body below it is parsed or painted — flips lang/dir/title and
 * hides the document until the provider has switched to English
 * post-mount and reveals it, so neither Arabic text nor RTL layout
 * ever flashes. Stored-Arabic (and first-open) users are untouched:
 * instant Arabic, no hiding. The 3s fallback reveal guarantees the
 * page can never stay hidden if hydration itself fails.
 */
export const LOCALE_INIT_SCRIPT = `(function(){try{var l=window.localStorage.getItem(${JSON.stringify(
  LOCALE_STORAGE_KEY,
)});if(l==="en"){var d=document.documentElement;d.lang="en";d.dir="ltr";d.dataset.localePending="en";d.style.visibility="hidden";document.title=${JSON.stringify(
  en["app.title"],
)};var m=document.querySelector('meta[name="description"]');if(m){m.content=${JSON.stringify(
  en["app.description"],
)};}setTimeout(function(){if(d.dataset.localePending){delete d.dataset.localePending;d.style.visibility="";}},3000);}}catch(e){}})();`;

/** Reveal the document after a stored-locale switch (M5). */
export function revealLocaleDocument(): void {
  if (typeof document === "undefined") {
    return;
  }
  const root = document.documentElement;
  if (root.dataset.localePending !== undefined) {
    delete root.dataset.localePending;
    root.style.visibility = "";
  }
}
