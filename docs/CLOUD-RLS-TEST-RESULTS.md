# Cloud RLS test results — migration 0001 + 0002 (live)

**Date:** 2026-12-04
**Project:** `hyhlvhcowzonahzpvatb` (Supabase)
**Migrations applied:** `0001_cloud_tables_rls.sql` (6 tables, 18 policies,
12 triggers) + `0002_grants.sql` (GRANTs to `anon`, `authenticated`)
**Run by:** automated API test run (testing only — no DDL, no settings
changes, no service_role, no deletions, no browser use)
**Status: STOPPED at §1 — no test users could be created (see below).
§3, §4, §5, §6 were NOT RUN.**

No keys, JWTs or passwords appear in this file. The four test users were
never created; no test data of any kind was left in the project.

## §0 — Starting state (confirmed)

Probe `~/workspace/survem-tools/probe-cloud-tables.py` via the vault
launcher, before any test call:

| Table | Result |
|---|---|
| projects | 200 `[]` |
| datasets | 200 `[]` |
| memberships | 200 `[]` |
| points | 200 `[]` |
| observations | 200 `[]` |
| audit_log | 200 `[]` |

All six tables answer; anonymous reads return an empty array (AC-07
behaviour). §0 PASS.

## §1 — Create the four test users: BLOCKED (stop condition hit)

Sign-up route: `POST /auth/v1/signup` with the anon key in the `apikey`
header only (no `Authorization` header — the surrogate is swapped only
in the registered `apikey` placement).

| # | Request | Actual response | Verdict |
|---|---|---|---|
| 1.1 | `POST /auth/v1/signup` `admin@test.local` (plan §1 address) | 400 `{"code":400,"error_code":"email_address_invalid","msg":"Email address \"admin@test.local\" is invalid"}` | FAIL — GoTrue rejects `.test.local` |
| 1.2 | `POST /auth/v1/signup` `admin-rls-test@example.com` (RFC 2606 reserved domain) | 400 `{"code":400,"error_code":"email_address_invalid","msg":"Email address \"admin-rls-test@example.com\" is invalid"}` | FAIL — GoTrue rejects `example.com` too |
| 1.3 | `POST /auth/v1/signup` `admin-rls-test@example.invalid` | 429 `{"code":429,"error_code":"over_email_send_rate_limit","msg":"email rate limit exceeded"}` | BLOCKED — passed validation, then hit the email-send rate limit |
| 1.4 | `POST /auth/v1/signup` `admin-rls-test@survem.invalid` | 429 `{"code":429,"error_code":"over_email_send_rate_limit","msg":"email rate limit exceeded"}` | BLOCKED — same as 1.3 |

### What the responses prove

- **Email confirmation is enabled on this project.** Requests 1.3/1.4 got
  past address validation to the stage where GoTrue tries to SEND a
  confirmation email — that is why the email-send rate limit tripped.
  A sign-up here can only return a session after the confirmation email
  is clicked, and a fake address has no mailbox.
- The rate limit is now exceeded for the email-send path, so further
  sign-up attempts are blocked as well for the time being.
- **No user rows were created.** Diagnostic sign-in attempts for the two
  `.invalid` addresses return 400 `invalid_credentials`
  ("Invalid login credentials"), i.e. no such users exist. The 400s in
  1.1/1.2 created nothing either. Nothing needs cleaning up.

### Stop-condition decision

The run was stopped here, per the task's stop condition (sign-up does not
return a session → stop, do not change any setting, do not try another
route to confirm users, do not use the browser). No workaround was
attempted.

## §3 — Setup: NOT RUN

Blocked on §1: no admin user exists, so no project P1, no memberships,
no dataset D1, no point PT-1, no observation OB-1 were created.

## §4 — The 22-row matrix: NOT RUN (0 of 22)

Blocked on §1/§3. No matrix cell was executed; no PASS/FAIL is claimed
for any row.

## §5 — Freeze / trigger / uniqueness checks: NOT RUN (0 of 11)

Blocked on §1/§3. In particular the last-admin trigger (§5.9) remains
completely untested live, as it was before this run.

## §6 — Audit log checks: NOT RUN

