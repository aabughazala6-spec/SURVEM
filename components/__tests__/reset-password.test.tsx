/**
 * Reset-password page tests — batch 4.
 *
 * Supabase modules mocked like auth-form.test.tsx: a session
 * (recovery link consumed by supabase-js) shows the form; no
 * session and no token shows the invalid-link state; a mismatch
 * is refused locally; success shows the confirmation.
 * ui-setup must stay the FIRST import.
 */
import "./ui-setup";

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ResetPasswordPage from "../../app/reset-password/page";
import AuthProvider from "../AuthProvider";

const mocks = vi.hoisted(() => ({
  configured: true,
  sessionUser: null as { id: string; email: string | null } | null,
  updateResult: null as
    | { ok: true; value: { id: string; email: string | null } }
    | { ok: false; errors: string[] }
    | null,
}));

vi.mock("../../lib/supabase", () => ({
  isSupabaseConfigured: () => mocks.configured,
}));

vi.mock("../../lib/auth", () => ({
  getSessionUser: async () => ({ ok: true, value: mocks.sessionUser }),
  signInWithEmail: async () => ({ ok: true, value: mocks.sessionUser }),
  signUpWithEmail: async () => ({ ok: true, value: mocks.sessionUser }),
  signOutUser: async () => ({ ok: true, value: null }),
  requestPasswordReset: async () => ({ ok: true, value: null }),
  updatePassword: async () =>
    mocks.updateResult ?? {
      ok: true,
      value: { id: "user-1", email: "a@example.com" },
    },
  subscribeToAuthChanges: () => ({ ok: true, value: () => {} }),
}));

function renderPage() {
  return render(
    <AuthProvider>
      <ResetPasswordPage />
    </AuthProvider>,
  );
}

describe("ResetPasswordPage (batch 4)", () => {
  beforeEach(() => {
    mocks.configured = true;
    mocks.sessionUser = null;
    mocks.updateResult = null;
    window.history.replaceState(null, "", "/reset-password");
  });

  it("no session and no token: invalid-link state", async () => {
    renderPage();
    expect(
      await screen.findByText(/reset link is invalid or has expired/),
    ).toBeTruthy();
    expect(screen.queryByLabelText("New password")).toBeNull();
  });

  it("recovery session: mismatch refused, then success", async () => {
    mocks.sessionUser = { id: "user-1", email: "a@example.com" };
    renderPage();
    const password = await screen.findByLabelText("New password");
    fireEvent.change(password, { target: { value: "new-password-1" } });
    fireEvent.change(screen.getByLabelText("Confirm new password"), {
      target: { value: "different-1" },
    });
    fireEvent.click(
      screen.getByText("Update password", {
        selector: "button[type=submit]",
      }),
    );
    expect(
      await screen.findByText("The two passwords do not match."),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Confirm new password"), {
      target: { value: "new-password-1" },
    });
    fireEvent.click(
      screen.getByText("Update password", {
        selector: "button[type=submit]",
      }),
    );
    expect(await screen.findByText(/Password updated/)).toBeTruthy();
  });

  it("update failure is shown inline, form stays", async () => {
    mocks.sessionUser = { id: "user-1", email: "a@example.com" };
    mocks.updateResult = {
      ok: false,
      errors: ["password-update failed: Auth session missing!"],
    };
    renderPage();
    fireEvent.change(await screen.findByLabelText("New password"), {
      target: { value: "new-password-1" },
    });
    fireEvent.change(screen.getByLabelText("Confirm new password"), {
      target: { value: "new-password-1" },
    });
    fireEvent.click(
      screen.getByText("Update password", {
        selector: "button[type=submit]",
      }),
    );
    expect(
      await screen.findByText(/Auth session missing/),
    ).toBeTruthy();
    expect(screen.getByLabelText("New password")).toBeTruthy();
  });
});
