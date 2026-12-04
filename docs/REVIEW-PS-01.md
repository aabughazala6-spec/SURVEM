# Independent review — SURVEM-PS-01 (P-08)

- **Reviewer:** independent reviewer (did not implement P-02–P-07)
- **Date:** 2026-12-04
- **Scope:** spec `SURVEM-PS-01` (§4, §5, §6, §8, §9) against `~/workspace/survem-app/`
  (scaffold + P-02–P-07, 11 commits), plus `docs/ACCEPTANCE-PS-01.md` treated
  as claims to verify, not facts.
- **Method:** read the implementation (not just test names); wrote and ran 11
  adversarial Red Team probes (temporary file, deleted afterwards); re-ran
  every verification command myself; grepped the tree for secrets and for
  `any`; checked installed versions against the Baseline pins.
- **Nothing was fixed by this review and nothing was pushed.** Fixes are a
  separate step after the owner reviews this report. No §9 gate was checked
  in the spec file — all five are still unchecked there.

## Verdict up front

**PS-01 is not ready to close.** One deterministic invariant break must be
fixed first (F-01: concurrent duplicate dataset names defeat D-04), and
three rules the spec leaves undefined need an owner decision (F-02, F-03,
F-04). Everything else I attacked held. The fixes are small; the
re-verification is cheap.

## 1. Verification numbers (re-run by me, 2026-12-04)

| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean — zero errors |
| `npm run build` | succeeds — 5 routes (`/`, `/projects`, `/projects/[projectId]`, `/projects/[projectId]/datasets`, `/projects/[projectId]/datasets/[datasetId]`) |
| `npm test` | **17 files, 127/127 pass** |
| `npm run test:e2e` | **1 passed** (17.0 s, real headless Chromium; the P-07 cold-start flake did not recur on this run) |
| `npm run bench` (fresh run) | 5k: listDatasets 4.1 ms, selectProject 3.8 ms, selectDataset 0.2 ms; 10k: 8.4 / 8.0 / 0.2 ms; 50k: listDatasets **45.8 ms**, selectProject **48.6 ms**, selectDataset **0.4 ms**, listProjects 0.5 ms. (The 1k row scrolled out of the captured tail; I do not quote it.) |
| Installed versions | Next 14.2.35, React 18.2.0, TS 5.9.3, Tailwind 3.4.19, Zustand 5.1.0, Dexie 4.4.7, Vitest 2.1.9, supabase-js 2.120.0, fake-indexeddb 6.2.8, @playwright/test 1.65.2, vite-node 6.0.0 — all exactly as the README claims and the Baseline pins |
| File size rule | largest file `lib/datasets.ts` is 476 lines — no file over 500 |
| `any` in models | none — the only grep hits for `any` in `lib/` are English words inside comments |

The benchmark numbers match `docs/ACCEPTANCE-PS-01.md` within run-to-run
variance (doc: 50k listDatasets 45.2 ms / selectProject 50.6 ms; mine:
45.8 / 48.6). My run also reproduces the P-07 profiling evidence: the
old compound-index `anyOf` query still takes ~12.2–12.4 s at 50k under
fake-indexeddb, confirming the diagnosis behind the `listDatasets` fix.

## 2. Spec compliance (FR-01–FR-10, AC-01–AC-10)

Read the code and the asserting tests, not just the test names.

