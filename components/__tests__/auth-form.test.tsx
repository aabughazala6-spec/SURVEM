/**
 * Auth form tests — Auth wiring (decision D-01).
 *
 * The Supabase modules are mocked: no test touches the live project.
 * Covers the three visible states — not configured, signed out
 * (sign-in form + inline failure), signed in (email + sign-out) —
 * through the real AuthProvider, so the session→store wiring is
 * exercised too. ui-setup must stay the FIRST import (fake-indexeddb
 * before Dexie, see components/__tests__/ui-setup.ts).
 */
import "./ui-setup";

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AuthForm from "../AuthForm";
import AuthProvider from "../AuthProvider";

const mocks = vi.hoisted(() => ({
  configured: true,
  sessionUser: null as { id: string; email: string | null } | null,
  signInResult: null as
    | { ok: true; value: { id: string; email: string | null } }
    | { ok: false; errors: string[] }
    | null,
}));

vi.mock("../../lib/supabase", () => ({
  isSupabaseConfigured: () => mocks.configured,
}));

vi.mock("../../lib/auth", () => ({
  getSessionUser: async () => ({ ok: true, value: mocks.sessionUser }),
  signInWithEmail: async () =>
    mocks.signInResult ?? {
      ok: true,
      value: { id: "user-1", email: "a@example.com" },
    },
  signUpWithEmail: async () => ({
    ok: true,
    value: { id: "user-2", email: "b@example.com" },
  }),
  signOutUser: async () => ({ ok: true, value: null }),
  subscribeToAuthChanges: () => ({ ok: true, value: () => {} }),
}));

function renderForm() {
  return render(
    <AuthProvider>
      <AuthForm />
    </AuthProvider>,
  );
}

describe("AuthForm (Auth wiring)", () => {
  beforeEach(() => {
    mocks.configured = true;
    mocks.sessionUser = null;
    mocks.signInResult = null;
  });

  it("shows the not-configured state when Supabase env is missing", async () => {
    mocks.configured = false;
    renderForm();
    expect(
      await screen.findByText("Auth not configured — local-only mode"),
    ).toBeTruthy();
    expect(screen.queryByText("Sign in")).toBeNull();
  });

  it("signed out: shows a Sign in button, then the form", async () => {
    renderForm();
    const openButton = await screen.findByText("Sign in", {
      selector: "button",
    });
    fireEvent.click(openButton);
    expect(screen.getByPlaceholderText("Email")).toBeTruthy();
    expect(screen.getByPlaceholderText("Password")).toBeTruthy();
    expect(
      screen.getByText("Create an account instead"),
    ).toBeTruthy();
  });

  it("signed out: a failed sign-in shows the error inline", async () => {
    mocks.signInResult = {
      ok: false,
      errors: ["sign-in failed: Invalid login credentials"],
    };
    renderForm();
    const openButton = await screen.findByText("Sign in", {
      selector: "button",
    });
    fireEvent.click(openButton);
    fireEvent.change(screen.getByPlaceholderText("Email"), {
      target: { value: "a@example.com" },
    });
    fireEvent.change(screen.getByPlaceholderText("Password"), {
      target: { value: "wrong-password" },
    });
    fireEvent.click(
      screen.getByText("Sign in", { selector: "button[type=submit]" }),
    );
    expect(
      await screen.findByText("sign-in failed: Invalid login credentials"),
    ).toBeTruthy();
  });

  it("signed in: shows the email and a Sign out button", async () => {
    mocks.sessionUser = { id: "user-1", email: "a@example.com" };
    renderForm();
    expect(await screen.findByText("a@example.com")).toBeTruthy();
    expect(screen.getByText("Sign out")).toBeTruthy();
    expect(screen.queryByPlaceholderText("Email")).toBeNull();
  });
});
