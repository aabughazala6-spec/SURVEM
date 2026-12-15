/**
 * Members & invites pure logic — batch 3 (migration 0014).
 * Email normalization/validation, last-admin guard, invite state,
 * invite-input checks, display labels and ordering. No network:
 * the cloud client is exercised through the panel tests' fake.
 */
import { describe, expect, it } from "vitest";
import {
  adminCount,
  canChangeRole,
  canRemoveMember,
  checkInviteInput,
  inviteEmailErrorCode,
  inviteIsActionable,
  isLastAdmin,
  isValidEmail,
  memberLabel,
  normalizeEmail,
  sortMembers,
  type InviteView,
  type MemberView,
} from "../members";

function member(partial: Partial<MemberView>): MemberView {
  return {
    membershipId: partial.membershipId ?? `m-${partial.userId ?? "x"}`,
    userId: partial.userId ?? "x",
    role: partial.role ?? "engineer",
    email: partial.email ?? null,
    displayName: partial.displayName ?? null,
    createdAt: partial.createdAt ?? "2026-12-15T00:00:00Z",
  };
}

function invite(partial: Partial<InviteView>): InviteView {
  return {
    id: partial.id ?? "inv-1",
    projectId: partial.projectId ?? "p-1",
    email: partial.email ?? "new@example.com",
    role: partial.role ?? "engineer",
    status: partial.status ?? "pending",
    createdAt: partial.createdAt ?? "2026-12-15T00:00:00Z",
  };
}

describe("normalizeEmail / isValidEmail", () => {
  it("trims and lowercases", () => {
    expect(normalizeEmail("  Ahmed.Survey@Example.COM ")).toBe(
      "ahmed.survey@example.com",
    );
  });

  it("accepts ordinary addresses, rejects malformed ones", () => {
    expect(isValidEmail("a@b.co")).toBe(true);
    expect(isValidEmail(" First.Last+tag@sub.example.org ")).toBe(true);
    expect(isValidEmail("first last@example.org")).toBe(false);
    expect(isValidEmail("no-at-sign.example.com")).toBe(false);
    expect(isValidEmail("a@b")).toBe(false);
    expect(isValidEmail("a@@b.com")).toBe(false);
    expect(isValidEmail("")).toBe(false);
    expect(isValidEmail(`${"a".repeat(250)}@b.co`)).toBe(false);
  });
});

describe("last-admin guard", () => {
  const soleAdmin = [
    member({ userId: "admin-1", role: "admin" }),
    member({ userId: "eng-1", role: "engineer" }),
  ];
  const twoAdmins = [
    member({ userId: "admin-1", role: "admin" }),
    member({ userId: "admin-2", role: "admin" }),
  ];

  it("counts admins and identifies the last one", () => {
    expect(adminCount(soleAdmin)).toBe(1);
    expect(isLastAdmin(soleAdmin, "admin-1")).toBe(true);
    expect(isLastAdmin(soleAdmin, "eng-1")).toBe(false);
    expect(isLastAdmin(twoAdmins, "admin-1")).toBe(false);
    expect(isLastAdmin(soleAdmin, "ghost")).toBe(false);
  });

  it("refuses removing or demoting the last admin only", () => {
    expect(canRemoveMember(soleAdmin, "admin-1")).toBe(false);
    expect(canRemoveMember(soleAdmin, "eng-1")).toBe(true);
    expect(canRemoveMember(twoAdmins, "admin-1")).toBe(true);
    expect(canRemoveMember(soleAdmin, "ghost")).toBe(false);

    expect(canChangeRole(soleAdmin, "admin-1", "engineer")).toBe(false);
    expect(canChangeRole(soleAdmin, "admin-1", "admin")).toBe(true);
    expect(canChangeRole(soleAdmin, "eng-1", "admin")).toBe(true);
    expect(canChangeRole(twoAdmins, "admin-1", "field")).toBe(true);
    expect(canChangeRole(soleAdmin, "ghost", "admin")).toBe(false);
  });
});

