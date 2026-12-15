/**
 * Project members & invites — batch 3 (migration 0014, prepared,
 * not yet applied live).
 *
 * Cloud-only, online-only by design (declared in the panel text):
 * member operations act directly on the cloud `memberships`,
 * `profiles` and `project_invites` tables under RLS as the signed-in
 * user. They are NOT queued in the local sync outbox and are
 * unavailable offline or in local-only mode. Cloud membership is
 * authoritative; local replicas learn about changes on the next sync
 * pull. Until a removed member's device pulls, its local replica may
 * still show the project, but cloud RLS already denies that user.
 *
 * Audit: invite acceptance is audited inside the accept RPC
 * (atomic). Invite create/revoke, role change and member removal
 * write an `audit_log` row from here after the mutation (the
 * established app pattern, non-atomic): if that insert fails the
 * result carries `auditWarning` and the mutation stands — surfaced,
 * never silently dropped.
 *
 * Last-admin guard, three layers: the pure checks below (friendly
 * UI), this module refusing before sending, and the server trigger
 * trg_memberships_rules (0001) deciding. The concurrent-removal race
 * declared in 0001 is unchanged.
 *
 * The network surface sits behind `MembersClient` so component tests
 * inject a fake; production talks to Supabase with the anon key +
 * user JWT (RLS). A missing 0014 table/RPC is the named `not-ready`
 * state, never a crash and never a fake empty list.
 */

import { getSupabaseClient, isSupabaseConfigured } from "./supabase";

import {
  inviteIsActionable,
  isValidEmail,
  normalizeEmail,
  sortMembers,
  type InviteView,
  type MemberView,
  type MyInvite,
} from "./members-core";
import { PROJECT_ROLES, type ProjectRole } from "./types";

import {
  sendInviteEmailViaFunction,
  type InviteEmailResult,
} from "./invite-email";

export * from "./members-core";
export * from "./invite-email";

// ---------------------------------------------------------------------------
// Cloud client (injectable; production = Supabase under RLS)
// ---------------------------------------------------------------------------

export type MembersLoad =
  | { kind: "ready"; members: MemberView[]; invites: InviteView[] }
  /** Migration 0014 not applied yet — declared, not an error. */
  | { kind: "not-ready" }
  | { kind: "error"; message: string };

export type MemberActionResult =
  | { ok: true; auditWarning: boolean }
  | { ok: false; code: "already-pending" | "error"; message: string };

export type MyInvitesLoad =
  | { kind: "ready"; invites: MyInvite[] }
  | { kind: "not-ready" }
  | { kind: "error"; message: string };

export type AcceptResult =
  | { ok: true; projectName: string; role: ProjectRole; alreadyMember: boolean }
  | { ok: false; message: string };

export interface MembersClient {
  /** Members + pending invites. Non-admins get invites=[] from RLS. */
  loadProject(projectId: string): Promise<MembersLoad>;
  invite(
    projectId: string,
    email: string,
    role: ProjectRole,
    actorId: string,
  ): Promise<MemberActionResult>;
  revokeInvite(invite: InviteView, actorId: string): Promise<MemberActionResult>;
  /** Email a pending invite via the `send-invite` Edge Function
   * (admin-only server-side; named degradation otherwise). */
  sendInviteEmail(invite: InviteView): Promise<InviteEmailResult>;
  changeRole(
    member: MemberView,
    projectId: string,
    role: ProjectRole,
    actorId: string,
  ): Promise<MemberActionResult>;
  removeMember(
    member: MemberView,
    projectId: string,
    actorId: string,
  ): Promise<MemberActionResult>;
  myPendingInvites(): Promise<MyInvitesLoad>;
  acceptInvite(inviteId: string): Promise<AcceptResult>;
  /** Upsert the signed-in user's own profile row (sign-in hook).
   * Best-effort: resolves false instead of throwing, so a missing
   * migration or a network failure never blocks sign-in. */
  ensureProfile(user: { id: string; email: string | null }): Promise<boolean>;
}

interface PgError {
  code?: string;
  message: string;
}