| Req | Verdict | Evidence / note |
|---|---|---|
| FR-01 | PASS | `createProject` requires a non-empty name, records `createdBy` + timestamps; creator becomes admin in the same transaction (`lib/projects.ts`). |
| FR-02 | PASS | `listProjects` returns only the acting user's projects (`lib/projects.ts`); membership filtering proved by `permissions-matrix.test.ts`. |
| FR-03 | PASS, with F-03 open | Archived project blocks its own edits except unarchive (`lib/projects.ts:211`); unarchive+rename in one edit is allowed and documented. Dataset writes inside an archived project are **not** blocked — see F-03. |
| FR-04 | PASS | Unlimited datasets per project; no cap in code or schema. |
| FR-05 | PASS | Dataset carries id, projectId, name, closed-enum type, status, version, ownerId, source, lineage fields (`lib/types.ts`). |
| FR-06 | PASS | Switcher on every workspace screen, shows name/type/status/version, archived options disabled (`components/DatasetSwitcher.tsx`, tests). |
| FR-07 | PASS | Explicit `activeProjectId`/`activeDatasetId`, derived active records, switch replaces context wholesale (`lib/store.ts`); cross-project switch rejected. |
| FR-08 | PASS | Archive only, no hard delete anywhere (`lib/datasets.ts`, `lib/memberships.ts` — member removal deletes only the membership record). |
| FR-09 | PASS (extent noted) | `validateDatasetScopedRecord` + `resolveDatasetScope` reject records without `datasetId` or pointing at a missing/unseen dataset. Honest extent: no engineering record type exists yet (Points land in a later spec), so the gate is proved by validator tests, not by a real write path. |
| FR-10 | PASS | Missing/non-member project or dataset returns a clear error, never a misleading empty list; empty states invite creation. |
| AC-01 | PASS | Journey proved end-to-end (store integration + real-browser E2E smoke). |
| AC-02 | PASS | Independence proved; creation order deterministic via monotonic `lib/time.ts`. |
| AC-03 | PASS | Wrong-scope read/write fails like a missing record; B is byte-identical after an edit to A (`db.test.ts`). |
| AC-04 | PASS with a gap | Switch + reload-restore proved through the store; tampered persisted state (dataset id of another project) is deselected with a clear error — I probed this myself and it held. Gap: the reload part is proved in jsdom only; the browser E2E does not reload the page (F-12). |
| AC-05 | PASS (extent as FR-09) | Scope gate tests cover missing/empty/foreign `datasetId`. |
| AC-06 | PASS | Archive keeps data readable, never bumps version, hides from active list, spares siblings; refresh deselects. |
| AC-07 | PASS | Error equivalence is asserted with regexes plus leak checks (`permissions-ac07.test.ts`); I verified the messages are identical templates. One wording nit: see F-06. |
| AC-08 | PASS, with F-04 open | Version bumps only on documented material change; undocumented material change rejected; lineage fields preserved untouched. The `changeNote` itself is not retained — see F-04. |
| AC-09 | CONDITIONAL | Lists/switching are responsive at all four sizes (my fresh numbers above). **Literal criterion not met:** the spec says "1k/5k/10k/50k نقطة" (points); the benchmark seeds dataset records because the Point model does not exist yet. The acceptance doc states this honestly. The intent is verified for PS-01 surfaces; the literal point-volume test is deferred to the Points spec. |
| AC-10 | PASS | tsc clean, build succeeds, 127/127 tests, E2E 1/1 — all re-run by me (see §1). |
| §8 failure cases | PASS (all four) | Duplicate name rejected; mid-session archive fails the switch and keeps context; cross-project link rejected like a missing record; storage failure returns a `Result` error with no partial write and the form recovers (proved in `acceptance.test.ts` + `save-failure.test.tsx`). |

## 3. Red Team findings

Probes were written as a temporary Vitest file, run, and deleted. Every
probe below was executed; "held" means the attack failed as it should.

### F-01 — BLOCKER: concurrent duplicate dataset names defeat D-04

- **Where:** `lib/datasets.ts:174-179` (`createDatasetImpl`) and `:330-335`
  (`updateDatasetImpl` rename path).
- **What:** name uniqueness is check-then-write, not atomic. Two
  `createDataset` calls fired concurrently with names differing only by
  case (`"Race"` / `"race"`) **both succeed**; the project ends up with
  2 rows of the same name. Reproduced **6/6 runs** (deterministic under
  fake-indexeddb). Reproduction:
  ```ts
  const [r1, r2] = await Promise.all([
    createDataset({ projectId, name: "Race", type: "field", ... }, db),
    createDataset({ projectId, name: "race", type: "design", ... }, db),
  ]);
  // r1.ok === true, r2.ok === true, listDatasets returns 2 rows
  ```
  The UI's double-submit guard (button disabled while saving) does not
  cover this: two tabs on the same project, or any programmatic caller,
  hit it. The same root cause applies to concurrent renames in
  `updateDataset`.