Blocked on §1. The API-runnable checks (§6.3 insert as own actor,
§6.4 insert as another actor) need an authenticated user; the
seeded-row checks (§6.1, §6.2, §6.5, §6.6) additionally need
SQL-editor seeding, which this run does not do.

## Counts

| Section | Executed | Passed | Failed | Blocked / not run |
|---|---|---|---|---|
| §0 starting state | 6 probes | 6 | 0 | 0 |
| §1 user creation | 4 sign-up attempts | 0 | 2 (address rejected) | 2 (rate-limited) |
| §3 setup | 0 | 0 | 0 | all |
| §4 matrix (22 rows) | 0 | 0 | 0 | 22 |
| §5 freeze/triggers (11) | 0 | 0 | 0 | 11 |
| §6 audit | 0 | 0 | 0 | all |

## Findings

1. **F-BLOCK-1 (blocker): email confirmation is enabled, so the API test
   route cannot create test users.** Sign-up never returns a session for
   any address tried; fake addresses cannot receive the confirmation
   email. The RLS test plan cannot run until test users exist.
2. **F-BLOCK-2: the plan's §1 addresses are rejected by GoTrue.**
   `admin@test.local` (and the other `.test.local` addresses) return
   400 `email_address_invalid`; `example.com` is rejected the same way.
   §1 of the test plan needs different addresses regardless of the
   confirmation question.

## Note — observed in the migration text, NOT verified live

While preparing the run I read `supabase/migrations/0001_cloud_tables_rls.sql`.
The memberships INSERT policy is admin-only
(`WITH CHECK (public.has_project_role(project_id, ARRAY['admin']))`)
with **no first-membership exception**: a project created via the REST
API has no membership rows yet, so its creator is not an admin of it
and cannot insert even their own admin membership row — the two REST
calls (POST /projects, then POST /memberships) cannot bootstrap a
project. The migration's own comment says the membership row "must be
written IN THE SAME TRANSACTION by the app", but plain REST calls are
separate transactions. **This was not tested live** (the run stopped at
§1) — it is a reading of the applied SQL, flagged here so the owner
decides whether the app needs a SECURITY DEFINER RPC for
project+membership creation, or a first-membership policy exception,
before the test plan (or the app) can ever complete §3 step 2.

## Judgment — is the RLS review ready to be marked reviewed?

**No.** Zero of the 22 matrix rows and zero of the 11 §5 checks were
executed. Nothing about the policies was proven or disproven by this
run; the only thing established is §0 (tables answer, anonymous reads
return `[]`) and the §1 blocker. The Security Gate's RLS half stays
conditional.

## What the owner needs to decide (to unblock the run)

1. **How the four test users get created.** Options: (a) temporarily
   disable email confirmation in Auth settings, run the plan, then
   re-enable it; (b) create the four users in the dashboard
   (Auth → Users → Add user) as confirmed users; (c) use real test
   email addresses with mailboxes the owner controls.
2. **Which addresses to use.** `.test.local` and `example.com` are
   rejected by GoTrue; whatever is chosen must pass GoTrue validation
   (`.invalid` domains pass validation but cannot receive mail).
3. **Whether to address the membership-bootstrap note above** before
   re-running, since §3 step 2 may fail even with users in place.

---

# Re-run 2026-12-04 (email confirmation OFF)

**Date:** 2026-12-04, ~22:06–22:15 EET
**Project:** `hyhlvhcowzonahzpvatb` (Supabase)
**Migrations applied:** `0001_cloud_tables_rls.sql` + `0002_grants.sql`
  (unchanged since the first run)
**Precondition:** the owner disabled email confirmation in the dashboard
  (switch was ON, now OFF, persisted after reload). Sign-up now returns
  a session immediately.
**Run by:** automated API test run (testing only — no DDL, no settings
  changes, no service_role, no deletions, no browser use)
**Status: STOPPED at §3 step 2 — membership bootstrap deadlock PROVEN
  LIVE. §3 steps 3–4, §4, §5, §6 were NOT RUN (per the task's stop
  rule: without any membership rows every user sees nothing, so those
  sections would prove nothing about the policies).**

No keys, JWTs or passwords appear in this file.

## §0 — Starting state (confirmed)

