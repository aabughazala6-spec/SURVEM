import type { Metadata, Viewport } from "next";
import AppHeader from "../components/AppHeader";
import ServiceWorkerRegister from "../components/ServiceWorkerRegister";
import AuthProvider from "../components/AuthProvider";
import { LOCALE_INIT_SCRIPT } from "../lib/i18n";
import { THEME_COLORS, THEME_INIT_SCRIPT } from "../lib/theme";
import { ar } from "../lib/i18n/ar";
import { LocaleProvider } from "../lib/i18n/provider";
import "./globals.css";

// Arabic is the first-open default (D-123), so the server renders
// lang="ar" dir="rtl" and Arabic metadata, and LocaleProvider's
// first client render matches it (no hydration mismatch, P-07 M5).
// For a stored-English user the inline script below flips
// lang/dir/title and hides the document before first paint; the
// provider switches to English post-mount and reveals it, so no
// Arabic/RTL flash is painted (AC-09). Stored-Arabic users are
// never hidden. The provider keeps lang/dir/title/description in
// step on every switch (FR-02).
export const metadata: Metadata = {
  title: ar["app.title"],
  description: ar["app.description"],
  // PS-18 D-229: installable PWA, hand-written worker.
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: THEME_COLORS.dark,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // suppressHydrationWarning on <html>: the pre-paint script may
  // flip lang/dir for stored-English before hydration (M5); the
  // rendered tree itself matches the server exactly.
  return (
    <html lang="ar" dir="rtl" suppressHydrationWarning>
      <body className="min-h-screen bg-neutral-950 text-neutral-100 antialiased">
        {/* Pre-paint locale (M5): stored-English only — flips
            lang/dir/title and hides until the provider reveals
            English post-hydration. Static string built from the
            declared storage key in lib/i18n; no user input. */}
        <script
          dangerouslySetInnerHTML={{ __html: LOCALE_INIT_SCRIPT }}
        />
        {/* Pre-paint theme (batch6): stored light/dark applies
            before first paint — no flash either way. Static
            string from the declared key in lib/theme. */}
        <script
          dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
        />
        <LocaleProvider>
          <AuthProvider>
            <AppHeader />
            <ServiceWorkerRegister />
            {children}
          </AuthProvider>
        </LocaleProvider>
      </body>
    </html>
  );
}
