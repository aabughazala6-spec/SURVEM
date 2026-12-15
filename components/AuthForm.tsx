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
 * Batch 4 adds two flows:
 * - Forgot password: emails a reset link (landing on
 *   /reset-password). The confirmation never proves the account
 *   exists — Supabase answers identically either way.
 * - Local data lock on sign-out: the pending sync outbox is
 *   counted first. Unsynced work (or any local projects) triggers
 *   an explicit warning — unsynced changes are declared lost —
 *   and cancelling stays signed in with the replica untouched.
 *   On confirm the Dexie replica is wiped BEFORE the session is
 *   dropped: a failed wipe aborts the sign-out (still signed in,
 *   data intact), while a failed sign-out after a successful
 *   wipe leaves an empty replica the user consented to erase and
 *   can simply retry. See lib/local-lock.ts.
 */

"use client";

import { useState, type FormEvent } from "react";
import { useT } from "../lib/i18n/provider";
import { localizeMessage } from "../lib/i18n/errors";
import {
  readLocalReplicaState,
  wipeLocalReplica,
  type LocalReplicaState,
} from "../lib/local-lock";
import { useSurvemStore } from "../lib/store";
import { useAuth } from "./AuthProvider";
import { Ltr } from "./Iso";

type Mode = "sign-in" | "sign-up" | "forgot";

/** Sign-out lock states: idle → (confirm) → working. */
type SignOutPhase =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "confirm"; replica: LocalReplicaState }
  | { kind: "working" };

const buttonClass =
  "rounded-lg border border-neutral-600 px-3 py-1.5 transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50 text-sm";
const inputClass =
  "rounded border border-neutral-700 bg-neutral-950 px-2 py-1.5 text-sm";
const linkClass = "text-xs text-sky-400 underline";

export default function AuthForm() {
  const { t } = useT();
  const {
    user,
    loading,
    configured,
    signIn,
    signUp,
    signOut,
    requestPasswordReset,
  } = useAuth();
  const [mode, setMode] = useState<Mode>("sign-in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [signOutPhase, setSignOutPhase] = useState<SignOutPhase>({
    kind: "idle",
  });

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

  /** Wipe the replica, then drop the session (see header note). */
  async function performSignOut() {
    setError(null);
    setSignOutPhase({ kind: "working" });
    try {
      await wipeLocalReplica();
    } catch {
      // Fail closed: nothing signed out, replica rolled back.
      setSignOutPhase({ kind: "idle" });
      setError(t("auth.signOutWipeFailed"));
      return;
    }
    // The in-memory store must not keep showing erased data while
    // the sign-out request is in flight (or if it fails).
    const store = useSurvemStore.getState();
    store.reset();
    void store.loadProjects();
    const result = await signOut();
    setSignOutPhase({ kind: "idle" });
    if (!result.ok) {
      setError(result.errors.join("; "));
    }
  }

  async function handleSignOutClick() {
    setError(null);
    setSignOutPhase({ kind: "checking" });
    let replica: LocalReplicaState;
    try {
      replica = await readLocalReplicaState();
    } catch {
      // Unknown loss is treated as loss: stay signed in.
      setSignOutPhase({ kind: "idle" });
      setError(t("auth.signOutCheckFailed"));
      return;
    }
    if (replica.pendingOutbox > 0 || replica.projectCount > 0) {
      setSignOutPhase({ kind: "confirm", replica });
      return;
    }
    await performSignOut();
  }

  if (user !== null) {
    const confirming = signOutPhase.kind === "confirm";
    return (
      <span className="flex flex-wrap items-center gap-3 text-sm">
        <Ltr className="text-neutral-300">{user.email ?? user.id}</Ltr>
        {!confirming && (
          <button
            type="button"
            disabled={signOutPhase.kind !== "idle"}
            onClick={() => {
              void handleSignOutClick();
            }}
            className={buttonClass}
          >
            {signOutPhase.kind === "idle"
              ? t("auth.signOut")
              : t("auth.signingOut")}
          </button>
        )}
        {confirming && (
          <span
            role="alertdialog"
            aria-label={t("auth.signOut")}
            className="flex w-full flex-wrap items-center gap-2 rounded-lg border border-amber-700 bg-amber-950/40 px-3 py-2"
          >
            <span className="w-full text-xs text-amber-200">
              {signOutPhase.replica.pendingOutbox > 0
                ? t("auth.signOutPendingWarning", {
                    count: signOutPhase.replica.pendingOutbox,
                  })
                : t("auth.signOutEraseWarning")}
            </span>
            <button
              type="button"
              onClick={() => {
                void performSignOut();
              }}
              className="rounded-lg bg-red-800 px-3 py-1.5 text-sm font-medium transition hover:bg-red-700"
            >
              {t("auth.signOutAndErase")}
            </button>
            <button
              type="button"
              onClick={() => setSignOutPhase({ kind: "idle" })}
              className={buttonClass}
            >
              {t("auth.staySignedIn")}
            </button>
          </span>
        )}
        {error !== null && (
          <span role="alert" className="w-full text-xs text-red-400">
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
        className={buttonClass}
      >
        {t("auth.signIn")}
      </button>
    );
  }

  function switchMode(next: Mode) {
    setMode(next);
    setError(null);
    setNotice(null);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    if (mode === "forgot") {
      const result = await requestPasswordReset(email);
      setBusy(false);
      if (!result.ok) {
        setError(result.errors.join("; "));
        return;
      }
      setNotice(t("auth.resetLinkSent", { email: email.trim() }));
      return;
    }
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
        className={`w-44 ${inputClass}`}
      />
      {mode !== "forgot" && (
        <>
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
            className={`w-36 ${inputClass}`}
          />
        </>
      )}
      <button
        type="submit"
        disabled={busy}
        className="rounded-lg bg-sky-700 font-medium shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed px-3 py-1.5 text-sm font-medium disabled:opacity-50"
      >
        {busy
          ? mode === "sign-in"
            ? t("auth.signingIn")
            : mode === "sign-up"
              ? t("auth.creatingAccount")
              : t("auth.sendingResetLink")
          : mode === "sign-in"
            ? t("auth.signIn")
            : mode === "sign-up"
              ? t("auth.createAccount")
              : t("auth.sendResetLink")}
      </button>
      {mode === "sign-in" && (
        <>
          <button
            type="button"
            onClick={() => switchMode("sign-up")}
            className={linkClass}
          >
            {t("auth.createInstead")}
          </button>
          <button
            type="button"
            onClick={() => switchMode("forgot")}
            className={linkClass}
          >
            {t("auth.forgotPassword")}
          </button>
        </>
      )}
      {mode === "sign-up" && (
        <button
          type="button"
          onClick={() => switchMode("sign-in")}
          className={linkClass}
        >
          {t("auth.signInInstead")}
        </button>
      )}
      {mode === "forgot" && (
        <button
          type="button"
          onClick={() => switchMode("sign-in")}
          className={linkClass}
        >
          {t("auth.backToSignIn")}
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          setOpen(false);
          switchMode("sign-in");
        }}
        className="text-xs text-neutral-400 underline"
      >
        {t("common.cancel")}
      </button>
      {notice !== null && (
        <span role="status" className="w-full text-xs text-emerald-400">
          {notice}
        </span>
      )}
      {error !== null && (
        <span role="alert" className="w-full text-xs text-red-400">
          {localizeMessage(t, error)}
        </span>
      )}
    </form>
  );
}
