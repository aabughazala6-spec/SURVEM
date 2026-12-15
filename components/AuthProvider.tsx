/**
 * Auth session provider — Auth wiring (decision D-01).
 *
 * Resolves the Supabase session once at startup (`getSession`) and
 * then follows it (`onAuthStateChange`), and makes the session user
 * the store's acting user: when the session user changes, the store's
 * `actingUserId` is set, the store is reset (the previous user's
 * projects must not linger), and the projects are reloaded for the
 * new actor. A token refresh does not change the user id, so it does
 * not reset anything.
 *
 * While signed out the acting user is the local-user placeholder and
 * the app behaves exactly as it did before Auth wiring (local-only
 * Dexie data). When Supabase is not configured at all
 * (`isSupabaseConfigured()` false), the provider renders its children
 * with a null user and `configured: false` — the app stays usable in
 * local-only mode and the Auth form shows the missing-configuration
 * state instead of a form that could never work.
 *
 * The provider never throws: a failed session read leaves the user
 * null (signed out), and sign-in / sign-up / sign-out return the
 * Result from lib/auth.ts so the form can show the error inline.
 */

"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  getSessionUser,
  requestPasswordReset,
  signInWithEmail,
  signOutUser,
  signUpWithEmail,
  subscribeToAuthChanges,
  updatePassword,
  type AuthUser,
} from "../lib/auth";
import { LOCAL_USER_ID } from "../lib/local-user";
import { createMembersClient } from "../lib/members";
import { isSupabaseConfigured } from "../lib/supabase";
import { useSurvemStore } from "../lib/store";
import type { ValidationResult } from "../lib/validation";

export interface AuthContextValue {
  /** The session user, or null while signed out (or unconfigured). */
  user: AuthUser | null;
  /** True while the initial session read is in flight. */
  loading: boolean;
  /** False when the Supabase environment is missing. */
  configured: boolean;
  signIn: (
    email: string,
    password: string,
  ) => Promise<ValidationResult<AuthUser>>;
  signUp: (
    email: string,
    password: string,
  ) => Promise<ValidationResult<AuthUser>>;
  signOut: () => Promise<ValidationResult<null>>;
  /** Email a reset link landing on this origin's /reset-password. */
  requestPasswordReset: (
    email: string,
  ) => Promise<ValidationResult<null>>;
  /** Set a new password for the current (recovery) session. */
  updatePassword: (
    newPassword: string,
  ) => Promise<ValidationResult<AuthUser>>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** Read the session state. Must be used inside `<AuthProvider>`. */
export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (value === null) {
    throw new Error("useAuth must be used inside <AuthProvider>");
  }
  return value;
}

/**
 * Tolerant variant for panels embedded in pages that may render
 * without the provider (tests, future surfaces): returns null
 * instead of throwing, and the panel shows its signed-out /
 * not-configured state rather than crashing the page (batch 3).
 */
export function useAuthOptional(): AuthContextValue | null {
  return useContext(AuthContext);
}

export default function AuthProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const configured = isSupabaseConfigured();

  useEffect(() => {
    if (!configured) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      const result = await getSessionUser();
      if (cancelled) {
        return;
      }
      setUser(result.ok ? result.value : null);
      setLoading(false);
    })();
    const subscription = subscribeToAuthChanges((next) => {
      if (cancelled) {
        return;
      }
      // A token refresh re-fires with the same user id: keep the
      // previous state object so the store-sync effect below does
      // not reset the store for a non-change.
      setUser((previous) =>
        previous?.id === next?.id ? previous : next,
      );
    });
    return () => {
      cancelled = true;
      if (subscription.ok) {
        subscription.value();
      }
    };
  }, [configured]);

  const userId = user?.id ?? null;

  // Batch 3 (migration 0014): keep the signed-in user's profiles
  // row present so members lists show email/name, not UUIDs.
  // Best-effort and non-blocking — a missing migration or offline
  // failure resolves false inside ensureProfile and sign-in proceeds.
  const userEmail = user?.email ?? null;
  useEffect(() => {
    if (userId === null) {
      return;
    }
    void createMembersClient().ensureProfile({
      id: userId,
      email: userEmail,
    });
  }, [userId, userEmail]);

  // Keep the store's acting user in step with the session. A change
  // of user resets the store (the previous user's context must not
  // linger) and reloads the projects for the new actor.
  useEffect(() => {
    const store = useSurvemStore.getState();
    const nextActor = userId ?? LOCAL_USER_ID;
    if (store.actingUserId === nextActor) {
      return;
    }
    store.setActingUserId(nextActor);
    store.reset();
    void store.loadProjects();
  }, [userId]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      configured,
      signIn: async (email, password) => {
        const result = await signInWithEmail(email, password);
        if (result.ok) {
          setUser(result.value);
        }
        return result;
      },
      signUp: async (email, password) => {
        const result = await signUpWithEmail(email, password);
        if (result.ok) {
          setUser(result.value);
        }
        return result;
      },
      signOut: async () => {
        const result = await signOutUser();
        if (result.ok) {
          setUser(null);
        }
        return result;
      },
      requestPasswordReset: (email) =>
        requestPasswordReset(
          email,
          `${window.location.origin}/reset-password`,
        ),
      updatePassword: async (newPassword) => {
        const result = await updatePassword(newPassword);
        if (result.ok) {
          setUser(result.value);
        }
        return result;
      },
    }),
    [user, loading, configured],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
