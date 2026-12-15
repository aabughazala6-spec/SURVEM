/**
 * Password-reset landing page — batch 4.
 *
 * The emailed recovery link lands here with the session in the
 * URL (hash tokens in the implicit flow, `?code=` in PKCE);
 * supabase-js consumes it during client init and AuthProvider's
 * session subscription surfaces the recovery user. This page
 * therefore only watches auth state:
 * - link carries an error (expired / already used) → invalid;
 * - a session appears → new-password form, and the token-bearing
 *   URL is scrubbed from history immediately;
 * - no session and no token in the URL → invalid (nothing to
 *   recover); tokens present but no session within a few seconds
 *   → invalid too, never an endless spinner.
 * An already-signed-in user opening this page gets the same form:
 * changing your own password while authenticated is the same
 * operation, declared rather than blocked.
 */

"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { useAuth } from "../../components/AuthProvider";
import { localizeMessage } from "../../lib/i18n/errors";
import { useT } from "../../lib/i18n/provider";

type Phase = "checking" | "ready" | "invalid" | "done";

/** How long to wait for the recovery session to materialize. */
const RECOVERY_WAIT_MS = 5000;

export default function ResetPasswordPage() {
  const { t } = useT();
  const { user, loading, configured, updatePassword } = useAuth();
  const [phase, setPhase] = useState<Phase>("checking");
  const [linkError, setLinkError] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Read the link once: an error param means the link is dead;
  // token params mean a session should arrive via AuthProvider.
  const [link] = useState(() => {
    if (typeof window === "undefined") {
      return { hasToken: false, error: null as string | null };
    }
    const hash = new URLSearchParams(
      window.location.hash.replace(/^#/, ""),
    );
    const query = new URLSearchParams(window.location.search);
    const error =
      hash.get("error_description") ??
      query.get("error_description") ??
      hash.get("error") ??
      query.get("error");
    const hasToken =
      hash.has("access_token") ||
      query.has("code") ||
      hash.get("type") === "recovery";
    return { hasToken, error };
  });

  useEffect(() => {
    if (phase === "done") {
      return;
    }
    if (link.error !== null) {
      setLinkError(link.error);
      setPhase("invalid");
      return;
    }
    if (user !== null) {
      // Scrub recovery tokens from the address bar / history.
      window.history.replaceState(null, "", window.location.pathname);
      setPhase("ready");
      return;
    }
    if (!loading && !link.hasToken) {
      setPhase("invalid");
      return;
    }
    if (!loading && link.hasToken) {
      const timer = window.setTimeout(() => {
        setPhase((current) =>
          current === "checking" ? "invalid" : current,
        );
      }, RECOVERY_WAIT_MS);
      return () => window.clearTimeout(timer);
    }
  }, [link, loading, phase, user]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError(t("auth.passwordMismatch"));
      return;
    }
    setBusy(true);
    const result = await updatePassword(password);
    setBusy(false);
    if (!result.ok) {
      setError(result.errors.join("; "));
      return;
    }
    setPassword("");
    setConfirm("");
    setPhase("done");
  }

  return (
    <main className="mx-auto w-full max-w-md px-4 py-8 sm:px-6 sm:py-12">
      <h1 className="text-xl font-semibold">{t("auth.resetTitle")}</h1>
      {!configured ? (
        <p className="mt-4 text-sm text-neutral-400">
          {t("auth.notConfigured")}
        </p>
      ) : phase === "checking" ? (
        <p className="mt-4 text-sm text-neutral-400">
          {t("auth.resetChecking")}
        </p>
      ) : phase === "invalid" ? (
        <>
          <p role="alert" className="mt-4 text-sm text-red-400">
            {t("auth.resetLinkInvalid")}
          </p>
          {linkError !== null && (
            <p dir="ltr" className="mt-2 text-xs text-neutral-500">
              {linkError}
            </p>
          )}
          <Link
            href="/"
            className="mt-6 inline-block rounded-lg border border-neutral-600 px-3 py-1.5 text-sm transition hover:bg-neutral-800"
          >
            {t("auth.goHome")}
          </Link>
        </>
      ) : phase === "done" ? (
        <>
          <p role="status" className="mt-4 text-sm text-emerald-400">
            {t("auth.passwordUpdated")}
          </p>
          <Link
            href="/"
            className="mt-6 inline-block rounded-lg bg-sky-700 px-3 py-1.5 text-sm font-medium transition hover:bg-sky-600"
          >
            {t("auth.goHome")}
          </Link>
        </>
      ) : (
        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          className="mt-6 flex flex-col gap-3"
        >
          <label htmlFor="reset-password" className="text-sm">
            {t("auth.newPassword")}
          </label>
          <input
            id="reset-password"
            type="password"
            autoComplete="new-password"
            dir="ltr"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-sm"
          />
          <label htmlFor="reset-password-confirm" className="text-sm">
            {t("auth.confirmPassword")}
          </label>
          <input
            id="reset-password-confirm"
            type="password"
            autoComplete="new-password"
            dir="ltr"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            className="rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-sm"
          />
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-sky-700 px-3 py-1.5 text-sm font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? t("auth.updatingPassword") : t("auth.updatePassword")}
          </button>
          {error !== null && (
            <span role="alert" className="text-xs text-red-400">
              {localizeMessage(t, error)}
            </span>
          )}
        </form>
      )}
    </main>
  );
}