- **Fix:** wrap the sibling-name check **and** the `add`/`put` in a single
  Dexie readwrite transaction on the `datasets` table — IndexedDB
  serializes overlapping readwrite transactions, so the check+write
  becomes atomic. Add the concurrent-create test to the suite.
- **Why blocker:** D-04 is unconditional ("name unique within its
  project"); the break is deterministic, trivially reproducible, and the
  fix is ~10 lines. (Note: P-03 recorded check-then-write non-atomicity
  as "accepted for single-user local replica" — that acceptance was never
  an owner decision, and this probe shows the exact invariant it breaks.)

### F-02 — MAJOR: v1→v2 upgrade preserves data but orphans legacy projects

- **Where:** `lib/db.ts:43-56` (v1 declaration kept, v2 adds `memberships`;
  no upgrade function).
- **What I probed:** built a v1 database (raw Dexie subclass), seeded a
  project + dataset, closed it, reopened with `SurvemDb`. Data survived
  and the `memberships` table exists — but the legacy project has no
  membership record, so **no user can see it through the data layer**
  (`getProjectById` → "not found" for every actor, including its
  creator). The shipped suite has no upgrade test at all — the schema
  test only checks v2 indexes on a fresh database.
- **Fix:** add a Dexie `upgrade` function on the v2 declaration that
  seeds one `admin` membership per existing project from its
  `createdBy`; or document that pre-P-06 local data is unsupported.
  Add an upgrade test (v1 seed → reopen → project visible to its
  creator).
- **Impact now:** nil in practice — no deployed users, all databases are
  local and fresh. The gap matters the moment any real user has a v1
  database, which is exactly the upgrade PS-01 ships.

### F-03 — MAJOR: dataset writes inside an archived project are not blocked

- **Where:** `lib/datasets.ts` — `createDatasetImpl`, `updateDatasetImpl`,
  `archiveDatasetImpl` have no project-status check (probed: create,
  update and archive of a dataset inside an archived project all
  return `ok: true`). The registry UI likewise does not disable dataset
  actions for archived projects (only the project's own edit form is
  disabled).
- **Spec position:** FR-03 as written covers the project's own
  name/description/status only, so this is not a clear violation — it is
  an undefined rule. Archiving a project that stays fully writable
  underneath is surprising, and the UI presents an archived project as
  frozen while it is not.
- **Fix (owner decision):** either reject dataset writes in archived
  projects at the data layer (with a test), or record explicitly in the
  spec that archiving a project freezes only its own fields. Do not leave
  it undefined.

### F-04 — MAJOR: the D-03 `changeNote` is validated, then thrown away

- **Where:** `lib/datasets.ts:316,327` — `validateDatasetEdit` requires a
  `changeNote` for a material change, `nextVersion` bumps, and the note
  is never stored. `Dataset` has no version-history field.
- **Why it matters:** D-03 says "documented material change", and §5.2
  requires any later result to answer "which dataset, which version,
  which source". Today nothing can answer "why did this dataset go from
  v2 to v3" — the documentation exists only in the caller's memory for
  the duration of the call. AC-08's letter passes (version moves per the
  model; lineage fields are preserved), but the audit trail the Security
  Gate names has nothing to audit.
- **Fix (owner decision):** either persist the note (a version-history /
  audit table is a design decision for a later spec), or record in the
  spec that "documented" means "required at the edit boundary" and the
  retention requirement arrives with the audit trail. Do not leave the
  word "documented" doing two jobs.

### F-05 — MINOR: AC-09 literal criterion is not yet measurable

- See AC-09 in §2. The benchmark is honest about measuring dataset
  records, not points. No code change in PS-01; the Points spec must
  re-run the benchmark against real point volumes.

### F-06 — MINOR: misleading error after membership loss

- **Where:** `lib/store.ts:296` — `restore()` reports `saved project
  <id> no longer exists` when the project still exists and the user
  merely lost membership. Safe (leaks nothing) but factually wrong.
- **Fix:** word it `saved project <id> is no longer available to you`.

### F-07 — MINOR: no dataset status state machine

- **Where:** `lib/datasets.ts:308` — the archived guard allows
  unarchiving to `"active"` **or `"draft"`; I probed `active → draft`
  and it also succeeds. `unarchiveDataset` always goes to `active`,
  but `updateDataset` can move any status to any other.
