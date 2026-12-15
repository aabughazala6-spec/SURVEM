/**
 * Invite email — client side of the `send-invite` Edge Function
 * (supabase/functions/send-invite). Types + the named-error
 * extraction for `functions.invoke` failures, plus the production
 * invoke itself (MembersClient delegates to it). Split out of
 * members.ts only to keep files under the 500-line limit.
 */

import { getSupabaseClient, isSupabaseConfigured } from "./supabase";
import { inviteIsActionable, type InviteView } from "./members-core";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Invite-email outcome (Edge Function `send-invite`). Every
 * failure is a named code the panel turns into a declared
 * degradation message; the invite itself stays valid in all of
 * them (dashboard acceptance never depends on email).
 * `email-not-configured` = provider secrets absent on the
 * deployment; `email-function-unavailable` = function not
 * deployed (404 without a named body).
 */
export type InviteEmailErrorCode =
  | "email-not-configured"
  | "email-function-unavailable"
  | "invite-not-admin"
  | "invite-not-pending"
  | "invite-not-found"
  | "email-provider-error"
  | "email-provider-unreachable"
  | "email-unauthorized"
  | "email-cloud-not-ready"
  | "email-cloud-unavailable"
  | "email-auth-unavailable"
  | "network"
  | "email-unknown-error";

export type InviteEmailResult =
  | { ok: true; auditWarning: boolean }
  | { ok: false; code: InviteEmailErrorCode };

const INVITE_EMAIL_ERROR_CODES: readonly InviteEmailErrorCode[] = [
  "email-not-configured",
  "email-function-unavailable",
  "invite-not-admin",
  "invite-not-pending",
  "invite-not-found",
  "email-provider-error",
  "email-provider-unreachable",
  "email-unauthorized",
  "email-cloud-not-ready",
  "email-cloud-unavailable",
  "email-auth-unavailable",
  "network",
  "email-unknown-error",
];

/**
 * Extract the named error code from a `functions.invoke`
 * failure: the Edge Function answers `{ error, message }` JSON;
 * supabase-js surfaces it on `error.context` (the raw Response).
 * An unparsable body falls back to the HTTP status only where
 * the status is unambiguous evidence (404 = function not
 * deployed, since a deployed function names invite-not-found in
 * its body); ambiguous statuses stay generic rather than
 * guessing a cause the client cannot know.
 */
export async function inviteEmailErrorCode(
  error: unknown,
  data: unknown,
): Promise<InviteEmailErrorCode> {
  const named = (value: unknown): InviteEmailErrorCode | null =>
    typeof value === "string" &&
    (INVITE_EMAIL_ERROR_CODES as readonly string[]).includes(value)
      ? (value as InviteEmailErrorCode)
      : null;
  if (isRecord(data)) {
    const fromData = named(data["error"]);
    if (fromData !== null) return fromData;
  }
  if (isRecord(error) && isRecord(error["context"])) {
    const context = error["context"] as { json?: unknown; status?: unknown };
    if (typeof context.json === "function") {
      try {
        const body: unknown = await (
          context.json as () => Promise<unknown>
        ).call(context);
        if (isRecord(body)) {
          const fromBody = named(body["error"]);
          if (fromBody !== null) return fromBody;
        }
      } catch {
        // Non-JSON body: fall through to the status/message.
      }
    }
    switch (context.status) {
      case 401:
        return "email-unauthorized";
      case 403:
        return "invite-not-admin";
      case 404:
        return "email-function-unavailable";
      case 409:
        return "invite-not-pending";
      case 502:
        return "email-provider-error";
    }
  }
  if (isRecord(error) && typeof error["message"] === "string") {
    if (/failed to fetch|network|load failed/i.test(error["message"])) {
      return "network";
    }
    if (/not found|404/i.test(error["message"])) {
      return "email-function-unavailable";
    }
  }
  return "email-unknown-error";
}


/**
 * Production send: `supabase.functions.invoke("send-invite")`
 * as the signed-in admin (anon key + JWT; the function re-checks
 * admin + pending server-side). Fails as a named value, never a
 * throw; a 200 without the `sent` marker is not a claimable send.
 */
export async function sendInviteEmailViaFunction(
  invite: InviteView,
): Promise<InviteEmailResult> {
  if (!inviteIsActionable(invite.status)) {
    return { ok: false, code: "invite-not-pending" };
  }
  if (!isSupabaseConfigured()) {
    return { ok: false, code: "email-function-unavailable" };
  }
  try {
    const { data, error } = await getSupabaseClient().functions.invoke(
      "send-invite",
      { body: { inviteId: invite.id } },
    );
    if (error !== null) {
      return { ok: false, code: await inviteEmailErrorCode(error, data) };
    }
    if (isRecord(data) && data["sent"] === true) {
      return { ok: true, auditWarning: data["auditWarning"] === true };
    }
    return { ok: false, code: await inviteEmailErrorCode(null, data) };
  } catch (caught) {
    return { ok: false, code: await inviteEmailErrorCode(caught, null) };
  }
}
