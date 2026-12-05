# Cloud RLS test plan — migration 0001 (draft)

**Status: draft.** Run only AFTER `supabase/migrations/0001_cloud_tables_rls.sql`,
`supabase/migrations/0002_cloud_grants.sql` AND
`supabase/migrations/0003_create_project_rpc.sql` are applied to the Supabase
project. (0001 created the tables but granted no privileges, so without
0002 every API call fails with 42501 "permission denied" — the tables are
unreachable even though the policies exist. Without 0003, no project can
gain its first member — the bootstrap deadlock F-R1.) Nothing here needs the service_role key —
every check runs as an ordinary Auth user through the REST API, plus the
dashboard for read-back. If a check fails, stop and report it; do not "fix"
it by weakening a policy in the dashboard.

## 0. Apply the migration (once)

1. Open the Supabase dashboard → SQL editor, paste the whole
   `0001_cloud_tables_rls.sql` file, run it. (Or `supabase db push` if the
   CLI project is linked — same file, same result.)
2. Confirm the tables exist: the probe script
   `~/workspace/survem-tools/probe-cloud-tables.py` used to return 404
   PGRST205 for all six tables (none existed, confirmed 2026-12-04).
   After applying, each table must answer instead of 404ing.
3. Confirm RLS is on and the policies exist (SQL editor, as postgres):
   ```sql
   SELECT tablename, rowsecurity FROM pg_tables
   WHERE schemaname = 'public'
     AND tablename IN ('projects','datasets','memberships','points','observations','audit_log');
   -- expect rowsecurity = true on all six
   SELECT tablename, policyname FROM pg_policies
   WHERE schemaname = 'public' ORDER BY tablename, policyname;
   -- expect 3 projects, 3 datasets, 4 memberships, 3 points,
   -- 3 observations, 2 audit_log policies (18 total)
   ```

## 1. Create the four test users (no service_role)

Sign up through the app's own AuthForm (sign-up, then sign in) — four
separate accounts, four separate browsers/profiles so the sessions do not
clobber each other:

| User | Role in project P1 | How they get it |
|---|---|---|
| `admin-rls-test@survem.invalid` | admin | Creates project P1 (the app writes the admin membership row in the same transaction) |
| `engineer-rls-test@survem.invalid` | engineer | Admin adds them via memberships (admin-only insert) |
| `field-rls-test@survem.invalid` | field | Admin adds them via memberships |
| `outsider-rls-test@survem.invalid` | — (non-member) | Never added to P1 |

Use obviously fake addresses — these are throwaway test accounts. Record the
four user ids (from the sign-in response or the dashboard Auth → Users list).

**Address rules (proven 2026-12-04):** GoTrue rejects `.test.local` and
`example.com` with 400 `email_address_invalid` — do not use them. The
`.invalid` domain passes validation. **Email confirmation must be OFF**
in Auth settings, or sign-up never returns a session for these addresses.
If a run stops partway, use a fresh address suffix for the next attempt
(e.g. `admin-rls2-test@survem.invalid`): a throwaway password generated
per process is lost when the process exits, and a user created by one
process cannot be signed into by the next.

## 2. How to call the API as a user

Get a JWT by signing in: `POST https://<project-ref>.supabase.co/auth/v1/token?grant_type=password`
with the anon key in the `apikey` header and `{ "email", "password" }` in the
body. The response `access_token` is that user's JWT. Then:

```bash
API="https://<project-ref>.supabase.co/rest/v1"
# NOTE: send ONLY the apikey header for unauthenticated (anon) calls.
# For an authenticated user, send apikey + Authorization: Bearer <user-jwt>.
curl -s "$API/projects?select=id,name" \
  -H "apikey: $ANON_KEY" -H "Authorization: Bearer $USER_JWT"
```

PostgREST: **a denied read returns HTTP 200 with an empty array `[]`** — that
is the AC-07 behaviour, not an error. A denied write returns an error
(HTTP 403, Postgres 42501) — record the actual code the first time and keep
it consistent afterwards. A trigger rejection returns an error naming the
rule (e.g. `... is archived — unarchive it before editing (F-08)`).