- **Fix:** define the allowed transitions (spec §4.2 lists the enum as
  "proposed" with no transition table) and enforce them in
  `updateDataset`.

### F-08 — MINOR: scope gate accepts archived datasets

- **Where:** `lib/datasets.ts` `resolveDatasetScopeImpl` — no status
  check; I probed attaching a record to an archived dataset and it
  succeeds. The spec does not forbid it; the Points spec should decide
  whether archived datasets accept new records.

### F-09 — MINOR: stale FR-02 comment

- **Where:** `app/projects/page.tsx:7` — "the list currently shows every
  project. User-scoped filtering lands in P-06" — P-06 is done and the
  filtering is live. Update the comment.

### F-10 — MINOR: archive toggle swallows failures silently

- **Where:** `app/projects/[projectId]/page.tsx:184-196` —
  `handleArchiveToggle` returns without showing anything when
  `archiveProject`/`unarchiveProject` fails. Rare in the app today
  (the actor is always the local-user admin), but a denied archive
  would fail silently.
- **Fix:** surface `result.errors` in the page's error state.

### F-11 — MINOR: dead index

- **Where:** `lib/db.ts:46-47` — the `[projectId+status]` compound index
  is now unused by `listDatasets` after the P-07 query fix (documented
  in the acceptance doc). Harmless; remove with a schema bump if it
  stays unused.

### F-12 — MINOR: E2E proves AC-01 only

- **Where:** `e2e/smoke.spec.ts` — the single browser test covers the
  first-project journey. AC-04's reload-restore is proved in jsdom
  only; no browser test reloads the page and checks the persisted
  context. Add a reload step to the smoke test.

### F-13 — MINOR: no coverage measurement

- No coverage provider is configured. I did **not** install one: this
  working copy is not a git checkout, so a `package.json` /
  `package-lock.json` change from installing `@vitest/coverage-v8`
  would have no clean revert path. Coverage is therefore unmeasured;
  the AC-to-test mapping in §2 is the evidence. The owner may add
  coverage tooling in a later step.

### F-14 — NOTE: benchmark numbers differ between docs (not a real gap)

- README says 50k listDatasets 44.2 ms / selectProject 47.8 ms;
  `docs/ACCEPTANCE-PS-01.md` says 45.2 / 50.6 ms. My fresh run gives
  45.8 / 48.6 ms — all three are the same measurement on different
  runs. Align the two documents to one run, or state the range.

### What I attacked hardest and what held

- **AC-07 safe errors:** non-member reads/writes return exactly the
  missing-record error (regex-compared, leak-checked). Held.
- **AC-03 isolation:** an edit to A leaves B byte-identical; wrong-scope
  access fails like a missing record. Held.
- **§6.3 matrix:** full cross-product of operations × roles, last-admin
  protection, archived-project role checks. Held.
- **Tampered persisted state:** a stored dataset id from another project
  is deselected on restore, project kept. Held (probed).
- **Membership loss:** `listProjects` goes empty, `restore()` clears the
  context. Held (probed).
- **Storage failure:** `Result` error, no partial project, no orphan
  membership, record unchanged, form recovers. Held (suite + my re-run).
- **v1→v2 data preservation at the Dexie level:** data survives the
  upgrade. Held — the gap is access (F-02), not loss.

## 4. Security check

| Check | Result |
|---|---|
| Secrets in the tree (grep for `eyJ`, `service_role`, keys, tokens) | **None.** No JWT, no service-role key, no API key value anywhere in code, docs, README or config. |
| `.env.local` | Exists locally only. Key names present: `NEXT_PUBLIC_SUPABASE_URL` (value length 40 — the public project URL) and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (**value length 0 — empty**, as the README claims). `.gitignore` excludes `.env*` except `.env.example`; `.env.example` holds empty placeholders only. This working copy is not a git checkout, so I could not verify git tracking from here — the exclusion relies on `.gitignore` plus the earlier push scripts' secret checks. |
| Supabase usage | **No Supabase client is instantiated anywhere** (no `createClient` in the tree); `supabase-js` is installed but unused. No code claims cloud sync exists — `lib/db.ts` states plainly that sync lands post-MVP and nothing here talks to the network. |
| RLS / audit trail | Nothing to review yet: no cloud tables exist, Auth wiring is a later step. The README documents the D-01 decision, the project URL, and that the anon key lives in the secure vault — and that the service_role key must never be requested or used. |
| PII | No user PII in the tree. Test fixtures use synthetic ids and names only. |
| `test-results/.last-run.json`, `tsconfig.tsbuildinfo` | Local build/test artifacts present in the working copy; both are covered by `.gitignore` (`test-results/`, `*.tsbuildinfo`) and are not part of the deliverable. |