describe("invite state", () => {
  it("only pending invites are actionable", () => {
    expect(inviteIsActionable("pending")).toBe(true);
    expect(inviteIsActionable("accepted")).toBe(false);
    expect(inviteIsActionable("revoked")).toBe(false);
  });
});

describe("checkInviteInput", () => {
  const members = [
    member({ userId: "admin-1", role: "admin", email: "boss@example.com" }),
    member({ userId: "eng-1", email: null }),
  ];
  const invites = [
    invite({ email: "pending@example.com", status: "pending" }),
    invite({ id: "inv-2", email: "gone@example.com", status: "revoked" }),
  ];

  it("normalizes a fresh invite", () => {
    expect(checkInviteInput(" New@Example.com ", members, invites)).toEqual({
      ok: true,
      email: "new@example.com",
    });
  });

  it("rejects invalid, already-member and already-pending", () => {
    expect(checkInviteInput("nope", members, invites)).toEqual({
      ok: false,
      code: "invalid",
    });
    expect(checkInviteInput("BOSS@example.com", members, invites)).toEqual({
      ok: false,
      code: "already-member",
    });
    expect(checkInviteInput("pending@example.com", members, invites)).toEqual({
      ok: false,
      code: "already-pending",
    });
  });

  it("allows re-inviting after a revoke", () => {
    expect(checkInviteInput("gone@example.com", members, invites)).toEqual({
      ok: true,
      email: "gone@example.com",
    });
  });
});

describe("memberLabel / sortMembers", () => {
  it("prefers display name, then email, else null (never UUID)", () => {
    expect(
      memberLabel(member({ displayName: "Ahmed", email: "a@example.com" })),
    ).toBe("Ahmed");
    expect(memberLabel(member({ displayName: "  ", email: "a@example.com" }))).toBe(
      "a@example.com",
    );
    expect(memberLabel(member({ userId: "uuid-123" }))).toBeNull();
  });

  it("orders admins first, then by label, without mutating input", () => {
    const input = [
      member({ userId: "f", role: "field", email: "f@example.com" }),
      member({ userId: "e", role: "engineer", email: "e@example.com" }),
      member({ userId: "a2", role: "admin", email: "z@example.com" }),
      member({ userId: "a1", role: "admin", email: "a@example.com" }),
    ];
    expect(sortMembers(input).map((m) => m.userId)).toEqual([
      "a1",
      "a2",
      "e",
      "f",
    ]);
    expect(input.map((m) => m.userId)).toEqual(["f", "e", "a2", "a1"]);
  });
});

describe("inviteEmailErrorCode (send-invite named degradation)", () => {
  it("reads the named code from the function body", async () => {
    await expect(
      inviteEmailErrorCode(null, { error: "email-not-configured" }),
    ).resolves.toBe("email-not-configured");
    await expect(
      inviteEmailErrorCode(
        {
          message: "Edge Function returned a non-2xx status code",
          context: {
            status: 403,
            json: async () => ({ error: "invite-not-admin" }),
          },
        },
        null,
      ),
    ).resolves.toBe("invite-not-admin");
  });

  it("maps an unparsable 404 to function-not-deployed, not invite-missing", async () => {
    await expect(
      inviteEmailErrorCode(
        {
          message: "Edge Function returned a non-2xx status code",
          context: {
            status: 404,
            json: async () => {
              throw new Error("not json");
            },
          },
        },
        null,
      ),
    ).resolves.toBe("email-function-unavailable");
  });

  it("does not guess a cause from an ambiguous 503", async () => {
    await expect(
      inviteEmailErrorCode(
        { message: "non-2xx", context: { status: 503 } },
        null,
      ),
    ).resolves.toBe("email-unknown-error");
  });

  it("names network failures and ignores unrecognized codes", async () => {
    await expect(
      inviteEmailErrorCode(new Error("Failed to fetch"), null),
    ).resolves.toBe("network");
    await expect(
      inviteEmailErrorCode(null, { error: "something-else" }),
    ).resolves.toBe("email-unknown-error");
  });
});
