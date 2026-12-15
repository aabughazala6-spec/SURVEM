/**
 * Assistant cloud client — SURVEM-PS-21 (D-290 hybrid,
 * D-292/D-299/D-300/D-301). The ONLY network surface of the
 * panel, behind an injectable interface so component tests
 * can prove the disclosure gate (no invoke before enable +
 * confirm) with a fake. Production implementation talks to
 * Supabase as the signed-in user (anon key + JWT, RLS):
 * - opt-in read/write on `ai_project_settings` (admin-only
 *   write by RLS; the panel also gates display),
 * - `ai_usage_today` aggregate RPC for the usage display,
 * - `functions.invoke("ai-assistant")` for the provider call.
 * No provider key ever reaches the client (D-291); a missing
 * migration / undeployed function / absent provider secret
 * are named states, never silent fallbacks.
 */
import type { AiContextTask } from "../lib/ai-context";
import type { AiLanguage } from "../lib/ai-types";
import { getSupabaseClient, isSupabaseConfigured } from "../lib/supabase";

/** Settings row state as the panel needs it. */
export type AiCloudSettings =
  | { kind: "ready"; enabled: boolean }
  /** Table/function not there yet (migration 0013 pending). */
  | { kind: "not-ready" }
  | { kind: "error"; message: string };

export interface AiUsageToday {
  projectRequests: number;
  projectTokens: number;
  userRequests: number;
  userTokens: number;
}

export interface AiCloudRequest {
  projectId: string;
  task: AiContextTask;
  language: AiLanguage;
  question?: string;
  contextText: string;
  citations: { id: string; label: string }[];
}

export interface AiCloudReply {
  text: string;
  truncated: boolean;
  citations: { id: string; label: string }[];
  citedIds: string[];
  unknownCitationIds: string[];
}

export type AiCloudInvokeResult =
  | { ok: true; reply: AiCloudReply }
  /** Named Edge Function error code (ai-*), or "network". */
  | { ok: false; code: string };

export interface AiCloudClient {
  getSettings(projectId: string): Promise<AiCloudSettings>;
  /** The panel's ONLY write (opt-in toggle). */
  setEnabled(
    projectId: string,
    userId: string,
    enabled: boolean,
  ): Promise<{ ok: true } | { ok: false; message: string }>;
  usageToday(projectId: string): Promise<AiUsageToday | null>;
  invoke(request: AiCloudRequest): Promise<AiCloudInvokeResult>;
}

/** Disclosure acknowledgement, per project, device-local
 * (D-255 pattern): the server-side opt-in alone never sends
 * from a device whose user has not seen the disclosure. */
const ACK_PREFIX = "survem.ai.disclosureAck.";

export function readDisclosureAck(projectId: string): boolean {
  try {
    return window.localStorage.getItem(ACK_PREFIX + projectId) === "1";
  } catch {
    return false;
  }
}

