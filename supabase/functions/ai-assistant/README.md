# ai-assistant — SURVEM-PS-21 cloud path (scaffolding, NOT deployed)

Status: **draft scaffolding only.** No provider is chosen, no provider
account or key exists, migration `0013_ai_assistant.sql` is **not
applied**, and this function is **not deployed**. The deterministic
assistant is the always-available path (D-290 hybrid); this cloud path
stays off until the owner completes the steps below.

**Blocking prerequisite — P-02 provider-terms check (D-304), still
pending.** Before any deployment, check the chosen provider's terms
live and record them in the PS-21 spec §10.4: request retention,
training on submitted data (required: **no training**), deletion,
processing region, pricing and rate limits, and Arabic quality on real
samples. Do not deploy against a provider whose terms have not been
checked; project data (client names, site coordinates in context,
field notes) would leave Egypt to that provider (D-292).

## What it does

One POST endpoint. It explains QA issues, summarises a stored report,
suggests next steps, or answers a question — from a `contextText` the
client assembled (in the honest client, the deterministic core,
D-297; the server cannot verify that origin in v1 — see the declared
residual below). It never calculates, never
writes a record (D-294); its only database inserts are the `ai_usage`
cap reservation and the metadata-only `ai.query` / `ai.explain` audit
row (D-299, no prompt/response text stored).

Request (bearer JWT of the signed-in user required):

```json
{
  "projectId": "<uuid>",
  "task": "explain-qa | summarize-report | next-steps | query",
  "language": "ar | en",
  "question": "optional, required for task=query, <= 2000 chars",
  "contextText": "client-assembled records text, <= 32000 chars (origin not server-verifiable, see residual)",
  "citations": [{ "id": "qa-issue-12", "label": "shown to the user" }]
}
```

Citation labels are returned to the client untouched and are **not**
sent to the provider (only ids are, for `[id]` citation). Record
content inside `contextText` is fenced as untrusted data (D-303).

Success `200`: `{ draft: true, generated: true, task, language, text,
truncated, citations, citedIds, unknownCitationIds, usage:
{ tokensReserved, tokensReported, tokensReconciled,
tokensOverReserved, contextHash, contextChars }, auditAction }`.
`unknownCitationIds` names any bracketed id the model invented — the
UI must surface it, not hide it (FR-01). `tokensReconciled: false`
with a non-null `tokensReported` means the reconcile write failed
and must be surfaced, not hidden.

Named errors (`{ error, message, ... }`, distinct by cause — review
M8; a cloud/provider failure is never reported as not-configured,
not-a-member, not-enabled, or cap-reached): `ai-unauthorized` 401,
`ai-invalid-request` 400, `ai-not-member` / `ai-role-denied` /
`ai-not-enabled` 403, `ai-request-too-large` / `ai-context-too-large`
413, `ai-cap-exceeded` 429 (project/user caps only),
`ai-provider-error` / `ai-provider-auth-failed` /
`ai-provider-rate-limited` / `ai-provider-unreachable` /
`ai-audit-failed` 502, `ai-provider-unavailable` (secrets absent) /
`ai-provider-misconfigured` (secrets present but invalid) /
`ai-cloud-not-ready` (migration 0013 missing) /
`ai-cloud-unavailable` / `ai-auth-unavailable` /
`ai-usage-unavailable` / `ai-settings-invalid` 503,
`ai-provider-timeout` 504, `ai-method-not-allowed` 405,
`ai-usage-reserve-failed` / `ai-internal-error` 500. Provider-error
responses carry `auditWritten` so a failed audit row is named too.

## How the gates work (in order)

1. **JWT verified** against Supabase Auth (`/auth/v1/user`). Every
   database call then runs as that user — anon key + user JWT, RLS
   applies. `service_role` is forbidden (D-122) and never read.
2. **Membership + role**: admin/engineer member of `projectId` only
   (D-302). Non-member and nonexistent project are indistinguishable.
3. **Per-project opt-in** (D-292): `ai_project_settings.enabled` must
   be `true` (default off; admin-only write). Missing migration →
   `ai-cloud-not-ready`; not opted in → `ai-not-enabled`.
4. **Provider configured**: absent secrets →
   `ai-provider-unavailable`; present-but-invalid →
   `ai-provider-misconfigured`. Both before any usage is reserved.
5. **Caps** (D-300): pre-check via the aggregate `ai_usage_today` RPC,
   then a reservation row is inserted into `ai_usage` **before** the
   provider call. The database trigger re-checks opt-in, role, and
   caps under per-project/per-user advisory locks and forces the UTC
   day, so concurrent requests cannot race past a cap and a provider
   failure still counts (no uncounted retries against the bill).
   Reserved tokens are a conservative estimate on the exact prompt
   sent (2 tokens per 3 chars — Arabic/digits/ids tokenise denser
   than English prose) plus the full max-output allowance;
   per-request ceiling 24,000. After the call, provider-reported
   tokens are reconciled once into `ai_usage.tokens_reported`
   (`ai_usage_reconcile` RPC) and cap sums count the greater of
   reserved/reported, so an under-estimate still counts from the
   next request on. Defaults: 100 requests / 500k tokens per
   project per UTC day, 50 / 250k per user (user totals count
   across all their projects); hard CHECK ceilings are 10x the
   defaults (1,000 / 5M). **Admin/owner conflation (declared):**
   there is no project-owner role distinct from `admin`, and the
   bill lands on the provider-account holder. Any admin may
   enable/disable/lower caps; raising a cap **above the default**
   requires the project creator (`projects.created_by`, the owner
   proxy — `ai-cap-raise-owner-only` otherwise), and every toggle
   or cap change is written to `audit_log` as `ai.settings` by a
   database trigger, never silently. Re-set defaults with real
   pricing at P-02.
