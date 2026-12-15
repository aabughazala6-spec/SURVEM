/**
 * Supabase Auth session functions — Auth wiring (decision D-01).
 *
 * The app's session layer. Every function returns the codebase's
 * discriminated Result (`{ ok: true, value } | { ok: false, errors }`,
 * lib/validation.ts) and never throws to the UI — a failed sign-in is
 * a visible inline error, not an exception. Auth failures are
 * authentication failures, not storage failures, so they do not go
 * through `withStorageErrors` (that guard is for Dexie throws).
 *
 * The client is an optional trailing parameter so unit tests can inject
 * a mock without touching the live project; when omitted, the lazy
 * singleton from lib/supabase.ts is used, and a missing configuration
 * comes back as a Result error, never as a throw.
 *
 * What this module does NOT do: no tables, no sync, no RLS policies.
 * It only proves who the user is. All data stays in local Dexie until
 * a later step adds cloud tables and sync (see docs/AUTH-RLS-STRATEGY.md).
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getSupabaseClient,
  SUPABASE_CONFIG_ERROR,
} from "./supabase";
import type { ValidationResult } from "./validation";

/** The signed-in user as the app sees them: id + email, nothing more. */
export interface AuthUser {
  /** Supabase Auth user id (`auth.uid()` when RLS policies land). */
  id: string;
  /** Email, or null when the account has none recorded. */
  email: string | null;
}

type AuthResult<T> = ValidationResult<T>;

function failure<T>(message: string): AuthResult<T> {
  return { ok: false, errors: [message] };
}

/** Readable message for a Supabase Auth error. */
function authErrorMessage(
  operation: string,
  error: { message: string } | null | undefined,
): string {
  if (error === null || error === undefined || error.message.length === 0) {
    return `${operation} failed — unknown Auth error`;
  }
  return `${operation} failed: ${error.message}`;
}

/**
 * Resolve the client to use: the injected one in tests, otherwise the
 * lazy singleton. A missing configuration is a Result error.
 */
function resolveClient(
  client?: SupabaseClient,
): AuthResult<SupabaseClient> {
  if (client !== undefined) {
    return { ok: true, value: client };
  }
  try {
    return { ok: true, value: getSupabaseClient() };
  } catch (caught) {
    const detail =
      caught instanceof Error ? caught.message : SUPABASE_CONFIG_ERROR;
    return failure<SupabaseClient>(detail);
  }
}

function toAuthUser(user: {
  id: string;
  email?: string | null;
}): AuthUser {
  return { id: user.id, email: user.email ?? null };
}

/**
 * The current session's user, or null when signed out. A null session
 * is a normal signed-out state, not an error.
 */
export async function getSessionUser(
  client?: SupabaseClient,
): Promise<AuthResult<AuthUser | null>> {
  const resolved = resolveClient(client);
  if (!resolved.ok) {
    return resolved;
  }
  try {
    const { data, error } = await resolved.value.auth.getSession();
    if (error !== null) {
      return failure<AuthUser | null>(
        authErrorMessage("could not read the session", error),
      );
    }
    const sessionUser = data.session?.user ?? null;
    return {
      ok: true,
      value: sessionUser === null ? null : toAuthUser(sessionUser),
    };
  } catch (caught) {
    const detail =
      caught instanceof Error ? caught.message : String(caught);
    return failure<AuthUser | null>(
      `could not read the session — Auth request failed (${detail})`,
    );
  }
}

/** Basic credential shape check, before any Auth call is made. */
function validateCredentials(
  operation: string,
  email: string,
  password: string,
): AuthResult<null> {
  if (email.trim().length === 0 || !email.includes("@")) {
    return failure<null>(`${operation} failed: enter a valid email address`);
  }
  if (password.length < 6) {
    return failure<null>(
      `${operation} failed: password must be at least 6 characters`,
    );
  }
  return { ok: true, value: null };
}

/**
 * Sign in with email + password. On success the session is stored by
 * Supabase (localStorage) and `onAuthStateChange` fires, so the
 * provider picks the user up without a reload.
 */
export async function signInWithEmail(
  email: string,
  password: string,
  client?: SupabaseClient,
): Promise<AuthResult<AuthUser>> {
  const shape = validateCredentials("sign-in", email, password);
  if (!shape.ok) {
    return shape;
  }
  const resolved = resolveClient(client);
  if (!resolved.ok) {
    return resolved;
  }
  try {
    const { data, error } = await resolved.value.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error !== null) {
      return failure<AuthUser>(authErrorMessage("sign-in", error));
    }
    if (data.user === null) {
      return failure<AuthUser>(
        "sign-in failed: no user came back with the session",
      );
    }
    return { ok: true, value: toAuthUser(data.user) };
  } catch (caught) {
    const detail =
      caught instanceof Error ? caught.message : String(caught);
    return failure<AuthUser>(
      `sign-in failed — Auth request failed (${detail})`,
    );
  }
}

