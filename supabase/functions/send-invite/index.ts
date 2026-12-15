// SURVEM — invite email (Supabase Edge Function `send-invite`).
//
// Sends ONE email for ONE already-created pending project invite
// (migration 0014 `project_invites`). The invite itself is created
// by the app under RLS; this function only notifies the invitee.
// Acceptance still happens in-app through `accept_project_invite`
// after signing in with the invited address — the email carries no
// token and grants nothing by itself.
//
// Boundaries (same discipline as ai-assistant / D-122):
// - Runs as the caller: anon key + user JWT, RLS applies.
//   `service_role` is FORBIDDEN and never read here.
// - The JWT is verified against Supabase Auth, then the caller
//   must be a project ADMIN of the invite's project (checked with
//   an RLS-scoped memberships query). The invitee can read their
//   own invite under RLS, so loading the invite alone proves
//   nothing — the admin check is separate and mandatory.
// - Recipient, role and project all come from the database row,
//   never from the request body: a caller cannot mail an arbitrary
//   address or invent a project name through this function.
// - Email provider secrets (RESEND_API_KEY / INVITE_FROM_EMAIL)
//   live only in Edge Function secrets. When they are absent the
//   function answers the named unavailable state
//   `{ error: "email-not-configured" }` (503) and sends nothing;
//   the invite stays valid and visible on the invitee's dashboard.
// - A successful send writes an `invite.email` audit_log row as
//   the caller (append-only, actor = auth.uid()). If that insert
//   fails the send stands and the reply carries
//   `auditWarning: true` — surfaced, never silently dropped
//   (the established app pattern).
// - Provider error bodies are never returned or logged (they can
//   echo the recipient address); failures are named codes only.

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (req: Request) => Promise<Response>): void;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BODY_CHARS = 4096;
const RESEND_TIMEOUT_MS = 15_000;
const ROLES = ["admin", "engineer", "field"] as const;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function asString(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin":
      Deno.env.get("INVITE_ALLOWED_ORIGIN") ?? "*",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}
function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(), "Content-Type": "application/json" },
  });
}
function fail(status: number, code: string, message: string): Response {
  return json(status, { error: code, message });
}

// --- Supabase REST as the caller (anon key + user JWT, RLS on) ---

interface RestResult {
  status: number;
  body: unknown;
}

async function rest(
  supabaseUrl: string,
  anonKey: string,
  jwt: string,
  method: string,
  path: string,
  payload?: Record<string, unknown>,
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
    // Status 0 = cloud unreachable; callers name it as such, never
    // as "not an admin" / "invite not found" from an empty body.
    return { status: 0, body: null };
  }
  const text = await res.text().catch(() => "");
  let body: unknown = null;
  try {
    body = text === "" ? null : JSON.parse(text);
  } catch {
    body = null;
  }
  return { status: res.status, body };
}

/** Migration 0014 not applied yet (table missing from schema cache). */
function isMissingCloudObject(r: RestResult): boolean {
  if (r.status === 404) return true;
  if (!isRecord(r.body)) return false;
  const code = asString(r.body.code) ?? "";
  return code === "PGRST205" || code === "PGRST202" || code === "42P01";
}

function cloudUnavailable(what: string): Response {
  return fail(
    503,
    "email-cloud-unavailable",
    `Could not reach the cloud database to ${what}; no email was sent.`,
  );
}

