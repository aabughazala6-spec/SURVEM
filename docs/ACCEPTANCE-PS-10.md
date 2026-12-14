# Acceptance evidence — SURVEM-PS-10 (P-05 + P-06 + P-07, local)

Date: **2026-12-14**. Scope of this document: the local
implementation (sync engine, adoption, store/UI, permission
enforcement) proved against an injected mock cloud, plus the
literal local benchmark. **Migration 0004 is NOT applied live
and no live Supabase call was made in this step** (D-113 owner
step). Every acceptance criterion that needs the live cloud is
marked **pending P-08** below — nothing live is claimed from a
mock.

**Status: NOT closed.** P-08 (owner-present: apply 0004,
extended live RLS test, two-account round-trip/conflict/
adoption, live audit) and P-09 (independent review + Red Team
+ §9 gates) remain. The Security Gate stays conditional
exactly as §5.7 defines: it closes only when (1) 0004 is
applied live, (2) the extended RLS matrix passes live, (3)
two-account sync is proved against the real project, and (4)
audit rows written by the app appear cloud-side with the
correct actor and admin-only read. Egypt 1907 ground truth
(PS-09, D-99), F-07 and the §5.9 last-admin race are untouched
and remain open by name.

## What was built (P-05…P-07)

- **P-05 engine** (`lib/sync-client.ts`, `lib/sync-fetch.ts`,
  `lib/sync-pull.ts`, `lib/sync-push.ts`,
  `lib/sync-push-batch.ts`, `lib/sync-local.ts`,
  `lib/sync-engine.ts`, `lib/sync-engine-core.ts`,
  `lib/sync-resolve.ts`, `lib/sync-report.ts`): injected
  Supabase-like client (mockable; live adapter anon-key only),
  preview plan, pull-then-push, 500-record batches, progress +
  cancellation between batches, outbox cleared only after
  cloud confirmation, idempotent resume (identical cloud rows
  confirmed without rewrite), conflict named refusal before
  any write for that dataset while the rest proceeds (FR-05),
  pull-over-local with saved conflict copy, admin force-push
  with audit + version advance, membership-delete no-op when
  never synced, project creation RPC-only.
- **P-06 adoption + UI** (`lib/sync-adoption.ts`,
  `lib/sync-store.ts`, `lib/sync-state.ts`,
  `components/SyncPanel.tsx`, `components/AuditPanel.tsx`,
  `components/AdoptionPanel.tsx`, mounted on Projects and
  Project Overview): per-project consent, `adopt_project` RPC
  client call, identity rewrite (createdBy/ownerId/resolvedBy/
  membership) + `project.adopt` audit, declared adoption scan,
  local-only pre-adoption audit (D-114), keep-local decision
  recorded, cloud-project discovery + first pull, store slice
  with m6 context guards, plan preview / pending counts /
  conflict state + resolution actions / last sync / named
  errors, Field pull-only UI, signed-out/unconfigured declared
  unavailable (D-118), audit list admin-only.
- **P-07 permissions** (`lib/sync-engine-core.ts` gate,
  `lib/sync-queries.ts`): §6.5 enforced in the data layer —
  pullProject all members, syncProject admin/engineer,
  forceSyncProject admin, viewAuditLog admin — non-member
  not-found discipline, safe named cloud errors (entity +
  record + classification + code, no raw Postgres text),
  archived-cloud refusal handling (FR-11).

## Judgment calls (declared)

1. **Archived ordering (FR-11).** Records created pre-archive
   and pushed post-archive do not silently fail: a locally
   archived project/dataset with pending children is created/
   pushed active, children push, and the archived state lands
   **last**. The mirror case (archived in the cloud, still
   archived locally, child writes pending) is a **named hold**,
   not a silent unarchive. Locally unarchived vs cloud-archived
   unarchives first, then children. Exports and audit rows are
   freeze-exempt (D-71 / append-only) and still push.
