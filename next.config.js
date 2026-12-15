/**
 * SURVEM Next.js config — batch 4 security headers.
 *
 * Enforcing CSP, declared directive by directive:
 * - script-src 'self' 'unsafe-inline': Next's bootstrap and the
 *   pre-paint locale script (app/layout.tsx) are inline; a nonce
 *   would need middleware + dynamic rendering on every route,
 *   which would also break the PWA shell caching. Declared
 *   tradeoff: inline-script injection is not stopped by CSP;
 *   React escaping + no dangerouslySetInnerHTML with user input
 *   is the guard. 'unsafe-eval' is development-only (HMR).
 * - style-src 'unsafe-inline': Next/Tailwind inline styles.
 * - img-src: Esri tile hosts (basemap <img> tiles, PS-19),
 *   blob:/data: for field-photo previews and generated files.
 * - connect-src: the Supabase project origin (REST + Auth +
 *   realtime wss), derived from NEXT_PUBLIC_SUPABASE_URL when
 *   set at build time, else the *.supabase.co wildcard so an
 *   unconfigured build still works once env is supplied; Esri
 *   tile hosts for tile fetches. Development adds ws: for HMR.
 * - frame-ancestors 'none' + object-src 'none' + base-uri and
 *   form-action 'self': the app is never framed, embeds nothing.
 * - worker-src 'self' blob:: the hand-written service worker.
 * No COEP: require-corp would block Esri tiles (no CORP header
 * on their side). No upgrade-insecure-requests: HSTS covers
 * production, and the directive would fight local http dev.
 * Referrer-Policy keeps the origin on cross-origin requests —
 * the Esri API key is referrer-restricted and needs it.
 */

const isDev = process.env.NODE_ENV === "development";

function supabaseOrigins() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  try {
    const origin = new URL(url).origin;
    return [origin, origin.replace(/^http/, "ws")];
  } catch {
    return ["https://*.supabase.co", "wss://*.supabase.co"];
  }
}

const ESRI_TILE_HOSTS = [
  "https://static-map-tiles-api.arcgis.com",
  "https://ibasemaps-api.arcgis.com",
];

const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${ESRI_TILE_HOSTS.join(" ")}`,
  `connect-src 'self' ${supabaseOrigins().join(" ")} ${ESRI_TILE_HOSTS.join(" ")}${isDev ? " ws: wss:" : ""}`,
  "font-src 'self' data:",
  "media-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "child-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "frame-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    key: "Permissions-Policy",
    value:
      "geolocation=(self), camera=(self), microphone=(), payment=(), usb=()",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
};

module.exports = nextConfig;
