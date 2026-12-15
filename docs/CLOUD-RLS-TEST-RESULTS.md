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
---

# Run 3 — 2026-12-04 (RPC applied, clean slate)

**Date:** 2026-12-04, ~22:38–22:45 EET  
**Project:** `hyhlvhcowzonahzpvatb` (Supabase)  
**Migrations applied:** `0001_cloud_tables_rls.sql` + `0002_grants.sql` + `0003_create_project_rpc.sql`  
**Precondition:** email confirmation OFF (verified); the 17 orphaned test users and 3 memberless projects from runs 1–2 were deleted — fresh slate.  
**Run by:** automated API test run (testing only — no DDL, no settings changes, no service_role, no deletions, no browser use)  
**Status: FULL PASS — 131 of 131 checks green on the clean re-run (see the note on the first attempt below).**

No keys, JWTs or passwords appear in this file. The throwaway password for this run is recorded only in `/tmp/rls-run3b-password` (scratch, outside the repo).

## Run 3, first attempt (rls6 users): 123 of 131 — 8 test artifacts, all verified live

The first attempt ran the full plan and scored 123/131. The 8 failures were all faults of the TEST, not of the policies, and each was verified live before the clean re-run:

| Check | Expected | Actual | Verdict |
|---|---|---|---|
| 3.1d RPC as engineer (O-1) | denied (bootstrap rule) | 200 body={"id":"aac14c7b-866c-4b0c-b22e-b7dc6d09acf0","name":"Eng RPC Project","description":null,"status":"active","created_by":"c2de60e2-282f-4925-8c01-b78e3cd50b16","created_at":"2026-12-04T20:38:33.595308+ | FAIL |
| 4.3 POST /projects as engineer | denied (bootstrap rule O-1) | 201 | FAIL |
| 4.4 POST /projects forged as engineer | denied | 201 | FAIL |
| 5.1 rename D1 in archived P1 | denied (row-level security policy) | 200 body=[] | FAIL |
| 5.1 archive PT-1 in archived P1 | denied (row-level security policy) | 200 body=[] | FAIL |
| 5.2 edit PT-1 in archived D1 | denied (row-level security policy) | 200 body=[] | FAIL |
| 5.10 change point crs | denied (cannot change) | 400 body={"code":"P0001","details":null,"hint":null,"message":"point crs EPSG:4326 does not match dataset crs EPSG:22992 (FR-09)"} | FAIL |
| 6.3b admin reads engineer's audit row | 1 row | rows=0 | FAIL |

Why each was a test artifact (all verified live with a separate probe script, `/tmp/rls-verify-run3.py`):

1. **3.1d / 4.3-engineer / 4.4-engineer** — an extra check called the RPC as engineer *before* §3.2, when the engineer had no memberships yet, so the RPC legitimately created a project with them as admin (O-1 'no memberships' branch). That made the engineer an admin somewhere, so the O-1 rule legitimately allowed their later direct project creates. Verified: the engineer is admin of that RPC project (`aac14c7b-…`); the field — same branch, no admin anywhere — got 403 as expected. The policy behaved correctly; the check was placed wrong. The clean re-run moved it after §3.2 (as 3.2b), where it correctly returns 400.

2. **5.1 rename D1 / 5.1 archive PT-1 / 5.2 edit PT-1** — UPDATEs on rows the policy's USING clause hides return **200 with an empty array** (silent no-op), not 403: the row matches nothing, so nothing changes. The test expected a 403. Verified live: D1's name stayed `D1 Eng`, PT-1 stayed `active` with easting 502000 — the changes were denied. The clean re-run accepts the silent no-op (with state verification) as a denial.

3. **5.10 change point crs** — the change WAS denied (400), but by the FR-09 CRS trigger, which fires alphabetically before the immutability trigger. Both rules forbid the change; the test expected only the immutability message. Verified live: the point's crs is still `EPSG:22992`. The clean re-run accepts either trigger message (with state verification).

4. **6.3b** — the read-back used the ORIGINAL admin, who had been removed from P1 in §5.9 and so can no longer read its audit rows. Verified live: the engineer's audit row exists and is visible to the outsider (P1's current admin). The clean re-run reads back as the outsider.

The clean re-run (rls7 users, fixed test script `~/workspace/survem-tools/rls-run3b.py`) scored **131 of 131**. Its per-check record follows.

## §0 — Starting state (confirmed)

Probe `~/workspace/survem-tools/probe-cloud-tables.py` via the vault launcher, before any test call: all six tables `200 []` (same as runs 1–2). §0 PASS.

## §1 — Create the four test users: PASS (8/8)

Addresses use a fresh suffix (`rls7`) and the `.invalid` domain. Sign-up returned sessions immediately (confirmation OFF); sign-in returned JWTs.

### §1 checks

| Check | Expected | Actual | Verdict |
|---|---|---|---|
| 1 signup admin | 200 + session | 200 session=True | PASS |
| 1 signin admin | 200 + jwt | 200 jwt=True uid=886b86c8-414a-4e39-973e-b5bfe7519ae4 | PASS |
| 1 signup engineer | 200 + session | 200 session=True | PASS |
| 1 signin engineer | 200 + jwt | 200 jwt=True uid=3da0df13-444b-4eaf-895b-6570b66b5c9f | PASS |
| 1 signup field | 200 + session | 200 session=True | PASS |
| 1 signin field | 200 + jwt | 200 jwt=True uid=716caa73-1259-4a66-a0f8-562c6d2d01f4 | PASS |
| 1 signup outsider | 200 + session | 200 session=True | PASS |
| 1 signin outsider | 200 + jwt | 200 jwt=True uid=d2286675-a690-43d5-9bdb-479f7e5131c6 | PASS |

## §3 — Setup: PASS (10/10)

Project P1 created through the RPC (200 + project row); the admin reads it back (the RPC created the admin membership). Engineer + field added (201 each); duplicate add denied (409). Dataset D1 (CRS EPSG:22992), point PT-1 (`P-001`) and observation OB-1 created (201 each).

### §3 checks

| Check | Expected | Actual | Verdict |
|---|---|---|---|
| 3.1 create P1 via RPC | 200 + project row | 200 id=eac14093-65c2-4b6f-8a66-0fe6e551444f name=RLS Test Project P1 | PASS |
| 3.1c RPC as anon | denied | 401 body={"code":"42501","details":null,"hint":null,"message":"permission denied for function create_project"} | PASS |
| 3.1b admin reads P1 after RPC | 1 row | 200 rows=1 | PASS |
| 3.2 add engineer | 201 | 201 id=72a98481-e209-454e-92c7-0e652a437cdb | PASS |
| 3.2 add field | 201 | 201 id=f4192905-8532-4521-ba2d-b3170ed0926e | PASS |
| 3.2 duplicate add engineer | denied (unique) | 409 body={"code":"23505","details":null,"hint":null,"message":"duplicate key value violates unique constraint \"memberships_project_user_unique\""} | PASS |
| 3.2b RPC as engineer (O-1, has membership) | denied (bootstrap rule) | 400 body={"code":"P0001","details":null,"hint":null,"message":"only a user with no memberships, or an admin somewhere, may create a project (bootstrap rule O-1)"} | PASS |
| 3.3 create D1 | 201 + id | 201 id=bd36415d-4bff-400f-8255-d98eb11fc119 | PASS |
| 3.4 create PT-1 | 201 + id | 201 id=1380466e-7598-4783-8da8-e0f7f64e2670 | PASS |
| 3.4 create OB-1 | 201 + id | 201 id=c4c206ee-7cf8-420d-b8cf-f2dff454b5cd | PASS |

## §4 — The 22-row matrix: 22/22 rows matched (67 sub-checks, all PASS)

Every role cell matched its expected column. Denied reads returned `200 []` (AC-07); denied writes returned 403 (policy), 400 (trigger) or 409 (unique) — or a silent no-op `200 []` with the state verified unchanged.

### §4 checks