**Project creation goes through the RPC (migration 0003), never through
a direct `POST /projects`.** Plain REST inserts cannot bootstrap a
project (F-R1: the creator has no membership row, so the admin-only
memberships INSERT denies them) and cannot return the row (F-R3:
`Prefer: return=representation` makes Postgres apply the SELECT policy
to `RETURNING`, so even an allowed insert fails with 403 — and
supabase-js sends that header by default). The RPC
`POST /rest/v1/rpc/create_project` with `{p_name, p_description?,
p_id}` inserts the project + admin membership in one transaction and
returns the project row from inside the SECURITY DEFINER function.
Always pass a client-generated uuid as `p_id` — the caller must know
the id up front. Direct `POST /projects` still exists as a policy
(matrix rows 3–4 test it), but it is NOT the creation route.

## 3. Setup (as admin)

1. Admin creates project P1 via the RPC (`POST /rest/v1/rpc/create_project`
   with `{p_name: "RLS Test Project P1", p_id: <client-generated uuid>}`).
   Expect 200 with the project row. Then `GET /projects` as admin shows P1
   (the RPC created the admin membership row, so the read now works).
2. Admin adds engineer + field to P1 (`POST /memberships`).
   Expect 201 for both. Duplicate add (same user twice) must fail
   (unique `project_id, user_id`).
