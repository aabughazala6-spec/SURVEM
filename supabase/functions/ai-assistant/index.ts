// SURVEM-PS-21 — AI assistant cloud path (Supabase Edge Function).
// DRAFT SCAFFOLDING — NOT DEPLOYED. No provider chosen, no key
// exists (D-291), P-02 provider-terms check pending (D-304);
// absent secrets answer the named `ai-provider-unavailable`.
// Boundaries (D-289–D-308): explains/summarises/suggests only,
// no calculation, no record writes (D-294) — only the ai_usage
// reservation + metadata-only ai.query/ai.explain audit row.
// Runs as the caller (anon key + user JWT, RLS applies);
// service_role is FORBIDDEN (D-122) and never read here; the
// provider key is the only secret held and never reaches the
// client. Opt-in default OFF (D-292), admin/engineer only
// (D-302), caps reserved BEFORE the provider call (D-300),
// record content fenced as DATA (D-303), draft-marked output
// with citations passed through (D-295). Provider shape is
// isolated in callProvider (OpenAI-compatible chat shape).

import {
  ProviderError,
  callProvider,
  estimateTokens,
  type ProviderResult,
} from "./provider.ts";
import {
  UUID_RE,
  asNumber,
  asString,
  cloudUnavailable,
  corsHeaders,
  envInt,
  fail,
  isMissingCloudObject,
  isRecord,
  json,
  parseRequest,
  rest,
  restErrorMessage,
} from "./request.ts";

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (req: Request) => Promise<Response>): void;
};

const MAX_BODY_CHARS = 131072;
const MAX_RESERVED_TOKENS = 24000; // per-request cap (0013 CHECK)

interface Settings {
  dailyRequestCap: number; dailyTokenCap: number;
  perUserDailyRequestCap: number; perUserDailyTokenCap: number;
}
interface UsageToday {
  projectRequests: number; projectTokens: number;
  userRequests: number; userTokens: number;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
}

// --- Handler ---