/**
 * Sign up with email + password. Whether the account can sign in
 * immediately depends on the project's email-confirmation setting —
 * the returned user is the account as created, not a promise that a
 * session exists yet. A duplicate email comes back as a Result error.
 */
export async function signUpWithEmail(
  email: string,
  password: string,
  client?: SupabaseClient,
): Promise<AuthResult<AuthUser>> {
  const shape = validateCredentials("sign-up", email, password);
  if (!shape.ok) {
    return shape;
  }
  const resolved = resolveClient(client);
  if (!resolved.ok) {
    return resolved;
  }
  try {
    const { data, error } = await resolved.value.auth.signUp({
      email: email.trim(),
      password,
    });
    if (error !== null) {
      return failure<AuthUser>(authErrorMessage("sign-up", error));
    }
    if (data.user === null) {
      return failure<AuthUser>(
        "sign-up failed: no user came back from the sign-up",
      );
    }
    return { ok: true, value: toAuthUser(data.user) };
  } catch (caught) {
    const detail =
      caught instanceof Error ? caught.message : String(caught);
    return failure<AuthUser>(
      `sign-up failed — Auth request failed (${detail})`,
    );
  }
}

/**
 * Request a password-reset email (batch 4). `redirectTo` is where
 * the emailed link lands — the app passes its own
 * `/reset-password` URL on the current origin; that origin must be
 * in the Supabase project's redirect allow-list or Supabase falls
 * back to the site URL. Success does NOT prove the account exists
 * (Supabase answers the same either way, by design) — the UI words
 * it that way and never confirms an address is registered.
 */
export async function requestPasswordReset(
  email: string,
  redirectTo: string,
  client?: SupabaseClient,
): Promise<AuthResult<null>> {
  if (email.trim().length === 0 || !email.includes("@")) {
    return failure<null>(
      "password-reset failed: enter a valid email address",
    );
  }
  const resolved = resolveClient(client);
  if (!resolved.ok) {
    return resolved;
  }
  try {
    const { error } = await resolved.value.auth.resetPasswordForEmail(
      email.trim(),
      { redirectTo },
    );
    if (error !== null) {
      return failure<null>(authErrorMessage("password-reset", error));
    }
    return { ok: true, value: null };
  } catch (caught) {
    const detail =
      caught instanceof Error ? caught.message : String(caught);
    return failure<null>(
      `password-reset failed — Auth request failed (${detail})`,
    );
  }
}

/**
 * Set a new password for the current session (batch 4). Used by
 * the /reset-password page after the recovery link establishes a
 * session; it equally serves an already-signed-in user changing
 * their password, which is the same authenticated operation.
 * Without a session Supabase refuses and that refusal is returned,
 * never swallowed.
 */
export async function updatePassword(
  newPassword: string,
  client?: SupabaseClient,
): Promise<AuthResult<AuthUser>> {
  if (newPassword.length < 6) {
    return failure<AuthUser>(
      "password-update failed: password must be at least 6 characters",
    );
  }
  const resolved = resolveClient(client);
  if (!resolved.ok) {
    return resolved;
  }
  try {
    const { data, error } = await resolved.value.auth.updateUser({
      password: newPassword,
    });
    if (error !== null) {
      return failure<AuthUser>(
        authErrorMessage("password-update", error),
      );
    }
    if (data.user === null) {
      return failure<AuthUser>(
        "password-update failed: no user came back from the update",
      );
    }
    return { ok: true, value: toAuthUser(data.user) };
  } catch (caught) {
    const detail =
      caught instanceof Error ? caught.message : String(caught);
    return failure<AuthUser>(
      `password-update failed — Auth request failed (${detail})`,
    );
  }
}

/** Sign out and clear the local session. */
export async function signOutUser(
  client?: SupabaseClient,
): Promise<AuthResult<null>> {
  const resolved = resolveClient(client);
  if (!resolved.ok) {
    return resolved;
  }
  try {
    const { error } = await resolved.value.auth.signOut();
    if (error !== null) {
      return failure<null>(authErrorMessage("sign-out", error));
    }
    return { ok: true, value: null };
  } catch (caught) {
    const detail =
      caught instanceof Error ? caught.message : String(caught);
    return failure<null>(
      `sign-out failed — Auth request failed (${detail})`,
    );
  }
}

/**
 * Subscribe to session changes (sign-in, sign-out, token refresh).
 * The callback receives the session user, or null when signed out.
 * Returns the unsubscribe function; call it when the provider
 * unmounts. A missing configuration is a Result error, not a throw.
 */
export function subscribeToAuthChanges(
  onUser: (user: AuthUser | null) => void,
  client?: SupabaseClient,
): AuthResult<() => void> {
  const resolved = resolveClient(client);
  if (!resolved.ok) {
    return resolved;
  }
  const { data } = resolved.value.auth.onAuthStateChange(
    (_event, session) => {
      const sessionUser = session?.user ?? null;
      onUser(sessionUser === null ? null : toAuthUser(sessionUser));
    },
  );
  return {
    ok: true,
    value: () => {
      data.subscription.unsubscribe();
    },
  };
}
