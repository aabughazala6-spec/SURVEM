/**
 * Auth session tests — Auth wiring (decision D-01).
 *
 * Unit tests only: every Supabase call goes through an injected mock
 * client, so no test ever touches the live project. The live checks
 * (null session, dummy sign-in error) live in scripts/live-auth-probe.ts
 * and run against the real project on demand.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getSessionUser,
  requestPasswordReset,
  signInWithEmail,
  signOutUser,
  signUpWithEmail,
  subscribeToAuthChanges,
  updatePassword,
} from "../auth";
import {
  getSupabaseClient,
  isSupabaseConfigured,
  SUPABASE_CONFIG_ERROR,
} from "../supabase";

interface MockUser {
  id: string;
  email: string;
}

interface MockOverrides {
  sessionUser?: MockUser | null;
  getSessionError?: string | null;
  signInUser?: MockUser | null;
  signInError?: string | null;
  signUpUser?: MockUser | null;
  signUpError?: string | null;
  signOutError?: string | null;
  resetError?: string | null;
  updateUser?: MockUser | null;
  updateError?: string | null;
}

/** A hand-built Supabase client whose auth calls are fully canned. */
function makeMockClient(overrides: MockOverrides = {}) {
  const sessionUser =
    overrides.sessionUser === undefined ? null : overrides.sessionUser;
  const signInUser = overrides.signInUser ?? {
    id: "user-1",
    email: "a@example.com",
  };
  const signUpUser = overrides.signUpUser ?? {
    id: "user-2",
    email: "b@example.com",
  };
  let listener:
    | ((
        event: string,
        session: { user: MockUser } | null,
      ) => void)
    | null = null;
  let unsubscribed = false;
  const client = {
    auth: {
      getSession: vi.fn(async () => {
        if (overrides.getSessionError) {
          return {
            data: { session: null },
            error: { message: overrides.getSessionError },
          };
        }
        return {
          data: {
            session:
              sessionUser === null ? null : { user: sessionUser },
          },
          error: null,
        };
      }),
      signInWithPassword: vi.fn(async () => {
        if (overrides.signInError) {
          return {
            data: { user: null, session: null },
            error: { message: overrides.signInError },
          };
        }
        return {
          data: { user: signInUser, session: { user: signInUser } },
          error: null,
        };
      }),
      signUp: vi.fn(async () => {
        if (overrides.signUpError) {
          return {
            data: { user: null, session: null },
            error: { message: overrides.signUpError },
          };
        }
        return {
          data: { user: signUpUser, session: null },
          error: null,
        };
      }),
      resetPasswordForEmail: vi.fn(async () => {
        if (overrides.resetError) {
          return { data: {}, error: { message: overrides.resetError } };
        }
        return { data: {}, error: null };
      }),
      updateUser: vi.fn(async () => {
        if (overrides.updateError) {
          return {
            data: { user: null },
            error: { message: overrides.updateError },
          };
        }
        return {
          data: {
            user:
              overrides.updateUser === undefined
                ? { id: "user-1", email: "a@example.com" }
                : overrides.updateUser,
          },
          error: null,
        };
      }),
      signOut: vi.fn(async () => {
        if (overrides.signOutError) {
          return { error: { message: overrides.signOutError } };
        }
        return { error: null };
      }),
      onAuthStateChange: vi.fn(
        (
          callback: (
            event: string,
            session: { user: MockUser } | null,
          ) => void,
        ) => {
          listener = callback;
          return {
            data: {
              subscription: {
                unsubscribe: () => {
                  unsubscribed = true;
                },
              },
            },
          };
        },
      ),
    },
  };
  return {
    client: client as unknown as SupabaseClient,
    calls: client.auth,
    emit: (user: MockUser | null) => {
      if (listener !== null) {
        listener(
          user === null ? "SIGNED_OUT" : "SIGNED_IN",
          user === null ? null : { user },
        );
      }
    },
    wasUnsubscribed: () => unsubscribed,
  };
}

