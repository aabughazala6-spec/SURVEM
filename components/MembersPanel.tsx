/**
 * Project members panel — batch 3 (migration 0014).
 *
 * Cloud-only, online-only (declared in the panel note): lists cloud
 * members by name/email (never UUID), lets a project admin invite by
 * email + role, email a pending invite (send-invite Edge
 * Function; named degradation when email is not configured or
 * the function is not deployed — the invite stays valid either
 * way), revoke pending invites, change roles and remove
 * members. The last admin cannot be removed or demoted — checked
 * here for a friendly message, decided by the server trigger.
 * Non-admin members see the list read-only. Signed-out,
 * unconfigured, and migration-not-applied are named states.
 *
 * The cloud surface is injectable (`client` prop) for tests;
 * production uses lib/members.ts createMembersClient() under RLS.
 */

"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ROLE_KEYS } from "../lib/i18n/enum-keys";
import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import {
  canChangeRole,
  canRemoveMember,
  checkInviteInput,
  createMembersClient,
  isLastAdmin,
  memberLabel,
  type InviteView,
  type MemberActionResult,
  type MembersClient,
  type MembersLoad,
  type MemberView,
} from "../lib/members";
import { PROJECT_ROLES, type ProjectRole } from "../lib/types";
import { useAuthOptional } from "./AuthProvider";
import { Bidi, Ltr } from "./Iso";

const inputClass =
  "min-h-11 w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2 text-neutral-100";
const buttonClass =
  "min-h-11 rounded bg-sky-700 px-4 font-semibold text-white disabled:opacity-50";
const ghostClass =
  "min-h-11 rounded border border-neutral-600 px-3 disabled:opacity-50";