3. Admin creates dataset D1 in P1 with CRS EPSG:22992
   (`POST /datasets`, `owner_id` = admin's uid). Expect 201.
4. Admin creates point PT-1 in D1 (`code` "P-001", `crs` "EPSG:22992")
   and observation OB-1 in D1 (`target_code` "P-001"). Expect 201.

## 4. The matrix — every operation × every role

Run each row as the named user and record allowed / denied. "Read denied"
means `[]`, not an error.

| # | Operation | Admin | Engineer | Field | Outsider | Anon (no JWT) |
|---|---|---|---|---|---|---|
| 1 | `GET /projects` (list) | sees P1 | sees P1 | sees P1 | `[]` | `[]` |
| 2 | `GET /projects?id=eq.<P1>` | row | row | row | `[]` | `[]` |
| 3 | `POST /projects` (created_by = self) | 201 | denied (bootstrap rule O-1: engineer-only member may not create) | denied (bootstrap rule O-1) | 201 (no memberships anywhere yet) | denied |
| 4 | `POST /projects` (created_by = someone else) | denied | denied | denied | denied | denied |
| 5 | `PATCH /projects?id=eq.<P1>` (rename) | 200 | denied | denied | denied | denied |
| 6 | `DELETE /projects?id=eq.<P1>` | denied (no policy) | denied | denied | denied | denied |
| 7 | `GET /datasets?project_id=eq.<P1>` | rows | rows | rows | `[]` | `[]` |
| 8 | `POST /datasets` in P1 | 201 | 201 | denied | denied | denied |
| 9 | `PATCH /datasets?id=eq.<D1>` (rename) | 200 | 200 | denied | denied | denied |
| 10 | `DELETE /datasets?id=eq.<D1>` | denied (no policy) | denied | denied | denied | denied |
| 11 | `GET /points?dataset_id=eq.<D1>` | rows | rows | rows | `[]` | `[]` |
| 12 | `POST /points` in D1 | 201 | 201 | denied | denied | denied |
| 13 | `PATCH /points?id=eq.<PT-1>` (edit easting) | 200 | 200 | denied | denied | denied |
| 14 | `DELETE /points?id=eq.<PT-1>` | denied (no policy) | denied | denied | denied | denied |
| 15 | `GET /observations?dataset_id=eq.<D1>` | rows | rows | rows | `[]` | `[]` |
| 16 | `POST /observations` in D1 | 201 | 201 | denied | denied | denied |
| 17 | `PATCH /observations?id=eq.<OB-1>` (archive: status only) | 200 | 200 | denied | denied | denied |
| 18 | `PATCH /observations?id=eq.<OB-1>` (edit `values`) | denied (trigger D-05) | denied (trigger D-05) | denied | denied | denied |
| 19 | `GET /memberships?project_id=eq.<P1>` | rows | rows | rows | `[]` | `[]` |
| 20 | `POST /memberships` (add a user) | 201 | denied | denied | denied | denied |
| 21 | `PATCH /memberships` (change a role) | 200 | denied | denied | denied | denied |
| 22 | `DELETE /memberships` (remove a member) | 200 | denied | denied | denied | denied |

Checks 3, 18 and 22 are the ones most likely to surprise: read the notes
under §5 before calling them a failure.

## 5. Freeze, trigger, and uniqueness checks (as admin unless stated)

Run in order — each one expects a specific error, not a silent success:

1. **Archived project freeze (F-03).** Archive P1 (`PATCH /projects`,
   `status: "archived"`). Then, as admin: create a dataset in P1 → denied;
   rename D1 → denied; create a point in D1 → denied; archive PT-1 →
   denied. Reads still work (`GET /points` returns rows). Unarchive P1
   (`status: "active"`) → 200. **Editing an archived project itself**
   (rename while archived) → denied with the FR-03 message; only the
   unarchive edit is allowed.
2. **Archived dataset freeze (F-08).** Archive D1. Create a point in D1 →
   denied; edit PT-1 → denied. Unarchive D1 (`status: "active"`) → 200.
   **Editing an archived dataset** (rename while archived) → denied;
   only unarchive (status to `active`/`draft`) is allowed.
3. **Archived point (F-08).** Archive PT-1. Edit its easting → denied
   with the F-08 message. Unarchive PT-1 → 200.
4. **CRS freeze (D-06).** D1 has points: `PATCH /datasets` changing `crs`
   to EPSG:4326 → denied with the D-06 message. (Declaring a CRS on an
   EMPTY dataset still works — create D2 without CRS, then set it → 200.)
5. **Point CRS (FR-09).** Create a point in D1 with `crs` "EPSG:4326" →
   denied. Create a point in D2 (no CRS declared) → denied.
6. **Observation immutability (D-05).** `PATCH /observations` changing
   `notes`, `values`, `measured_at`, or `target_code` → denied with the
   D-05 message, even as admin. Changing only `status` → 200.
7. **Dataset name uniqueness (D-04).** Create a dataset in P1 named
   "d1" (lowercase, D1 is "D1"... use the actual D1 name in another
   case) → denied (unique-index violation). Same name in a DIFFERENT
   project → 201.
8. **Point code uniqueness (D-07).** Create a point in D1 with code
   "p-001" (lowercase, PT-1 is "P-001") → denied. Same code in a
   different dataset → 201.
9. **Last-admin protection.** As admin, demote yourself to engineer →
   denied with the last-admin message. Remove yourself from P1 → denied.
   Add a second admin first, then demote/remove the first → 200.
   **Needs a live test** — this trigger was reasoned through, not
   executed; run the DELETE path explicitly, not just the demote path.
   (Concurrent removal of the last two admins is a known race — see
   the migration comments; do not treat a single-user test as proof
   against it.)
10. **Immutable links.** `PATCH /datasets` changing `project_id` →
    denied. `PATCH /points` changing `dataset_id` or `crs` → denied.
    `PATCH /memberships` changing `project_id`/`user_id` → denied.
11. **updated_at.** After any allowed `PATCH`, read the row back:
    `updated_at` must have moved; `created_at` must not have.

## 6. Audit log checks

The app does not write audit rows yet — until it does, this section
expects an EMPTY table, and that is not a failure. To test the
policies now, insert rows directly in the SQL editor (as postgres,
bypassing RLS) with `actor` = the admin's uid, then:

1. `GET /audit_log` as admin → rows visible.
2. `GET /audit_log` as engineer, field, and any non-member → `[]`.
   (Note 2026-12-04: the plan first said "outsider" here, but run 3
   §5.9 made the outsider P1's admin — an admin MUST see the rows.
   Run 3b tested the non-member slot with the original admin, who
   holds no P1 membership after §5.9. On a fresh re-run, name the
   non-member, not the outsider.)
3. `POST /audit_log` as engineer with `actor` = engineer's own uid →
   201 (any authenticated user may write their own rows).
4. `POST /audit_log` as engineer with `actor` = admin's uid → denied
   (actor must equal `auth.uid()` — no forging another user's rows).
5. `PATCH /audit_log` and `DELETE /audit_log` as admin → denied
   (append-only: no update/delete policy at all).
6. Insert a row with `project_id` NULL (SQL editor), then
   `GET /audit_log` as admin → the NULL-project row is NOT in the
   result (fail closed by design).

When the app starts writing audit rows, repeat §6 against real rows and
check: one row per mutation, `actor` = the acting user's uid every time.

## 7. What "done" looks like

- §0: RLS on, 18 policies, 6 tables answer.
- §4: every row matches the expected column. Any mismatch is a
  finding, not a rounding error — file it with the request, the user,
  and the exact response.
- §5: all 11 trigger/freeze/uniqueness checks produce the expected
  error (or success) — including the last-admin DELETE path.
- §6: audit select is admin-only, insert is self-actor-only,
  update/delete impossible.
- Only then is the RLS review — the deferred half of the PS-01
  Security Gate — ready to be marked reviewed. Until then the gate
  stays conditional, exactly as recorded when PS-01 and PS-02 closed.