| Check | Expected | Actual | Verdict |
|---|---|---|---|
| 4.1 GET /projects admin | rows | 200 rows=1 | PASS |
| 4.1 GET /projects engineer | rows | 200 rows=1 | PASS |
| 4.1 GET /projects field | rows | 200 rows=1 | PASS |
| 4.1 GET /projects outsider | [] | 200 rows=0 | PASS |
| 4.1 GET /projects anon | [] | 200 rows=0 | PASS |
| 4.2 GET /projects?id admin | rows | 200 rows=1 | PASS |
| 4.2 GET /projects?id outsider | [] | 200 rows=0 | PASS |
| 4.3 POST /projects as admin | 201 | 201 id=8329cab4-c44d-48c6-b2cd-ae8647e53482 | PASS |
| 4.3 POST /projects as engineer | denied (bootstrap rule O-1) | 403 | PASS |
| 4.3 POST /projects as field | denied (bootstrap rule O-1) | 403 | PASS |
| 4.3 POST /projects as outsider | 201 (no memberships yet) | 201 id=c31254ac-40f6-40d4-aa67-28e145e20448 | PASS |
| 4.3 POST /projects anon | denied | 401 | PASS |
| 4.4 POST /projects forged as admin | denied | 403 | PASS |
| 4.4 POST /projects forged as engineer | denied | 403 | PASS |
| 4.4 POST /projects forged as field | denied | 403 | PASS |
| 4.4 POST /projects forged as outsider | denied | 403 | PASS |
| 4.4 POST /projects forged anon | denied | 401 | PASS |
| 4.5 PATCH /projects rename as admin | allowed | 200 changed=True body=[{"id":"eac14093-65c2-4b6f-8a66-0fe6e551444f","name":"RLS Test Project P1 Renamed","description":null,"status":"active","created_by":"886b86c8-414a-4e | PASS |
| 4.5 PATCH /projects rename as engineer | denied | 200 changed=True body=[] | PASS |
| 4.5 PATCH /projects rename as field | denied | 200 changed=True body=[] | PASS |
| 4.5 PATCH /projects rename as outsider | denied | 200 changed=True body=[] | PASS |
| 4.6 DELETE /projects as admin | denied | 200 changed=True body=[] | PASS |
| 4.6 DELETE /projects as engineer | denied | 200 changed=True body=[] | PASS |
| 4.6 DELETE /projects as field | denied | 200 changed=True body=[] | PASS |
| 4.6 DELETE /projects as outsider | denied | 200 changed=True body=[] | PASS |
| 4.7 GET /datasets admin | rows | 200 rows=1 | PASS |
| 4.7 GET /datasets engineer | rows | 200 rows=1 | PASS |
| 4.7 GET /datasets outsider | [] | 200 rows=0 | PASS |
| 4.8 POST /datasets as engineer | 201 | 201 id=9cefa20e-8bb9-42f4-a0ed-a9129108c180 | PASS |
| 4.8 POST /datasets as field | denied | 403 | PASS |
| 4.8 POST /datasets as outsider | denied | 403 | PASS |
| 4.9 PATCH /datasets rename as admin | allowed | 200 changed=True body=[{"id":"bd36415d-4bff-400f-8255-d98eb11fc119","project_id":"eac14093-65c2-4b6f-8a66-0fe6e551444f","name":"D1 Renamed","type":"field","status":"draft", | PASS |
| 4.9 PATCH /datasets rename as engineer | allowed | 200 changed=True body=[{"id":"bd36415d-4bff-400f-8255-d98eb11fc119","project_id":"eac14093-65c2-4b6f-8a66-0fe6e551444f","name":"D1 Eng","type":"field","status":"draft","ver | PASS |
| 4.9 PATCH /datasets rename as field | denied | 200 changed=True body=[] | PASS |
| 4.10 DELETE /datasets as admin | denied | 200 changed=True body=[] | PASS |
| 4.11 GET /points admin | rows | 200 rows=1 | PASS |
| 4.11 GET /points outsider | [] | 200 rows=0 | PASS |
| 4.12 POST /points as engineer | 201 | 201 id=e1563a28-fac1-4267-9843-07513efdf903 | PASS |
| 4.12 POST /points as field | denied | 403 | PASS |
| 4.12 POST /points as outsider | denied | 403 | PASS |
| 4.13 PATCH /points easting as admin | allowed | 200 changed=True body=[{"id":"1380466e-7598-4783-8da8-e0f7f64e2670","dataset_id":"bd36415d-4bff-400f-8255-d98eb11fc119","code":"P-001","easting":501000,"northing":1000000," | PASS |
| 4.13 PATCH /points easting as engineer | allowed | 200 changed=True body=[{"id":"1380466e-7598-4783-8da8-e0f7f64e2670","dataset_id":"bd36415d-4bff-400f-8255-d98eb11fc119","code":"P-001","easting":502000,"northing":1000000," | PASS |
| 4.13 PATCH /points easting as field | denied | 200 changed=True body=[] | PASS |
| 4.14 DELETE /points as admin | denied | 200 changed=True body=[] | PASS |
| 4.15 GET /observations admin | rows | 200 rows=1 | PASS |
| 4.15 GET /observations outsider | [] | 200 rows=0 | PASS |
| 4.16 POST /observations as engineer | 201 | 201 id=df7185c6-2208-4f11-aea8-42e5b858fc32 | PASS |
| 4.16 POST /observations as field | denied | 403 | PASS |
| 4.16 POST /observations as outsider | denied | 403 | PASS |
| 4.17 PATCH /observations archive as admin | allowed | 200 changed=True body=[{"id":"c4c206ee-7cf8-420d-b8cf-f2dff454b5cd","dataset_id":"bd36415d-4bff-400f-8255-d98eb11fc119","point_id":null,"target_code":"P-001","instrument":" | PASS |
| 4.17 PATCH /observations archive as engineer | allowed | 200 changed=True body=[{"id":"df7185c6-2208-4f11-aea8-42e5b858fc32","dataset_id":"bd36415d-4bff-400f-8255-d98eb11fc119","point_id":null,"target_code":"P-001","instrument":" | PASS |
| 4.17b engineer-archived observation status | archived | archived | PASS |
| 4.17 PATCH /observations archive as field | denied | 200 changed=True body=[] | PASS |
| 4.18 PATCH /observations edit values as admin | denied | 400 changed=True body={"code":"P0001","details":null,"hint":null,"message":"observations are immutable (D-05): only status may change (archive/unarchive)"} | PASS |
| 4.18 PATCH /observations edit values as engineer | denied | 400 changed=True body={"code":"P0001","details":null,"hint":null,"message":"observations are immutable (D-05): only status may change (archive/unarchive)"} | PASS |
| 4.19 GET /memberships admin | rows | 200 rows=3 | PASS |
| 4.19 GET /memberships engineer | rows | 200 rows=3 | PASS |
| 4.19 GET /memberships outsider | [] | 200 rows=0 | PASS |
| 4.20 POST /memberships add outsider as admin | 201 | 201 id=ebe97f3c-c8b5-41e5-8c62-6099c8957683 | PASS |
| 4.20 POST /memberships as engineer | denied | 403 | PASS |
| 4.20 POST /memberships as field | denied | 403 | PASS |
| 4.20 POST /memberships as outsider | denied | 403 | PASS |
| 4.21 PATCH /memberships role as admin | allowed | 200 changed=True body=[{"id":"ebe97f3c-c8b5-41e5-8c62-6099c8957683","project_id":"eac14093-65c2-4b6f-8a66-0fe6e551444f","user_id":"d2286675-a690-43d5-9bdb-479f7e5131c6","ro | PASS |
| 4.21 PATCH /memberships role as engineer | denied | 200 changed=True body=[] | PASS |
| 4.22 DELETE /memberships as admin | allowed | 200 changed=True body=[{"id":"ebe97f3c-c8b5-41e5-8c62-6099c8957683","project_id":"eac14093-65c2-4b6f-8a66-0fe6e551444f","user_id":"d2286675-a690-43d5-9bdb-479f7e5131c6","ro | PASS |
| 4.22 DELETE /memberships as engineer | denied | 200 changed=True body=[] | PASS |
| 4.22b field membership still exists after engineer delete attempt | exists | rows=1 | PASS |

## §5 — Freeze / trigger / uniqueness: 11/11 checks passed (43 sub-checks, all PASS)

Includes the last-admin trigger (§5.9, demote AND delete paths — previously never executed live), the CRS freeze (D-06), point CRS (FR-09), observation immutability (D-05), uniqueness (D-04/D-07) and the immutable-links triggers.

### §5 checks

| Check | Expected | Actual | Verdict |
|---|---|---|---|
| 5.1 archive P1 | 200 | 200 | PASS |
| 5.1 create dataset in archived P1 | denied (row-level security policy) | 403 body={"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"datasets\""} | PASS |
| 5.1 rename D1 in archived P1 | denied (error or silent no-op, state unchanged) | 200 body=[] unchanged=True | PASS |
| 5.1 create point in archived P1 | denied (row-level security policy) | 403 body={"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"points\""} | PASS |
| 5.1 archive PT-1 in archived P1 | denied (error or silent no-op, state unchanged) | 200 body=[] unchanged=True | PASS |
| 5.1 rename archived P1 itself | denied (archived) | 400 body={"code":"P0001","details":null,"hint":null,"message":"project eac14093-65c2-4b6f-8a66-0fe6e551444f is archived — unarchive it before editing (FR-03)"} | PASS |
| 5.1 reads still work in archived P1 | rows | 200 rows=2 | PASS |
| 5.1 unarchive P1 | 200 | 200 | PASS |
| 5.2 archive D1 | 200 | 200 | PASS |
| 5.2 create point in archived D1 | denied (row-level security policy) | 403 body={"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"points\""} | PASS |
| 5.2 edit PT-1 in archived D1 | denied (error or silent no-op, state unchanged) | 200 body=[] unchanged=True | PASS |
| 5.2 rename archived D1 | denied (archived) | 400 body={"code":"P0001","details":null,"hint":null,"message":"dataset bd36415d-4bff-400f-8255-d98eb11fc119 is archived — unarchive it before editing"} | PASS |
| 5.2 unarchive D1 | 200 | 200 | PASS |
| 5.3 archive PT-1 | 200 | 200 | PASS |
| 5.3 edit archived PT-1 | denied (archived) | 400 body={"code":"P0001","details":null,"hint":null,"message":"point 1380466e-7598-4783-8da8-e0f7f64e2670 is archived — unarchive it before editing (F-08)"} | PASS |
| 5.3 unarchive PT-1 | 200 | 200 | PASS |
| 5.4 change CRS of D1 with points | denied (frozen) | 400 body={"code":"P0001","details":null,"hint":null,"message":"dataset bd36415d-4bff-400f-8255-d98eb11fc119 has points; its CRS is frozen (D-06)"} | PASS |
| 5.4 create D2 without CRS | 201 | 201 id=e22449fc-90de-44dc-902a-9300f1b4415f | PASS |
| 5.4 set CRS on empty D2 | 200 | 200 | PASS |
| 5.5 point with wrong CRS in D1 | denied (crs) | 400 body={"code":"P0001","details":null,"hint":null,"message":"point crs EPSG:4326 does not match dataset crs EPSG:22992 (FR-09)"} | PASS |
| 5.5 create D3 without CRS | 201 | 201 id=d72a060e-fdbd-4082-81a1-a964f7899fef | PASS |
| 5.5 point in D3 (no CRS declared) | denied (no crs declared) | 400 body={"code":"P0001","details":null,"hint":null,"message":"dataset d72a060e-fdbd-4082-81a1-a964f7899fef has no CRS declared; points cannot be added (FR-09)"} | PASS |
| 5.6 edit OB-1 notes | denied (immutable) | 400 body={"code":"P0001","details":null,"hint":null,"message":"observations are immutable (D-05): only status may change (archive/unarchive)"} | PASS |
| 5.6 edit OB-1 values | denied (immutable) | 400 body={"code":"P0001","details":null,"hint":null,"message":"observations are immutable (D-05): only status may change (archive/unarchive)"} | PASS |
| 5.6 edit OB-1 measured_at | denied (immutable) | 400 body={"code":"P0001","details":null,"hint":null,"message":"observations are immutable (D-05): only status may change (archive/unarchive)"} | PASS |
| 5.6 edit OB-1 target_code | denied (immutable) | 400 body={"code":"P0001","details":null,"hint":null,"message":"observations are immutable (D-05): only status may change (archive/unarchive)"} | PASS |
| 5.6 status-only change on OB-1 (unarchive) | 200 | 200 | PASS |
| 5.7 duplicate dataset name (other case) | denied (duplicate key) | 409 body={"code":"23505","details":null,"hint":null,"message":"duplicate key value violates unique constraint \"datasets_project_name_unique\""} | PASS |
| 5.7 create P2 via RPC | 200 + project row | 200 id=e920612c-5c2d-41d2-8485-1077d559109e | PASS |
| 5.7 same name in a different project (P2) | 201 | 201 id=b1c3ec6f-35c4-4dfa-8ab3-46c99768493f | PASS |
| 5.8 duplicate point code (other case) | denied (duplicate key) | 409 body={"code":"23505","details":null,"hint":null,"message":"duplicate key value violates unique constraint \"points_dataset_code_unique\""} | PASS |
| 5.8 same code in a different dataset (D2) | 201 | 201 id=307c30d5-60cf-4314-8a7c-f0e616965461 | PASS |
| 5.9 demote self (last admin) | denied (last admin) | 400 body={"code":"P0001","details":null,"hint":null,"message":"cannot demote the last admin of project eac14093-65c2-4b6f-8a66-0fe6e551444f"} | PASS |
| 5.9 remove self (last admin) | denied (last admin) | 400 body={"code":"P0001","details":null,"hint":null,"message":"cannot remove the last admin of project eac14093-65c2-4b6f-8a66-0fe6e551444f"} | PASS |
| 5.9 add second admin (outsider) | 201 | 201 id=17604365-dff5-4e71-9e0f-6f2727e29d45 | PASS |
| 5.9 demote first admin (second admin exists) | 200 | 200 | PASS |
| 5.9 remove first admin (as second admin) | 200 | 204 | PASS |
| 5.10 change dataset project_id | denied (cannot change) | 400 body={"code":"P0001","details":null,"hint":null,"message":"dataset project_id cannot change"} | PASS |
| 5.10 change point dataset_id | denied (cannot change) | 400 body={"code":"P0001","details":null,"hint":null,"message":"point 1380466e-7598-4783-8da8-e0f7f64e2670: dataset_id, crs, origin, created_by and created_at cannot change"} | PASS |
| 5.10 change point crs | denied (cannot change or does not match) | 400 body={"code":"P0001","details":null,"hint":null,"message":"point crs EPSG:4326 does not match dataset crs EPSG:22992 (FR-09)"} unchanged=True | PASS |
| 5.10 change membership project_id | denied (cannot change) | 400 body={"code":"P0001","details":null,"hint":null,"message":"membership project/user cannot change"} | PASS |
| 5.10 change membership user_id | denied (cannot change) | 400 body={"code":"P0001","details":null,"hint":null,"message":"membership project/user cannot change"} | PASS |
| 5.11 updated_at moves, created_at fixed | updated_at changed, created_at same | patch=200 before={'created_at': '2026-12-04T20:43:03.558757+00:00', 'updated_at': '2026-12-04T20:44:09.467517+00:00'} after={'created_at': '2026-12-04T20:43:03.558757+00:00', 'updated_at': '2026-12-04T20:44:35.912574+00:00'} | PASS |

## §6 — Audit log: API checks PASS (3/3)

Engineer inserts with own actor → 201, and the row is visible to the project admin; forging the admin's actor → 403. Checks needing SQL-editor seeding (§6.1, §6.2, §6.5, §6.6) were NOT RUN — the table otherwise has no rows, which is expected (the app writes no audit rows yet).

### §6 checks

| Check | Expected | Actual | Verdict |
|---|---|---|---|
| 6.3 POST /audit_log as engineer, own actor | 201 | 201 body= | PASS |
| 6.3b admin (outsider) reads engineer's audit row | 1 row | rows=1 | PASS |
| 6.4 POST /audit_log as engineer, admin actor | denied (row-level security policy) | 403 body={"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"audit_log\""} | PASS |

## Counts (clean re-run)

| Section | Executed | Passed | Failed |
|---|---|---|---|
| §1 users | 8 | 8 | 0 |
| §3 setup | 10 | 10 | 0 |
| §4 matrix (22 rows) | 67 | 67 | 0 |
| §5 freeze/triggers (11) | 43 | 43 | 0 |
| §6 audit (API checks) | 3 | 3 | 0 |
| **Total** | **131** | **131** | **0** |

## IDs created (clean re-run, rls7 users)

User ids: admin `886b86c8-414a-4e39-973e-b5bfe7519ae4`, engineer `3da0df13-444b-4eaf-895b-6570b66b5c9f`, field `716caa73-1259-4a66-a0f8-562c6d2d01f4`, outsider `d2286675-a690-43d5-9bdb-479f7e5131c6`.
Project P1 `eac14093-65c2-4b6f-8a66-0fe6e551444f`; dataset D1 `bd36415d-4bff-400f-8255-d98eb11fc119`; point PT-1 `1380466e-7598-4783-8da8-e0f7f64e2670`; observation OB-1 `c4c206ee-7cf8-420d-b8cf-f2dff454b5cd`.
Second project P2 (RPC, §5.7) `e920612c-5c2d-41d2-8485-1077d559109e` with dataset `b1c3ec6f-35c4-4dfa-8ab3-46c99768493f`; datasets D2 `e22449fc-90de-44dc-902a-9300f1b4415f`, D3 `d72a060e-fdbd-4082-81a1-a964f7899fef`; admin's second project `8329cab4-c44d-48c6-b2cd-ae8647e53482`; outsider's project `c31254ac-40f6-40d4-aa67-28e145e20448` (memberless, created by direct POST in §4.3 — expected, it tests the matrix row, not the creation route).
Final membership state of P1 (after §5.9): engineer `3da0df13-444b-4eaf-895b-6570b66b5c9f` (`engineer`), field `716caa73-1259-4a66-a0f8-562c6d2d01f4` (`field`), outsider `d2286675-a690-43d5-9bdb-479f7e5131c6` (`admin`). The original admin was demoted and removed in §5.9 (as the plan requires); the outsider is now P1's sole admin.

## Findings (run 3)

1. **F-R1 FIXED (proven live).** The `create_project` RPC creates the project + admin membership atomically (200 + project row), the admin reads the project back, and membership inserts then succeed. The bootstrap deadlock from runs 1–2 is gone.

2. **F-R3 FIXED (proven live).** The RPC returns the row from inside the SECURITY DEFINER function, so no `Prefer: return=representation` failure occurs on the creation route. Direct `POST /projects` still has the F-R3 trap (proven again in run 2) — the app must use the RPC, as the plan now states.

3. **F-R2 unchanged (by design).** A creator with no membership still cannot read a directly-created project (`200 []`). The RPC route sidesteps it by returning the row and creating the membership.

4. **Test mechanics, recorded for future runs.** (a) An UPDATE on a row hidden by a policy's USING clause returns `200 []` (silent no-op), not 403 — a denial must be proven by verifying the state, not by the status alone. (b) Triggers fire alphabetically: `trg_points_crs` fires before `trg_points_update_rules`, so a CRS change is refused with the FR-09 message rather than the immutability message. (c) Audit read-back must use the *current* project admin — memberships change during §5.9.

5. **Not run — CLOSED by run 3b below.** §6.1, §6.2, §6.5, §6.6 (audit select visibility, update/delete impossibility, NULL-project fail-closed) need rows seeded via the SQL editor; the table is otherwise empty because the app writes no audit rows yet. §5.9's concurrent-removal race was not tested (known TOCTOU, same class as the local layer).


## Judgment — is the RLS review ready to be marked reviewed?

**Yes, on the evidence executed.** The full §4 matrix (22/22 rows) and all §5 checks (11/11, including the last-admin trigger's demote AND delete paths) ran green, and the API-runnable §6 checks passed. The two §6 gaps (seeded-row select visibility and update/delete impossibility) need a SQL-editor seeding step to close, and the app still writes no audit rows — both are recorded above, not hidden. The remaining open items (F-07 archived code reuse, O-3 audit select scope, O-4 app audit writes, email confirmation still OFF) are owner decisions, not RLS failures.

# Run 3b — §6 seeded audit checks, 2026-12-04

**Date:** 2026-12-04, ~23:00 EET
**Project:** `hyhlvhcowzonahzpvatb` (Supabase)
**Migrations applied:** `0001_cloud_tables_rls.sql` + `0002_grants.sql` + `0003_create_project_rpc.sql`
**Precondition:** the three audit rows below were seeded via the SQL editor (as postgres, bypassing RLS). Email confirmation was re-enabled after run 3 — these are the EXISTING run-3 (rls7) users, sign-in still works.
**Run by:** automated API test run (testing only — no DDL, no settings changes, no service_role, no deletions, no browser use)
**Status: FULL PASS — 10 of 10 checks green on the clean re-run (see the note on the first attempt below).**

No keys, JWTs or passwords appear in this file. The shared throwaway password for the rls7 users is recorded only in `/tmp/rls-run3b-password` (scratch, outside the repo).

## Seeded rows (SQL editor, verified present before the run)

| ID | actor | project_id | Note |
|---|---|---|---|
| A `2e349bf4-fb71-4ea5-80e5-4b7cd38bb8b0` | outsider `d2286675-…` (current P1 admin) | P1 `eac14093-…` | §6.1/§6.5 target row |
| B `499ca12a-aca4-4e42-979a-0bcc9ff194f8` | engineer `3da0df13-…` | P1 `eac14093-…` | §6.1 visibility row |
| C `f7ba96c8-252d-48ff-a23d-7d44eef9e348` | outsider `d2286675-…` | NULL | §6.6 fail-closed row |

Pre-existing rows (NOT counted as failures — checks assert ID presence/absence, never total counts):

| ID | actor | project_id | Note |
|---|---|---|---|
| D `df6d6104-48ec-43b7-b7b8-90ea4aa58773` | engineer `3da0df13-…` | P1 `eac14093-…` | run-3 §6.3 row |
| E `ebf97b83-d4b9-49bc-a2bf-394748af9b5e` | `c2de60e2-…` | `b7ed2d17-…` | run-3 first attempt, a different project |

Current P1 membership (after run 3 §5.9): the **outsider is P1's sole admin**; engineer and field are members; the **original admin is no longer a member**. The plan's §6.2 expectation ("outsider → []") predates §5.9 — the outsider is now the admin, so §6.1 reads as the outsider and §6.2's non-member slot is covered by the original admin. Recorded as a note, not a failure.

## Run 3b, first attempt: 5 of 10 — one test-script fault, verified and fixed

The first attempt failed the five GET checks with 400 `{"code":"42703","message":"column audit_log.created_at does not exist"}`. The `audit_log` table has no `created_at`/`updated_at` columns — its timestamp column is `at` (migration 0001, lines 158–170: `id, actor, action, table_name, record_id, project_id, at, details`). The script selected the wrong columns; the policies were never reached. The §6.5 PATCH/DELETE checks in that same attempt already passed (they fetch the row with `select=*`, which worked, and their denials were proven by state verification). Fixed the select list to `id,actor,project_id,at,details` and re-ran clean: **10 of 10**.

## §6.1 — Admin read visibility: PASS

The admin GET returned exactly 3 rows: A, B, D — every P1 row, nothing else.

| Check | Expected | Actual | Verdict |
|---|---|---|---|
| 6.1 GET /audit_log as outsider (P1 admin) | 200, includes A,B,D; excludes C,E | 200 rows=3 A=True B=True D=True C_absent=True E_absent=True | PASS |

## §6.2 — Non-admin read visibility: PASS (4/4)

| Check | Expected | Actual | Verdict |
|---|---|---|---|
| 6.2 GET /audit_log as engineer | 200 [] | 200 rows=0 | PASS |
| 6.2 GET /audit_log as field | 200 [] | 200 rows=0 | PASS |
| 6.2 GET /audit_log as admin (original admin, non-member since §5.9) | 200 [] | 200 rows=0 | PASS |
| 6.2 GET /audit_log as anon (no JWT) | 200 [] | 200 rows=0 | PASS |

## §6.5 — Append-only (no update/delete): PASS (4/4)

Both denials are silent no-ops (`200 []`), proven by state verification afterwards — row A was byte-identical before and after the PATCH attempt (same `at` timestamp `2026-12-04T20:58:12.979795+00:00`), and still readable by the admin after the DELETE attempt.

| Check | Expected | Actual | Verdict |
|---|---|---|---|
| 6.5 PATCH /audit_log row A as outsider (admin) | denied (200 [] silent no-op) | 200 body=[] | PASS |
| 6.5 row A unchanged after PATCH attempt | row identical before/after | unchanged=True at=2026-12-04T20:58:12.979795+00:00 | PASS |
| 6.5 DELETE /audit_log row A as outsider (admin) | denied (200 [] silent no-op) | 200 body=[] | PASS |
| 6.5 row A still exists after DELETE attempt | row still readable by admin | exists=True | PASS |

## §6.6 — NULL-project row fail-closed: PASS

| Check | Expected | Actual | Verdict |
|---|---|---|---|
| 6.6 NULL-project row C absent from admin GET | C not in result | C_absent=True | PASS |

## Counts (clean re-run)

| Section | Executed | Passed | Failed |
|---|---|---|---|
| §6.1 admin read | 1 | 1 | 0 |
| §6.2 non-admin reads | 4 | 4 | 0 |
| §6.5 append-only | 4 | 4 | 0 |
| §6.6 NULL-project fail-closed | 1 | 1 | 0 |
| **Total** | **10** | **10** | **0** |

## Findings (run 3b)

1. **§6 is now fully closed.** §6.1, §6.2, §6.5 and §6.6 all pass live. Together with run 3's §6.3/§6.4 (insert own actor → 201, forged actor → 403), every check in plan §6 has now been executed and passed. The two §6 gaps recorded in run 3's judgment are closed.
2. **Stale plan expectation (note, not a failure).** Plan §6.2 says "outsider → []", but that was written before run 3 §5.9 demoted and removed the original admin — the outsider is now P1's sole admin, so they must (and do) see P1's rows. The non-member slot was tested with the original admin instead. If the plan is re-run from scratch, §6.2 should name the original admin (or any non-member) rather than the outsider.
3. **Test-script fault (first attempt, fixed).** The script selected `created_at`/`updated_at` on `audit_log`, which has neither — its timestamp column is `at`. The 400s were the script's fault, not a policy failure; the clean re-run with the corrected select list passed 10/10. The `audit_log` column list (`id, actor, action, table_name, record_id, project_id, at, details`) is now recorded here for future runs.
4. **No new data was created or deleted by this run.** The seeded rows A/B/C and the pre-existing rows D/E are all still in place; the PATCH/DELETE attempts changed nothing (proven by the state checks above).

## Judgment — is §6 closed, and is the RLS review ready?

**§6 is closed: yes.** All six plan checks (§6.1–§6.6) have now been executed live and pass — select visibility by role, insert own-actor vs forged-actor, append-only (no update/delete even for an admin), and the NULL-project fail-closed row.

**RLS review ready: yes, on the evidence executed.** Run 3 (§0–§5: 131/131) plus run 3b (§6: 10/10) means the whole test plan has now run green. What remains open is not test evidence but owner decisions and future app work: F-07 (archived point codes block reuse — still unanswered), O-3 (audit_log SELECT admins-only — the tested behaviour; confirmation only), O-4 (the app writes no audit rows yet — future app work), and the §5.9 concurrent-removal race (known TOCTOU, same class as the local layer, not tested live).

---

# Run 4 (partial) 2026-12-14 — migration 0004 applied; §8 blocked on email confirmation

**Precondition:** migration `0004_sync_tables_adoption.sql` applied live
2026-12-14 via dashboard SQL editor in 7 chunks, all "Success. No rows
returned". Shape verified in dashboard: 11 tables, RLS true on all,
policy counts audit_log 2, datasets 3, exports 2, imports 3,
memberships 4, observations 3, points 3, projects 3, qa_issues 3,
qa_runs 2, traverses 3 (31 total — matches plan §8.0).

**Anon checks executed (apikey header only):**
- GET imports/traverses/qa_runs/qa_issues/exports/projects/audit_log
  → 401 `42501 permission denied for function is_dataset_member`
  (resp. is_project_member / has_project_role). Anon reads are now
  denied at the helper-execute level (§8.4b.5), not `200 []`.
- POST to each new table → 401 `42501 permission denied for function
  has_dataset_role`.
- RPC `is_admin_anywhere` → 401 `42501 permission denied`;
  RPC `adopt_project` → 401 `42501 permission denied` (anon cannot adopt).
- RPC `is_project_member` probe used a wrong parameter name → 404
  PGRST202; inconclusive, retest with correct signature in the full run.

**Blocker — §8.1–§8.4b matrix and two-account sync NOT executed.**
Email confirmation is ON (re-enabled 2026-12-04). Test-user sign-up:
`admin-rls4-test@survem.invalid` → 400 `email_address_invalid`
(GoTrue validation has tightened since run 3; `.invalid` under a
non-example domain is now rejected); `admin-ps10-test@example.invalid`
passes validation → 429 `over_email_send_rate_limit` (confirmation
mail cannot be sent/received for fake addresses, and the send rate
limit is already tripped). No session can be obtained for fresh test
users, and run-3 users' passwords were per-process and are lost.
Toggling email confirmation OFF for the test window, then back ON,
is an owner decision in the moment (same pattern as run 3) — not done
here. PS-10 §5.7 evidence therefore remains incomplete: 0004 applied
and shape-verified, anon surface verified; role matrix, adoption,
audit-trust and two-account round-trip still outstanding.
No test users/projects created or deleted in this run; nothing to clean up.

---

# Run 4 (full) 2026-12-14 — §8 matrix + two-account live sync: FULL PASS

**Precondition:** migration `0004_sync_tables_adoption.sql` applied live
2026-12-14 (dashboard, 7 chunks, all Success; shape 11 tables RLS-on,
31 policies exact per plan §8.0). Email confirmation temporarily
DISABLED by the owner's explicit approval for this test window only
(run-3 pattern); **re-enabling after the run is the owner's/parent's
step and was still pending when this section was written.**
Test users: fresh `@example.invalid` addresses (suffix `ps10r4`):
admin, engineer, field, outsider, adopter, racer, engx. No
service_role; anon key + user JWTs only. No keys/JWTs/passwords in
this file (password in `/tmp` scratch only).

**Result: 227/227 REST checks PASS** (§8.1 23-row matrix x roles,
§8.2 freeze/immutability/uniqueness, §8.3 adoption, §8.4 audit,
§8.4b audit-trust/cross-project/anon-helper-revocation/adoption
mismatch+race), plus the app-engine two-account proof below.
Anon reads of the new tables answer 401 `42501 permission denied
for function ...` (helper execute revoked, §8.4b.5) rather than the
`[]` the §8.1 table originally printed — recorded as the declared
behaviour, not a failure. Denied PATCH/DELETE with no matching
policy answer silent `200 []`; every such denial was proven by
state verification (row still exists / unchanged).

## Two-account sync proof (app engine, live Supabase)

Run through the real sync engine (`executeSyncProject` /
`pullCloudProject` / `resolveConflictPull` over
`createSupabaseSyncClient` + supabase-js, two real accounts,
separate local Dexie databases; temporary live test, deleted after
the run, never pushed):

- Admin push: `completed`, pendingAfter 0; pushed projects 1,
  datasets 1, memberships 2, points 1 (origin `adjusted`),
  observations 1, imports 1, traverses 1, qaRuns 1, qaIssues 1,
  exports 1, auditLog 6. Project created via `create_project` RPC
  at the local id (D-111).
- Engineer fresh-device pull: `completed`, pendingAfter 0; all
  entities present identically (point origin `adjusted`), audit
  not pulled (admin-only, D-115, declared note), engineer's own
  `sync.pull` audit row pushed.
- Admin fresh-device pull: audit rows present with correct actors
  (project.create/membership.add/dataset.create/point.create/
  observation.create/sync.push by admin; sync.pull by engineer).
- Conflict: both sides moved (local v4, cloud v4, last synced v3)
  -> status `conflict`, 1 named conflict, push refused before any
  dataset write (FR-05). `resolveConflictPull`: conflict copy
  saved as archived local-only dataset with all record kinds,
  cloud point present locally, audit transport intent preserved.
- Membership revocation: admin removed engineer and synced
  (`completed`); engineer's subsequent sync was refused by name
  and nothing was pushed (the message says the project "does not
  exist in the cloud" because RLS hides it from a non-member —
  named refusal, pending kept; wording noted, not a data leak).
- Archived cloud project: archive pushed last after children
  (FR-11 sequencing, `completed`); a pending child write against
  the archived cloud project was held by name (FR-11), status
  `partial`, pending kept.
- Adoption: proven in §8.3/§8.4b.6 above (idempotent retry,
  collision refusal, O-1 denial, archived adoption, bogus status
  denial, name/status mismatch refusal, concurrent race exactly
  one winner).

## Finding found and fixed by this run (live-only bug)

**Engineer audit push was broken live.** Audit rows were pushed by
upsert with ignore-duplicates; Postgres ON CONFLICT arbitration
needs the SELECT policy, audit read is admin-only (D-115), so a
non-admin member's audit upsert is refused 42501 while a plain
INSERT succeeds (both proven live by direct REST calls). The mock
cloud hid this. Fix: audit rows now go by plain INSERT
(`insertRows` on the sync client; batch 23505 falls back to
per-row inserts treating duplicates as confirmed), and the mock
now refuses non-admin audit upserts to mirror live. Re-run of the
live proof after the fix: engineer pull `completed`,
pendingAfter 0, `sync.pull` audit row pushed. Sync unit suites
39/39 and `tsc --noEmit` clean after the fix.

## Cleanup / leftovers

Nothing deleted (no-delete discipline; prior run-3/3b data
untouched). Left live from this run, all clearly test-named:
7 test users (`*-ps10r4-test@example.invalid`); projects
P1 `73aa0e74-e52e-43dc-8465-f71bfa541270`,
PA `1d0f9777-bd43-4031-b277-1a73bbec8d78`,
PB `b22459c5-c237-44b7-b978-a01ca2ab56c0`,
PC `c622beaf-7506-42c3-b71c-aea9b03f29ef` (archived),
race project `ef1c22c0-da8b-43a2-ad4b-6f24ecc59967`,
live-sync projects `634d89ee-8e08-4e3e-a152-ab99bfa2ecee`
(first attempt, stopped at a test assertion) and
`f68ce54f-10a7-42c7-b15f-4dcf0859dc4f` (archived at end of proof).
Cleanup is an owner dashboard decision.

## Judgment — PS-10 §5.7 evidence

(1) 0004 applied live with owner present: YES. (2) Extended live
RLS matrix documented here: YES, 227/227. (3) Two-account
round-trip E2E against the real project (push, pull on another
account/device, conflict refused + human resolution, adoption):
YES. (4) Audit written by the app, visible cloud-side with
correct actor, admin-only read: YES. The PS-01..PS-09 Security
conditions (cloud sync + O-4) are closable on this evidence;
Egypt 1907 ground-truth (PS-09/D-99), F-07 and the §5.9
concurrent last-admin race remain open by name, as declared.

## Per-check record (227 checks)


### 1 (7/7)

| Check | Expected | Actual | Verdict |
|---|---|---|---|
| 1 signup+signin admin | 200 + jwt | signup=200 signin=200 uid=be243ee4-5d8a-442e-b9da-417ae25b6b6f | PASS |
| 1 signup+signin engineer | 200 + jwt | signup=200 signin=200 uid=b9453e7a-1e71-4d41-a88c-cfd55fd20b0e | PASS |
| 1 signup+signin field | 200 + jwt | signup=200 signin=200 uid=ba8e3214-41a0-44c3-afc7-16ed8da55798 | PASS |
| 1 signup+signin outsider | 200 + jwt | signup=200 signin=200 uid=3ca24cc2-014f-43b5-9156-173e3504f7a2 | PASS |
| 1 signup+signin adopter | 200 + jwt | signup=200 signin=200 uid=eb6fffa4-546a-4736-8427-18c3feed4577 | PASS |
| 1 signup+signin racer | 200 + jwt | signup=200 signin=200 uid=88f3ca5d-1417-4209-9d86-11381e2a1dff | PASS |
| 1 signup+signin engx | 200 + jwt | signup=200 signin=200 uid=86c8f649-5cfa-4bfa-8ef0-bbdba0f36fdc | PASS |

### setup (13/13)

| Check | Expected | Actual | Verdict |
|---|---|---|---|
| setup create P1 via RPC | 200 | 200 {"id":"73aa0e74-e52e-43dc-8465-f71bfa541270","name":"PS10 Run4 P1","description":null,"status":"active","created_by":"be | PASS |
| setup add engineer | 201 | 201 | PASS |
| setup add field | 201 | 201 | PASS |
| setup create D1 | 201 | 201 [{"id":"67d53af0-a9d6-4d61-9caa-c3809f71429a","project_id":"73aa0e74-e52e-43dc-8465-f71bfa541270","name":"D1","type":"fi | PASS |
| setup PT-1 | 201 | 201 | PASS |
| setup OB-1 | 201 | 201 | PASS |
| setup IMP-1 | 201 | 201 [{"id":"8945ec63-cf45-4c67-9ce9-2bff1fbb2b95","dataset_id":"67d53af0-a9d6-4d61-9caa-c3809f71429a","file_name":"f.csv","f | PASS |
| setup IMP-M | 201 | 201 [{"id":"3dd0f3c7-2ea4-4245-8445-3c6841a5325c","dataset_id":"67d53af0-a9d6-4d61-9caa-c3809f71429a","file_name":"m.csv","f | PASS |
| setup TR-1 | 201 | 201 [{"id":"8cc6ec19-49bb-4811-adcb-ffe33743bcd3","dataset_id":"67d53af0-a9d6-4d61-9caa-c3809f71429a","name":"TR-1","type":" | PASS |
| setup QR-1 | 201 | 201 [{"id":"c9dc9033-7ecc-45ca-b70e-d253c784fe5f","dataset_id":"67d53af0-a9d6-4d61-9caa-c3809f71429a","name":"QR-1","dataset | PASS |
| setup QI-1 | 201 | 201 [{"id":"320b6519-ce8f-4db4-8cf1-7d4ae02f215b","run_id":"c9dc9033-7ecc-45ca-b70e-d253c784fe5f","dataset_id":"67d53af0-a9d | PASS |
| setup EX-1 | 201 | 201 [{"id":"3faaa217-a568-4601-8b4f-e84168853fbd","dataset_id":"67d53af0-a9d6-4d61-9caa-c3809f71429a","format":"csv","kind": | PASS |
| setup PT-ADJ adjusted | 201 | 201 [{"id":"ef0b77cb-0164-42b6-8621-6195452847cf","dataset_id":"67d53af0-a9d6-4d61-9caa-c3809f71429a","code":"P-ADJ","eastin | PASS |

### 8.1 (130/130)

| Check | Expected | Actual | Verdict |
|---|---|---|---|
| 8.1.1 GET imports admin | rows | 200 rows=2 | PASS |
| 8.1.1 GET imports engineer | rows | 200 rows=2 | PASS |
| 8.1.1 GET imports field | rows | 200 rows=2 | PASS |
| 8.1.1 GET imports outsider | [] | 200 rows=0 | PASS |
| 8.1.1 GET imports anon | denied (8.4b.5 helper revoke) | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function is_dataset_member"} | PASS |
| 8.1.2 POST imports admin | 201 | 201 [{"id":"d563f6a2-9719-48ff-b1bd-c2c11c8f8023","dataset_id":"67d53af0-a9d6-4d61-9caa-c3809f71429a","file_name":"97a0a7.cs | PASS |
| 8.1.2 POST imports engineer | 201 | 201 [{"id":"24d5a261-d87a-4fe6-b086-af1f699c885b","dataset_id":"67d53af0-a9d6-4d61-9caa-c3809f71429a","file_name":"18b31e.cs | PASS |
| 8.1.2 POST imports field | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"imports\""} | PASS |
| 8.1.2 POST imports outsider | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"imports\""} | PASS |
| 8.1.2 POST imports anon | denied | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function has_dataset_role"} | PASS |
| 8.1.3 PATCH imports admin | 200 | 200 [{"id":"3dd0f3c7-2ea4-4245-8445-3c6841a5325c","dataset_id":"67d53af0-a9d6-4d61-9caa-c3809f71429a","file_name":"m.csv","f | PASS |
| 8.1.3 PATCH imports engineer | 200 | 200 [{"id":"3dd0f3c7-2ea4-4245-8445-3c6841a5325c","dataset_id":"67d53af0-a9d6-4d61-9caa-c3809f71429a","file_name":"m.csv","f | PASS |
| 8.1.3 PATCH imports field | denied | 200 [] | PASS |
| 8.1.3 PATCH imports outsider | denied | 200 [] | PASS |
| 8.1.3 PATCH imports anon | denied | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function has_dataset_role"} | PASS |
| 8.1.4 DELETE imports admin | denied | 200 [] | PASS |
| 8.1.4 DELETE imports engineer | denied | 200 [] | PASS |
| 8.1.4 DELETE imports field | denied | 200 [] | PASS |
| 8.1.4 DELETE imports outsider | denied | 200 [] | PASS |
| 8.1.4 DELETE imports anon | denied | 200 [] | PASS |
| 8.1.5 GET traverses admin | rows | 200 rows=1 | PASS |
| 8.1.5 GET traverses engineer | rows | 200 rows=1 | PASS |
| 8.1.5 GET traverses field | rows | 200 rows=1 | PASS |
| 8.1.5 GET traverses outsider | [] | 200 rows=0 | PASS |
| 8.1.5 GET traverses anon | denied (8.4b.5 helper revoke) | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function is_dataset_member"} | PASS |
| 8.1.6 POST traverses admin | 201 | 201 [{"id":"e232d69f-63b5-41a5-973a-e44ef07cbcd8","dataset_id":"67d53af0-a9d6-4d61-9caa-c3809f71429a","name":"TR-9ca960","ty | PASS |
| 8.1.6 POST traverses engineer | 201 | 201 [{"id":"74f768fb-96d2-4f5a-8310-5824c6fa9193","dataset_id":"67d53af0-a9d6-4d61-9caa-c3809f71429a","name":"TR-d031c5","ty | PASS |
| 8.1.6 POST traverses field | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"traverses\""} | PASS |
| 8.1.6 POST traverses outsider | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"traverses\""} | PASS |
| 8.1.6 POST traverses anon | denied | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function has_dataset_role"} | PASS |
| 8.1.7 PATCH traverses admin | 200 | 200 [{"id":"8cc6ec19-49bb-4811-adcb-ffe33743bcd3","dataset_id":"67d53af0-a9d6-4d61-9caa-c3809f71429a","name":"TR-1","type":" | PASS |
| 8.1.7 PATCH traverses engineer | 200 | 200 [{"id":"8cc6ec19-49bb-4811-adcb-ffe33743bcd3","dataset_id":"67d53af0-a9d6-4d61-9caa-c3809f71429a","name":"TR-1","type":" | PASS |
| 8.1.7 PATCH traverses field | denied | 200 [] | PASS |
| 8.1.7 PATCH traverses outsider | denied | 200 [] | PASS |
| 8.1.7 PATCH traverses anon | denied | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function has_dataset_role"} | PASS |
| 8.1.8 DELETE traverses admin | denied | 200 [] | PASS |
| 8.1.8 DELETE traverses engineer | denied | 200 [] | PASS |
| 8.1.8 DELETE traverses field | denied | 200 [] | PASS |
| 8.1.8 DELETE traverses outsider | denied | 200 [] | PASS |
| 8.1.8 DELETE traverses anon | denied | 200 [] | PASS |
| 8.1.9 GET qa_runs admin | rows | 200 rows=1 | PASS |
| 8.1.9 GET qa_runs engineer | rows | 200 rows=1 | PASS |
| 8.1.9 GET qa_runs field | rows | 200 rows=1 | PASS |
| 8.1.9 GET qa_runs outsider | [] | 200 rows=0 | PASS |
| 8.1.9 GET qa_runs anon | denied (8.4b.5 helper revoke) | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function is_dataset_member"} | PASS |
| 8.1.10 POST qa_runs admin | 201 | 201 [{"id":"a67dc9d6-8f97-432f-9a83-c18cac0f46fc","dataset_id":"67d53af0-a9d6-4d61-9caa-c3809f71429a","name":"QR-0c06bb","da | PASS |
| 8.1.10 POST qa_runs engineer | 201 | 201 [{"id":"3987eab8-b7b0-49b4-a446-9329a0706a43","dataset_id":"67d53af0-a9d6-4d61-9caa-c3809f71429a","name":"QR-e4c952","da | PASS |
| 8.1.10 POST qa_runs field | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"qa_runs\""} | PASS |
| 8.1.10 POST qa_runs outsider | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"qa_runs\""} | PASS |
| 8.1.10 POST qa_runs anon | denied | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function has_dataset_role"} | PASS |
| 8.1.11 PATCH qa_runs admin | denied | 200 [] | PASS |
| 8.1.11 PATCH qa_runs engineer | denied | 200 [] | PASS |
| 8.1.11 PATCH qa_runs field | denied | 200 [] | PASS |
| 8.1.11 PATCH qa_runs outsider | denied | 200 [] | PASS |
| 8.1.11 PATCH qa_runs anon | denied | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function is_dataset_member"} | PASS |
| 8.1.12 DELETE qa_runs admin | denied | 200 [] | PASS |
| 8.1.12 DELETE qa_runs engineer | denied | 200 [] | PASS |
| 8.1.12 DELETE qa_runs field | denied | 200 [] | PASS |
| 8.1.12 DELETE qa_runs outsider | denied | 200 [] | PASS |
| 8.1.12 DELETE qa_runs anon | denied | 200 [] | PASS |
| 8.1.13 GET qa_issues admin | rows | 200 rows=1 | PASS |
| 8.1.13 GET qa_issues engineer | rows | 200 rows=1 | PASS |
| 8.1.13 GET qa_issues field | rows | 200 rows=1 | PASS |
| 8.1.13 GET qa_issues outsider | [] | 200 rows=0 | PASS |
| 8.1.13 GET qa_issues anon | denied (8.4b.5 helper revoke) | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function is_dataset_member"} | PASS |
| 8.1.14 POST qa_issues admin | 201 | 201 [{"id":"bcc0f57d-4fba-4880-a39a-53023f946781","run_id":"c9dc9033-7ecc-45ca-b70e-d253c784fe5f","dataset_id":"67d53af0-a9d | PASS |
| 8.1.14 POST qa_issues engineer | 201 | 201 [{"id":"d3d7766b-f6d6-44bf-9e35-cedc05775f22","run_id":"c9dc9033-7ecc-45ca-b70e-d253c784fe5f","dataset_id":"67d53af0-a9d | PASS |
| 8.1.14 POST qa_issues field | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"qa_issues\""} | PASS |
| 8.1.14 POST qa_issues outsider | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"qa_issues\""} | PASS |
| 8.1.14 POST qa_issues anon | denied | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function has_dataset_role"} | PASS |
| 8.1.15 PATCH qa_issues admin | 200 | 200 [{"id":"320b6519-ce8f-4db4-8cf1-7d4ae02f215b","run_id":"c9dc9033-7ecc-45ca-b70e-d253c784fe5f","dataset_id":"67d53af0-a9d | PASS |
| 8.1.15 PATCH qa_issues engineer | 200 | 200 [{"id":"320b6519-ce8f-4db4-8cf1-7d4ae02f215b","run_id":"c9dc9033-7ecc-45ca-b70e-d253c784fe5f","dataset_id":"67d53af0-a9d | PASS |
| 8.1.15 PATCH qa_issues field | denied | 200 [] | PASS |
| 8.1.15 PATCH qa_issues outsider | denied | 200 [] | PASS |
| 8.1.15 PATCH qa_issues anon | denied | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function has_dataset_role"} | PASS |
| 8.1.16 DELETE qa_issues admin | denied | 200 [] | PASS |
| 8.1.16 DELETE qa_issues engineer | denied | 200 [] | PASS |
| 8.1.16 DELETE qa_issues field | denied | 200 [] | PASS |
| 8.1.16 DELETE qa_issues outsider | denied | 200 [] | PASS |
| 8.1.16 DELETE qa_issues anon | denied | 200 [] | PASS |
| 8.1.17 GET exports admin | rows | 200 rows=1 | PASS |
| 8.1.17 GET exports engineer | rows | 200 rows=1 | PASS |
| 8.1.17 GET exports field | rows | 200 rows=1 | PASS |
| 8.1.17 GET exports outsider | [] | 200 rows=0 | PASS |
| 8.1.17 GET exports anon | denied (8.4b.5 helper revoke) | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function is_dataset_member"} | PASS |
| 8.1.18 POST exports admin | 201 | 201 [{"id":"4e493f97-be64-468c-889e-b65d1379b75a","dataset_id":"67d53af0-a9d6-4d61-9caa-c3809f71429a","format":"csv","kind": | PASS |
| 8.1.18 POST exports engineer | 201 | 201 [{"id":"feeadc73-bf2d-4a41-9046-fc1eb955673d","dataset_id":"67d53af0-a9d6-4d61-9caa-c3809f71429a","format":"csv","kind": | PASS |
| 8.1.18 POST exports field | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"exports\""} | PASS |
| 8.1.18 POST exports outsider | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"exports\""} | PASS |
| 8.1.18 POST exports anon | denied | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function has_dataset_role"} | PASS |
| 8.1.19 PATCH exports admin | denied | 200 [] | PASS |
| 8.1.19 PATCH exports engineer | denied | 200 [] | PASS |
| 8.1.19 PATCH exports field | denied | 200 [] | PASS |
| 8.1.19 PATCH exports outsider | denied | 200 [] | PASS |
| 8.1.19 PATCH exports anon | denied | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function is_dataset_member"} | PASS |
| 8.1.20 DELETE exports admin | denied | 200 [] | PASS |
| 8.1.20 DELETE exports engineer | denied | 200 [] | PASS |
| 8.1.20 DELETE exports field | denied | 200 [] | PASS |
| 8.1.20 DELETE exports outsider | denied | 200 [] | PASS |
| 8.1.20 DELETE exports anon | denied | 200 [] | PASS |
| 8.1.21 POST points adjusted admin | 201 | 201 | PASS |
| 8.1.21 POST points adjusted engineer | 201 | 201 | PASS |
| 8.1.21 POST points adjusted field | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"points\""} | PASS |
| 8.1.21 POST points adjusted outsider | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"points\""} | PASS |
| 8.1.21 POST points adjusted anon | denied | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function has_dataset_role"} | PASS |
| 8.1.22 POST points teleported admin | denied | 400 {"code":"23514","details":null,"hint":null,"message":"new row for relation \"points\" violates check constraint \"points_origin_check\""} | PASS |
| 8.1.22 POST points teleported engineer | denied | 400 {"code":"23514","details":null,"hint":null,"message":"new row for relation \"points\" violates check constraint \"points_origin_check\""} | PASS |
| 8.1.22 POST points teleported field | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"points\""} | PASS |
| 8.1.22 POST points teleported outsider | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"points\""} | PASS |
| 8.1.22 POST points teleported anon | denied | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function has_dataset_role"} | PASS |
| 8.1.23 POST imports forged created_by admin | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"imports\""} | PASS |
| 8.1.23 POST imports forged created_by engineer | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"imports\""} | PASS |
| 8.1.23 POST imports forged created_by field | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"imports\""} | PASS |
| 8.1.23 POST imports forged created_by outsider | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"imports\""} | PASS |
| 8.1.23 POST imports forged created_by anon | denied | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function has_dataset_role"} | PASS |
| 8.1.23 POST traverses forged created_by admin | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"traverses\""} | PASS |
| 8.1.23 POST traverses forged created_by engineer | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"traverses\""} | PASS |
| 8.1.23 POST traverses forged created_by field | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"traverses\""} | PASS |
| 8.1.23 POST traverses forged created_by outsider | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"traverses\""} | PASS |
| 8.1.23 POST traverses forged created_by anon | denied | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function has_dataset_role"} | PASS |
| 8.1.23 POST qa_runs forged created_by admin | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"qa_runs\""} | PASS |
| 8.1.23 POST qa_runs forged created_by engineer | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"qa_runs\""} | PASS |
| 8.1.23 POST qa_runs forged created_by field | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"qa_runs\""} | PASS |
| 8.1.23 POST qa_runs forged created_by outsider | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"qa_runs\""} | PASS |
| 8.1.23 POST qa_runs forged created_by anon | denied | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function has_dataset_role"} | PASS |
| 8.1.23 POST exports forged created_by admin | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"exports\""} | PASS |
| 8.1.23 POST exports forged created_by engineer | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"exports\""} | PASS |
| 8.1.23 POST exports forged created_by field | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"exports\""} | PASS |
| 8.1.23 POST exports forged created_by outsider | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"exports\""} | PASS |
| 8.1.23 POST exports forged created_by anon | denied | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function has_dataset_role"} | PASS |

### 8.2 (32/32)

| Check | Expected | Actual | Verdict |
|---|---|---|---|
| 8.2.1 archive D1 | 200 | 200 | PASS |
| 8.2.1 POST imports archived D1 | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"imports\""} | PASS |
| 8.2.1 POST traverses archived D1 | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"traverses\""} | PASS |
| 8.2.1 POST qa_runs archived D1 | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"qa_runs\""} | PASS |
| 8.2.1 POST qa_issues archived D1 | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"qa_issues\""} | PASS |
| 8.2.1 PATCH imports archived D1 | denied | 200 [] | PASS |
| 8.2.1 PATCH traverses archived D1 | denied | 200 [] | PASS |
| 8.2.1 PATCH qa_issues archived D1 | denied | 200 [] | PASS |
| 8.2.1 POST exports archived D1 (D-71 exception) | 201 | 201 | PASS |
| 8.2.1 unarchive D1 | 200 | 200 | PASS |
| 8.2.2 archive P1 | 200 | 200 | PASS |
| 8.2.2 POST imports archived P1 | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"imports\""} | PASS |
| 8.2.2 POST traverses archived P1 | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"traverses\""} | PASS |
| 8.2.2 POST qa_runs archived P1 | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"qa_runs\""} | PASS |
| 8.2.2 POST qa_issues archived P1 | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"qa_issues\""} | PASS |
| 8.2.2 POST exports archived P1 (exception) | 201 | 201 | PASS |
| 8.2.2 unarchive P1 | 200 | 200 | PASS |
| 8.2.3 commit IMP-1 | 200 | 200 | PASS |
| 8.2.3 IMP-1 committed->preview | denied | 400 {"code":"P0001","details":null,"hint":null,"message":"import session 8945ec63-cf45-4c67-9ce9-2bff1fbb2b95 is committed — final, cannot become preview"} | PASS |
| 8.2.3 IMP-1 accepted_rows edit | denied | 400 {"code":"P0001","details":null,"hint":null,"message":"import session 8945ec63-cf45-4c67-9ce9-2bff1fbb2b95: only status may change (proof record)"} | PASS |
| 8.2.3 IMP-1 identical re-PATCH | 200 | 200 | PASS |
| 8.2.4 TR-1 legs edit | denied | 400 {"code":"P0001","details":null,"hint":null,"message":"traverse run 8cc6ec19-49bb-4811-adcb-ffe33743bcd3: computed content is immutable; only status may change"} | PASS |
| 8.2.4 TR-1 applied->computed | denied | 400 {"code":"P0001","details":null,"hint":null,"message":"traverse run 8cc6ec19-49bb-4811-adcb-ffe33743bcd3 is already applied"} | PASS |
| 8.2.4 TR-1 identical re-PATCH | 200 | 200 | PASS |
| 8.2.5 QI-1 measured edit | denied | 400 {"code":"P0001","details":null,"hint":null,"message":"qa issue 320b6519-ce8f-4db4-8cf1-7d4ae02f215b: content is immutable (D-59); only status/resolution may cha | PASS |
| 8.2.5 QI-1 acknowledged->resolved | 200 | 200 | PASS |
| 8.2.6 create D2 | 201 | 201 | PASS |
| 8.2.6 traverse name tr-1 dup in D1 | denied | 409 {"code":"23505","details":null,"hint":null,"message":"duplicate key value violates unique constraint \"traverses_dataset_name_unique\""} | PASS |
| 8.2.6 traverse TR-1 in D2 | 201 | 201 | PASS |
| 8.2.6 qa_run name qr-1 dup in D1 | denied | 409 {"code":"23505","details":null,"hint":null,"message":"duplicate key value violates unique constraint \"qa_runs_dataset_name_unique\""} | PASS |
| 8.2.6 qa_run QR-1 in D2 | 201 | 201 | PASS |
| 8.2.7 exports 10-char hash | denied | 400 {"code":"23514","details":null,"hint":null,"message":"new row for relation \"exports\" violates check constraint \"exports_file_hash_check\""} | PASS |

### 8.3 (9/9)

| Check | Expected | Actual | Verdict |
|---|---|---|---|
| 8.3.1 adopter adopts PA | 200 same id | 200 {"id":"1d0f9777-bd43-4031-b277-1a73bbec8d78","name":"Adopted","description":null,"status":"active","created_by":"eb6fffa4-546a-4736-8427-18c | PASS |
| 8.3.1 adopter is admin of PA | 1 admin row | 200 [{'role': 'admin'}] | PASS |
| 8.3.2 identical adoption retry | 200, still 1 membership | 200 memberships=1 | PASS |
| 8.3.3 outsider adopts same PA | denied | 400 {"code":"P0001","details":null,"hint":null,"message":"project 1d0f9777-bd43-4031-b277-1a73bbec8d78 already exists in the cloud under another owner — adoption re | PASS |
| 8.3.4 engineer-only adopts fresh | denied | 400 {"code":"P0001","details":null,"hint":null,"message":"only a user with no memberships, or an admin somewhere, may adopt a project (bootstrap rule O-1)"} | PASS |
| 8.3.5 admin adopts PB | 200 | 200 {"id":"b22459c5-c237-44b7-b978-a01ca2ab56c0","name":"AdminAdopted","description":null,"status":"active","created_by":"be | PASS |
| 8.3.6 anon adopt | denied | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function adopt_project"} | PASS |
| 8.3.6 adopt p_status=archived | 200 archived | 200 {"id":"c622beaf-7506-42c3-b71c-aea9b03f29ef","name":"ArchivedAdopt","description":null,"status":"archived","created_by":"be243ee4-5d8a-442e-b9da-417ae25b6b6f"," | PASS |
| 8.3.6 adopt p_status=bogus | denied | 400 {"code":"P0001","details":null,"hint":null,"message":"project status must be active or archived"} | PASS |

### 8.4b (24/24)

| Check | Expected | Actual | Verdict |
|---|---|---|---|
| 8.4b.6 adoption retry different name | denied | 400 {"code":"P0001","details":null,"hint":null,"message":"project 1d0f9777-bd43-4031-b277-1a73bbec8d78 already adopted with different name/status — resolve the mism | PASS |
| 8.4b.6 adoption retry different status | denied | 400 {"code":"P0001","details":null,"hint":null,"message":"project 1d0f9777-bd43-4031-b277-1a73bbec8d78 already adopted with different name/status — resolve the mism | PASS |
| 8.4b.6 concurrent adoption race | one 200, one named collision | codes=[200, 400] loser={"code":"P0001","details":null,"hint":null,"message":"project ef1c22c0-da8b-43a2-ad4b-6f24ecc59967 already exists in the cloud under another owner — adoption re | PASS |
| 8.4b.1 engineer member audit own actor P1 | 201 | 201  | PASS |
| 8.4b.1 setup engx engineer in PB | 201 | 201 | PASS |
| 8.4b.1 engineer non-member audit naming P1 | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"audit_log\""} | PASS |
| 8.4b.1 field member audit P1 | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"audit_log\""} | PASS |
| 8.4b.1 audit project_id NULL | denied | 400 {"code":"P0001","details":null,"hint":null,"message":"audit_log project_id is required"} | PASS |
| 8.4b.1 audit forged actor | denied | 403 {"code":"42501","details":null,"hint":null,"message":"new row violates row-level security policy for table \"audit_log\""} | PASS |
| 8.4b.2 audit record in P1 naming PB | denied | 400 {"code":"P0001","details":null,"hint":null,"message":"audit_log record 751012b0-f517-42be-8902-5b5a72da1282 in points belongs to another project"} | PASS |
| 8.4b.2 audit details.datasetId of P1 naming PB | denied | 400 {"code":"P0001","details":null,"hint":null,"message":"audit_log dataset 67d53af0-a9d6-4d61-9caa-c3809f71429a belongs to another project"} | PASS |
| 8.4b.2 setup engx membership P1 | 201 | 201 | PASS |
| 8.4b.2 remove engx membership | 200 | 200 | PASS |
| 8.4b.2 audit for removed membership | 201 | 201  | PASS |
| 8.4b.3 qa_issue run D1 dataset D2 | denied | 400 {"code":"P0001","details":null,"hint":null,"message":"qa issue c101844a-bf87-41c2-9457-3a4c37f94ad7: run c9dc9033-7ecc-45ca-b70e-d253c784fe5f belongs to dataset | PASS |
| 8.4b.3 observation point D1 dataset D2 | denied | 400 {"code":"P0001","details":null,"hint":null,"message":"observation c19c7e74-5d18-49dd-86ae-a6d0401b5c1c: point 751012b0-f517-42be-8902-5b5a72da1282 belongs to da | PASS |
| 8.4b.4 QI-1 resolved_by other user | denied | 400 {"code":"P0001","details":null,"hint":null,"message":"qa issue 320b6519-ce8f-4db4-8cf1-7d4ae02f215b: resolved_by must equal the acting user"} | PASS |
| 8.4b.4 QI-1 resolved_by own uid | 200 | 200 | PASS |
| 8.4b.5 anon GET projects | denied | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function is_project_member"} | PASS |
| 8.4b.5 anon rpc is_admin_anywhere | denied | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function is_admin_anywhere"} | PASS |
| 8.4b.5 anon rpc is_project_member | denied | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function is_project_member"} | PASS |
| 8.4b.5 anon rpc has_project_role | denied | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function has_project_role"} | PASS |
| 8.4b.5 anon rpc is_dataset_member | denied | 401 {"code":"42501","details":null,"hint":null,"message":"permission denied for function is_dataset_member"} | PASS |
| 8.4b.5 authenticated is_project_member | 200 true | 200 true | PASS |

### 8 (12/12)

| Check | Expected | Actual | Verdict |
|---|---|---|---|
| 8.4 audit insert project.create | 201 | 201 | PASS |
| 8.4 audit insert dataset.create | 201 | 201 | PASS |
| 8.4 audit insert point.create | 201 | 201 | PASS |
| 8.4 audit insert import.commit | 201 | 201 | PASS |
| 8.4 audit insert traverse.save | 201 | 201 | PASS |
| 8.4 audit insert qa.save | 201 | 201 | PASS |
| 8.4 audit insert export.generate | 201 | 201 | PASS |
| 8.4 audit insert sync.push | 201 | 201 | PASS |
| 8.4 admin reads audit rows, actor correct | all 8 present, actor=admin | 200 rows=10 present=8/8 | PASS |
| 8.4 GET audit_log engineer | [] | 200 rows=0 | PASS |
| 8.4 GET audit_log field | [] | 200 rows=0 | PASS |
| 8.4 GET audit_log outsider | [] | 200 rows=0 | PASS |

## Run 5 — PS-12 Leveling live P-08 (2026-12-15)

Migration 0005 applied live via dashboard SQL editor in 4 chunks
(all Success; `leveling_runs` RLS enabled, 3 policies). Email
confirmation temporarily disabled with owner approval for the
test window (re-enable + verify by owner/parent after this run).
Test users `*-ps12r5-test@example.invalid` (admin/engineer/field/
outsider), project `6a1b00f6-d46a-4904-9825-359b31e5bc08`, dataset
`337d04e2-f67e-4905-a12b-93e7cb4bd712` — remain live, documented;
cleanup is a dashboard decision. Prior runs' data untouched.

### Mini RLS matrix leveling_runs (40/40 PASS)

- Signups 4/4; project/dataset/membership setup 4/4.
- INSERT: admin 201, engineer 201, field 403, outsider 403,
  anon 401, forged created_by 403.
- Payload CHECK: fabricated stations mismatch 400 (23514
  leveling_runs_payloads_check); exceeds-flag inconsistency 400.
- SELECT: admin/engineer/field 1 row, outsider [], anon 401.
- UPDATE: status computed→applied admin 200, engineer 200;
  applied→computed trigger 400 "already applied"; content edit
  trigger 400 "computed content is immutable"; field/outsider
  0 rows changed; anon 401.
- DELETE: admin/engineer/field/outsider 0 rows deleted, row
  survives (no DELETE policy); anon 204 no-op.
- Archived freeze: insert into archived dataset 403, update
  0 rows; unarchive restores.
- Kinds: qa_issues `leveling-closure` insert 201; exports
  `leveling-runs` insert 201.

### App-engine sync proof (live, temporary test deleted after)

Admin adopted a local-user project containing a saved leveling
run (LV-LIVE, misclosure +0.008) and pushed: status completed,
pendingAfter 0, levelingRuns pushed 1, cloud row present.
Re-sync completed pending 0. Engineer (added as member) pulled
into a fresh empty database: completed, 1 leveling run, same id
and name. Sync proof project
`f89c3288-b21f-4315-95c5-d07c76df5017` remains live documented.

### Live-found defects, fixed + regression-tested before close

1. Postgres prints double columns at 15 significant digits, so
   cloud round-trip scalars differ by nanometres; the P-07
   bit-identical (`Object.is`) recomputation gate refused its
   own run on re-sync/pull. Fix: transport-precision equality
   |a-b| <= 1e-12 * max(1,|a|,|b|) (sub-micron; a fabricated
   0.5 mm shift still refuses) in `lib/leveling-validate.ts`,
   regression tests in leveling-sync + leveling-p07-fixes.
2. Adoption left a stale membership outbox intent: pull
   replaces the local membership row with the server-minted
   cloud row, and the intent naming the replaced local id held
   pending forever (sync partial, pendingAfter 1). Fix: pull
   clears superseded intents when replacing a membership id
   (`lib/sync-pull.ts`), adoption test now asserts completed /
   pendingAfter 0.

## Run 6 — PS-13 Reports live P-08 (2026-12-15)

Migration 0006 applied live via dashboard SQL editor in 2 chunks
(all Success; `reports` RLS enabled, 2 policies — select-member +
insert-admin/engineer; no update/delete policy). Code pushed
`8efe472` (repo 111). Email confirmation temporarily disabled
with owner approval for the test window (re-enable + verify by
owner/parent after this run). Test users
`*-ps13r6-test@example.invalid` (admin/engineer/field/outsider),
matrix project `12866eef-59c3-4117-a890-6a86ddda0829`, dataset
`d43734aa-23d2-4560-870b-8daa250c6851` — remain live, documented;
cleanup is a dashboard decision. Prior runs' data untouched.

### Mini RLS matrix reports (41/41 PASS)

- Signups 4/4; project/dataset/membership setup 4/4.
- INSERT: admin 201, engineer 201, field 403, outsider 403,
  anon 401, forged created_by 403.
- Parameters CHECK: reportType mismatch 400 (23514), language
  mismatch 400, extra key 400, bad content_hash 400,
  coordinate-table with source_record_id 400, qa landscape
  normalization violation 400.
- SELECT: admin/engineer/field 1 row, outsider [], anon 401.
- UPDATE: admin/engineer/field/outsider 0 rows (no UPDATE
  policy), anon 401; record_count unchanged (3).
- DELETE: admin/engineer/field/outsider 0 rows deleted, anon
  204 no-op, row survives (no DELETE policy).
- Archived dataset (D-161): insert allowed 201 with
  `archived_dataset=true` mark, mark readable by field;
  unarchive restores.

### App-engine sync proof (live, temporary test deleted after)

Admin created a project with 2 points, generated an Arabic
coordinate-table report, pushed with the app sync engine:
status completed, pendingAfter 0, reports pushed 1, auditLog 7,
cloud row present with identical content hash. Re-sync completed
pendingAfter 0. Engineer pulled into a fresh empty database:
completed, reports pulled 1, same record id and content hash.
Sync proof project `f9d9d373-b69c-40d0-a3f9-ad6c8b23240a`, report
record `3c135071-2a1b-42d1-b5e5-6d8f834f726b` remain live
documented.

## Run 7 — PS-14 Review/Approval live P-08 (2026-12-15)

Migration 0007 applied live via dashboard SQL editor in 4 chunks
(all Success; `review_records` RLS enabled, 2 policies —
select-member + insert-admin/engineer; no update/delete policy;
`reports.approval` column + shape CHECK). Code pushed `ea7cfe9`
(repo 114). Email confirmation temporarily disabled with owner
approval for the test window (re-enable + verify by
owner/parent after this run). Test users
`*-ps14r7-test@example.invalid` (admin/engineer/field/outsider/
sole), matrix project `87a75b83-9cf2-40ed-becc-380085d685f1`,
dataset `bc25b682-94d6-4ee0-a159-6979529824d2`, sole-approver
project `05efa599-cb24-41d4-ae7b-35218ee9bc20` — remain live,
documented; cleanup is a dashboard decision. Prior runs' data
untouched. Declared application note: chunk 1's comment `btrim`
whitespace set was applied as literal Unicode characters
equivalent to the repo migration's `\u` escapes; parity proven
live below (leading NBSP and trailing U+3000 refused, internal
NBSP allowed, 2,000 astral code points allowed, 2,001 refused).

### Mini RLS matrix review_records (60/60 PASS)

- Signups 5/5; project/dataset/membership/QA setup 7/7.
- INSERT submit: engineer/admin 201, field 403, outsider 403,
  anon 401, forged created_by 403.
- Separation (D-167): submitter undeclared self-approve 400,
  declared self-approve with another approver present 400,
  self_approval declared by non-submitter 400, sole-approver
  declared self-approve 201.
- QA gate (D-169): non-latest QA run 400, verdict mismatch 400,
  latest pass-with-warnings approve 201; second decision on the
  same submission 409 (unique partial index).
- Timestamp/version sanity: +72h future stamp 400, pre-2020
  stamp 400, dataset_version ahead of dataset 400.
- Rejection: without reason 400 (CHECK), with reason 201.
- Comment parity: as declared above, 5/5.
- Audit consistency: actor mismatch 400, transition mismatch
  400, nonexistent record 400, correct review.approve row 201.
- reports.approval shape: unapproved 201, approved on wrong
  dataset version 400, approved correct 201, unapproved with
  proof remnants 400.
- SELECT: admin/engineer/field rows, outsider [], anon 401.
- UPDATE/DELETE: admin 0 rows (no policy), record survives.
- Archived freeze (D-176): archived dataset submit 403,
  archived project submit 403; unarchive restores both.

### App-engine sync proof (live, temporary test deleted after)

Two accounts on one local database: Arabic coordinate-table
report before approval carried the unapproved mark in record +
model warning (D-171); engineer submitted; admin approval with
no QA run on the version refused by name (`review-qa-missing`,
D-169); QA saved (pass); submitter approval refused by name
(`review-self-approval`, D-167); admin approved. Report after
approval carried approved mark naming the approval record in
record + model header (D-173). Admin first sync: partial with
4 named holds (engineer's submission + its audit row can only
first-push as their creator; approval + its audit row held
behind the submission — declared M6 behaviour, nothing else
blocked; reports/QA/project pushed). Engineer sync pushed the
submission; admin re-sync completed, pendingAfter 0; re-sync
completed. Engineer pulled into a fresh empty database:
completed, reviewRecords pulled 2 (submitted, approved),
derived state approved, reports pulled 2 (unapproved +
approved marks intact). Sync proof project
`e56e6375-593c-4483-9c84-965fce4905cb`, dataset
`8fcc9ab7-7764-4fa7-8c8d-36fbed41c135`, approval record
`f27131de-6226-47db-9ec7-3aec018743b1` remain live documented.
Earlier proof attempts (projects `0715352a…`, `43680893…`,
`bdbbfefc…`, `72ff3046…`, `c6a6f288…`) stopped on test-script
assertions/imports after the same held-push behaviour; their
data also remains live, documented here, never deleted.

## Run 8 — PS-15 Stakeout/As-Built live P-08 (2026-12-15)

Migration 0008 applied via dashboard (4 chunks, owner-approved);
`stakeout_runs` RLS true, 2 policies. Email confirmation OFF for
the test window with Ahmed's explicit approval (re-enable is the
parent's closing step). Mini matrix + app-engine sync proof,
one process each, throwaway passwords never recorded.

### Mini RLS matrix: 55/55 PASS

- Signups 4/4 (`*-ps15r8-test@example.invalid`); projects +
  memberships + 5 datasets setup 10/10.
- INSERT run: engineer/admin 201, field 403, outsider 403,
  anon 401, forged created_by 403.
- Timestamp sanity: +72h future 400, pre-2020 400 (trigger).
- Pairing (D-179): wrong design type 400, swapped types 400,
  wrong named project 400, design in another project 400,
  design == as-built 400.
- CRS (D-181): recorded CRS mismatch 400, as-built dataset CRS
  mismatch 400. Versions ahead (either side) 400.
- Design approval (D-184): fabricated approved mark 400
  (trigger verifies against review_records), unapproved with
  proof remnants 400 (CHECK). Tolerances 0 and >100 400.
- Audit consistency: correct stakeout.save 201, actor mismatch
  400, nonexistent run 400, wrong table_name 400.
- Widened CHECKs: qa_issues `asbuilt-deviation` 201 (bogus
  check_id 400), exports `stakeout-runs` 201, reports
  `stakeout` 201.
- SELECT: admin/engineer/field rows, outsider [], anon 401.
- UPDATE/DELETE: admin 0 rows (no policy), run survives.
- Archived freeze (D-191): archived as-built dataset 403,
  archived project 403; unarchive restores 201.
- Live data remains documented, never deleted: matrix project
  `4a138831-cb9e-48df-b25c-24a81763ea20`, other project
  `8e6d81f0-2f11-4d06-ad0d-7f9ad690b24e`, design
  `e343f691-27fd-43a8-9b24-b1b7181c4a85`, as-built
  `53644461-3ba5-4adb-8037-5732cf2aabf3`, run
  `4d3e7229-f269-4d7c-8aee-e0af38e00d52`.

### App-engine sync proof (live, temporary test deleted after)

Two accounts, one local database: design A1/A2/A3 + as-built
A1 (+0.01m, within), A2 (+0.09m, outside), B1 (as-built only),
EPSG:32636. Engineer saved the run: matched 2, within 1,
outside 1, unmatched design [A3], unmatched as-built [B1],
verdict `outside`, design approval mark `unapproved` (D-184).
Admin first sync partial with 8 named holds (engineer's points,
run and audit rows first-push only as their creator — declared
behaviour); engineer sync completed (stakeoutRuns pushed 1,
pendingAfter 0); admin re-sync completed pendingAfter 0.
Engineer pulled into a fresh empty database: completed,
stakeoutRuns pulled 1, summary and results identical to the
saved run. Proof project `01d7942b-76f9-4eeb-a159-712a5be4f0b1`,
design `01fd97c1-8735-455e-a05b-34cb52d8525a`, as-built
`2cc7acc5-d394-428e-969f-a86a40824f45`, run
`07aff718-281b-4204-be6d-fa83f472f151` remain live documented.
Two earlier proof attempts stopped on test-script assertions
(summary field name; reused signup emails) before any sync;
their local data never reached the cloud.

## Run 9 — PS-16 Terrain/Surfaces live P-08 (2026-12-15)

Migration 0009 applied via dashboard (owner-approved);
`surfaces` RLS true, 2 policies. Email confirmation OFF for
the test window with Ahmed's explicit approval (re-enable is
the parent's closing step). Mini matrix + app-engine sync
proof, one process each, throwaway passwords never recorded.

### Migration failure + fix (declared)

First apply attempt failed `0A000`: Postgres forbids
subqueries in CHECK, and the parameters exactly-one-key test
used `(SELECT count(*) FROM jsonb_object_keys(parameters)) = 1`,
so `surfaces` was not created. Replaced with CASE-guarded
`(parameters - 'maxEdgeLengthM') = '{}'::jsonb`; whole file
audited for other subquery/aggregate CHECKs (none), re-chunked
(3 chunks, byte-identical reassembly, ledger in
`~/workspace/survem-tools/ps16-live/LEDGER.md`), re-applied
idempotently. The corrected migration file in the repo is the
applied one; its push was pending approval separately at run
time (parent step).

### Mini RLS matrix: 58/58 PASS

- Signups 4/4 (`*-ps16r9-test@example.invalid`); projects +
  memberships + 3 datasets setup 9/9.
- INSERT surface: engineer (parameters null) 201, admin
  (parameters positive number) 201, field 403, outsider 403,
  anon 401, forged created_by 403.
- Parameters CHECK (D-200, the 0A000 fix): `{}` 400,
  `{"maxEdgeLengthM":"5"}` 400, extra key 400, zero 400,
  negative 400, non-object 400; JSON null and positive number
  allowed (above).
- Timestamp sanity: +72h future 400, pre-2020 400 (trigger).
- CRS (D-198): recorded CRS mismatch 400, EPSG:4326 recorded
  400, EPSG:4326 dataset with EPSG:4326 surface 400.
- Pairing/version: wrong named project 400, dataset in
  another project 400, version ahead 400.
- Shape CHECKs: bogus height_kind 400, points <3 400,
  triangles empty 400.
- Audit consistency: correct surface.save 201, actor mismatch
  400, nonexistent surface 400, wrong table_name 400.
- Widened CHECKs: qa_issues `surface-coverage` 201 (bogus
  check_id 400), exports `surface-triangles` 201,
  `surface-contours` 201, reports `surface` 201.
- SELECT: admin/engineer/field rows, outsider [], anon 401.
- UPDATE/DELETE: admin 0 rows (no policy), surface survives.
- Archived freeze (D-208): archived dataset 403, archived
  project 403; unarchive restores 201.
- Live data remains documented, never deleted: matrix project
  `8d8249ae-fb81-403a-8260-695e7dea01c1`, other project
  `35fbbbb0-d703-4665-ade9-431200f05f2c`, dataset
  `1b4e8000-e78d-432c-9ab7-faa38613e369`, surface
  `e0fa1a2b-abae-4eb4-a62f-0e16257dec67`.

### App-engine sync proof (live, temporary test deleted after)

Two accounts, one local database: 3x3 grid (10 m spacing,
z = 100 + col + 0.5*row, orthometric, EPSG:32636). Engineer
saved the surface: used 9, triangles 8. Contour sanity at
0.5 m interval: segments > 0. Query at grid centre:
elevation 101.5 exactly, slope 6.379 degrees; outside-hull
query refused (no extrapolation, D-202). Admin first sync
partial with 20 named holds (engineer's points, surface and
audit rows first-push only as their creator — declared
behaviour); engineer sync completed (surfaces pushed 1,
points 9, pendingAfter 0); admin re-sync completed
pendingAfter 0. Engineer pulled into a fresh database (project
+ membership shell only): surfaces pulled 1, points 9,
summary/points/triangles identical to the saved surface
(pull status partial — audit rows are admin-only read, D-115;
no errors). Proof project
`5c7cad12-a16e-4838-8b5c-32fd836fac3f`, dataset
`5fdf4595-9937-4507-b474-ce948302f11e`, surface
`d24c8b17-42b5-4e81-86a7-88acd31a601a` remain live documented.
One earlier proof attempt stopped on a test-script assertion
(query result shape) before any sync; its two signup users
(`*-ps16r9sync-test@example.invalid`) remain, no cloud data.

## Run 10 — PS-17 Volumes live P-08 (2026-12-15)

Migration 0010 applied via dashboard (owner-approved);
`volumes` RLS true, 2 policies. Email confirmation OFF for
the test window with Ahmed's explicit approval (re-enable is
the parent's closing step). Mini matrix + app-engine sync
proof, one process each, throwaway passwords never recorded.

### Mini RLS matrix: 55/55 PASS

- Signups 4/4 (`*-ps17r10-test@example.invalid`); projects +
  memberships + 3 datasets + 3 surfaces + QA run setup 11/11.
- INSERT volume: engineer two-surface 201, admin datum-plane
  201, field 403, outsider 403, anon 401, forged created_by 403.
- Poison results CHECK (D-216/D-227, review M5): `{}` 400,
  string-typed cut 400, net != fill - cut 400, extra key 400,
  negative cut 400, fragmentCount 0 and 2,000,001 400,
  intersection > hull 400, outside != hull - intersection 400.
- Approval marks (D-219): base `{}` 400, unapproved with proof
  remnants 400, fabricated approved mark 400 (trigger verifies
  against review_records), comparison `{}` 400, string-typed
  selfApproval 400.
- Method pairing / scope (D-212/D-213/D-215): two-surface with
  datum 400, datum-plane with comparison side 400, datum null
  level 400, same surface both sides 400, bogus method 400,
  bogus purpose 400, dataset_id != base_dataset_id 400,
  unknown_height_basis mismatch 400, EPSG:4326 recorded 400.
- Trigger rules: +72h future 400, pre-2020 400, wrong named
  project 400, base version mismatch 400, CRS mismatch vs base
  surface 400, height-kind mismatch 400, comparison surface
  from another project 400.
- Audit consistency: correct volume.save 201, actor mismatch
  400, nonexistent volume 400, wrong table_name 400.
- Widened CHECKs: qa_issues `volume-consistency` 201 (bogus
  check_id 400), exports `volume-records` 201, reports
  `volume` 201.
- SELECT: admin/engineer/field rows, outsider [], anon 401.
- UPDATE/DELETE: admin 0 rows (no policy), volume survives.
- Archived freeze (D-225): archived base dataset 403, archived
  comparison dataset 403, archived project 403; unarchive
  restores 201.
- Live data remains documented, never deleted: matrix project
  `4284c6ba-f77a-4f19-98f2-05a2dcd67486`, other project
  `e45783b6-7784-468a-a524-513dc094a33a`, base dataset
  `f4f0b0e6-3589-4155-a033-1d4df1a6d0a1`, comparison dataset
  `9c3d5d50-73f1-4d1f-872a-49add408fab4`, base surface
  `240066ea-d335-4c52-8b63-c7e26465f833`, comparison surface
  `c9af94e6-b074-4c20-9c01-1a77e6b43b0f`, volume
  `57611f5c-b94f-4373-bd5f-f3a2f09167a8`.

### App-engine sync proof (live, temporary test deleted after)

Two accounts, one local database: two 3x3 grids (10 m spacing,
EPSG:32636, orthometric), base z = 100 + col, comparison
z = 102 + col. Engineer saved both surfaces and the volume:
cut 0, fill 800, net 800 m3 exactly (2 m lift over the 400 m2
hull intersection), fragmentCount 8, base approval mark
`unapproved` (D-219). Admin first sync partial with 6 named
holds (engineer's surfaces, volume and audit rows first-push
only as their creator — declared behaviour); engineer sync
completed (surfaces pushed 2, volumes pushed 1, points 18,
pendingAfter 0); admin re-sync completed pendingAfter 0.
Engineer pulled into a fresh database (project + membership
shell only): surfaces pulled 2, volumes pulled 1, points 18,
results identical to the saved volume (pull status partial —
audit rows are admin-only read, D-115; no errors). Proof
project `7279cbe4-2c69-4364-9986-40985d8e3d5b`, base dataset
`e1932363-5865-40f4-b040-232cda8eb95b`, comparison dataset
`b6d29bc1-9e8f-458d-bb0f-6518e38806a8`, base surface
`233c9f6a-57bf-4f4f-a866-3ded16b0fced`, comparison surface
`c7426223-cf27-4eca-b1a5-82b881209912`, volume
`c1f9f47d-7e0f-44d0-8d24-0b1e4a9974ec` remain live documented.
One earlier proof attempt stopped on a test-script error
(raw supabase client passed instead of the sync adapter)
before any sync; its two signup users
(`*-ps17r10sync-test@example.invalid`) remain, no cloud data.

## Run 11 — PS-18 Mobile/Offline+Tasks/Handoff live (2026-12-15)

Migration 0011 applied via dashboard in 13 chunks
(owner-approved); `tasks`/`task_events`/`field_notes`/
`field_checks` RLS true, 2 policies each. Email
confirmation OFF for the test window with Ahmed's explicit
approval (re-enable is the parent's closing step). Mini
matrix + Field-push app-engine sync proof, one process
each, throwaway passwords never recorded.

### Mini RLS matrix: 69/69 PASS

- Signups 4/4 (`*-ps18r11-test@example.invalid`); projects,
  memberships, 3 datasets, design point, adjusted-origin
  point (B1: engineer push still allowed) setup PASS.
- Task create: admin 201, engineer 201, field 403,
  cross-project linked dataset 400.
- Task events: field started/checklist/ready own 201;
  field done/returned/assigned 400 (Admin/Engineer only);
  duplicate checklist ids 400; future +1 day ready 400
  (B2 sanity bounds); backdated-before-latest ready 400;
  office returned/done 201; terminal started/assigned 400;
  event naming wrong project 400.
- Field capture points (D-230): own origin-field point on
  assigned as-built 201; design dataset 400; origin
  imported 400; unassigned task 400; forged
  source_record_id 400; outsider 403; capture AFTER office
  unassignment 400 (B3).
- Observations: field gnss own 201; design dataset 400;
  disallowed values key 400.
- Dataset version bump by Field: small bump 200
  (version 1 -> 2); +100000 bump 400 (1..500 cap);
  name-change bump 400 (version only).
- Field checks: valid 201; forged snapshot coordinates
  400 (B4 snapshot-vs-point); tolerance 1000 m 400
  (100 m cap); verdict lie 400; outsider 403.
- Field notes: own task+dataset+point 201; no-task point
  note 400; outsider 403; engineer 201; cross-project
  dataset 400.
- Audit forgery: field point.create real 201, fake 400
  (M2); field review.approve 400; task.transition fake
  400, real 201; engineer point.create fake 400.
- Anon: RPC `task_current_status` 401 code 42501 (M3);
  anon SELECT tasks 401; field SELECT rows, outsider [].
- Live data remains documented, never deleted: matrix
  project `ce2843e7-8701-4ce9-9697-d3309ca86012`, other
  project `9a34c5d3-7ed9-4769-853f-d37f2839f08e`, design
  dataset `dea346fd-4724-4155-8658-d1134a16ff86`, as-built
  dataset `3f24e6b7-84e0-4835-8114-6368ffb49785`, task
  `6b57e66c-3cc1-4e7f-9373-73eb891e46db`, unassigned task
  `38d58d93-03e4-4ca6-8090-f39a0b3d2374`, unassign task
  `79923df1-6510-48d9-b1b5-467a5ca4f2b9`, design point
  `b2e35132-e901-42d2-8a7e-29ce801402e1`, adjusted point
  `49a2221e-5c7e-4b74-bbf1-d8bf16a2fd7d`, field point
  `bd08957e-d642-4f43-9ae5-bc9f4984054c`, observation
  `20f2240b-3966-4f4e-a749-2590df338eba`, field check
  `853030ca-cecb-46f1-aceb-e18c4e201f96`, field note
  `0c526fe4-4779-46fb-8562-f3f8f04c263f`.

### Field-push sync proof (live, temporary test deleted after)

Two accounts (`*-ps18r11sync-test@example.invalid`), app
modules end to end: office created project + design +
as-built datasets + design point + task assigned to Field;
admin sync completed (projects 1, datasets 2, memberships
2, points 1, tasks 1, audit 7, pendingAfter 0). Field then
worked locally (offline): started event, captured point
A1, field note, light check capturing A2 (verdict
`within`). Field sync (restricted own-work mode, D-230)
completed with no holds/errors: datasets 1 (version bump),
points 2, taskEvents 1, fieldNotes 1, fieldChecks 1,
audit 5, pendingAfter 0. Office pulled into a fresh
database (project + membership shell only): datasets 2,
points 3 (2 origin field), tasks 1, taskEvents 1,
fieldNotes 1, fieldChecks 1 (verdict `within`), audit 12,
no errors; pull status partial with pendingAfter 3
(first-sync intents on the fresh shell; counts verified
directly in the fresh database). Proof project
`86de194f-b480-43db-8a36-81d6870ad3fb`, design dataset
`3e88cf0d-4cdd-465b-bc2e-9c7bac36b978`, as-built dataset
`431f22ef-cd50-4d4a-8b20-c0b3f18c31df`, task
`15b717c9-5296-42a3-a221-9fe8d8f46b17`, field point
`85bae899-55be-43fe-95d6-2bc7f5f5359a`, check point
`8849918b-2dac-42e1-8637-8ed72c183646`, note
`cc8d6af2-cabe-4ce8-b03d-cb3f6dfcfadb`, check
`6f9850ab-6698-4a32-a91b-8ab5f4146bf2` remain live
documented.

## Run 12 — PS-20 Drone/LiDAR/Point Cloud live (2026-12-15)

Migration 0012 applied via dashboard in 10 chunks
(owner-approved); `point_clouds`/`cloud_products` live
(anon SELECT 401 code 42501 on both). Email confirmation
OFF for the test window with Ahmed's explicit approval
(re-enable is the parent's closing step). Mini matrix +
app-engine sync proof, throwaway passwords generated
per process, never recorded or printed.

### Mini RLS matrix: 44/44 PASS

- Signups/sign-ins 4/4 (`*-ps20r12-test@example.invalid`);
  project, engineer+field memberships, point-cloud
  (EPSG:32636), field-type, geographic point-cloud
  (EPSG:4326) datasets, other project + dataset setup PASS.
- Cloud insert: engineer 201, admin 201; field 403,
  outsider 403 (RLS).
- Wrong dataset type 400 (D-270); CRS mismatch 400
  (D-281); classCounts sum lie 400; unclassified lie 400
  (D-277); geographic grid decimation 400
  (`cloud-geographic-crs`), geographic none-decimation
  cloud 201; cross-project cloud 400.
- Products: DTM valid 201; field 403; outsider 403;
  unclassified_warning lie 400 (derived, D-277);
  original_hash mismatch 400 (FR-06); geographic product
  400 (`cloud-geographic-crs`); cross-section valid 201;
  cross-project product 400.
- Audit: cloud.import fake 400 / real 201; cloud.derive
  fake 400 / real 201 (D-280 binding).
- Anon: SELECT point_clouds 401 (42501), SELECT
  cloud_products 401 (42501), RPC `is_dataset_member`
  401 (42501). Field SELECT cloud row 200; outsider
  SELECT [].
- Live data remains documented, never deleted: matrix
  project `624f3d24-ee69-4db0-a5c1-613daafb3aae`, other
  project `6af02860-d94c-4b1d-936a-026c841c85d4`, cloud
  dataset `ceb323a4-d83f-4aa2-8886-64f19ee06d48`, field
  dataset `e476aae1-7ed9-479f-b6d4-b19a5c11fb3d`, geo
  dataset `99fab4ef-0be2-4775-81b9-33d3f6f4eed4`, other
  dataset `455c365f-0f2d-4918-9113-9c1937b1c51a`, cloud
  `c8f8133d-2d3a-4aa9-a27c-6212c437e10b`, admin cloud
  `9b97da1c-6616-49a3-891b-720a00e7bee4`, geo cloud
  `11bcb5c6-a157-42af-b471-da9ee955ba1a`, DTM product
  `34a100c7-7033-4b6c-be47-f30e012662ba`, section product
  `8ad2fa7f-0889-4036-9e77-573df0c8d37a`.

### Sync proof (live, temporary test deleted after)

One account (`admin-ps20r12sync-test@example.invalid`),
app modules end to end: local project + point-cloud
dataset (EPSG:32636), small 3x3 XYZ cloud parsed and
imported locally (9 points, class 2), DTM derived
(cells 100..104) and saved. Sync push completed, no
holds/errors: projects 1, datasets 1, memberships 1,
pointClouds 1, cloudProducts 1, audit 5, pendingAfter 0.
Fresh database (project + membership shell only) pull:
datasets 1, pointClouds 1, cloudProducts 1, audit 5;
verified directly: cloud metadata present with
`pointsLocalOnly: true` and the original SHA-256, DTM
product cells identical, local cloud points 0 (points
stay local-only, D-273a/D-279 declared). Pull status
partial, pendingAfter 3, with one named audit-row error
(P0001) on the fresh shell — counts verified directly in
the fresh database. Proof project
`9cd2a0a5-28ae-4f2e-8363-eec49635df7e`, dataset
`24dd9a86-89b4-401b-9e17-a8df6e5751f3`, cloud
`c0229912-bdc6-4561-b9ba-6a0df1cb72d6`, product
`695233fe-4d9e-49af-aa90-d15bffcdeb7a` remain live
documented.