export function writeDisclosureAck(projectId: string): void {
  try {
    window.localStorage.setItem(ACK_PREFIX + projectId, "1");
  } catch {
    // Private mode: the ack simply does not persist; the
    // disclosure will be shown again next session.
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function numberField(row: Record<string, unknown>, key: string): number {
  const value = row[key];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value
        .filter((v): v is string => typeof v === "string")
        .slice(0, 100)
        .map((v) => v.slice(0, 128))
    : [];
}

function citationArray(
  value: unknown,
): { id: string; label: string }[] {
  if (!Array.isArray(value)) return [];
  const out: { id: string; label: string }[] = [];
  for (const entry of value.slice(0, 100)) {
    if (
      isRecord(entry) &&
      typeof entry.id === "string" &&
      typeof entry.label === "string"
    ) {
      out.push({ id: entry.id.slice(0, 128), label: entry.label.slice(0, 256) });
    }
  }
  return out;
}

/** Missing-table signals (migration 0013 not applied). */
function isNotReadyError(error: { code?: string; message: string }): boolean {
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    /ai_project_settings|schema cache/i.test(error.message)
  );
}

/**
 * Extract the named `ai-*` error code from a functions.invoke
 * failure: the Edge Function answers `{ error, message }`
 * JSON; supabase-js surfaces it on `error.context` (the raw
 * Response). Anything unparsable is a generic network/code
 * failure — declared, never retried silently (D-301).
 */
export async function namedInvokeErrorCode(
  error: unknown,
  data: unknown,
): Promise<string> {
  if (isRecord(data) && typeof data.error === "string") return data.error;
  if (isRecord(error) && isRecord(error.context)) {
    const context = error.context as { json?: unknown; status?: unknown };
    if (typeof context.json === "function") {
      try {
        const body: unknown = await (
          context.json as () => Promise<unknown>
        ).call(context);
        if (isRecord(body) && typeof body.error === "string") {
          return body.error;
        }
      } catch {
        // Non-JSON body: fall through to the status/message.
      }
    }
    // Unparsable body: the HTTP status is still honest evidence
    // for a few causes; ambiguous statuses stay generic rather
    // than guessing a cause the client cannot know (M8).
    switch (context.status) {
      case 401:
        return "ai-unauthorized";
      case 404:
        return "ai-cloud-not-ready";
      case 413:
        return "ai-request-too-large";
      case 429:
        return "ai-cap-exceeded";
      case 502:
        return "ai-provider-error";
      case 504:
        return "ai-provider-timeout";
    }
  }
  if (isRecord(error) && typeof error.message === "string") {
    if (/failed to fetch|network|load failed/i.test(error.message)) {
      return "network";
    }
    if (/not found|404/i.test(error.message)) return "ai-cloud-not-ready";
  }
  // Unknown cause: say so (generic), never blame the provider.
  return "ai-unknown-error";
}

export function parseCloudReply(data: unknown): AiCloudReply | null {
  if (!isRecord(data) || typeof data.text !== "string") return null;
  const capped = data.text.length > 20_000;
  return {
    text: capped ? data.text.slice(0, 20_000) : data.text,
    truncated: data.truncated === true || capped,
    citations: citationArray(data.citations),
    citedIds: stringArray(data.citedIds),
    unknownCitationIds: stringArray(data.unknownCitationIds),
  };
}

/**
 * Map a named code to its i18n key (ai.error.*). Each cause gets
 * its own honest text (M8): offline is not "no provider key",
 * not-deployed is not "provider down", and a provider failure
 * must not claim nothing was charged. Unknown codes stay
 * generic with the code shown.
 */
export function cloudErrorKey(
  code: string,
):
  | "ai.error.offline"
  | "ai.error.notReady"
  | "ai.error.providerUnavailable"
  | "ai.error.providerError"
  | "ai.error.usageReserveFailed"
  | "ai.error.auditFailed"
  | "ai.error.malformedReply"
  | "ai.error.notEnabled"
  | "ai.error.capExceeded"
  | "ai.error.unauthorized"
  | "ai.error.roleDenied"
  | "ai.error.invalid"
  | "ai.error.tooLarge"
  | "ai.error.timeout"
  | "ai.error.providerMisconfigured"
  | "ai.error.providerRateLimited"
  | "ai.error.cloudUnavailable"
  | "ai.error.generic" {
  switch (code) {
    case "network":
      return "ai.error.offline";
    case "ai-cloud-not-ready":
      return "ai.error.notReady";
    case "ai-provider-unavailable":
      return "ai.error.providerUnavailable";
    case "ai-provider-error":
      return "ai.error.providerError";
    case "ai-usage-reserve-failed":
      return "ai.error.usageReserveFailed";
    case "ai-audit-failed":
      return "ai.error.auditFailed";
    case "ai-malformed-reply":
      return "ai.error.malformedReply";
    case "ai-not-enabled":
      return "ai.error.notEnabled";
    case "ai-cap-exceeded":
      return "ai.error.capExceeded";
    case "ai-unauthorized":
      return "ai.error.unauthorized";
    case "ai-role-denied":
    case "ai-not-member":
      return "ai.error.roleDenied";
    case "ai-invalid-request":
    case "ai-method-not-allowed":
      return "ai.error.invalid";
    case "ai-request-too-large":
    case "ai-context-too-large":
      return "ai.error.tooLarge";
    case "ai-provider-timeout":
      return "ai.error.timeout";
    // Server review codes (M8): misconfiguration/auth rejection is
    // not "no provider", rate-limit is not a generic failure, and
    // cloud/auth outage is not "not a member".
    case "ai-provider-misconfigured":
    case "ai-provider-auth-failed":
      return "ai.error.providerMisconfigured";
    case "ai-provider-rate-limited":
      return "ai.error.providerRateLimited";
    case "ai-provider-unreachable":
      return "ai.error.providerError";
    case "ai-usage-unavailable":
      return "ai.error.usageReserveFailed";
    case "ai-cloud-unavailable":
    case "ai-auth-unavailable":
      return "ai.error.cloudUnavailable";
    // ai-settings-invalid / ai-internal-error fall to generic,
    // which shows the code — honest, no invented cause.
    default:
      return "ai.error.generic";
  }
}

/**
 * Production client, or null when Supabase is unconfigured
 * (declared unavailable in the panel). Built lazily so a
 * signed-out/local-only session never constructs a client.
 */
export function createSupabaseAiCloudClient(): AiCloudClient | null {
  if (!isSupabaseConfigured()) return null;
  const client = getSupabaseClient();
  return {
    async getSettings(projectId) {
      const { data, error } = await client
        .from("ai_project_settings")
        .select("enabled")
        .eq("project_id", projectId)
        .maybeSingle();
      if (error !== null) {
        return isNotReadyError(error)
          ? { kind: "not-ready" }
          : { kind: "error", message: error.message };
      }
      // No row = never opted in = off (D-292 default).
      return { kind: "ready", enabled: data?.enabled === true };
    },
    async setEnabled(projectId, userId, enabled) {
      const { error } = await client.from("ai_project_settings").upsert(
        { project_id: projectId, enabled, updated_by: userId },
        { onConflict: "project_id" },
      );
      if (error !== null) return { ok: false, message: error.message };
      return { ok: true };
    },
    async usageToday(projectId) {
      const { data, error } = await client.rpc("ai_usage_today", {
        p_project_id: projectId,
      });
      if (error !== null || !Array.isArray(data) || data.length === 0) {
        return null;
      }
      const row: unknown = data[0];
      if (!isRecord(row)) return null;
      return {
        projectRequests: numberField(row, "project_requests"),
        projectTokens: numberField(row, "project_tokens"),
        userRequests: numberField(row, "user_requests"),
        userTokens: numberField(row, "user_tokens"),
      };
    },
    async invoke(request) {
      try {
        const { data, error } = await client.functions.invoke(
          "ai-assistant",
          { body: request },
        );
        if (error !== null) {
          return { ok: false, code: await namedInvokeErrorCode(error, data) };
        }
        const reply = parseCloudReply(data);
        if (reply === null) {
          // A named error in the body wins; otherwise the reply
          // itself was unreadable — not a provider verdict (M8).
          const named =
            isRecord(data) && typeof data.error === "string"
              ? data.error
              : "ai-malformed-reply";
          return { ok: false, code: named };
        }
        return { ok: true, reply };
      } catch (caught) {
        return { ok: false, code: await namedInvokeErrorCode(caught, null) };
      }
    },
  };
}
