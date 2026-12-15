/**
 * Members panel + invite banner — batch 3 (migration 0014).
 * Fake MembersClient injected; Auth/Supabase modules mocked like
 * auth-form.test.tsx. No test touches the live project.
 * ui-setup must stay the FIRST import.
 */
import "./ui-setup";

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  InviteView,
  MembersClient,
  MembersLoad,
  MemberView,
} from "../../lib/members";
import InviteBanner from "../InviteBanner";
import MembersPanel from "../MembersPanel";
import AuthProvider from "../AuthProvider";

const mocks = vi.hoisted(() => ({
  configured: true,
  sessionUser: { id: "admin-1", email: "boss@example.com" } as {
    id: string;
    email: string | null;
  } | null,
}));

vi.mock("../../lib/supabase", () => ({
  isSupabaseConfigured: () => mocks.configured,
  getSupabaseClient: () => {
    throw new Error("tests must inject a fake MembersClient");
  },
}));

vi.mock("../../lib/auth", () => ({
  getSessionUser: async () => ({ ok: true, value: mocks.sessionUser }),
  signInWithEmail: async () => ({ ok: true, value: mocks.sessionUser }),
  signUpWithEmail: async () => ({ ok: true, value: mocks.sessionUser }),
  signOutUser: async () => ({ ok: true, value: null }),
  requestPasswordReset: async () => ({ ok: true, value: null }),
  updatePassword: async () => ({ ok: true, value: mocks.sessionUser }),
  subscribeToAuthChanges: () => ({ ok: true, value: () => {} }),
}));

const admin: MemberView = {
  membershipId: "m-admin",
  userId: "admin-1",
  role: "admin",
  email: "boss@example.com",
  displayName: "Boss",
  createdAt: "2026-12-15T00:00:00Z",
};
const engineer: MemberView = {
  membershipId: "m-eng",
  userId: "eng-1",
  role: "engineer",
  email: "eng@example.com",
  displayName: null,
  createdAt: "2026-12-15T00:00:00Z",
};
const pendingInvite: InviteView = {
  id: "inv-1",
  projectId: "p-1",
  email: "new@example.com",
  role: "field",
  status: "pending",
  createdAt: "2026-12-15T00:00:00Z",
};

function fakeClient(load: MembersLoad) {
  const client: MembersClient = {
    loadProject: vi.fn(async () => load),
    invite: vi.fn(async () => ({ ok: true as const, auditWarning: false })),
    revokeInvite: vi.fn(async () => ({
      ok: true as const,
      auditWarning: false,
    })),
    sendInviteEmail: vi.fn(async () => ({
      ok: true as const,
      auditWarning: false,
    })),
    changeRole: vi.fn(async () => ({ ok: true as const, auditWarning: false })),
    removeMember: vi.fn(async () => ({
      ok: true as const,
      auditWarning: false,
    })),
    myPendingInvites: vi.fn(async () => ({
      kind: "ready" as const,
      invites: [
        {
          inviteId: "inv-9",
          projectId: "p-9",
          projectName: "Road Survey",
          role: "engineer" as const,
          createdAt: "2026-12-15T00:00:00Z",
        },
      ],
    })),
    acceptInvite: vi.fn(async () => ({
      ok: true as const,
      projectName: "Road Survey",
      role: "engineer" as const,
      alreadyMember: false,
    })),
    ensureProfile: vi.fn(async () => true),
  };
  return client;
}

function renderPanel(client: MembersClient) {
  return render(
    <AuthProvider>
      <MembersPanel projectId="p-1" client={client} />
    </AuthProvider>,
  );
}

