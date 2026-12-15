// SURVEM-PS-21 — HTTP + request-validation helpers for the
// ai-assistant Edge Function, split out of index.ts (file
// size). Named refusals only, nothing guessed; a cloud
// network failure is status 0 and must be named as such
// by callers (review M8), never read as empty rows.

import {
  TASKS,
  type AiRequest,
  type Citation,
  type Task,
} from "./provider.ts";

declare const Deno: {
  env: { get(name: string): string | undefined };
};

export const MAX_CONTEXT_CHARS = 32000; // mirrors 0013 CHECK
const MAX_QUESTION_CHARS = 2000;
const MAX_CITATIONS = 100;
export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CITATION_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
export function asString(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}
export function asNumber(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = Number(Deno.env.get(name));
  if (!Number.isFinite(raw) || raw <= 0) return fallback;
  return Math.min(max, Math.max(min, Math.floor(raw)));
}
export function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": Deno.env.get("AI_ALLOWED_ORIGIN") ?? "*",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}
export function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(), "Content-Type": "application/json" },
  });
}
export function fail(status: number, code: string, message: string,
  extra: Record<string, unknown> = {}): Response {
  return json(status, { error: code, message, ...extra });
}

// --- Supabase REST as the caller (anon key + user JWT, RLS on) ---

export interface RestResult { status: number; body: unknown }

export async function rest(
  supabaseUrl: string, anonKey: string, jwt: string,
  method: string, path: string, payload?: Record<string, unknown>,
): Promise<RestResult> {
  let res: Response;
  try {
    res = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
      method,
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${jwt}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
  } catch {
    // Status 0 = cloud unreachable (review M8). Callers must
    // name it as such, never as "not a member" / "not
    // enabled" / "cap reached" from an empty-looking body.
    return { status: 0, body: null };
  }
  const text = await res.text().catch(() => "");
  let body: unknown = null;
  try { body = text === "" ? null : JSON.parse(text); } catch { body = null; }
  return { status: res.status, body };
}

/** Migration 0013 not applied yet (table/RPC missing). */
export function isMissingCloudObject(r: RestResult): boolean {
  if (r.status === 404) return true;
  if (!isRecord(r.body)) return false;
  const code = asString(r.body.code) ?? "";
  return code === "PGRST205" || code === "PGRST202" || code === "42P01";
}
export function cloudUnavailable(what: string): Response {
  return fail(503, "ai-cloud-unavailable",
    `Could not reach the cloud database to ${what}; ` +
    "nothing was reserved and the provider was not called.");
}
export function restErrorMessage(r: RestResult): string {
  return isRecord(r.body) ? asString(r.body.message) ?? "" : "";
}

// --- Request validation (named refusals, nothing guessed) ---

export function parseRequest(body: unknown): AiRequest | Response {
  if (!isRecord(body)) {
    return fail(400, "ai-invalid-request", "Request body must be a JSON object.");
  }
  const projectId = asString(body.projectId) ?? "";
  if (!UUID_RE.test(projectId)) {
    return fail(400, "ai-invalid-request", "projectId must be a uuid.");
  }
  const taskRaw = asString(body.task) ?? "";
  if (!(TASKS as readonly string[]).includes(taskRaw)) {
    return fail(400, "ai-invalid-request", `task must be one of: ${TASKS.join(", ")}.`);
  }
  const task = taskRaw as Task;
  const language = asString(body.language);
  if (language !== "ar" && language !== "en") {
    return fail(400, "ai-invalid-request", "language must be 'ar' or 'en'.");
  }
  const question = (asString(body.question) ?? "").trim();
  if (question.length > MAX_QUESTION_CHARS) {
    return fail(413, "ai-request-too-large", `question exceeds ${MAX_QUESTION_CHARS} characters.`);
  }
  if (task === "query" && question === "") {
    return fail(400, "ai-invalid-request", "task 'query' requires a question.");
  }
  const contextText = asString(body.contextText);
  if (contextText === null || contextText.trim() === "") {
    return fail(400, "ai-invalid-request", "contextText is required: the deterministic core assembles it (D-297).");
  }
  if (contextText.length > MAX_CONTEXT_CHARS) {
    return fail(413, "ai-context-too-large",
      `contextText exceeds ${MAX_CONTEXT_CHARS} characters; assemble a smaller context.`,
      { limit: MAX_CONTEXT_CHARS, actual: contextText.length });
  }
  const rawCitations = body.citations ?? [];
  if (!Array.isArray(rawCitations) || rawCitations.length > MAX_CITATIONS) {
    return fail(400, "ai-invalid-request", `citations must be an array of at most ${MAX_CITATIONS}.`);
  }
  const citations: Citation[] = [];
  const seen = new Set<string>();
  for (const item of rawCitations) {
    if (!isRecord(item)) {
      return fail(400, "ai-invalid-request", "each citation needs id and label.");
    }
    const id = asString(item.id) ?? "";
    const label = asString(item.label) ?? "";
    if (!CITATION_ID_RE.test(id) || label.length > 256 || seen.has(id)) {
      return fail(400, "ai-invalid-request", "citation ids must be unique [A-Za-z0-9._:-]{1,128}, labels <= 256 chars.");
    }
    seen.add(id);
    citations.push({ id, label });
  }
  return { projectId, task, language, question, contextText, citations };
}

