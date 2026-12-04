/**
 * Supabase browser client — Auth wiring (decision D-01).
 *
 * Lazy singleton built from the environment only: `NEXT_PUBLIC_SUPABASE_URL`
 * and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Nothing is hardcoded here, and no
 * key value ever lives in this file. The anon key is the public,
 * RLS-respecting key; the service_role key must never appear in the app
 * or the browser — it bypasses RLS and is forbidden (see the README).
 *
 * When the environment is missing, the client is not built at all:
 * `isSupabaseConfigured()` is false and `getSupabaseClient()` throws a
 * clear error naming the two variables. The app then runs in local-only
 * mode with a visible "Auth not configured" state — it never crashes
 * obscurely and never pretends a session exists.
 *
 * The key is read from the process environment at runtime. Locally it
 * comes from `.env.local` (gitignored, never committed) or from the
 * vault injection used for live verification (see README). The empty
 * `NEXT_PUBLIC_SUPABASE_ANON_KEY=` in the checked-in `.env.local`
 * means "not configured" until a real value is supplied that way.
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/** Readable error for a missing Supabase configuration. */
export const SUPABASE_CONFIG_ERROR =
  "Supabase Auth is not configured: set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in your environment (see README — never commit keys).";

/**
 * True when both environment variables are present and non-empty.
 * An empty `NEXT_PUBLIC_SUPABASE_ANON_KEY=` (the checked-in default)
 * counts as not configured.
 */
export function isSupabaseConfigured(): boolean {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
  return url.trim().length > 0 && key.trim().length > 0;
}

let client: SupabaseClient | null = null;

/**
 * The lazy Supabase browser client (anon key only, RLS-respecting).
 * Throws SUPABASE_CONFIG_ERROR when the environment is missing — call
 * `isSupabaseConfigured()` first when a missing configuration must be
 * a visible state instead of an exception.
 */
export function getSupabaseClient(): SupabaseClient {
  if (client !== null) {
    return client;
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (
    url === undefined ||
    url.trim().length === 0 ||
    key === undefined ||
    key.trim().length === 0
  ) {
    throw new Error(SUPABASE_CONFIG_ERROR);
  }
  client = createClient(url, key);
  return client;
}