describe("MembersPanel (batch 3)", () => {
  beforeEach(() => {
    mocks.configured = true;
    mocks.sessionUser = { id: "admin-1", email: "boss@example.com" };
  });

  it("admin sees members by name/email, pending invites, and the cloud-only note", async () => {
    const client = fakeClient({
      kind: "ready",
      members: [admin, engineer],
      invites: [pendingInvite],
    });
    renderPanel(client);
    expect(await screen.findByText("Boss")).toBeTruthy();
    expect(screen.getByText(/eng@example\.com/)).toBeTruthy();
    expect(screen.getByText(/new@example\.com/)).toBeTruthy();
    expect(screen.getByText(/cloud-only/)).toBeTruthy();
    // Last (only) admin: role select + remove disabled, note shown.
    expect(screen.getByText(/Last admin/)).toBeTruthy();
    const removeButtons = screen.getAllByRole("button", { name: "Remove" });
    expect((removeButtons[0] as HTMLButtonElement).disabled).toBe(true);
    expect((removeButtons[1] as HTMLButtonElement).disabled).toBe(false);
  });

  it("admin invites by normalized email and revokes a pending invite", async () => {
    const client = fakeClient({
      kind: "ready",
      members: [admin, engineer],
      invites: [pendingInvite],
    });
    renderPanel(client);
    await screen.findByText("Boss");
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "  Fresh@Example.COM " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));
    expect(await screen.findByText(/Invite sent to fresh@example\.com/)).toBeTruthy();
    expect(client.invite).toHaveBeenCalledWith(
      "p-1",
      "fresh@example.com",
      "engineer",
      "admin-1",
    );
    fireEvent.click(screen.getByRole("button", { name: "Revoke" }));
    expect(await screen.findByText(/revoked/)).toBeTruthy();
    expect(client.revokeInvite).toHaveBeenCalledWith(pendingInvite, "admin-1");
  });

  it("admin emails a pending invite through send-invite", async () => {
    const client = fakeClient({
      kind: "ready",
      members: [admin, engineer],
      invites: [pendingInvite],
    });
    renderPanel(client);
    await screen.findByText("Boss");
    fireEvent.click(screen.getByRole("button", { name: "Send email" }));
    expect(
      await screen.findByText(/Invite email sent to new@example\.com/),
    ).toBeTruthy();
    expect(client.sendInviteEmail).toHaveBeenCalledWith(pendingInvite);
  });

  it("names email-not-configured as a degradation, invite still valid", async () => {
    const client = fakeClient({
      kind: "ready",
      members: [admin, engineer],
      invites: [pendingInvite],
    });
    client.sendInviteEmail = vi.fn(async () => ({
      ok: false as const,
      code: "email-not-configured" as const,
    }));
    renderPanel(client);
    await screen.findByText("Boss");
    fireEvent.click(screen.getByRole("button", { name: "Send email" }));
    expect(
      await screen.findByText(
        /Invite email is not configured on this deployment.*invite is still valid/,
      ),
    ).toBeTruthy();
    // The pending invite row survives: email is only a notification.
    expect(screen.getAllByText(/new@example\.com/).length).toBeGreaterThan(1);
    expect(screen.getByRole("button", { name: "Revoke" })).toBeTruthy();
  });

  it("names an undeployed send-invite function distinctly", async () => {
    const client = fakeClient({
      kind: "ready",
      members: [admin, engineer],
      invites: [pendingInvite],
    });
    client.sendInviteEmail = vi.fn(async () => ({
      ok: false as const,
      code: "email-function-unavailable" as const,
    }));
    renderPanel(client);
    await screen.findByText("Boss");
    fireEvent.click(screen.getByRole("button", { name: "Send email" }));
    expect(
      await screen.findByText(
        /invite-email service is not deployed.*no email was sent/,
      ),
    ).toBeTruthy();
  });

  it("refuses inviting an existing member before any network call", async () => {
    const client = fakeClient({
      kind: "ready",
      members: [admin, engineer],
      invites: [],
    });
    renderPanel(client);
    await screen.findByText("Boss");
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "eng@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));
    expect(
      await screen.findByText(/already a member of this project/),
    ).toBeTruthy();
    expect(client.invite).not.toHaveBeenCalled();
  });

  it("non-admin member sees a read-only list", async () => {
    mocks.sessionUser = { id: "eng-1", email: "eng@example.com" };
    const client = fakeClient({
      kind: "ready",
      members: [admin, engineer],
      invites: [],
    });
    renderPanel(client);
    expect(await screen.findByText("Boss")).toBeTruthy();
    expect(screen.getByText(/Only project admins/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send invite" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
  });

  it("names the migration-not-applied state instead of an empty list", async () => {
    const client = fakeClient({ kind: "not-ready" });
    renderPanel(client);
    expect(await screen.findByText(/0014.*has not been applied/)).toBeTruthy();
  });

  it("signed out and unconfigured are named states", async () => {
    mocks.sessionUser = null;
    const client = fakeClient({ kind: "ready", members: [], invites: [] });
    const { unmount } = renderPanel(client);
    expect(await screen.findByText(/Sign in to see/)).toBeTruthy();
    unmount();
    mocks.configured = false;
    renderPanel(client);
    expect(await screen.findByText(/not configured/)).toBeTruthy();
  });
});

describe("InviteBanner (batch 3)", () => {
  beforeEach(() => {
    mocks.configured = true;
    mocks.sessionUser = { id: "eng-1", email: "eng@example.com" };
  });

  it("shows pending invites and accepts through the client", async () => {
    const client = fakeClient({ kind: "ready", members: [], invites: [] });
    render(
      <AuthProvider>
        <InviteBanner client={client} />
      </AuthProvider>,
    );
    expect(
      await screen.findByText(/invited to “Road Survey” as engineer/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(
      await screen.findByText(/You joined “Road Survey”.*Run sync/),
    ).toBeTruthy();
    expect(client.acceptInvite).toHaveBeenCalledWith("inv-9");
  });

  it("renders nothing when there are no invites", async () => {
    const client = fakeClient({ kind: "ready", members: [], invites: [] });
    client.myPendingInvites = vi.fn(async () => ({
      kind: "ready" as const,
      invites: [],
    }));
    const { container } = render(
      <AuthProvider>
        <InviteBanner client={client} />
      </AuthProvider>,
    );
    await vi.waitFor(() =>
      expect(client.myPendingInvites).toHaveBeenCalled(),
    );
    expect(container.textContent).toBe("");
  });
});