2. **Audit push scope.** Only the signed-in user's own audit
   rows push (cloud `actor = auth.uid()`); another actor's rows
   are **held and declared** in the report, never sent to fail
   and never dropped. The same rule applies to first-push of
   creator-gated records (`created_by = auth.uid()` insert
   policies): only the creator first-pushes; existing cloud
   records update normally. Insert-vs-update is decided from
   the pre-push snapshot for exactly this reason.
3. **Adoption order deviation.** §5.3 lists push before
   identity rewrite; the cloud insert policies make a
   pre-rewrite push impossible (`created_by = 'local-user'`
   is not even a uuid). Implemented order: RPC confirmation →
   identity rewrite → push. The invariant (no local rewrite
   before confirmed cloud creation) is preserved.
4. **Pull-over-local permission.** Force-push is admin-only
   per spec; pull-over-local resolution requires
   syncProject (admin/engineer), since it supersedes local
   pending work. Field keeps normal pull-only.
5. **Force-push version advance.** Local dataset version
   advances past the cloud version before overwriting, so no
   device ever sees the cloud go backwards.
6. **Partial-push state (superseded by review B1).** The
   original rule advanced `lastSyncedVersion` on partial push;
   the independent review proved that false. Now last-synced
   version/fingerprint advance only for fully confirmed
   datasets; a partial push stores a `partialPush` marker
   (cloud version + content fingerprint our confirmed records
   produced) and resume judges from that. See spec §10.4.
7. **Membership identity.** Membership is (project, user);
   the RPC-generated cloud membership id is adopted locally
   instead of colliding with the unique constraint.
8. **Pull never blind-deletes.** Local records absent
   cloud-side are kept and declared; only memberships absent
   cloud-side (no pending intent) are removed (D-120).

## AC-01…AC-10 mapping (honest)

| AC | Criterion | Local evidence | Status |
|---|---|---|---|
| AC-01 | Full round-trip, all entities incl. `adjusted` | `sync-review-majors.test.ts` M8: push→fresh-device pull with import/traverse/QA run/QA issue/export field-identical (`toEqual`), plus `sync-engine.test.ts` adjusted point/observation/audit/membership-id adoption — **mock cloud only** | **Local pass (mock); live pending P-08** (run-record tables need 0004 live) |
| AC-02 | Idempotency + resume, empty-outbox zero op | `sync-engine.test.ts` partial failure → resume no duplicates, re-sync zero, cancellation | Pass (mock) |
| AC-03 | Isolation; non-member empty/not-found | `sync-permissions-adoption.test.ts` outsider not-found; planner isolation from P-02 | **Local pass; live RLS pending P-08** |
| AC-04 | Conflict refusal + both resolutions | `sync-engine.test.ts` conflict refusal before write, conflict copy, force-push + audit, engineer denied force | Pass (mock) |
| AC-05 | Adoption consent/RPC/identity/keep-local | `sync-permissions-adoption.test.ts` consent gate, rewrite, declined declared, collision refusal | **Local pass; live RPC pending P-08** (0004 not applied) |
| AC-06 | Audit O-4 same-transaction, actor, admin read, append-only | P-03 hook tests; engine audit push actor-checked + held others; admin-only list test; panel append-only | **Local pass; live audit pending P-08** |
| AC-07 | Permissions: Field pull-only, force admin, revocation, archived cloud | Matrix + gate tests; archived-cloud named hold test; RLS refusal naming in push | **Local pass; live revocation/RLS pending P-08** |
| AC-08 | Degraded §5.8 behaviours | Signed-out/unconfigured declared (panel + e2e), batch failure stops named, corrupt record held named, cancellation; no non-Supabase network (adapter only) | Pass (local); live network observation pending P-08 |
| AC-09 | Local prepare 50k < 2,000 ms median, 1k/5k/10k/50k | `docs/PS-10-SYNC-BENCHMARK.md`: 42.4 / 209.4 / 317.0 / **1,875.6 ms** median (honest full prepare incl. Dexie load + scan + content fingerprints; ~6% margin, individual runs cross) | Pass, thin margin declared |
| AC-10 | tsc zero, build ok, tests 100% | See verification below | Pass with declared flake note |

