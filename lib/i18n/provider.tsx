/**
 * LocaleProvider + useT — SURVEM-PS-11 (D-123, D-126, D-132).
 *
 * Wraps the tree in app/layout.tsx. Switching is instant, in place,
 * with no reload and no state loss (FR-01): it only swaps the
 * dictionary, flips `<html lang/dir>`, updates the document
 * title/description (FR-02), and persists the choice to
 * localStorage (D-132).
 *
 * Hydration (P-07 M5): the server renders the Arabic default, so
 * the first client render is Arabic too — byte-matching the server
 * HTML, no hydration mismatch. A stored English choice is applied
 * in a mount effect immediately after hydration; the layout's
 * pre-paint script has hidden the document for exactly that case
 * (and already flipped lang/dir/title), and the provider reveals
 * it once English is rendering, so no Arabic/RTL flash is ever
 * painted (AC-09). Stored-Arabic and first-open users never hide:
 * instant Arabic.
 *
 * Bare renders without a provider (component tests render surfaces
 * directly) get the English reference dictionary with a no-op
 * switcher: that is the pinned-English test environment of D-135.
 * The real app always mounts the provider in the root layout, so a
 * bare render never reaches a user.
 */

"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  DEFAULT_LOCALE,
  dirForLocale,
  readStoredLocale,
  revealLocaleDocument,
  storeLocale,
  translate,
  translatorFor,
  type Locale,
  type TranslateFn,
} from "./index";

export interface LocaleContextValue {
  locale: Locale;
  dir: "rtl" | "ltr";
  t: TranslateFn;
  setLocale: (locale: Locale) => void;
}

const LocaleContext = createContext<LocaleContextValue>({
  locale: "en",
  dir: "ltr",
  t: translatorFor("en"),
  setLocale: () => undefined,
});

export function LocaleProvider({
  children,
  initialLocale,
}: {
  children: ReactNode;
  /** Test seam: pin the starting locale instead of storage/default. */
  initialLocale?: Locale;
}) {
  // First render matches the server (Arabic default) unless a test
  // pins the locale; the stored choice lands post-mount (M5).
  const [locale, setLocaleState] = useState<Locale>(
    () => initialLocale ?? DEFAULT_LOCALE,
  );
  const mounted = useRef(initialLocale !== undefined);

  const setLocale = useCallback((next: Locale) => {
    storeLocale(next);
    setLocaleState(next);
  }, []);

  // Post-hydration: adopt the stored choice, then reveal. Runs
  // before the lang/dir effect below on mount; that effect still
  // sees the Arabic first render, but the document is hidden in
  // the stored-English case, and the re-render fixes attributes
  // before reveal.
  useEffect(() => {
    if (initialLocale !== undefined) {
      revealLocaleDocument();
      return;
    }
    const stored = readStoredLocale();
    mounted.current = true;
    if (stored !== locale) {
      setLocaleState(stored);
    } else {
      revealLocaleDocument();
    }
    // Mount only: `locale` here is the first-render default.
  }, [initialLocale]);

  // <html lang/dir> and metadata follow the locale (FR-02). The
  // inline script in the layout covers pre-paint; this effect covers
  // the post-mount stored-locale switch and every switch after.
  useEffect(() => {
    const root = document.documentElement;
    root.lang = locale;
    root.dir = dirForLocale(locale);
    document.title = translate(locale, "app.title");
    const description = document.querySelector<HTMLMetaElement>(
      'meta[name="description"]',
    );
    if (description !== null) {
      description.content = translate(locale, "app.description");
    }
    if (mounted.current) {
      revealLocaleDocument();
    }
  }, [locale]);

  const value = useMemo<LocaleContextValue>(
    () => ({
      locale,
      dir: dirForLocale(locale),
      t: translatorFor(locale),
      setLocale,
    }),
    [locale, setLocale],
  );

  return (
    <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>
  );
}

/** Translation hook: `{ t, locale, dir, setLocale }`. */
export function useT(): LocaleContextValue {
  return useContext(LocaleContext);
}

export { DEFAULT_LOCALE };