function firstRow(body: unknown): Record<string, unknown> | null {
  return Array.isArray(body) && body.length > 0 && isRecord(body[0])
    ? body[0]
    : null;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Bilingual invite mail. Project name is user data: escaped in
 * HTML, plain in text. No token/link grants anything; the optional
 * app URL only tells the invitee where to sign in. */
function inviteEmail(projectName: string, role: string): {
  subject: string;
  text: string;
  html: string;
} {
  const appUrl = (Deno.env.get("INVITE_APP_URL") ?? "").trim();
  const signInLine = appUrl.startsWith("https://")
    ? `\nSign in at ${appUrl} with this email address to accept.\n` +
      `سجّل الدخول من ${appUrl} بهذا البريد لقبول الدعوة.\n`
    : "\nSign in to SURVEM with this email address to accept.\n" +
      "سجّل الدخول إلى SURVEM بهذا البريد لقبول الدعوة.\n";
  const subject = `SURVEM invitation: ${projectName}`;
  const text =
    `You were invited to the SURVEM project "${projectName}" ` +
    `as ${role}.\n` +
    `دُعيت إلى مشروع SURVEM «${projectName}» بدور ${role}.\n` +
    signInLine +
    "\nThe invitation will appear on your dashboard after sign-in. " +
    "If you were not expecting this, you can ignore this email.\n" +
    "ستظهر الدعوة في لوحتك بعد تسجيل الدخول. " +
    "إن لم تكن تتوقعها، يمكنك تجاهل هذا البريد.\n";
  const safeProject = escapeHtml(projectName);
  const safeRole = escapeHtml(role);
  const safeUrl = escapeHtml(appUrl);
  const htmlSignIn = appUrl.startsWith("https://")
    ? `<p>Sign in at <a href="${safeUrl}">${safeUrl}</a> with this ` +
      `email address to accept.<br>` +
      `سجّل الدخول من <a href="${safeUrl}">${safeUrl}</a> ` +
      `بهذا البريد لقبول الدعوة.</p>`
    : "<p>Sign in to SURVEM with this email address to accept.<br>" +
      "سجّل الدخول إلى SURVEM بهذا البريد لقبول الدعوة.</p>";
  const html =
    `<p>You were invited to the SURVEM project ` +
    `<strong>${safeProject}</strong> as ${safeRole}.<br>` +
    `دُعيت إلى مشروع SURVEM «${safeProject}» بدور ${safeRole}.</p>` +
    htmlSignIn +
    "<p>The invitation will appear on your dashboard after sign-in. " +
    "If you were not expecting this, you can ignore this email.<br>" +
    "ستظهر الدعوة في لوحتك بعد تسجيل الدخول. " +
    "إن لم تكن تتوقعها، يمكنك تجاهل هذا البريد.</p>";
  return { subject, text, html };
}

// --- Handler ---

async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders() });
  }
  if (req.method !== "POST") {
    return fail(405, "email-method-not-allowed", "POST only.");
  }
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  if (supabaseUrl === "" || anonKey === "") {
    return fail(
      503,
      "email-cloud-not-ready",
      "Function is missing SUPABASE_URL / SUPABASE_ANON_KEY.",
    );
  }

  // 1) Verify the user JWT against Auth (authoritative, not a
  //    local decode). No JWT, no anything.
  const authHeader = req.headers.get("Authorization") ?? "";
  const jwt = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";
  if (jwt === "") {
    return fail(401, "email-unauthorized", "Missing bearer token.");
  }
  const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${jwt}` },
  }).catch(() => null);
  if (userRes === null || userRes.status >= 500) {
    // Auth unreachable is not an invalid session.
    return fail(
      503,
      "email-auth-unavailable",
      "Could not verify the session with the auth service; retry.",
    );
  }
  if (!userRes.ok) {
    return fail(401, "email-unauthorized", "Invalid or expired session.");
  }
  const userBody: unknown = await userRes.json().catch(() => null);
  const userId = isRecord(userBody) ? asString(userBody.id) ?? "" : "";
  if (!UUID_RE.test(userId)) {
    return fail(401, "email-unauthorized", "Invalid or expired session.");
  }

  // 2) Parse + validate the bounded request: an invite id only.
  //    Recipient/role/project are read from the row below.
  const raw = await req.text();
  if (raw.length > MAX_BODY_CHARS) {
    return fail(413, "email-request-too-large", "Request body too large.");
  }
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  const inviteId = isRecord(parsed) ? asString(parsed.inviteId) ?? "" : "";
  if (!UUID_RE.test(inviteId)) {
    return fail(400, "email-invalid-request", "inviteId must be a uuid.");
  }

  // 3) Load the invite under RLS as the caller. Admins see their
  //    project's invites; the invitee sees their own — so this row
  //    alone does not authorize sending (step 4 decides). A missing
  //    invite and one the caller may not see look identical.
  const inviteRes = await rest(
    supabaseUrl,
    anonKey,
    jwt,
    "GET",
    `project_invites?select=id,project_id,email,role,status` +
      `&id=eq.${inviteId}`,
  );
  if (isMissingCloudObject(inviteRes)) {
    return fail(
      503,
      "email-cloud-not-ready",
      "Migration 0014 is not applied yet.",
    );
  }
  if (inviteRes.status === 0 || inviteRes.status >= 300) {
    return cloudUnavailable("load the invite");
  }
  const invite = firstRow(inviteRes.body);
  if (invite === null) {
    return fail(404, "invite-not-found", "Invite not found.");
  }
  const projectId = asString(invite.project_id) ?? "";
  const email = asString(invite.email) ?? "";
  const role = asString(invite.role) ?? "";
  const status = asString(invite.status) ?? "";
  if (
    !UUID_RE.test(projectId) ||
    email === "" ||
    !(ROLES as readonly string[]).includes(role)
  ) {
    return fail(503, "email-invite-invalid", "The invite row is unreadable.");
  }
  if (status !== "pending") {
    return fail(
      409,
      "invite-not-pending",
      "Invite is no longer pending; no email was sent.",
    );
  }

  // 4) Caller must be a project admin of the invite's project
  //    (RLS-scoped membership query as the caller).
  const memberRes = await rest(
    supabaseUrl,
    anonKey,
    jwt,
    "GET",
    `memberships?select=role&project_id=eq.${projectId}` +
      `&user_id=eq.${userId}`,
  );
  if (memberRes.status === 0 || memberRes.status >= 300) {
    return cloudUnavailable("check project membership");
  }
  const member = firstRow(memberRes.body);
  if (member === null || asString(member.role) !== "admin") {
    return fail(
      403,
      "invite-not-admin",
      "Only a project admin can send invite email.",
    );
  }

  // 5) Provider configured? Absent secrets are the named
  //    unavailable state — checked only after authorization, so an
  //    unauthorized caller learns nothing about the configuration.
  const resendKey = (Deno.env.get("RESEND_API_KEY") ?? "").trim();
  const fromEmail = (Deno.env.get("INVITE_FROM_EMAIL") ?? "").trim();
  if (resendKey === "" || fromEmail === "") {
    return fail(
      503,
      "email-not-configured",
      "Invite email is not configured on this deployment " +
        "(RESEND_API_KEY / INVITE_FROM_EMAIL secrets are absent). " +
        "The invite itself is valid and appears on the invitee's " +
        "dashboard after sign-in.",
    );
  }

  // Project name for the mail (RLS: caller is a member). A failed
  // read degrades to a generic name, never blocks the send.
  const projectRes = await rest(
    supabaseUrl,
    anonKey,
    jwt,
    "GET",
    `projects?select=name&id=eq.${projectId}`,
  );
  const project = firstRow(projectRes.body);
  const projectName = asString(project?.name) ?? "SURVEM project";

  // 6) Send via Resend. The key is a server secret; it never
  //    reaches the client and provider bodies are never echoed.
  const mail = inviteEmail(projectName, role);
  let sendRes: Response;
  try {
    sendRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [email],
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
      }),
      signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
    });
  } catch {
    return fail(
      502,
      "email-provider-unreachable",
      "Could not reach the email provider; no email was sent.",
    );
  }
  if (!sendRes.ok) {
    // Drain without reading into any reply/log.
    await sendRes.text().catch(() => "");
    return fail(
      502,
      "email-provider-error",
      "The email provider refused the send; no email was sent. " +
        "Check the provider account and the verified sender domain.",
    );
  }
  const sendBody: unknown = await sendRes.json().catch(() => null);
  const providerId = isRecord(sendBody) ? asString(sendBody.id) : null;

  // 7) Audit as the caller. Failure does not unsend the mail; it
  //    is named in the reply instead.
  const auditRes = await rest(supabaseUrl, anonKey, jwt, "POST", "audit_log", {
    actor: userId,
    action: "invite.email",
    table_name: "project_invites",
    record_id: inviteId,
    project_id: projectId,
    details: { email, role, provider: "resend", providerId },
  });
  const auditWarning = auditRes.status === 0 || auditRes.status >= 300;

  return json(200, {
    sent: true,
    inviteId,
    email,
    auditWarning,
  });
}

Deno.serve(handle);
