/**
 * Minimal sign-in / sign-up form — Auth wiring (decision D-01).
 *
 * This is wiring, not a designed auth experience: a small form in the
 * header that signs in, signs up, shows who is signed in, and signs
 * out. Auth failures are shown inline from the Result returned by the
 * provider, never swallowed. When Supabase is not configured the form
 * is replaced by a visible "Auth not configured — local-only mode"
 * state, so the app never pretends sign-in works.
 *
 * No account is created anywhere except through Supabase Auth itself
 * (email + password); no data is synced by signing in — all data stays
 * in local Dexie until a later step adds cloud tables and sync.
 */

"use client";

import { useState, type FormEvent } from "react";
import { useAuth } from "./AuthProvider";

export default function AuthForm() {
  const { user, loading, configured, signIn, signUp, signOut } = useAuth();
  const [mode, setMode] = useState<"sign-in" | "sign-up">("sign-in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  if (!configured) {
    return (
      <p
        className="text-xs text-neutral-400"
        title="Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY to enable sign-in (see README — never commit keys)."
      >
        Auth not configured — local-only mode
      </p>
    );
  }

  if (loading) {
    return <p className="text-xs text-neutral-400">Checking session…</p>;
  }

  if (user !== null) {
    return (
      <span className="flex items-center gap-3 text-sm">
        <span className="text-neutral-300">
          {user.email ?? user.id}
        </span>
        <button
          type="button"
          onClick={() => {
            void (async () => {
              const result = await signOut();
              if (!result.ok) {
                setError(result.errors.join("; "));
              }
            })();
          }}
          className="rounded border border-neutral-700 px-3 py-1.5 text-sm"
        >
          Sign out
        </button>
        {error !== null && (
          <span role="alert" className="text-xs text-red-400">
            {error}
          </span>
        )}
      </span>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded border border-neutral-700 px-3 py-1.5 text-sm"
      >
        Sign in
      </button>
    );
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    const result =
      mode === "sign-in"
        ? await signIn(email, password)
        : await signUp(email, password);
    setBusy(false);
    if (!result.ok) {
      setError(result.errors.join("; "));
      return;
    }
    setEmail("");
    setPassword("");
    setOpen(false);
  }

  return (
    <form
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
      className="flex flex-wrap items-center gap-2"
    >
      <label htmlFor="auth-email" className="sr-only">
        Email
      </label>
      <input
        id="auth-email"
        type="email"
        autoComplete="email"
        placeholder="Email"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        className="w-44 rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-sm"
      />
      <label htmlFor="auth-password" className="sr-only">
        Password
      </label>
      <input
        id="auth-password"
        type="password"
        autoComplete={
          mode === "sign-in" ? "current-password" : "new-password"
        }
        placeholder="Password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        className="w-36 rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-sm"
      />
      <button
        type="submit"
        disabled={busy}
        className="rounded bg-sky-600 px-3 py-1.5 text-sm font-medium disabled:opacity-50"
      >
        {busy
          ? mode === "sign-in"
            ? "Signing in…"
            : "Creating account…"
          : mode === "sign-in"
            ? "Sign in"
            : "Create account"}
      </button>
      <button
        type="button"
        onClick={() => {
          setMode(mode === "sign-in" ? "sign-up" : "sign-in");
          setError(null);
        }}
        className="text-xs text-sky-400 underline"
      >
        {mode === "sign-in"
          ? "Create an account instead"
          : "Sign in instead"}
      </button>
      <button
        type="button"
        onClick={() => {
          setOpen(false);
          setError(null);
        }}
        className="text-xs text-neutral-400 underline"
      >
        Cancel
      </button>
      {error !== null && (
        <span role="alert" className="w-full text-xs text-red-400">
          {error}
        </span>
      )}
    </form>
  );
}
