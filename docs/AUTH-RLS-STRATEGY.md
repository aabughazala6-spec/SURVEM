# Auth + RLS strategy — SURVEM (decision D-01)

**Status: strategy only.** Auth wiring is done (the app can sign users in
and out and uses the session id as the acting user), but **no Postgres
tables and no RLS policies exist yet** in the Supabase project. Nothing
here is enforced anywhere. The RLS review — the remaining half of the
PS-01 Security Gate — stays open until the tables and policies below
exist and are tested. This document records the intended design so the
later step builds exactly this, and so nobody mistakes "Auth wired"
for "cloud secured".

## Where things stand

- Supabase Auth is wired: `lib/supabase.ts` (anon-key browser client),
  `lib/auth.ts` (session functions), `components/AuthProvider.tsx`
  (session → store acting user), `components/AuthForm.tsx` (sign-in /
  sign-up / sign-out). Verified live against the project (see below).
- All data still lives in local Dexie. Signing in changes *who* the
  local data layer acts as; it does not move, copy, or sync any data.
  The app must not claim sync exists — there is no sync code.
- The anon key is the only key the app ever uses. The **service_role
  key must never appear in the app, the browser, or any file**: it
  bypasses RLS. It is not requested, not stored, and not needed for
  anything the app does.

## Intended cloud tables (to be created in a later step)

One table per local model, same fields, same meaning:

| Table | Key columns |
|---|---|
| `projects` | `id uuid PK`, `name text`, `description text?`, `status text`, `created_by uuid` (= Auth user id), `created_at`, `updated_at` |
| `datasets` | `id uuid PK`, `project_id uuid FK → projects`, `name text`, `type text` (closed enum), `status text`, `version int`, `owner_id uuid`, `source jsonb`, `created_at`, `updated_at` |
| `memberships` | `id uuid PK`, `project_id uuid FK → projects`, `user_id uuid`, `role text` (`admin \| engineer \| field`), `created_at`, `updated_at` |
| `audit_log` | `id uuid PK`, `actor uuid`, `action text`, `table_name text`, `record_id uuid`, `project_id uuid?`, `at timestamptz` — append-only (see below) |

## Intended RLS policies (all keyed on `auth.uid()` + membership)

RLS is enabled on every table; there is no open policy. The local
§6.3 matrix (decision D-04) is mirrored in Postgres, so the cloud
enforces what the data layer already enforces locally:

- **projects — select:** the caller is a member of the project
  (`exists (select 1 from memberships m where m.project_id = projects.id
  and m.user_id = auth.uid())`). Non-members see nothing — not even
  existence (the AC-07 discipline, server-side).
- **projects — insert:** the local bootstrap rule (owner decision
  2026-12-04, O-1): a user may create a project only if they hold no
  memberships at all, or are an admin in at least one project;
  engineer/field-only users may not create projects. The insert must
  set `created_by = auth.uid()`, and the creator's admin `memberships`
  row is written in the same transaction (a project never exists
  without its admin — same rule as the local layer).
- **projects — update/delete:** only a member with role `admin` on
  that project. (Delete stays forbidden in the app — archive only,
  §5.2 — so no delete policy is needed for the app's role; if one is
  added later it is admin-only.)
- **datasets — select:** member of the parent project (any role).
- **datasets — insert/update:** member with role `admin` or
  `engineer` on the parent project; `field` is read-only.
- **datasets — update on an archived parent:** denied (the F-03
  freeze, mirrored server-side).
- **memberships — select:** member of the project (so the UI can show
  who is on it).
- **memberships — insert/update/delete:** only a member with role
  `admin` on that project; the last admin cannot be removed or
  demoted (same guard as the local layer).
- **audit_log — insert:** any authenticated user (the app writes one
  row per mutating operation, with `actor = auth.uid()`); **select:**
  project admins only; **update/delete:** nobody (append-only).

## Audit trail design pointer

`audit_log` is the record the Security Gate names. One row per
mutating operation (create/update/archive/unarchive of a project or
dataset, membership changes), written by the app alongside the change.
`actor` is always `auth.uid()` — never a client-supplied id — so a
row cannot be forged for another user. The table has no update or
delete policy at all, so history cannot be rewritten through the API.

## What must happen before the Security Gate can close

1. Create the four tables above in the Supabase project.
2. Enable RLS on all four and add the policies above.
3. Test the policies with at least two users (admin / engineer /
   field / non-member) against every operation — the same matrix the
   local P-06 tests prove, re-proved server-side.
4. Review the audit trail (rows are written, actors are `auth.uid()`,
   nothing can be updated or deleted).
5. Only then does the RLS review — the deferred half of the PS-01
   Security Gate — get marked reviewed. Until then the gate stays
   conditional, exactly as recorded when PS-01 was closed.

## Live verification of Auth wiring (2026-12-04)

With the anon key injected into the process environment at runtime
from the secure vault (fresh surrogate per run, never written to a
file, never printed — see the README), the probe
`scripts/live-auth-probe.ts` confirmed against the live project:
`getSession()` returns a null session without error, and a sign-in
with dummy credentials returns the expected invalid-credentials
error. No user account was created. The dev server boots with the
key injected and renders the auth UI.