async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders() });
  if (req.method !== "POST") {
    return fail(405, "ai-method-not-allowed", "POST only.");
  }
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  if (supabaseUrl === "" || anonKey === "") {
    return fail(503, "ai-cloud-not-ready",
      "Function is missing SUPABASE_URL / SUPABASE_ANON_KEY.");
  }
  // 1) Verify the user JWT against Auth (authoritative, not
  //    a local decode). No JWT, no anything.
  const authHeader = req.headers.get("Authorization") ?? "";
  const jwt = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim() : "";
  if (jwt === "") return fail(401, "ai-unauthorized", "Missing bearer token.");
  const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${jwt}` },
  }).catch(() => null);
  if (userRes === null || userRes.status >= 500) {
    // Auth unreachable is not an invalid session (M8).
    return fail(503, "ai-auth-unavailable",
      "Could not verify the session with the auth service; retry.");
  }
  if (!userRes.ok) {
    return fail(401, "ai-unauthorized", "Invalid or expired session.");
  }
  const userBody: unknown = await userRes.json().catch(() => null);
  const userId = isRecord(userBody) ? asString(userBody.id) ?? "" : "";
  if (!UUID_RE.test(userId)) {
    return fail(401, "ai-unauthorized", "Invalid or expired session.");
  }
  // 2) Parse + validate the bounded request.
  const raw = await req.text();
  if (raw.length > MAX_BODY_CHARS) {
    return fail(413, "ai-request-too-large", "Request body too large.");
  }
  let parsed: unknown = null;
  try { parsed = JSON.parse(raw); } catch { parsed = null; }
  const input = parseRequest(parsed);
  if (input instanceof Response) return input;
  // 3) Membership + role, RLS-scoped as the caller. A
  //    non-member and a nonexistent project look identical.
  const member = await rest(supabaseUrl, anonKey, jwt, "GET",
    `memberships?select=role&project_id=eq.${input.projectId}` +
    `&user_id=eq.${userId}`);
  if (member.status === 0 || member.status >= 300) {
    return cloudUnavailable("check project membership");
  }
  const memberRows = Array.isArray(member.body) ? member.body : [];
  const role = memberRows.length > 0 && isRecord(memberRows[0])
    ? asString(memberRows[0].role) : null;
  if (role === null) {
    return fail(403, "ai-not-member", "You are not a member of this project.");
  }
  if (role !== "admin" && role !== "engineer") {
    return fail(403, "ai-role-denied", "The AI assistant is admin/engineer only in v1 (D-302).");
  }
  // 4) Per-project opt-in (default OFF, D-292).
  const settingsRes = await rest(supabaseUrl, anonKey, jwt, "GET",
    `ai_project_settings?select=enabled,daily_request_cap,` +
    `daily_token_cap,per_user_daily_request_cap,` +
    `per_user_daily_token_cap&project_id=eq.${input.projectId}`);
  if (isMissingCloudObject(settingsRes)) {
    return fail(503, "ai-cloud-not-ready", "Migration 0013 is not applied yet.");
  }
  if (settingsRes.status === 0 || settingsRes.status >= 300) {
    return cloudUnavailable("read the project AI settings");
  }
  const settingsRows = Array.isArray(settingsRes.body) ? settingsRes.body : [];
  const sRow = settingsRows.length > 0 && isRecord(settingsRows[0])
    ? settingsRows[0] : null;
  if (sRow === null || sRow.enabled !== true) {
    return fail(403, "ai-not-enabled", "This project has not opted in to the AI assistant (D-292).");
  }
  const capValues = [
    asNumber(sRow.daily_request_cap), asNumber(sRow.daily_token_cap),
    asNumber(sRow.per_user_daily_request_cap),
    asNumber(sRow.per_user_daily_token_cap),
  ];
  if (capValues.some((v) => v === null || !Number.isInteger(v) || v <= 0)) {
    // Corrupt settings are not a reached cap (M8).
    return fail(503, "ai-settings-invalid",
      "The project AI caps are unreadable; an admin must re-save them.");
  }
  const settings: Settings = {
    dailyRequestCap: capValues[0] as number,
    dailyTokenCap: capValues[1] as number,
    perUserDailyRequestCap: capValues[2] as number,
    perUserDailyTokenCap: capValues[3] as number,
  };
  // 5) Provider configured? Absent secrets = named
  //    unavailable, checked before any usage is reserved.
  const providerUrl = (Deno.env.get("AI_PROVIDER_URL") ?? "").trim();
  const providerKey = Deno.env.get("AI_PROVIDER_KEY") ?? "";
  const model = (Deno.env.get("AI_MODEL") ?? "").trim();
  let providerHost = "";
  try {
    const u = new URL(providerUrl);
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    if (u.protocol !== "https:" && !(local && u.protocol === "http:")) {
      throw new Error("scheme");
    }
    providerHost = u.hostname;
  } catch { providerHost = ""; }
  if (providerUrl === "" || providerKey === "" || model === "") {
    return fail(503, "ai-provider-unavailable",
      "No AI provider is configured (owner account + secrets, D-291). " +
      "The deterministic assistant remains available.");
  }
  if (providerHost === "" || providerHost.length > 128 ||
      model.length > 128) {
    // Secrets exist but are malformed — not "not
    // configured" (M8); the owner must fix the values.
    return fail(503, "ai-provider-misconfigured",
      "The AI provider secrets are present but invalid " +
      "(URL must be https, model id <= 128 chars).");
  }
  // 6) Cap pre-check for a named error; the ai_usage
  //    trigger re-checks under lock at reservation (D-300).
  const maxOutput = envInt("AI_MAX_OUTPUT_TOKENS", 1500, 256, 4000);
  const tokensReserved = estimateTokens(input, maxOutput);
  if (tokensReserved > MAX_RESERVED_TOKENS) {
    return fail(413, "ai-context-too-large",
      "Estimated tokens exceed the per-request cap.",
      { limit: MAX_RESERVED_TOKENS, actual: tokensReserved });
  }
  const usageRes = await rest(supabaseUrl, anonKey, jwt, "POST",
    "rpc/ai_usage_today", { p_project_id: input.projectId });
  if (isMissingCloudObject(usageRes)) {
    return fail(503, "ai-cloud-not-ready", "Migration 0013 is not applied yet.");
  }
  if (usageRes.status === 0 || usageRes.status >= 300) {
    return cloudUnavailable("read today's AI usage");
  }
  const uRows = Array.isArray(usageRes.body) ? usageRes.body : [];
  const uRow = uRows.length > 0 && isRecord(uRows[0]) ? uRows[0] : null;
  const usageValues = uRow === null ? [] : [
    asNumber(uRow.project_requests), asNumber(uRow.project_tokens),
    asNumber(uRow.user_requests), asNumber(uRow.user_tokens),
  ];
  if (uRow === null ||
      usageValues.some((v) => v === null || v < 0)) {
    return fail(503, "ai-usage-unavailable",
      "Usage accounting returned no readable totals; " +
      "the provider was not called.");
  }
  const today: UsageToday = {
    projectRequests: usageValues[0] as number,
    projectTokens: usageValues[1] as number,
    userRequests: usageValues[2] as number,
    userTokens: usageValues[3] as number,
  };
  const capHit =
    today.projectRequests + 1 > settings.dailyRequestCap
      ? "project daily request cap"
      : today.projectTokens + tokensReserved > settings.dailyTokenCap
        ? "project daily token cap"
        : today.userRequests + 1 > settings.perUserDailyRequestCap
          ? "user daily request cap"
          : today.userTokens + tokensReserved >
              settings.perUserDailyTokenCap
            ? "user daily token cap" : null;
  if (capHit !== null) {
    return fail(429, "ai-cap-exceeded",
      `The ${capHit} for today is reached (D-300).`,
      { usageToday: today, tokensReserved });
  }
  // 7) Reserve usage BEFORE calling the provider. The
  //    trigger forces the UTC day, re-checks opt-in/role,
  //    and serialises cap accounting; a lost race surfaces
  //    here as the same named cap error, provider uncalled.
  const contextHash = await sha256Hex(input.contextText);
  const usageId = crypto.randomUUID();
  const reserve = await rest(supabaseUrl, anonKey, jwt, "POST", "ai_usage", {
    id: usageId,
    project_id: input.projectId,
    actor: userId,
    task: input.task,
    tokens_reserved: tokensReserved,
    context_hash: contextHash,
    context_chars: input.contextText.length,
    model,
  });
  if (reserve.status === 0) {
    return cloudUnavailable("reserve AI usage");
  }
  if (reserve.status >= 300) {
    const msg = restErrorMessage(reserve);
    if (msg.includes("ai-role-denied")) {
      return fail(403, "ai-role-denied",
        "The AI assistant is admin/engineer only in v1 (D-302).");
    }
    if (msg.includes("ai-cap-exceeded")) {
      return fail(429, "ai-cap-exceeded", "A daily AI cap for today is reached (D-300).");
    }
    if (msg.includes("ai-not-enabled")) {
      return fail(403, "ai-not-enabled", "This project has not opted in to the AI assistant (D-292).");
    }
    if (isMissingCloudObject(reserve)) {
      return fail(503, "ai-cloud-not-ready", "Migration 0013 is not applied yet.");
    }
    console.error("ai-assistant: usage reservation failed", reserve.status);
    return fail(500, "ai-usage-reserve-failed", "Could not reserve AI usage; provider was not called.");
  }
  // 8) Provider call with timeout. Errors never leak the
  //    provider body (it may echo request details).
  const auditAction = input.task === "query" ? "ai.query" : "ai.explain";
  const writeAudit = async (
    outcome: string, tokensReported: number | null,
  ): Promise<boolean> => {
    const r = await rest(supabaseUrl, anonKey, jwt, "POST", "audit_log", {
      actor: userId,
      action: auditAction,
      table_name: "ai_usage",
      record_id: usageId,
      project_id: input.projectId,
      details: {
        task: input.task, provider: providerHost, model, tokensReserved,
        tokensReported,
        contextHash, contextChars: input.contextText.length,
        language: input.language, outcome,
      },
    });
    return r.status < 300;
  };
  const timeoutMs = envInt("AI_TIMEOUT_MS", 30000, 5000, 60000);
  let result: ProviderResult;
  try {
    result = await callProvider(
      providerUrl, providerKey, model, input, maxOutput, timeoutMs);
  } catch (err) {
    const kind = err instanceof ProviderError ? err.kind : "http";
    const auditWritten = await writeAudit(
      kind === "timeout" ? "provider-timeout" : "provider-error", null);
    console.error("ai-assistant: provider call failed", kind,
      auditWritten ? "" : "(audit row also failed)");
    // Distinct named errors (M8): a rejected provider key
    // or a provider rate limit is not a generic failure,
    // and none of them is "not configured" / cap / auth of
    // the user. auditWritten is reported, never assumed.
    const extra = { auditWritten, tokensReserved };
    if (kind === "timeout") {
      return fail(504, "ai-provider-timeout",
        "The AI provider did not answer in time; retry manually (D-301).",
        extra);
    }
    if (kind === "auth") {
      return fail(502, "ai-provider-auth-failed",
        "The AI provider rejected the configured credentials; " +
        "the owner must check the provider key.", extra);
    }
    if (kind === "rate-limited") {
      return fail(502, "ai-provider-rate-limited",
        "The AI provider rate-limited the request; retry later. " +
        "This is the provider's limit, not the project cap.", extra);
    }
    if (kind === "unreachable") {
      return fail(502, "ai-provider-unreachable",
        "The AI provider could not be reached; the deterministic " +
        "assistant remains available.", extra);
    }
    return fail(502, "ai-provider-error",
      kind === "malformed" || kind === "empty"
        ? "The AI provider returned an unreadable or empty answer."
        : "The AI provider call failed; the deterministic assistant " +
          "remains available.",
      extra);
  }
  // 8b) Reconcile (review M6): fill tokens_reported once so
  //     cap sums count GREATEST(reserved, reported). A
  //     failed reconcile does not withhold the answer (the
  //     spend already happened) but is named in the
  //     response and the audit row still carries the report.
  let tokensReconciled = false;
  if (result.reportedTokens !== null) {
    const rec = await rest(supabaseUrl, anonKey, jwt, "POST",
      "rpc/ai_usage_reconcile", {
        p_usage_id: usageId,
        p_tokens_reported: result.reportedTokens,
      });
    // 204 (return=minimal) or JSON true both mean filled;
    // JSON false = not own row / already reconciled.
    tokensReconciled = rec.status < 300 && rec.body !== false;
    if (!tokensReconciled) {
      console.error("ai-assistant: usage reconcile failed", rec.status);
    }
  }
  // 9) Audit metadata-only (D-299). If the audit row cannot
  //    be written the draft is withheld — an unaudited cloud
  //    answer is not served. Usage stays reserved either way.
  if (!(await writeAudit("ok", result.reportedTokens))) {
    console.error("ai-assistant: audit insert failed");
    return fail(502, "ai-audit-failed",
      "The AI answer was withheld because its audit row could not " +
      "be written.");
  }
  // 10) Draft-marked answer, citations passed through, and
  //     any bracketed id the model invented is named (FR-01).
  const known = new Set(input.citations.map((c) => c.id));
  const cited = [...result.text.matchAll(/\[([A-Za-z0-9._:-]{1,128})\]/g)]
    .map((m) => m[1]);
  const citedIds = [...new Set(cited.filter((id) => known.has(id)))];
  const unknownCitationIds = [...new Set(cited.filter((id) => !known.has(id)))];
  const truncated = result.text.length > 20000;
  return json(200, {
    draft: true, generated: true, task: input.task, language: input.language,
    text: truncated ? result.text.slice(0, 20000) : result.text,
    truncated,
    citations: input.citations,
    citedIds,
    unknownCitationIds,
    usage: {
      tokensReserved, tokensReported: result.reportedTokens,
      tokensReconciled,
      tokensOverReserved: result.reportedTokens === null
        ? null
        : Math.max(0, result.reportedTokens - tokensReserved),
      contextHash, contextChars: input.contextText.length,
    },
    auditAction,
  });
}

Deno.serve(async (req: Request): Promise<Response> => {
  try {
    return await handle(req);
  } catch (err) {
    // Named, honest, leak-free (M8): never a bare runtime
    // 500 page the client could misread as a known state.
    console.error("ai-assistant: unhandled",
      err instanceof Error ? err.name : "unknown");
    return fail(500, "ai-internal-error",
      "The AI assistant failed internally; the deterministic " +
      "assistant remains available.");
  }
});