## 5. Release gates (§9) — verdicts

| Gate | Verdict | Reason |
|---|---|---|
| Foundation Gate | **PASS** | Canonical model matches §4 field-for-field; closed enums; stack exactly Baseline-pinned (verified installed versions); routes match §6.1; no file over 500 lines; no `any` in models. |
| Engineering Gate | **FAIL** | Three rules are undefined, not just untested: the v1→v2 upgrade migration (F-02), dataset writes inside archived projects (F-03), and retention of the D-03 change note (F-04). Each needs an owner decision and a small fix or an explicit spec note. |
| QA/QC Gate | **FAIL** | Blocked by F-01: D-04 uniqueness breaks deterministically under concurrency, so AC-08/D-04 is not fully held. AC-09 is conditional on the Points spec (F-05). Everything else in AC-01–AC-10 is verified by evidence I ran myself. |
| Security Gate | **NOT VERIFIED** | Local authorization is verified and holds (matrix, AC-07, no secrets, no sync claims). The Auth/RLS/audit half has nothing to review yet — no client, no cloud tables — so it cannot pass or fail here; RLS review is due at the Auth-wiring step, before any sync claim. |
| Release Gate | **FAIL** | Blocked by F-01 and the open Engineering items above; human approval is still pending. Tests, build and E2E are green (verified by me), and the Red Team work in this report is done — the gate fails on the findings, not on missing evidence. |

## 6. Ranked findings

1. **F-01 BLOCKER** — concurrent duplicate dataset names defeat D-04
   (`lib/datasets.ts:174-179`, `:330-335`). Fix first.
2. **F-02 MAJOR** — v1→v2 upgrade orphans legacy projects (`lib/db.ts:43-56`).
3. **F-03 MAJOR** — dataset writes inside archived projects undefined
   (`lib/datasets.ts`).
4. **F-04 MAJOR** — D-03 change note validated then discarded
   (`lib/datasets.ts:316,327`).
5. **F-05 MINOR** — AC-09 literal (point volumes) deferred to the Points spec.
6. **F-06 MINOR** — misleading "no longer exists" error after membership
   loss (`lib/store.ts:296`).
7. **F-07 MINOR** — no dataset status state machine (`lib/datasets.ts:308`).
8. **F-08 MINOR** — scope gate accepts archived datasets.
9. **F-09 MINOR** — stale FR-02 comment (`app/projects/page.tsx:7`).
10. **F-10 MINOR** — archive toggle swallows failures silently
    (`app/projects/[projectId]/page.tsx:184-196`).
11. **F-11 MINOR** — unused `[projectId+status]` index (`lib/db.ts:46-47`).
12. **F-12 MINOR** — E2E covers AC-01 only; AC-04 reload is jsdom-only.
13. **F-13 MINOR** — coverage unmeasured (no provider configured).
14. **F-14 NOTE** — README vs acceptance-doc benchmark numbers differ
    (different runs; align them).

## Recommendation

Fix F-01 (wrap the uniqueness check + write in one Dexie transaction in
`createDataset` and in the `updateDataset` rename path, and add the
concurrent-create test), get owner decisions on F-02, F-03 and F-04, then
re-run the suite + bench + E2E and re-check the Engineering, QA/QC and
Release gates. F-05–F-14 can ride along or be recorded as known
limitations. After that, PS-01 is closable and the next spec can start
from a foundation that has actually been attacked.

---

## Fixes applied 2026-12-04

Owner approved all four resolutions on 2026-12-04; the fixes below
implement them exactly. Nothing in this section changes the findings
above — it records what changed in response to them. The §9 gates in
the spec file are still unchecked: the owner checks them when he
closes PS-01.

