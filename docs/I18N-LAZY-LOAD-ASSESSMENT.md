# i18n second-language lazy-load — assessment

Date: 2026-12-16 (EET). Scope: `lib/i18n/index.ts`, `provider.tsx`,
`ar.ts`, `en.ts` and their usage. Question: can the non-active
dictionary be split into a dynamically imported chunk without
breaking the API?

## Verdict

**No — not without breaking declared behaviour.** No code was
changed. The saving is real but one-time and modest; the cost is
breaking at least four pinned invariants (instant switch FR-01,
no-flash stored-English first paint AC-09, synchronous
report-language rendering D-154, pinned-English tests D-135) plus
the offline guarantee (PS-18). A safe split requires an owner
decision to relax those invariants; the exact plan for that case
is at the end.

## Measured sizes (2026-12-16, this tree)

Source dictionaries (18 files each, 2,749 key/value pairs each;
`enum-keys.ts` is shared key maps, not a dictionary, and is
excluded from the English total):

| Dictionary | Source bytes | Source gzip-9 | Minified key/value payload | Payload gzip-9 |
|---|---|---|---|---|
| Arabic (`ar.ts` + `ar-*.ts`) | 291,981 | 68,625 | 259,168 | 61,736 |
| English (`en.ts` + `en-*.ts`) | 227,091 | 59,017 | 197,022 | 52,859 |

Shared i18n machinery that ships either way: `index.ts` 8,979,
`provider.tsx` 4,201, `enum-keys.ts` 14,805, `errors.ts` 14,617,
`error-patterns.ts` 57,618, `error-exact.ts` 37,240,
`error-labels.ts` 11,793, `report-labels.ts` 4,739,
`display.ts` 4,060, `stored-message.ts` 2,442 (source bytes).

Built output (`.next/static/chunks`, current build): both
dictionaries land in one shared chunk
(`413-*.js`, 483,064 bytes raw / 121,487 gzip; 2,838
message-key-like strings, 77,722 Arabic characters). Total client
JS is 3,180,486 bytes raw / 888,065 gzip across 43 chunks.

So lazy-loading one language saves at most ≈53 KB gzip (English)
or ≈62 KB gzip (Arabic) on **first load only** — roughly 6–7% of
total JS gzip. After first load the service worker serves
`/_next/static/` stale-while-revalidate (`public/sw.js`), so
repeat visits and the installed PWA pay nothing for the second
dictionary today. The remaining benefit would be parse/execute
time of ~2,749 strings on first load.

## Why a split breaks the current contract

1. **The translation API is synchronous everywhere.**
   `translate(locale, key, params)` and `translatorFor(locale)`
   (`lib/i18n/index.ts`) return `string` immediately;
   `DICTIONARIES: Record<Locale, Messages>` is exported as a
   complete record. `useT()` is called in 79 files (89 call
   sites) and `t()` is invoked during render. A dynamically
   imported dictionary is absent until its chunk resolves, so
   `t()` would have to return a fallback (wrong language, raw
   key, or blank) or the API would have to become async — both
   are API/behaviour breaks, not an internal refactor.

2. **Both languages are needed synchronously in one session, by
   design.** Report language is independent of UI language
   (D-154): `ReportPrintView` renders through
   `reportTranslator(model.language)` and `ReportPanel` can
   generate/print an Arabic report from an English UI and vice
   versa, synchronously during render/generation.
   `lib/ai-summarize.ts` likewise calls
   `translatorFor(language)` for either language. "Non-active"
   is therefore not "unused": the second dictionary is a
   first-class synchronous dependency of reports.

3. **First paint depends on both dictionaries being present.**
   The server renders the Arabic default; `app/layout.tsx`
   imports `ar` directly for metadata, and `LOCALE_INIT_SCRIPT`
   embeds the English title/description. For a stored-English
   user the document is hidden pre-paint and `LocaleProvider`
   switches to English synchronously in a mount effect, then
   reveals (AC-09: no Arabic/RTL flash). If English were a lazy
   chunk, reveal would wait on the network; the script's 3 s
   fallback reveal would then show Arabic/RTL on a slow
   connection — exactly the flash AC-09 forbids. Symmetrically,
   Arabic cannot be the lazy one: it is the SSR/first-open
   default (D-123).

4. **Language switching is specified instant.**
   `setLocale` swaps the dictionary in place with no reload and
   no state loss (FR-01). An async chunk fetch makes the first
   switch network-dependent and needs a loading/fallback state
   in `LocaleSwitcher` and every consumer — a UX change, not a
   transparent optimization.

