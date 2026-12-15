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
import { useT } from "../lib/i18n/provider";
import { localizeMessage } from "../lib/i18n/errors";
import { useAuth } from "./AuthProvider";
import { Ltr } from "./Iso";

export default function AuthForm() {
  const { t } = useT();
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
        title={t("auth.notConfiguredTitle")}
      >
        {t("auth.notConfigured")}
      </p>
    );
  }

  if (loading) {
    return <p className="text-xs text-neutral-400">{t("auth.checkingSession")}</p>;
  }

  if (user !== null) {
    return (
      <span className="flex items-center gap-3 text-sm">
        <Ltr className="text-neutral-300">{user.email ?? user.id}</Ltr>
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
          className="rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed.5 text-sm"
        >
          {t("auth.signOut")}
        </button>
        {error !== null && (
          <span role="alert" className="text-xs text-red-400">
            {localizeMessage(t, error)}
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
        className="rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed.5 text-sm"
      >
        {t("auth.signIn")}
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
        {t("auth.email")}
      </label>
      <input
        id="auth-email"
        type="email"
        autoComplete="email"
        placeholder={t("auth.email")}
        dir="ltr"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        className="w-44 rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-sm"
      />
      <label htmlFor="auth-password" className="sr-only">
        {t("auth.password")}
      </label>
      <input
        id="auth-password"
        type="password"
        autoComplete={
          mode === "sign-in" ? "current-password" : "new-password"
        }
        placeholder={t("auth.password")}
        dir="ltr"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        className="w-36 rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-sm"
      />
      <button
        type="submit"
        disabled={busy}
        className="rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1.5 text-sm font-medium disabled:opacity-50"
      >
        {busy
          ? mode === "sign-in"
            ? t("auth.signingIn")
            : t("auth.creatingAccount")
          : mode === "sign-in"
            ? t("auth.signIn")
            : t("auth.createAccount")}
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
          ? t("auth.createInstead")
          : t("auth.signInInstead")}
      </button>
      <button
        type="button"
        onClick={() => {
          setOpen(false);
          setError(null);
        }}
        className="text-xs text-neutral-400 underline"
      >
        {t("common.cancel")}
      </button>
      {error !== null && (
        <span role="alert" className="w-full text-xs text-red-400">
          {localizeMessage(t, error)}
        </span>
      )}
    </form>
  );
}
