/**
 * Project members & invites — pure core (batch 3, migration 0014).
 * Types and network-free logic: email normalization/validation,
 * last-admin guard, invite state, invite-input checks, display
 * labels, ordering. The cloud client lives in lib/members.ts,
 * which re-exports this module. Split only to keep files under
 * the 500-line limit.
 */

import type { ProjectRole } from "./types";

export type InviteStatus = "pending" | "accepted" | "revoked";

/** One cloud member as the panel shows them: name/email, never UUID. */
export interface MemberView {
  membershipId: string;
  userId: string;
  role: ProjectRole;
  /** From profiles; null until that user has signed in post-0014. */
  email: string | null;
  displayName: string | null;
  createdAt: string;
}

export interface InviteView {
  id: string;
  projectId: string;
  email: string;
  role: ProjectRole;
  status: InviteStatus;
  createdAt: string;
}

/** A pending invite addressed to the signed-in user (banner). */
export interface MyInvite {
  inviteId: string;
  projectId: string;
  projectName: string;
  role: ProjectRole;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Pure logic (unit-tested, no network)
// ---------------------------------------------------------------------------

/** Canonical invite/profile email: trimmed, lowercased. */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Same shape the 0014 CHECKs enforce; checked here for a friendly
 * message before anything is sent. */
export function isValidEmail(raw: string): boolean {
  const email = normalizeEmail(raw);
  return (
    email.length >= 3 &&
    email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  );
}

export function adminCount(members: readonly MemberView[]): number {
  return members.filter((m) => m.role === "admin").length;
}

/** True when this user is an admin and the only one left. */
export function isLastAdmin(
  members: readonly MemberView[],
  userId: string,
): boolean {
  const member = members.find((m) => m.userId === userId);
  return member?.role === "admin" && adminCount(members) <= 1;
}

export function canRemoveMember(
  members: readonly MemberView[],
  userId: string,
): boolean {
  return members.some((m) => m.userId === userId) && !isLastAdmin(members, userId);
}

export function canChangeRole(
  members: readonly MemberView[],
  userId: string,
  newRole: ProjectRole,
): boolean {
  const member = members.find((m) => m.userId === userId);
  if (member === undefined) return false;
  if (member.role === newRole) return true;
  return !(member.role === "admin" && isLastAdmin(members, userId));
}

/** Only a pending invite can be revoked or accepted; accepted and
 * revoked are terminal history. */
export function inviteIsActionable(status: InviteStatus): boolean {
  return status === "pending";
}

/** Display label: name first, then email, else null (the UI shows
 * the declared unknown-member label — never the UUID). */
export function memberLabel(member: MemberView): string | null {
  const name = member.displayName?.trim() ?? "";
  if (name.length > 0) return name;
  return member.email;
}

const ROLE_ORDER: Record<ProjectRole, number> = {
  admin: 0,
  engineer: 1,
  field: 2,
};

/** Admins first, then by label, then by join date. Stable copy. */
export function sortMembers(members: readonly MemberView[]): MemberView[] {
  return [...members].sort((a, b) => {
    const byRole = ROLE_ORDER[a.role] - ROLE_ORDER[b.role];
    if (byRole !== 0) return byRole;
    const byLabel = (memberLabel(a) ?? "").localeCompare(memberLabel(b) ?? "");
    if (byLabel !== 0) return byLabel;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

export type InviteInputCheck =
  | { ok: true; email: string }
  | { ok: false; code: "invalid" | "already-member" | "already-pending" };

/**
 * Validate an invite before sending. Already-member is detected via
 * visible profile emails (a member whose profile is missing cannot
 * be detected here; the accept RPC stays idempotent for that case).
 */
export function checkInviteInput(
  rawEmail: string,
  members: readonly MemberView[],
  invites: readonly InviteView[],
): InviteInputCheck {
  if (!isValidEmail(rawEmail)) return { ok: false, code: "invalid" };
  const email = normalizeEmail(rawEmail);
  if (members.some((m) => m.email !== null && normalizeEmail(m.email) === email)) {
    return { ok: false, code: "already-member" };
  }
  if (
    invites.some(
      (i) => i.status === "pending" && normalizeEmail(i.email) === email,
    )
  ) {
    return { ok: false, code: "already-pending" };
  }
  return { ok: true, email };
}