5. **English is a runtime dependency even for Arabic users.**
   `lib/i18n/errors.ts` imports `en` directly and builds its
   error-pattern families at module init from English templates
   (`suffixOf(key)`), because data-layer refusals are English
   strings matched at display time (D-125). English cannot be
   deferred without refactoring error localization to carry its
   own template copies — which would duplicate much of what the
   split was meant to save (the error dictionaries alone are
   `en-errors*.ts` 66,940 + `ar-errors*.ts` 86,423 source bytes).

6. **Tests are pinned to synchronous English (D-135).**
   `components/__tests__/ui-setup.ts` seeds
   `survem.locale = "en"`; bare renders without a provider get
   `translatorFor("en")` from the default context in
   `provider.tsx`; i18n/report/error tests call
   `translatorFor("ar")` and `translatorFor("en")` and assert
   strings synchronously. An async dictionary would force
   `findBy*`/await rewrites across the component suite and
   weaken the byte-identical-English guarantee those tests pin.

7. **Offline (PS-18).** The service worker precaches only the
   shell routes and runtime-caches `/_next/static/` after first
   fetch. A lazy dictionary chunk that was never fetched online
   would be unavailable offline, so an offline language switch
   or an offline report in the other language would fail.
   Precaching both chunks to fix that negates the transfer
   saving for installed-PWA users (leaving only parse time).

Note what does **not** block a split: type safety. `Messages =
typeof en` and `ar: Messages` (FR-04) are type-only and survive
any runtime loading scheme.

## Recommendation

Keep both dictionaries in the initial bundle. The ≈53–62 KB gzip
first-load saving does not justify breaking FR-01/AC-09/D-154/
D-135 or the offline guarantee, especially since the service
worker already makes the cost one-time. If first-load weight
becomes a measured problem, cheaper wins that break nothing:
confirm Brotli at the host (dictionaries compress well), and
audit the larger shared chunk (`229-*.js`, 816,787 bytes) before
touching i18n.

## Exact plan, only if the owner relaxes the invariants

Precondition decisions (owner): (a) first switch to the other
language may show a brief loading state (relaxes FR-01);
(b) stored-English first paint may wait for the English chunk
with the document hidden, accepting the 3 s fallback flash risk
on slow networks (relaxes AC-09), or English stays eager and
only Arabic-after-English is lazy — impossible while Arabic is
the SSR default, so this also implies changing D-123/SSR;
(c) report generation in the non-UI language becomes async
(relaxes D-154 synchrony); (d) test suite moves to async
rendering helpers (relaxes D-135 mechanics).

Implementation steps under those decisions:

1. Split `lib/i18n/index.ts`: keep locale/dir/storage/bidi/date
   helpers and types eager; move `DICTIONARIES` behind a
   registry `loadDictionary(locale): Promise<Messages>` using
   `import("./ar")` / `import("./en")`, with an in-memory cache
   and a synchronous `getLoadedDictionary(locale)` for
   already-loaded locales.
2. `provider.tsx`: state becomes
   `{ locale, dictionary | null, status }`; `t` falls back to
   the loaded dictionary (never raw keys) while the target
   loads; `setLocale` triggers `loadDictionary` then swaps;
   reveal logic waits for the stored locale's dictionary.
   Preload the non-active dictionary on idle
   (`requestIdleCallback`) after first paint so the common
   switch/report path is still instant — accepting that this
   returns the transfer cost, just deferred.
3. Reports: `reportTranslator` callers (`ReportPanel`,
   `ReportPrintView`, `lib/ai-summarize.ts`) await
   `loadDictionary(reportLanguage)` before generation/render;
   print view gets a loading state.
4. `errors.ts`: extract the English templates it needs into a
   small eager module (or accept English staying eager, which
   caps the saving at the Arabic dictionary only).
5. Service worker: add both dictionary chunks to the precache
   list (build-generated manifest) or accept offline
   switch/report failure as declared behaviour; bump `VERSION`.
6. Tests: update `ui-setup.ts` and the i18n/report/error suites
   to await dictionary load; add tests for fallback rendering,
   switch-while-loading, stored-English reveal timing, and
   offline chunk absence.
7. Verify: typecheck, full Vitest suite, production build;
   confirm via build output that each dictionary is its own
   chunk and measure first-load JS before/after; manual check
   of stored-English cold load on throttled network and offline
   switch/report in the installed PWA.

Estimated effort: medium (provider + report paths + error
module + SW + test migration), with the invariant relaxations
above as the real cost.