describe("lib/auth (Auth wiring)", () => {
  it("getSessionUser returns the session user when signed in", async () => {
    const { client } = makeMockClient({
      sessionUser: { id: "user-9", email: "nine@example.com" },
    });
    const result = await getSessionUser(client);
    expect(result).toEqual({
      ok: true,
      value: { id: "user-9", email: "nine@example.com" },
    });
  });

  it("getSessionUser returns null for a signed-out session", async () => {
    const { client } = makeMockClient({ sessionUser: null });
    const result = await getSessionUser(client);
    expect(result).toEqual({ ok: true, value: null });
  });

  it("getSessionUser returns a Result error when the session read fails", async () => {
    const { client } = makeMockClient({
      getSessionError: "network down",
    });
    const result = await getSessionUser(client);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]).toContain("network down");
    }
  });

  it("signInWithEmail returns the user on success", async () => {
    const { client } = makeMockClient({
      signInUser: { id: "user-1", email: "a@example.com" },
    });
    const result = await signInWithEmail(
      "a@example.com",
      "correct-horse",
      client,
    );
    expect(result).toEqual({
      ok: true,
      value: { id: "user-1", email: "a@example.com" },
    });
  });

  it("signInWithEmail returns a Result error for invalid credentials", async () => {
    const { client } = makeMockClient({
      signInError: "Invalid login credentials",
    });
    const result = await signInWithEmail(
      "a@example.com",
      "wrong-password",
      client,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]).toContain("Invalid login credentials");
    }
  });

  it("signInWithEmail rejects a bad email without calling Supabase", async () => {
    const { client, calls } = makeMockClient();
    const result = await signInWithEmail("not-an-email", "password1", client);
    expect(result.ok).toBe(false);
    expect(calls.signInWithPassword).not.toHaveBeenCalled();
  });

  it("signInWithEmail rejects a short password without calling Supabase", async () => {
    const { client, calls } = makeMockClient();
    const result = await signInWithEmail("a@example.com", "short", client);
    expect(result.ok).toBe(false);
    expect(calls.signInWithPassword).not.toHaveBeenCalled();
  });

  it("signUpWithEmail returns the created user", async () => {
    const { client } = makeMockClient({
      signUpUser: { id: "user-2", email: "b@example.com" },
    });
    const result = await signUpWithEmail(
      "b@example.com",
      "correct-horse",
      client,
    );
    expect(result).toEqual({
      ok: true,
      value: { id: "user-2", email: "b@example.com" },
    });
  });

  it("signUpWithEmail returns a Result error when sign-up fails", async () => {
    const { client } = makeMockClient({
      signUpError: "User already registered",
    });
    const result = await signUpWithEmail(
      "b@example.com",
      "correct-horse",
      client,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]).toContain("User already registered");
    }
  });

  it("signOutUser succeeds and calls signOut", async () => {
    const { client, calls } = makeMockClient();
    const result = await signOutUser(client);
    expect(result).toEqual({ ok: true, value: null });
    expect(calls.signOut).toHaveBeenCalledTimes(1);
  });

  it("signOutUser returns a Result error when sign-out fails", async () => {
    const { client } = makeMockClient({
      signOutError: "session missing",
    });
    const result = await signOutUser(client);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]).toContain("session missing");
    }
  });

  it("requestPasswordReset sends the reset email with the redirect", async () => {
    const { client, calls } = makeMockClient();
    const result = await requestPasswordReset(
      "a@example.com",
      "https://app.example/reset-password",
      client,
    );
    expect(result).toEqual({ ok: true, value: null });
    expect(calls.resetPasswordForEmail).toHaveBeenCalledWith(
      "a@example.com",
      { redirectTo: "https://app.example/reset-password" },
    );
  });

  it("requestPasswordReset rejects a bad email without calling Supabase", async () => {
    const { client, calls } = makeMockClient();
    const result = await requestPasswordReset(
      "not-an-email",
      "https://app.example/reset-password",
      client,
    );
    expect(result.ok).toBe(false);
    expect(calls.resetPasswordForEmail).not.toHaveBeenCalled();
  });

  it("requestPasswordReset returns a Result error when Supabase refuses", async () => {
    const { client } = makeMockClient({
      resetError: "rate limit exceeded",
    });
    const result = await requestPasswordReset(
      "a@example.com",
      "https://app.example/reset-password",
      client,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]).toContain("rate limit exceeded");
    }
  });

  it("updatePassword sets the new password and returns the user", async () => {
    const { client, calls } = makeMockClient();
    const result = await updatePassword("new-password-1", client);
    expect(result).toEqual({
      ok: true,
      value: { id: "user-1", email: "a@example.com" },
    });
    expect(calls.updateUser).toHaveBeenCalledWith({
      password: "new-password-1",
    });
  });

  it("updatePassword rejects a short password without calling Supabase", async () => {
    const { client, calls } = makeMockClient();
    const result = await updatePassword("short", client);
    expect(result.ok).toBe(false);
    expect(calls.updateUser).not.toHaveBeenCalled();
  });

  it("updatePassword returns a Result error without a session", async () => {
    const { client } = makeMockClient({
      updateError: "Auth session missing!",
    });
    const result = await updatePassword("new-password-1", client);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]).toContain("Auth session missing!");
    }
  });

  it("subscribeToAuthChanges maps session events to users and unsubscribes", async () => {
    const { client, emit, wasUnsubscribed } = makeMockClient();
    const seen: ({ id: string; email: string | null } | null)[] = [];
    const result = subscribeToAuthChanges((user) => {
      seen.push(user);
    }, client);
    expect(result.ok).toBe(true);
    emit({ id: "user-7", email: "seven@example.com" });
    emit(null);
    if (result.ok) {
      result.value();
    }
    expect(seen).toEqual([
      { id: "user-7", email: "seven@example.com" },
      null,
    ]);
    expect(wasUnsubscribed()).toBe(true);
  });

  it("auth functions return a Result error when Supabase is not configured", async () => {
    const savedUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const savedKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    try {
      const session = await getSessionUser();
      expect(session.ok).toBe(false);
      const signIn = await signInWithEmail(
        "a@example.com",
        "password1",
      );
      expect(signIn.ok).toBe(false);
      const sub = subscribeToAuthChanges(() => {});
      expect(sub.ok).toBe(false);
    } finally {
      if (savedUrl !== undefined) {
        process.env.NEXT_PUBLIC_SUPABASE_URL = savedUrl;
      }
      if (savedKey !== undefined) {
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = savedKey;
      }
    }
  });
});

describe("lib/supabase client configuration", () => {
  let savedUrl: string | undefined;
  let savedKey: string | undefined;

  beforeEach(() => {
    savedUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    savedKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  });

  afterEach(() => {
    if (savedUrl === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_URL = savedUrl;
    }
    if (savedKey === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = savedKey;
    }
  });

  it("isSupabaseConfigured is false when the environment is missing", () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    expect(isSupabaseConfigured()).toBe(false);
  });

  it("isSupabaseConfigured is false when the key is an empty string", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL =
      "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "";
    expect(isSupabaseConfigured()).toBe(false);
  });

  it("isSupabaseConfigured is true when both variables are set", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL =
      "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key-for-tests";
    expect(isSupabaseConfigured()).toBe(true);
  });

  it("getSupabaseClient throws a clear error when unconfigured", () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    expect(() => getSupabaseClient()).toThrow(SUPABASE_CONFIG_ERROR);
  });
});
