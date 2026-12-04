/**
 * Live Auth probe — Auth wiring (decision D-01).
 *
 * One-off verification against the real Supabase project, through the
 * app's own lib/auth.ts functions (not a hand-rolled client), so the
 * probe proves the code path the app actually uses.
 *
 * Usage (key injected into the process environment at runtime from
 * the secure vault — never written to a file, never printed; see the
 * README):
 *
 *   npx vite-node scripts/live-auth-probe.ts session   # getSession()
 *   npx vite-node scripts/live-auth-probe.ts signin    # dummy sign-in
 *
 * - `session`: expects a null session without error (nobody signed in).
 * - `signin`: signs in with dummy credentials that cannot exist and
 *   expects the invalid-credentials error. No user account is created
 *   (a created user cannot be deleted without the service_role key,
 *   which is forbidden).
 *
 * Prints only the outcome, never the key.
 */
import { getSessionUser, signInWithEmail } from "../lib/auth";
import { isSupabaseConfigured } from "../lib/supabase";

async function main(): Promise<void> {
  const mode = process.argv[2];
  if (!isSupabaseConfigured()) {
    console.log(
      "NOT CONFIGURED: set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in the process environment.",
    );
    process.exitCode = 2;
    return;
  }
  if (mode === "session") {
    const result = await getSessionUser();
    if (!result.ok) {
      console.log(`SESSION ERROR: ${result.errors.join("; ")}`);
      process.exitCode = 1;
      return;
    }
    console.log(
      result.value === null
        ? "SESSION: null (signed out, no error)"
        : `SESSION: user ${result.value.id}`,
    );
    return;
  }
  if (mode === "signin") {
    const result = await signInWithEmail(
      "probe-does-not-exist@example.invalid",
      "wrong-password-123",
    );
    if (result.ok) {
      console.log("SIGN-IN: unexpectedly succeeded — investigate");
      process.exitCode = 1;
      return;
    }
    console.log(`SIGN-IN ERROR (expected): ${result.errors.join("; ")}`);
    return;
  }
  console.log("usage: live-auth-probe.ts <session|signin>");
  process.exitCode = 2;
}

void main();