Failure cases from §8: conflicted dataset with rest of
project proceeding ✓; adoption same-id collision ✓;
last-admin removed from both sides — **live only, pending
P-08** (§5.9 race not claimed fixed); `adjusted` point before
0004 — named CHECK refusal path in `describeCloudError`
(23514/42P01 migration hint), live proof pending P-08;
pre-adoption audit push attempt — held declared ✓; project
switch mid-sync — m6 context guards in the store slice ✓
(display half; data layer already isolates); cancellation
between batches ✓; pull over pending local without a shown
plan — preview is a separate explicit step and conflict
refusal prevents silent overwrite ✓.

## Independent-review fixes (2026-12-14, local)

All 5 BLOCKER + 8 MAJOR + minors from the independent review
were fixed locally with proof tests
(`lib/__tests__/sync-review-blockers.test.ts` 10 tests,
`lib/__tests__/sync-review-majors.test.ts` 11 tests) against a
mock cloud that now simulates live behaviours the old mock hid
(PostgREST `+00:00` timestamps, no-UPDATE-policy tables,
archived freezes, creator insert policies on upsert,
conditional updates, adopt name/status mismatch). Spec §10.4
declares every behaviour decision. **Proof strength, stated
plainly: mock/local only.** Migration 0004 (incl. the M5 audit
trust tightening) has not been applied or executed against a
live Postgres in this step; SQL correctness beyond review is
P-08 evidence, not claimed here.

## Verification (actually run, sequentially)

- Baseline before P-05: **1,247 tests** (1 known
  map-panel-p07 timeout flake in the full run, green alone).
- New tests: 11 engine + 7 permissions/adoption + 3 component
  = **21**; total **1,268**.
- Full suite after implementation: first run 1,264 passed /
  4 failed — 3 were a real AdoptionPanel selector loop (fixed:
  stable selector), 1 the known map-panel flake. Final full
  re-run: **1,267 passed / 1 failed (1,268)**, the one failure
  being the same known map-panel-p07 timeout flake present in
  the 1,247 baseline; that file is green alone (5/5), as is
  projects-page (3/3) after the selector fix.
- `npx tsc --noEmit`: zero errors. `npm run build`: success.
- Playwright: `e2e/sync-smoke.spec.ts` green (declared
  unavailable + pending counters + audit panel in a real
  browser; mocked-client round-trip is the component test —
  a live-browser mock injection was not feasible without a
  test-only backdoor in production code, so this split is
  declared instead).
- Benchmark: `npm run bench:sync` PASS, numbers above.
- Review-fix verification (2026-12-14, sequential): sync subset
  82/82; full suite first run 1,287 passed / 2 timeout flakes
  (1,289; points-ui green alone 11/11), second full run
  **1,289/1,289 passed** (148 files; baseline 1,268 + 21 new
  review tests); `npx tsc --noEmit` zero; `npm run build`
  success; Playwright `e2e/sync-smoke.spec.ts` 1 passed;
  `npm run bench:sync` PASS at the numbers above.

## What remains for live P-08 (owner-present)

1. Apply migration 0004 in the Supabase dashboard SQL editor
   (D-113); verify `points_origin_check` accepts `adjusted`,
   five new tables + RLS + `adopt_project` exist.
2. Extended live RLS matrix for the new tables (run-3 pattern)
   recorded in `docs/CLOUD-RLS-TEST-RESULTS.md`, including
   email-confirmation toggling as an owner step.
3. Two-account live sync: push from one browser profile, pull
   in another; conflict refusal + both resolutions; adoption
   of a real local-user project; membership revocation
   mid-push; archived-cloud refusal.
4. Live audit: app-written rows visible cloud-side with
   `actor = auth.uid()`, admin-only read, pre-adoption rows
   absent.
5. Only then §5.7 gate closure assessment + P-09 review.