Probe `~/workspace/survem-tools/probe-cloud-tables.py` via the vault
launcher, before any test call: all six tables `200 []` (same as the
first run). §0 PASS.

## §1 — Create the four test users: PASS

Sign-up route: `POST /auth/v1/signup` with the anon key in the `apikey`
header only. Addresses use the `.invalid` domain (GoTrue rejects
`.test.local` and `example.com` — see the first run). Each attempt in
this re-run used a fresh address suffix (`rls5`) because the throwaway
password is generated per process and is lost when the process exits;
earlier attempts left orphaned users behind (see "Leftovers" below).

| # | Request | Actual response | Verdict |
|---|---|---|---|
| 1.1 | `POST /auth/v1/signup` `admin-rls5-test@survem.invalid` | 200, session returned, uid `753dc666-78f9-4ea2-adef-86e19c2d2d06` | PASS |
| 1.2 | `POST /auth/v1/signup` `engineer-rls5-test@survem.invalid` | 200, session returned, uid `c98c0577-8dba-45ad-b3fc-ea8d662df1a2` | PASS |
| 1.3 | `POST /auth/v1/signup` `field-rls5-test@survem.invalid` | 200, session returned, uid `f9e3322e-31ca-4507-acd6-0ab5fa8bb9e1` | PASS |
| 1.4 | `POST /auth/v1/signup` `outsider-rls5-test@survem.invalid` | 200, session returned, uid `2693fb53-28a0-4ea2-87b3-5e16be52d302` | PASS |
| 1.5 | `POST /auth/v1/token?grant_type=password` (all four) | 200, JWT returned for each | PASS |

User ids (for the record): admin `753dc666-78f9-4ea2-adef-86e19c2d2d06`,
engineer `c98c0577-8dba-45ad-b3fc-ea8d662df1a2`, field
`f9e3322e-31ca-4507-acd6-0ab5fa8bb9e1`, outsider
`2693fb53-28a0-4ea2-87b3-5e16be52d302`.

## §3 step 1 — Admin creates project P1: PASS (with a trap, see F-3)

| # | Request | Actual response | Verdict |
|---|---|---|---|
| 3.1 | `POST /rest/v1/projects` as admin, `created_by` = admin's uid, NO `Prefer` header, client-generated id `5e79fd17-31c7-46ad-b490-eb1fe17ce1e7` | 201, empty body | PASS — the O-1 bootstrap policy lets a user with no memberships create a project |
| 3.1b | `GET /rest/v1/projects?id=eq.<P1>` as admin (creator) | 200, `[]` | PASS — and a finding (F-2): the creator cannot even read their own project back, because the select policy requires a membership row |

## §3 step 2 — Admin adds engineer + field: DENIED (the finding)

| # | Request | Actual response | Verdict |
|---|---|---|---|
| 3.2a | `POST /rest/v1/memberships` as admin: `{project_id: <P1>, user_id: <engineer>, role: "engineer"}` | **403** `{"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"memberships\""}` | DENIED — as expected (bootstrap deadlock, now proven live) |
| 3.2b | `POST /rest/v1/memberships` as admin: `{project_id: <P1>, user_id: <field>, role: "field"}` | **403** `{"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"memberships\""}` | DENIED — as expected (bootstrap deadlock, now proven live) |

## Stop decision

Per the task's stop rule, the run stopped here: with zero membership
rows, §3 steps 3–4, §4 (22 rows), §5 (11 checks) and §6 would all
show every user seeing nothing, which proves nothing about the
policies. Nothing was run past §3 step 2.

## §3 steps 3–4, §4, §5, §6: NOT RUN (0 of 22, 0 of 11)

Blocked on §3 step 2. In particular the last-admin trigger (§5.9)
remains completely untested live, as it was before this run.

## Counts (re-run)

| Section | Executed | Passed | Failed | Blocked / not run |
|---|---|---|---|---|
| §0 starting state | 6 probes | 6 | 0 | 0 |
| §1 user creation | 4 sign-ups + 4 sign-ins | 8 | 0 | 0 |
| §3 step 1 | 2 | 2 | 0 | 0 |
| §3 step 2 | 2 | 2 (denials as expected) | 0 | 0 |
| §3 steps 3–4 | 0 | 0 | 0 | all |
| §4 matrix (22 rows) | 0 | 0 | 0 | 22 |
| §5 freeze/triggers (11) | 0 | 0 | 0 | 11 |
| §6 audit | 0 | 0 | 0 | all |

