# send-invite — invite email (Edge Function, NOT deployed)

Status: **code-complete, not deployed.** No Resend account/key or
verified sender domain exists yet; until the owner completes the
steps below the function (once deployed) answers the named
`email-not-configured` and the app says so — invites still work
through the invitee's dashboard banner (migration 0014).

## What it does

One POST endpoint. The app creates the pending invite under RLS
first; an admin then presses **Send email** on that pending invite
in the members panel, which calls
`supabase.functions.invoke("send-invite", { body: { inviteId } })`.

The function, in order:

1. Verifies the caller's JWT against Supabase Auth.
2. Loads the invite under RLS as the caller (anon key + JWT;
   `service_role` is forbidden and never read). Missing/invisible
   invite → `invite-not-found` 404; non-pending → `invite-not-pending`
   409.
3. Checks the caller is a **project admin** of the invite's project
   (RLS-scoped `memberships` query) → otherwise `invite-not-admin`
   403. (The invitee can read their own invite, so step 2 alone
   authorizes nothing.)
4. If `RESEND_API_KEY` / `INVITE_FROM_EMAIL` secrets are absent →
   `{ error: "email-not-configured" }` 503, nothing sent.
5. Sends a bilingual (Arabic/English) email via the Resend API to
   the invite row's address — recipient, role and project name come
   from the database, never from the request body. The email
   carries no token and grants nothing; acceptance still happens
   in-app after signing in with the invited address.
6. Writes an `invite.email` `audit_log` row as the caller. If that
   insert fails, the send stands and the reply carries
   `auditWarning: true`.

Success `200`: `{ sent: true, inviteId, email, auditWarning }`.

Named errors (`{ error, message }`): `email-unauthorized` 401,
`email-invalid-request` 400, `invite-not-admin` 403,
`invite-not-found` 404, `invite-not-pending` 409,
`email-request-too-large` 413, `email-method-not-allowed` 405,
`email-provider-error` / `email-provider-unreachable` 502,
`email-not-configured` (secrets absent) / `email-cloud-not-ready`
(migration 0014 missing or runtime env absent) /
`email-cloud-unavailable` / `email-auth-unavailable` /
`email-invite-invalid` 503. Provider error bodies are never
returned or logged.

## Secrets (owner sets these; none exist today)

| Secret | Meaning |
|---|---|
| `RESEND_API_KEY` | Resend API key from the owner's Resend account. Server-side only; never in the app, `.env.local`, or repo |
| `INVITE_FROM_EMAIL` | Sender on a domain verified in Resend, e.g. `SURVEM <invites@your-domain>` |
| `INVITE_APP_URL` | Optional `https://` app URL named in the email as where to sign in |
| `INVITE_ALLOWED_ORIGIN` | Optional CORS origin, default `*` (bearer-token API, no cookies); set to the app origin once known |

`SUPABASE_URL` / `SUPABASE_ANON_KEY` are provided by the Edge
Functions runtime. Do **not** add `SUPABASE_SERVICE_ROLE_KEY` usage.

## Owner deployment steps (in this order)

1. Apply `supabase/migrations/0014_members_invites.sql` if not yet
   applied (member management depends on it).
2. Create a Resend account in the owner's name, verify the sending
   domain (SPF/DKIM DNS records Resend shows), and create an API
   key scoped to sending.
3. Set secrets: `supabase secrets set RESEND_API_KEY=...
   INVITE_FROM_EMAIL=... INVITE_APP_URL=...` (or dashboard →
   Edge Functions → Secrets). Never commit these values anywhere.
4. Deploy: `supabase functions deploy send-invite` (keep the
   default JWT verification on; the function also verifies the JWT
   itself).
5. Smoke-test with a throwaway project/invite: admin sends → mail
   arrives, `invite.email` audit row exists; non-admin and invitee
   calls get `invite-not-admin`; removing a secret returns
   `email-not-configured` and the panel names it.

## Turning it off

Delete the `RESEND_API_KEY` / `INVITE_FROM_EMAIL` secrets (function
answers `email-not-configured`, panel names it, invites keep working
via the dashboard) or undeploy the function (panel names the
function as unavailable).