export default function MembersPanel({
  projectId,
  client: injectedClient,
}: {
  projectId: string;
  client?: MembersClient;
}) {
  const { t } = useT();
  const auth = useAuthOptional();
  const user = auth?.user ?? null;
  const configured = auth?.configured ?? false;
  const authLoading = auth?.loading ?? false;
  const client = useMemo(
    () => injectedClient ?? createMembersClient(),
    [injectedClient],
  );
  const [load, setLoad] = useState<MembersLoad | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<ProjectRole>("engineer");
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [sendingEmailId, setSendingEmailId] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoad(await client.loadProject(projectId));
  }, [client, projectId]);

  useEffect(() => {
    if (!configured || user === null) return;
    void reload();
  }, [configured, user, reload]);

  const members = load?.kind === "ready" ? load.members : [];
  const invites = load?.kind === "ready" ? load.invites : [];
  const myRole =
    user === null
      ? undefined
      : members.find((m) => m.userId === user.id)?.role;
  const isAdmin = myRole === "admin";

  async function runAction(
    action: () => Promise<MemberActionResult>,
    successNotice: string,
  ): Promise<boolean> {
    setBusy(true);
    setActionError(null);
    setNotice(null);
    const result = await action();
    setBusy(false);
    if (!result.ok) {
      setActionError(
        result.code === "already-pending"
          ? t("members.inviteAlreadyPending", { email: inviteEmail.trim() })
          : t("members.actionError", { error: localizeMessage(t, result.message) }),
      );
      return false;
    }
    setNotice(
      result.auditWarning
        ? `${successNotice} ${t("members.auditWarning")}`
        : successNotice,
    );
    await reload();
    return true;
  }

  async function handleInvite(event: FormEvent) {
    event.preventDefault();
    if (user === null) return;
    const check = checkInviteInput(inviteEmail, members, invites);
    if (!check.ok) {
      setNotice(null);
      setActionError(
        check.code === "invalid"
          ? t("members.inviteInvalidEmail")
          : check.code === "already-member"
            ? t("members.inviteAlreadyMember", { email: inviteEmail.trim() })
            : t("members.inviteAlreadyPending", { email: inviteEmail.trim() }),
      );
      return;
    }
    const sent = await runAction(
      () => client.invite(projectId, check.email, inviteRole, user.id),
      t("members.inviteSent", { email: check.email }),
    );
    if (sent) setInviteEmail("");
  }

  /**
   * Email one pending invite via the send-invite Edge Function.
   * Every failure is a named degradation: the invite stays valid
   * and dashboard acceptance never depends on email, so the
   * message says exactly that instead of a generic failure.
   */
  async function handleSendEmail(invite: InviteView) {
    setSendingEmailId(invite.id);
    setActionError(null);
    setNotice(null);
    const result = await client.sendInviteEmail(invite);
    setSendingEmailId(null);
    if (result.ok) {
      setNotice(
        result.auditWarning
          ? `${t("members.emailSent", { email: invite.email })} ${t("members.auditWarning")}`
          : t("members.emailSent", { email: invite.email }),
      );
      return;
    }
    const message =
      result.code === "email-not-configured"
        ? t("members.emailNotConfigured", { email: invite.email })
        : result.code === "email-function-unavailable" ||
            result.code === "email-cloud-not-ready"
          ? t("members.emailFunctionUnavailable", { email: invite.email })
          : result.code === "invite-not-admin"
            ? t("members.emailNotAdmin")
            : result.code === "invite-not-pending" ||
                result.code === "invite-not-found"
              ? t("members.emailNotPending")
              : result.code === "email-provider-error" ||
                  result.code === "email-provider-unreachable"
                ? t("members.emailProviderError", { email: invite.email })
                : result.code === "network" ||
                    result.code === "email-cloud-unavailable" ||
                    result.code === "email-auth-unavailable"
                  ? t("members.emailNetworkError")
                  : t("members.emailFailed", { email: invite.email });
    setActionError(message);
    // The invite may have been accepted/revoked meanwhile; refresh
    // so the row the admin is looking at is current.
    if (
      result.code === "invite-not-pending" ||
      result.code === "invite-not-found"
    ) {
      await reload();
    }
  }

  function memberRow(member: MemberView) {
    const label = memberLabel(member);
    const lastAdmin = isLastAdmin(members, member.userId);
    return (
      <li
        key={member.membershipId}
        className="flex flex-wrap items-center gap-3 py-2"
      >
        <span className="min-w-0 flex-1">
          {label !== null ? (
            <Bidi>{label}</Bidi>
          ) : (
            <span className="text-neutral-400">{t("members.unknownMember")}</span>
          )}
          {member.displayName !== null && member.email !== null && (
            <span className="text-neutral-400">
              {" "}
              (<Ltr>{member.email}</Ltr>)
            </span>
          )}
          {user !== null && member.userId === user.id && (
            <span className="text-neutral-400"> — {t("members.you")}</span>
          )}
        </span>
        {isAdmin ? (
          <>
            <label className="sr-only" htmlFor={`member-role-${member.membershipId}`}>
              {t("members.inviteRole")}
            </label>
            <select
              id={`member-role-${member.membershipId}`}
              className="min-h-11 rounded border border-neutral-700 bg-neutral-950 px-2"
              value={member.role}
              disabled={busy || lastAdmin}
              onChange={(event) => {
                const role = event.target.value as ProjectRole;
                if (user === null || !canChangeRole(members, member.userId, role)) {
                  return;
                }
                void runAction(
                  () => client.changeRole(member, projectId, role, user.id),
                  t("members.roleChanged"),
                );
              }}
            >
              {PROJECT_ROLES.map((role) => (
                <option key={role} value={role}>
                  {t(ROLE_KEYS[role])}
                </option>
              ))}
            </select>
            <button
              type="button"
              className={ghostClass}
              disabled={busy || !canRemoveMember(members, member.userId)}
              onClick={() => {
                if (user === null) return;
                if (confirmRemoveId !== member.membershipId) {
                  setConfirmRemoveId(member.membershipId);
                  return;
                }
                setConfirmRemoveId(null);
                void runAction(
                  () => client.removeMember(member, projectId, user.id),
                  t("members.removed"),
                );
              }}
            >
              {confirmRemoveId === member.membershipId
                ? t("members.removeConfirm")
                : t("members.remove")}
            </button>
          </>
        ) : (
          <span className="text-sm text-neutral-300">
            {t(ROLE_KEYS[member.role])}
          </span>
        )}
        {isAdmin && lastAdmin && (
          <span className="w-full text-sm text-neutral-400">
            {t("members.lastAdminNote")}
          </span>
        )}
      </li>
    );
  }

  function inviteRow(invite: InviteView) {
    return (
      <li key={invite.id} className="flex flex-wrap items-center gap-3 py-2">
        <span className="min-w-0 flex-1">
          <Ltr>{invite.email}</Ltr>{" "}
          <span className="text-neutral-400">
            — {t(ROLE_KEYS[invite.role])}
          </span>
        </span>
        <button
          type="button"
          className={ghostClass}
          disabled={busy || sendingEmailId !== null}
          onClick={() => {
            void handleSendEmail(invite);
          }}
        >
          {sendingEmailId === invite.id
            ? t("members.sendingEmail")
            : t("members.sendEmail")}
        </button>
        <button
          type="button"
          className={ghostClass}
          disabled={busy || sendingEmailId !== null}
          onClick={() => {
            if (user === null) return;
            void runAction(
              () => client.revokeInvite(invite, user.id),
              t("members.revoked", { email: invite.email }),
            );
          }}
        >
          {t("members.revoke")}
        </button>
      </li>
    );
  }

  return (
    <section className="mt-6 rounded-xl border border-neutral-800 bg-neutral-900 p-5 shadow-sm">
      <h2 className="text-lg font-semibold">{t("members.title")}</h2>
      <p className="mt-2 text-sm text-neutral-400">{t("members.note")}</p>

      {!configured ? (
        <p className="mt-3 text-sm text-neutral-300">
          {t("members.notConfigured")}
        </p>
      ) : authLoading || (user !== null && load === null) ? (
        <p className="mt-3 text-sm text-neutral-400">{t("members.loading")}</p>
      ) : user === null ? (
        <p className="mt-3 text-sm text-neutral-300">{t("members.signedOut")}</p>
      ) : load?.kind === "not-ready" ? (
        <p className="mt-3 text-sm text-neutral-300">{t("members.notReady")}</p>
      ) : load?.kind === "error" ? (
        <p role="alert" className="mt-3 text-sm text-red-400">
          {t("members.loadError", { error: localizeMessage(t, load.message) })}
        </p>
      ) : (
        <>
          {notice !== null && (
            <p role="status" className="mt-3 text-sm text-emerald-300">
              {notice}
            </p>
          )}
          {actionError !== null && (
            <p role="alert" className="mt-3 text-sm text-red-400">
              {actionError}
            </p>
          )}
          {members.length === 0 ? (
            <p className="mt-3 text-sm text-neutral-300">{t("members.empty")}</p>
          ) : (
            <ul className="mt-2 divide-y divide-neutral-800">
              {members.map(memberRow)}
            </ul>
          )}
          {!isAdmin && members.length > 0 && (
            <p className="mt-2 text-sm text-neutral-400">
              {t("members.readOnlyNote")}
            </p>
          )}

          {isAdmin && (
            <>
              <h3 className="mt-5 font-semibold">{t("members.inviteTitle")}</h3>
              <form
                className="mt-2 flex flex-wrap items-end gap-3"
                onSubmit={(event) => {
                  void handleInvite(event);
                }}
              >
                <div className="min-w-56 flex-1">
                  <label
                    htmlFor="member-invite-email"
                    className="mb-1 block text-sm font-medium"
                  >
                    {t("members.inviteEmail")}
                  </label>
                  <input
                    id="member-invite-email"
                    type="email"
                    dir="ltr"
                    className={inputClass}
                    value={inviteEmail}
                    onChange={(event) => setInviteEmail(event.target.value)}
                  />
                </div>
                <div>
                  <label
                    htmlFor="member-invite-role"
                    className="mb-1 block text-sm font-medium"
                  >
                    {t("members.inviteRole")}
                  </label>
                  <select
                    id="member-invite-role"
                    className="min-h-11 rounded border border-neutral-700 bg-neutral-950 px-2"
                    value={inviteRole}
                    onChange={(event) =>
                      setInviteRole(event.target.value as ProjectRole)
                    }
                  >
                    {PROJECT_ROLES.map((role) => (
                      <option key={role} value={role}>
                        {t(ROLE_KEYS[role])}
                      </option>
                    ))}
                  </select>
                </div>
                <button type="submit" className={buttonClass} disabled={busy}>
                  {busy ? t("members.inviteSending") : t("members.inviteSend")}
                </button>
              </form>

              <h3 className="mt-5 font-semibold">{t("members.pendingTitle")}</h3>
              {invites.length === 0 ? (
                <p className="mt-1 text-sm text-neutral-400">
                  {t("members.pendingEmpty")}
                </p>
              ) : (
                <ul className="mt-1 divide-y divide-neutral-800">
                  {invites.map(inviteRow)}
                </ul>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