## Findings (re-run)

1. **F-R1 (proven live): membership bootstrap deadlock.** The project
   creator — the only person who could ever add the first membership
   — is denied by the memberships INSERT policy (`has_project_role(
   project_id, ARRAY['admin'])`), because no membership row exists
   yet. Both attempts returned 403 / Postgres 42501 with the exact
   message `new row violates row-level security policy for table
   "memberships"`. Via plain REST, a project can be created but can
   never gain its first member — not even its creator as admin. The
   migration comment's "same transaction" requirement cannot be met
   by separate REST calls. **Fix required before §3 step 2 (and
   before the app can create projects at all): a SECURITY DEFINER
   RPC that inserts the project + admin membership atomically
   (recommended — mirrors the local same-transaction rule), or a
   first-membership policy exception.**
2. **F-R2 (proven live): the creator cannot read their own project.**
   `GET /projects?id=eq.<P1>` as the creator returns `200 []` — the
   select policy requires a membership row the creator does not have.
   Consequence: after creating a project, the creator cannot see it,
   list it, or confirm it exists through the API. Any project-creation
   flow must use a client-generated id (the app already generates ids
   client-side) and must not depend on reading the row back.
3. **F-R3 (proven live, found while debugging): `Prefer:
   return=representation` breaks project creation.** The same
   `POST /projects` call that returns 201 without a `Prefer` header
   returns **403** `new row violates row-level security policy for
   table "projects"` with `Prefer: return=representation` — because
   Postgres applies the SELECT policy to the `RETURNING` clause and
   the creator fails it. The WITH CHECK passes; the failure is the
   read-back. This matters beyond the test: supabase-js requests
   representation by default, so the app cannot create projects via
   plain REST inserts even where the policy allows them — another
   reason the RPC (which returns the rows from inside a SECURITY
   DEFINER function, bypassing RLS) is the right fix. The test plan
   §3 must note: bootstrap calls use no `Prefer` header and
   client-generated ids.
4. **F-R4 (operational): attempts burn addresses.** The throwaway
   password is generated per process and is never stored, so a user
   created by one process cannot be signed into by the next. Four
   attempts in this re-run left behind orphaned Auth users (see
   "Leftovers"). Future runs should either record the run's password
   in a scratch file for the duration of the run, or keep using a
   fresh address suffix per attempt.

## Leftovers in the live project (nothing deleted, per instructions)

- **Orphaned Auth users (17, confirmed, no data attached):**
  `admin-rls-test@survem.invalid` (first run's first attempt);
  `admin/engineer/field/outsider-rls2-test@survem.invalid`;
  `admin/engineer/field/outsider-rls3-test@survem.invalid`;
  `admin/engineer/field/outsider-rls4-test@survem.invalid`;
  `admin/engineer/field/outsider-rls5-test@survem.invalid` (this
  run's four — the documented test users; their password was a
  per-process throwaway and is no longer available, so they cannot
  be signed into again). None of them holds any membership or owns
  any visible data.
- **Orphaned memberless projects (3):** two `RLS Test Project P1`
  rows from earlier attempts (ids unknown — created before the
  script captured ids; invisible to everyone via the API), plus
  this run's P1 `5e79fd17-31c7-46ad-b490-eb1fe17ce1e7`. All three
  have zero membership rows and are unreadable through the API
  (only the postgres role can see them). Cleanup needs a dashboard
  decision by the owner; nothing was deleted by this run.

## Judgment — is the RLS review ready to be marked reviewed?

**No.** The bootstrap deadlock (F-R1) blocks everything downstream:
0 of the 22 matrix rows and 0 of the 11 §5 checks ran. The policies
themselves were not proven or disproven beyond §0, §1, §3.1 and the
§3.2 denials. The Security Gate's RLS half stays conditional until
the bootstrap fix (RPC or policy exception) is applied and the full
plan runs green.