### F-01 (BLOCKER) — fixed

- `lib/datasets.ts:178` (`createDatasetImpl`) and `:342`
  (`updateDatasetImpl`): the sibling-name uniqueness check and the
  add/put now run in one Dexie readwrite transaction
  (`dbInstance.transaction("rw", dbInstance.datasets, ...)`), so
  IndexedDB serializes overlapping writers. No public API changed.
- New tests `lib/__tests__/dataset-concurrency.test.ts` (106 lines):
  two concurrent creates with names differing only by case
  ("Race"/"race") leave exactly one dataset (one success, one
  duplicate-name failure); same for concurrent renames to the same
  name ("Gamma"/"gamma"). Passed 5 consecutive runs (8 tests in the
  three new files × 5, zero flakes).

### F-02 (MAJOR) — fixed

- `lib/db.ts:60` — schema v2 now has an `upgrade` function: for each
  pre-existing project it seeds one admin membership from its
  `createdBy` (skipping projects that already have one). No existing
  data is moved, changed or deleted.
- New test `lib/__tests__/db-upgrade.test.ts` (100 lines): builds a
  real v1 database with a raw Dexie subclass, seeds a project +
  dataset, closes it, reopens with `SurvemDb`, and asserts the
  creator sees the project as admin, the dataset survived, and an
  outsider still gets "not found".

### F-03 (MAJOR) — fixed, per owner decision

- `lib/projects.ts:195` — new `requireProjectNotArchived()` guard:
  an archived project freezes ALL dataset writes inside it.
- `lib/datasets.ts:156,310,387,436` — the guard is checked after the
  role check in create / update / archive / unarchive; in archive
  and unarchive it runs before the idempotent early return, so even
  a no-op archive inside an archived project fails. Reads are
  unaffected (AC-06).
- Registry UI: `components/CreateDatasetForm.tsx:37,42,86,152` — new
  optional `disabled` prop (disables all fields + submit, shows a
  note); `app/projects/[projectId]/datasets/page.tsx:206,214,224,371`
  — the creator form and the row Edit / Archive buttons are disabled
  while the parent project is archived, with a frozen note per row.
- New tests `lib/__tests__/archived-project-freeze.test.ts`
  (147 lines, 5 tests): create / update / archive / unarchive all
  fail in an archived project (including re-archiving an
  already-archived dataset), reads still work, and unarchiving the
  project thaws writes. Plus one UI test in
  `components/__tests__/registry-page.test.tsx`.

### F-04 (MAJOR) — recorded, no behavior change

- Owner decision: "documented" in D-03 is boundary-only. Recorded
  in the comment at the validation site (`lib/datasets.ts:325`),
  in `lib/versioning.ts:16`, in the README (D-03 entry), and as a
  decision entry in the spec's §10.4. A version-history table is
  deferred to a later spec.

### Re-verification after the fixes (2026-12-04)

| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean — zero errors |
| `npm run build` | succeeds — 5 routes |
| `npm test` | **20 files, 136/136 pass** (127 before + 9 new) |
| `npm run test:e2e` | **1 passed** (15.2 s, real headless Chromium, first run — no flake) |
| `npm run bench` | 50k: listDatasets **46.1 ms**, selectProject **47.8 ms**, selectDataset **0.4 ms**, listProjects 0.6 ms |
| File size rule | largest file `lib/datasets.ts` is 497 lines — under 500 |
| Secrets | none (re-grepped the tree) |

### Gate status on evidence after the fixes (not checked in the spec)

- **Foundation Gate: PASS** — unchanged from this review.
- **Engineering Gate: PASS** — F-02, F-03, F-04 are now defined by
  owner decision and implemented; F-01 is fixed.
- **QA/QC Gate: PASS** — F-01 fixed and proved by the concurrent
  tests; AC-09 still conditional on the Points spec for literal
  point volumes (F-05).
- **Security Gate: NOT VERIFIED** — unchanged: the Auth/RLS/audit
  half has nothing to review until Auth wiring.
- **Release Gate: pending the owner's sign-off** — the evidence is
  complete; the human approval step is the owner's.
- **Minors F-05–F-14:** not fixed in this pass; recorded as known
  limitations in the README ("Still missing").