function isNotReady(error: PgError): boolean {
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    error.code === "PGRST202" ||
    /profiles|project_invites|my_pending_invites|accept_project_invite|schema cache/i.test(
      error.message,
    )
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function str(row: Record<string, unknown>, key: string): string | null {
  const value = row[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function roleOf(row: Record<string, unknown>): ProjectRole | null {
  const value = row["role"];
  return typeof value === "string" &&
    (PROJECT_ROLES as readonly string[]).includes(value)
    ? (value as ProjectRole)
    : null;
}

function parseMembers(
  membershipRows: unknown,
  profileRows: unknown,
): MemberView[] {
  const profiles = new Map<string, { email: string | null; name: string | null }>();
  if (Array.isArray(profileRows)) {
    for (const row of profileRows) {
      if (!isRecord(row)) continue;
      const id = str(row, "id");
      if (id !== null) {
        profiles.set(id, { email: str(row, "email"), name: str(row, "display_name") });
      }
    }
  }
  const members: MemberView[] = [];
  if (Array.isArray(membershipRows)) {
    for (const row of membershipRows) {
      if (!isRecord(row)) continue;
      const membershipId = str(row, "id");
      const userId = str(row, "user_id");
      const role = roleOf(row);
      if (membershipId === null || userId === null || role === null) continue;
      const profile = profiles.get(userId);
      members.push({
        membershipId,
        userId,
        role,
        email: profile?.email ?? null,
        displayName: profile?.name ?? null,
        createdAt: str(row, "created_at") ?? "",
      });
    }
  }
  return sortMembers(members);
}

function parseInvites(rows: unknown): InviteView[] {
  const invites: InviteView[] = [];
  if (!Array.isArray(rows)) return invites;
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const id = str(row, "id");
    const projectId = str(row, "project_id");
    const email = str(row, "email");
    const role = roleOf(row);
    const status = str(row, "status");
    if (
      id === null || projectId === null || email === null || role === null ||
      (status !== "pending" && status !== "accepted" && status !== "revoked")
    ) {
      continue;
    }
    invites.push({
      id, projectId, email, role, status,
      createdAt: str(row, "created_at") ?? "",
    });
  }
  return invites;
}

/** Production client. Callers gate on isSupabaseConfigured() first;
 * every method still fails as a value, never a throw. */
export function createMembersClient(): MembersClient {
  async function audit(
    actorId: string,
    action: string,
    tableName: string,
    recordId: string,
    projectId: string,
    details: Record<string, unknown>,
  ): Promise<boolean> {
    try {
      const { error } = await getSupabaseClient()
        .from("audit_log")
        .insert({
          actor: actorId,
          action,
          table_name: tableName,
          record_id: recordId,
          project_id: projectId,
          details,
        });
      return error === null;
    } catch {
      return false;
    }
  }

  function actionError(error: PgError): MemberActionResult {
    if (error.code === "23505") {
      return { ok: false, code: "already-pending", message: error.message };
    }
    return { ok: false, code: "error", message: error.message };
  }

  return {
    async loadProject(projectId) {
      if (!isSupabaseConfigured()) return { kind: "not-ready" };
      try {
        const client = getSupabaseClient();
        const memberships = await client
          .from("memberships")
          .select("id, user_id, role, created_at")
          .eq("project_id", projectId);
        if (memberships.error !== null) {
          return { kind: "error", message: memberships.error.message };
        }
        // Profiles/invites are the 0014 tables: their absence is the
        // declared not-ready state, even though memberships loaded.
        const memberIds = (Array.isArray(memberships.data)
          ? memberships.data
          : []
        )
          .filter(isRecord)
          .map((row) => str(row, "user_id"))
          .filter((id): id is string => id !== null);
        const profiles =
          memberIds.length === 0
            ? await client.from("profiles").select("id").limit(0)
            : await client
                .from("profiles")
                .select("id, email, display_name")
                .in("id", memberIds);
        if (profiles.error !== null) {
          return isNotReady(profiles.error)
            ? { kind: "not-ready" }
            : { kind: "error", message: profiles.error.message };
        }
        const invites = await client
          .from("project_invites")
          .select("id, project_id, email, role, status, created_at")
          .eq("project_id", projectId)
          .eq("status", "pending")
          .order("created_at");
        if (invites.error !== null) {
          return isNotReady(invites.error)
            ? { kind: "not-ready" }
            : { kind: "error", message: invites.error.message };
        }
        return {
          kind: "ready",
          members: parseMembers(memberships.data, profiles.data),
          invites: parseInvites(invites.data),
        };
      } catch (caught) {
        return {
          kind: "error",
          message: caught instanceof Error ? caught.message : String(caught),
        };
      }
    },

    async invite(projectId, email, role, actorId) {
      try {
        const { data, error } = await getSupabaseClient()
          .from("project_invites")
          .insert({
            project_id: projectId,
            email: normalizeEmail(email),
            role,
            invited_by: actorId,
          })
          .select("id")
          .single();
        if (error !== null) return actionError(error);
        const inviteId = isRecord(data) ? str(data, "id") : null;
        const audited =
          inviteId !== null &&
          (await audit(actorId, "invite.create", "project_invites",
            inviteId, projectId, { email: normalizeEmail(email), role }));
        return { ok: true, auditWarning: !audited };
      } catch (caught) {
        return { ok: false, code: "error",
          message: caught instanceof Error ? caught.message : String(caught) };
      }
    },

    async revokeInvite(invite, actorId) {
      if (!inviteIsActionable(invite.status)) {
        return { ok: false, code: "error",
          message: "invite is no longer pending and cannot change" };
      }
      try {
        const { data, error } = await getSupabaseClient()
          .from("project_invites")
          .update({ status: "revoked" })
          .eq("id", invite.id)
          .eq("status", "pending")
          .select("id");
        if (error !== null) return actionError(error);
        // Zero rows: already accepted/revoked, or RLS denied it —
        // never report a success that did not happen.
        if (!Array.isArray(data) || data.length === 0) {
          return { ok: false, code: "error",
            message: "invite is no longer pending and cannot change" };
        }
        const audited = await audit(actorId, "invite.revoke",
          "project_invites", invite.id, invite.projectId,
          { email: invite.email, role: invite.role });
        return { ok: true, auditWarning: !audited };
      } catch (caught) {
        return { ok: false, code: "error",
          message: caught instanceof Error ? caught.message : String(caught) };
      }
    },

    sendInviteEmail: (invite) => sendInviteEmailViaFunction(invite),

    async changeRole(member, projectId, role, actorId) {
      try {
        const { data, error } = await getSupabaseClient()
          .from("memberships")
          .update({ role })
          .eq("id", member.membershipId)
          .select("id");
        if (error !== null) return actionError(error);
        if (!Array.isArray(data) || data.length === 0) {
          return { ok: false, code: "error",
            message: "membership change was refused (not an admin, or already removed)" };
        }
        const audited = await audit(actorId, "membership.role",
          "memberships", member.membershipId, projectId,
          { userId: member.userId, from: member.role, to: role });
        return { ok: true, auditWarning: !audited };
      } catch (caught) {
        return { ok: false, code: "error",
          message: caught instanceof Error ? caught.message : String(caught) };
      }
    },

    async removeMember(member, projectId, actorId) {
      try {
        const { data, error } = await getSupabaseClient()
          .from("memberships")
          .delete()
          .eq("id", member.membershipId)
          .select("id");
        if (error !== null) return actionError(error);
        if (!Array.isArray(data) || data.length === 0) {
          return { ok: false, code: "error",
            message: "membership change was refused (not an admin, or already removed)" };
        }
        const audited = await audit(actorId, "membership.remove",
          "memberships", member.membershipId, projectId,
          { userId: member.userId, role: member.role });
        return { ok: true, auditWarning: !audited };
      } catch (caught) {
        return { ok: false, code: "error",
          message: caught instanceof Error ? caught.message : String(caught) };
      }
    },

    async myPendingInvites() {
      if (!isSupabaseConfigured()) return { kind: "not-ready" };
      try {
        const { data, error } = await getSupabaseClient().rpc(
          "my_pending_invites",
        );
        if (error !== null) {
          return isNotReady(error)
            ? { kind: "not-ready" }
            : { kind: "error", message: error.message };
        }
        const invites: MyInvite[] = [];
        if (Array.isArray(data)) {
          for (const row of data) {
            if (!isRecord(row)) continue;
            const inviteId = str(row, "invite_id");
            const projectId = str(row, "project_id");
            const projectName = str(row, "project_name");
            const role = roleOf(row);
            if (inviteId === null || projectId === null ||
                projectName === null || role === null) continue;
            invites.push({
              inviteId, projectId, projectName, role,
              createdAt: str(row, "created_at") ?? "",
            });
          }
        }
        return { kind: "ready", invites };
      } catch (caught) {
        return { kind: "error",
          message: caught instanceof Error ? caught.message : String(caught) };
      }
    },

    async acceptInvite(inviteId) {
      try {
        const { data, error } = await getSupabaseClient().rpc(
          "accept_project_invite",
          { p_invite_id: inviteId },
        );
        if (error !== null) return { ok: false, message: error.message };
        const row = Array.isArray(data) ? data[0] : data;
        if (!isRecord(row)) {
          return { ok: false, message: "accept returned no result" };
        }
        const role = roleOf(row);
        if (role === null) {
          return { ok: false, message: "accept returned no role" };
        }
        return {
          ok: true,
          projectName: str(row, "project_name") ?? "",
          role,
          alreadyMember: row["already_member"] === true,
        };
      } catch (caught) {
        return { ok: false,
          message: caught instanceof Error ? caught.message : String(caught) };
      }
    },

    async ensureProfile(user) {
      if (!isSupabaseConfigured() || user.email === null) return false;
      const email = normalizeEmail(user.email);
      if (!isValidEmail(email)) return false;
      try {
        const client = getSupabaseClient();
        const existing = await client
          .from("profiles")
          .select("id, email")
          .eq("id", user.id)
          .maybeSingle();
        if (existing.error !== null) return false;
        if (existing.data === null) {
          const { error } = await client
            .from("profiles")
            .insert({ id: user.id, email });
          return error === null;
        }
        // Keep display_name untouched; only follow an email change.
        if (isRecord(existing.data) && str(existing.data, "email") !== email) {
          const { error } = await client
            .from("profiles")
            .update({ email })
            .eq("id", user.id);
          return error === null;
        }
        return true;
      } catch {
        return false;
      }
    },
  };
}