6. **Provider call** with timeout (default 30s), fixed system prompt,
   fenced records. Provider error bodies are never returned or logged.
7. **Audit**: `ai.query` (task=query) or `ai.explain`, metadata only,
   bound by trigger to the reservation row. If the audit insert
   fails, the draft is withheld (`ai-audit-failed`).

### Declared residual — the server cannot verify context origin (v1)

Plainly: **context assembly and minimization happen client-side, and
the server cannot verify either.** What the server does verify, on
every request, is: the caller's JWT (identity), admin/engineer
membership of the named project, that project's opt-in, the size
caps, the daily request/token caps (reserved before the provider
call), and it writes the metadata-only audit row. What it **cannot**
verify in v1 is that `contextText` actually came from that project's
real records, or that the client-side minimization (D-292/D-297:
summaries and capped excerpts, never raw dumps) actually happened.
A member with direct API access and a valid JWT can therefore send
fabricated or unminimized context text — including text that is not
from the project at all — up to the size and daily caps, and the
provider will answer about it. The citations in the reply prove only
that the model echoed ids the client supplied, not that those
records exist.

Why this is bounded, not open: the caller must already be an
admin/engineer member of a project an admin explicitly opted in;
spend is capped per project and per user per day and reserved before
the call; every call is audit-logged with actor, project, task, and
context hash (not text); the reply is draft-marked and the function
writes no engineering record (D-294), so fabricated context can
produce a misleading draft, never a record, approval, or number the
engine stands behind. What it can still do is waste capped provider
spend and send arbitrary text to the provider under the project's
opt-in — that is the residual the owner accepts by enabling a
project, and the in-app disclosure must not claim server-verified
minimization. Closing it properly means server-side context assembly
from records the server reads under RLS (a later spec decision, not
a v1 patch); until then, do not describe D-292 minimization as
server-enforced.

Other declared residuals: a member with direct API access can insert
their own `ai_usage` rows without calling the provider (attributable,
cap-bounded, buys no provider access; audit omission on that path is
possible, forgery is not). Settings toggles/cap changes ARE audited
(`ai.settings`, trigger-written, old/new values; direct inserts of
that action are refused). If the project creator has left, caps
cannot be raised above the defaults until ownership is modelled —
lowering/disabling always remains available to any admin.

## Secrets (owner sets these; none exist today)

| Secret | Meaning |
|---|---|
| `AI_PROVIDER_URL` | Full chat-completions endpoint URL, `https:` only (http allowed only for localhost mock testing) |
| `AI_PROVIDER_KEY` | Provider API key from the owner's provider account (D-291). Server-side only; never in the app, `.env.local`, or repo |
| `AI_MODEL` | Model id chosen by Arabic/English samples at P-02 |
| `AI_TIMEOUT_MS` | Optional, default 30000, clamped 5000–60000 |
| `AI_MAX_OUTPUT_TOKENS` | Optional, default 1500, clamped 256–4000 |
| `AI_ALLOWED_ORIGIN` | Optional CORS origin, default `*` (bearer-token API, no cookies); set to the app origin once known |

`SUPABASE_URL` / `SUPABASE_ANON_KEY` are provided by the Edge
Functions runtime. Do **not** add `SUPABASE_SERVICE_ROLE_KEY` usage.

The adapter (`callProvider` in `provider.ts`) speaks the
OpenAI-compatible chat-completions shape (`{model, messages,
max_tokens}` → `choices[0].message.content`, `usage.total_tokens`).
If the P-02 provider differs, change that one function — after the
terms check, with the change reviewed.

## Owner deployment steps (after P-02, in this order)

1. Complete P-02 (terms/pricing/Arabic samples) and record it in the
   PS-21 spec §10.4. Create the provider account in the owner's name
   with a monthly spend cap at the provider, if offered.
2. Apply `supabase/migrations/0013_ai_assistant.sql` in the Supabase
   dashboard SQL editor, then run its verification queries and
   live-matrix probes (listed at the end of the migration).
3. Set secrets: `supabase secrets set AI_PROVIDER_URL=... AI_MODEL=...
   AI_PROVIDER_KEY=...` (or dashboard → Edge Functions → Secrets).
   Never commit these values anywhere.
4. Deploy: `supabase functions deploy ai-assistant` (keep the default
   JWT verification on; the function also verifies the JWT itself).
5. Smoke-test with a throwaway project: opt in as admin, run each
   task, confirm the `ai_usage` + `audit_log` rows, confirm Field and
   non-member refusals, confirm a tiny cap produces `ai-cap-exceeded`,
   and confirm removing a secret returns `ai-provider-unavailable`.
6. Only then enable opt-in on a real project (admin action, after the
   in-app privacy disclosure, D-292).

## Turning it off

Per project: set `ai_project_settings.enabled = false` (admin, in-app
or SQL with `updated_by` set to an admin — the audit trigger records
it) — immediate, history kept. Globally: delete the
`AI_PROVIDER_*` secrets (function answers `ai-provider-unavailable`)
or undeploy the function. The deterministic assistant is unaffected
either way.
