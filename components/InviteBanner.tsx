/**
 * Pending-invite banner — batch 3 (migration 0014). Shown on the
 * dashboard to a signed-in user whose email has pending project
 * invites; accepting goes through the accept_project_invite RPC
 * (the only acceptance path), after which the project reaches this
 * device on the next sync pull — declared in the success text.
 * Renders nothing while signed out, unconfigured, loading, when the
 * migration is not applied yet, or when there are no invites: the
 * dashboard must never gain a permanent empty banner. A load error
 * is also silent here (the members panel names errors); an accept
 * error is shown inline.
 */

"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ROLE_KEYS } from "../lib/i18n/enum-keys";
import { localizeMessage } from "../lib/i18n/errors";
import { useT } from "../lib/i18n/provider";
import {
  createMembersClient,
  type MembersClient,
  type MyInvite,
} from "../lib/members";
import { useAuthOptional } from "./AuthProvider";

export default function InviteBanner({
  client: injectedClient,
}: {
  client?: MembersClient;
}) {
  const { t } = useT();
  const auth = useAuthOptional();
  const user = auth?.user ?? null;
  const configured = auth?.configured ?? false;
  const client = useMemo(
    () => injectedClient ?? createMembersClient(),
    [injectedClient],
  );
  const [invites, setInvites] = useState<MyInvite[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const load = await client.myPendingInvites();
    setInvites(load.kind === "ready" ? load.invites : []);
  }, [client]);

  useEffect(() => {
    if (!configured || user === null) {
      setInvites([]);
      return;
    }
    void reload();
  }, [configured, user, reload]);

  if (invites.length === 0 && notice === null && error === null) {
    return null;
  }

  async function handleAccept(invite: MyInvite) {
    setAcceptingId(invite.inviteId);
    setError(null);
    const result = await client.acceptInvite(invite.inviteId);
    setAcceptingId(null);
    if (!result.ok) {
      setError(t("invites.acceptError", { error: localizeMessage(t, result.message) }));
      return;
    }
    setNotice(
      result.alreadyMember
        ? t("invites.alreadyMember", { project: result.projectName })
        : t("invites.accepted", { project: result.projectName }),
    );
    await reload();
  }

  return (
    <section className="panel mt-8 p-6 shadow-card">
      <h2 className="text-lg font-semibold">{t("invites.bannerTitle")}</h2>
      {notice !== null && (
        <p role="status" className="mt-2 text-sm text-emerald-300">
          {notice}
        </p>
      )}
      {error !== null && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {error}
        </p>
      )}
      <ul className="mt-2 divide-y divide-neutral-800">
        {invites.map((invite) => (
          <li
            key={invite.inviteId}
            className="flex flex-wrap items-center gap-3 py-2"
          >
            <span className="min-w-0 flex-1">
              {t("invites.bannerLine", {
                project: invite.projectName,
                role: t(ROLE_KEYS[invite.role]),
              })}
            </span>
            <button
              type="button"
              className="btn-primary min-h-11 px-4 disabled:opacity-50"
              disabled={acceptingId !== null}
              onClick={() => {
                void handleAccept(invite);
              }}
            >
              {acceptingId === invite.inviteId
                ? t("invites.accepting")
                : t("invites.accept")}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
