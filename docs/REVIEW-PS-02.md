# Independent review — SURVEM-PS-02 (P-08)

- **Reviewer:** independent reviewer (did not implement P-02–P-07 or the CRS selector)
- **Date:** 2026-12-04
- **Scope:** spec `SURVEM-PS-02` (§4, §5, §6, §8, §9, §10) against `~/workspace/survem-app/`
  (PS-01 closed + Auth wiring + PS-02 P-02–P-07 + CRS selector, 22 commits),
  plus `docs/ACCEPTANCE-PS-02.md` treated as claims to verify, not facts.
- **Method:** read the implementation (not just test names); wrote and ran 13
  adversarial Red Team probes (temporary file `lib/__tests__/red-team-p08.test.ts`,
  run, and deleted afterwards — the full suite was re-run after deletion and is
  back to 316/316); re-ran every verification command myself, sequentially and
  alone; grepped the tree for secrets and for `any`; checked installed versions
  against the Baseline pins; diffed the spec copy in `docs/specs/` against the
  approved original.
- **Nothing was fixed by this review and nothing was pushed.** Fixes are a
  separate step after the owner reviews this report. No §9 gate was checked
  in the spec file — all five are still unchecked there.

## Verdict up front

**PS-02 is not ready to close.** No blocker, but two MAJORs must be fixed first:
F-01 (the points/observations list query walks the global `createdAt` index
instead of the spec's prescribed dataset-scoped query — a page costs ~60×
more for the last dataset in a multi-dataset database) and F-02 (a no-op
`updatePoint` bumps the dataset version, violating D-03's "only on material
change"). Everything else I attacked held, including the F-01-pattern
concurrency the PS-01 review caught, the CRS freeze, observation
immutability, the §6.5 matrix, and version atomicity on every failure path
I could reach. The fixes are small; the re-verification is cheap.

## 1. Verification numbers (re-run by me, 2026-12-04, sequentially and alone)

| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean — zero errors |
| `npm run build` | succeeds — 5 routes (`/`, `/projects`, `/projects/[projectId]`, `/projects/[projectId]/datasets`, `/projects/[projectId]/datasets/[datasetId]`) |
| `npm test` | **39 files, 316/316 pass** (305 at P-07 + 11 CRS selector) |
| `npm run test:e2e` | **3 passed (40.5 s)** — AC-01 points journey, AC-04 switch + reload, PS-01 smoke; no flake on this run |
| `npm run bench` (fresh run) | Points, 1k / 5k / 10k / 50k: page 3.3 / 2.4 / 2.5 / 3.0 ms; createPoint 3.0 / 6.4 / 11.1 / 48.5 ms; selectDataset 2.6 / 2.7 / 2.7 / 2.6 ms; full scan (diagnostic) 21.3 / 104.7 / 204.6 / 1461.7 ms. Datasets 50k: listDatasets 50.3 ms, selectProject 51.5 ms, selectDataset 1.2 ms. (Doc: 50k page 2.3 ms / createPoint 50.3 ms / full scan 1148.4 ms — same measurement within run-to-run variance under fake-indexeddb.) |
| Installed versions | Next 14.2.35, React 18.2.0, TS 5.9.3, Tailwind 3.4.19, Zustand 5.1.0, Dexie 4.4.7, Vitest 2.1.9, supabase-js 2.120.0, fake-indexeddb 6.2.8, @playwright/test 1.65.2, vite-node 6.0.0, @testing-library/react 16.3.3, jsdom 31.0.1 — all exactly as the README claims and the Baseline pins |
| File size rule | largest file `lib/points.ts` is **exactly 500 lines** — at the limit, not over it (see F-06); registry page 485, `lib/datasets.ts` 489; README 774 (docs, not code) |
| `any` in models | none — the only grep hits for `any` in `lib/` are English words inside comments |
| Spec copy | `docs/specs/SURVEM-PS-02-points-observations.md` is byte-identical to the approved original in `workspace/your_files/` (`diff` clean) |

## 2. Spec compliance (FR-01–FR-12, AC-01–AC-10)

Read the code and the asserting tests, not just the test names. My own probes
are numbered RT-1…RT-13 (§3); "suite" means the shipped 316 tests, which I
re-ran myself.

| Req | Verdict | Evidence / note |
|---|---|---|
| FR-01 | PASS | `createPoint` requires code/easting/northing/crs, elevation nullable (`lib/points.ts`, `lib/validation-points.ts`); 2D points proved by suite. |
| FR-02 | PASS, with F-01 open | 100/page, creation order via monotonic `createdAt` (`lib/time.ts`); pages proved by suite. The query *shape* behind the pages deviates from §6.3 — see F-01. |
| FR-03 | PASS | Scoped read; wrong-scope fails exactly like a missing record — probed by me (RT-3). |
| FR-04 | PASS, with F-02 open | Edit geometry/elevation/description/accuracy/rename; archived point not editable. A no-op edit still bumps the version — see F-02. |
| FR-05 | PASS | Archive/unarchive only; no hard delete on the points/observations tables anywhere in `lib/` (only `Map.delete` in the memory storage and PS-01 membership removal). Idempotent archive returns without a bump. |
| FR-06 | PASS | Code unique within dataset, case-insensitive on trimmed codes, atomic — probed by me with a 10-way race (RT-1, 3/3 rounds exactly one winner) and concurrent renames (RT-2, exactly one winner). Same code in another dataset allowed (suite). |
| FR-07 | PASS | Observations create/list/archive only; no update function exists — probed by me (RT-6: no `updateObservation` export, no store action). `pointId` optional, must name a point of the same dataset when given (RT-3); `targetCode` never checked against points. |
| FR-08 | PASS | CRS-family ranges exactly as §5.3 (wgs84 −180..180/−90..90, utm 100k..900k/0..10M, egypt-1907 0..1M/0..2M), elevation −500..9000, finite numbers only, sigma 0..100 — read in `lib/validation-points.ts`, proved by suite. The broad-guards honesty note is honored in code and docs. |
| FR-09 | PASS | Dataset `crs` optional; without it no points (RT-5); point `crs` must equal the dataset's, re-checked inside the transaction (`lib/dataset-write.ts:openDatasetForWrite`); CRS change on a non-empty dataset rejected (RT-5). |
| FR-10 | PASS, with F-02 open | Every accepted mutation bumps the dataset version by exactly 1 in the same transaction (probed: RT-8b — rejected write and mid-transaction storage failure leave no point and no bump); metadata-only dataset edits do not bump (RT-5: declaring CRS on an empty dataset leaves the version). A no-op point edit bumps anyway — see F-02. |
| FR-11 | PASS | §6.5 matrix as data in `lib/permissions.ts` (writes admin/engineer, reads any assigned member, no `updateObservation` row); enforced at the data layer via `requireDatasetRole` (scope first, then role); wrong-role gets explicit denial, non-member gets the exact not-found string — probed by me (RT-7, RT-9). |
| FR-12 | PASS | `selectedPointId` in the store, never persisted (`partialize` keeps only the two ids — verified by reading `lib/store.ts:418`); switching datasets clears it; selecting an archived point or a point of another dataset is rejected and leaves the previous selection untouched (`lib/points-store.ts`, E2E AC-04). |
| AC-01 | PASS | Journey proved end-to-end (store + real-browser E2E, CRS now declared through the UI form — the P-07 scaffolding gap is closed; I verified `seedCrs` has 0 matches in `e2e/points-smoke.spec.ts`). |
| AC-02 | PASS | Multiple independent points per dataset; each edited/archived alone (suite). |
| AC-03 | PASS | Record-level isolation probed by me (RT-3): wrong-scope get/update/archive/observation all fail like missing records; dataset B byte-identical and its version unchanged. |
| AC-04 | PASS | Switch + reload-restore proved in the browser E2E (closes the PS-01 F-12 gap for points); tampered persisted state probed by me (RT-10): a dataset id from another project is deselected with an error — though the error text is misleading, see F-04. |
| AC-05 | PASS | Records without a valid `datasetId`, or pointing at a missing/invisible/archived dataset, are rejected at the data layer (suite + RT-3/RT-4). |
| AC-06 | PASS | Archiving a point deletes no data and changes no other point; archiving a dataset or project freezes writes and keeps reads — probed by me (RT-4). |
| AC-07 | PASS | Non-member gets exactly the dataset-not-found string on reads and writes (RT-7: same string, no "permission" word); wrong-role member gets the explicit denial; membership loss turns a member into an outsider (RT-9). |
| AC-08 | PASS, with F-02 open | Version +1 per accepted mutation in one transaction; rejected writes and mid-transaction failures do not bump (RT-8b). No-op edits bump anyway — see F-02. |
| AC-09 | PASS (literal), with F-01 open | Literal 1k/5k/10k/50k point benchmark re-run by me (§1 — matches the doc within variance; the real-browser cross-check numbers are in the doc and I did not re-run the deleted probe). The benchmark seeds points in ONE dataset; the multi-dataset cost is F-01. |
| AC-10 | PASS | tsc clean, build succeeds, 316/316 tests, E2E 3/3 — all re-run by me (§1). |
| §8 failure cases | PASS (all seven) | Duplicate code (same/different case/concurrent — RT-1/RT-2); point in another dataset (RT-3); archived dataset/project (RT-4); lost connection during save (RT-8b + suite — `Result` error, no partial record, no bump, form recovers); out-of-range/non-finite coordinates (RT-8b + suite); point without a declared CRS (RT-5 + suite). |

### Preserved conflicts (§10.3) — still preserved

I read §10.3 and checked each item against the code: the three PS-01
conflicts are carried by reference (unchanged); the PS-01 §5.3 CRS gap is
closed by design (optional `crs` field, §4.3); the Observation fields are
documented as a PS-02-level interpretation, not Baseline text (D-10);
duplicate detection stays split exact-here / proximity-in-QA-QC (D-11);
MAD/Z-outlier stays deferred to QA/QC; the Egypt 1907 `+towgs84` is
recorded only and never used for conversion (grep: it appears only in
`lib/crs.ts`, `lib/types.ts`, and tests). Nothing was silently resolved.
The CRS-guard honesty note ("broad guards, not geodetic facts") is
honored in `lib/validation-points.ts`, `lib/crs.ts`, and the README.

## 3. Red Team findings

Probes were written as a temporary Vitest file (13 tests), run, and
deleted; the full suite was re-run after deletion (316/316). Every probe
below was executed; "held" means the attack failed as it should.

### F-01 — MAJOR: list query cost grows with TOTAL points in the database, not the dataset's size

- **Where:** `lib/points.ts:227` (`listPoints`) and `lib/observations.ts:222`
  (`listObservations`) — `.orderBy("createdAt").filter(datasetId)`.
- **What:** the page query walks the *global* `createdAt` index and filters
  by `datasetId` in JS. Spec §6.3 prescribes the opposite shape: the single
  `datasetId` index + `sortBy("createdAt")` + in-memory status filter.
  I measured it (RT-11): 5 datasets × 2,000 points each (10,000 total),
  page 0 of the FIRST dataset **2.7 ms**, page 0 of the LAST dataset
  **161.2 ms** (~60×), page 5 of the last dataset 160.8 ms; the
  spec-prescribed shape on the same dataset as a control: **19.6 ms**
  (~8× faster than the shipped query). Second run reproduced it
  (2.9 / 156.6 / 160.4 / 20.2 ms).
- **Why it matters:** AC-09 as specified passes — the benchmark seeds
  points in ONE dataset, where the walk is short. But a realistic
  database holds many datasets, and then every page of every dataset
  pays for all points created before it. The cost is a property of the
  whole database, not the dataset the user is looking at — the exact
  failure mode AC-09's "stay responsive at real point volumes" is
  meant to exclude, and the exact query shape §6.3 prescribes to avoid.
- **Fix:** use the spec's shape — `where("datasetId").equals(id)` then
  `sortBy("createdAt")` with the in-memory status filter and slice
  (or the `[datasetId+status]` compound index) — keeping result sets,
  order, and pagination identical; the existing list/pagination
  assertions are the regression net. Re-run the bench and confirm the
  last-dataset page is flat across datasets.
- **Why major, not blocker:** the specified benchmark passes and the
  degradation is bounded (160 ms at 10k total under fake-indexeddb);
  no data is wrong. But it is a demonstrated deviation from a
  spec-prescribed query with a measured 60× gap, so it blocks the
  Engineering and QA/QC gates until fixed.

### F-02 — MAJOR: a no-op `updatePoint` bumps the dataset version (D-03)

- **Where:** `lib/points.ts` `updatePointImpl` — every accepted call is
  treated as a material change (`validateDatasetEdit({ dataChanged: true })`
  unconditionally); there is no comparison of the merged candidate
  against the current record. Contrast `setPointStatus` in the same
  file, which returns early without a bump when the status is already
  the target, and `updateDataset`, which routes through `nextVersion`
  with the caller's `dataChanged` flag.
- **What I probed (RT-8a):** dataset at v2 after one point create;
  `updatePoint(point.id, {})` → ok, version **2 → 3**; then
  `updatePoint(point.id, { changeNote: "just a note" })` → ok, version
  **3 → 4**. Nothing about the point changed in either call.
- **Why it matters:** D-03 says the version increments ONLY on a
  documented *material* change, and §5.2's whole point is that the
  version answers "which data did this result run against". Phantom
  bumps dilute that meaning. The path is UI-reachable:
  `components/EditPointForm.tsx:185` sends the full field set on every
  save, so a user who opens Edit and saves without changing anything
  bumps the version through the UI. AC-08's letter ("every mutation
  bumps by exactly 1") still holds — a no-op is not a mutation, which
  is precisely the violation.
- **Fix:** compare the merged candidate to the current record on the
  editable fields; if nothing changed, return the current record
  without a bump (the `setPointStatus` precedent). Owner call: whether
  a note-only update should be a documented no-op or a rejection.

### F-03 — MINOR: registry CRS check counts active points only; the data layer counts all points

- **Where:** `app/projects/[projectId]/datasets/page.tsx:77-83` —
  `handleEditClick` decides "has points" with `listPoints(..., { limit: 1 })`,
  which defaults to active-only; `lib/datasets.ts:369-380` — the CRS
  change guard counts *all* points (`where("datasetId").equals(id).count()`).
- **What I probed (RT-5):** archive a dataset's only point; the
  active-only list returns 0, so the registry shows the CRS as
  editable — but `updateDataset({ crs })` is rejected ("cannot set or
  change the CRS of a Dataset that already has points"). The rejection
  is surfaced inline, so the failure is visible, not silent — but the
  UI offers an edit it cannot complete.
- **Which side is right:** the data layer's, per §4.3 ("a Dataset that
  already has points") — archived points still hold coordinates in the
  old CRS, and reinterpreting them would corrupt the record.
- **Fix:** pass `includeArchived: true` in the registry's `hasPoints`
  check (one line), so the frozen display matches the rule.

### F-04 — MINOR: misleading restore errors (F-06 class, still present)

- **Where:** `lib/store.ts:359` and `:383`.
- **What I probed (RT-10):** tampered persisted state — a dataset id
  from *another* project — restores with the dataset correctly
  deselected, but the error reads "the saved dataset is no longer
  available (archived) and was deselected". The dataset exists and is
  active; it is not archived. And `:359` still says `saved project
  <id> no longer exists` when `getProjectById` fails, which includes
  membership loss (the project exists; the user merely lost access) —
  PS-01 finding F-06, recorded as a known limitation there and never
  fixed.
- **Fix:** word them "no longer available to you". Safe (leaks nothing)
  but factually wrong today.

### F-05 — MINOR: freeze checks run pre-transaction only (TOCTOU)

- **Where:** `lib/points.ts` and `lib/observations.ts` — `requireDatasetWritable`
  (archived project/dataset) and the archived-point edit check run
  *before* the write transaction; `openDatasetForWrite` inside the
  transaction re-checks the CRS but not the frozen status.
- **What:** a concurrent archive in the gap between the check and the
  transaction would let a write through. I could **not** reproduce
  this deterministically in this harness: there is no await between
  the check resolving and the transaction starting in one event loop,
  so it needs a second tab racing the first — the same two-tabs shape
  as PS-01's F-01. Recorded as defense-in-depth, not as a demonstrated
  break: re-check frozen status inside the transaction.
- **Note:** the same pre-transaction pattern was accepted in PS-01's
  P-08 fixes, so this is consistent with the codebase's established
  approach; it is listed for completeness, not as a gate-blocker.

### F-06 — MINOR: `lib/points.ts` is exactly 500 lines; two more files are within 15 lines of the limit

- **Where:** `lib/points.ts` **500/500**, `app/projects/[projectId]/datasets/page.tsx`
  485/500, `lib/datasets.ts` 489/500.
- **What:** 500 is not "over 500", so no rule is violated — but the file
  cannot accept a single line without a split, and both MAJOR fixes
  above (F-01's query change, F-02's no-op check) touch `lib/points.ts`.
  The P-03 precedent is to move a helper to a shared module first.
  README is 774 lines (docs, not code — same note as PS-01's F-14 class).

### F-07 — NOTE: archived points' codes still block reuse

- **Where:** `lib/dataset-write.ts:183-195` (`findCodeClashes`) has no
  status filter, so an archived point's code can never be reused in
  the same dataset.
- **What:** consistent with FR-06's letter ("unique within the dataset")
  and defensible — observations link by `targetCode`, so reusing a code
  would make old observations ambiguous. But the spec never says it
  explicitly, and the UI gives no hint when the duplicate error fires
  on a code whose point is archived. Owner to confirm the intended
  rule; no code change implied.

### F-08 — NOTE: `listObservationsByPoint` / `listObservationsByTargetCode` load all matches, then slice

- **Where:** `lib/observations.ts:243` (`listObservationsByPointImpl`) and
  `:282` (`listObservationsByTargetCodeImpl`) — compound-index
  query + `sortBy("createdAt")` + in-memory `paginate`.
- **What:** the same full-load pattern P-07 fixed for the main lists,
  but scoped to one point / one code, so the sets are small by
  construction and I measured no problem. Watch it if a point ever
  accumulates thousands of observations.

### F-09 — NOTE: failure Results returned from inside Dexie transactions would commit partial writes

- **Where:** `lib/points.ts` (`createPointImpl`, `updatePointImpl`) and
  `lib/observations.ts` (`createObservationImpl`) — a `{ ok: false }`
  returned from the transaction callback (e.g. if `bumpDatasetVersion`
  failed after the `add`) would *commit*, because Dexie aborts only on
  throw. Currently unreachable: there is no dataset delete operation,
  and the changeNote was validated at the boundary, so the bump cannot
  fail in practice — my RT-8b probe (storage failure *during* the
  transaction) aborts correctly via throw and leaves no point and no
  bump. Defense-in-depth: throw instead of returning failures after a
  write inside a transaction.

### F-10 — NOTE: coverage unmeasured

- No coverage provider is configured (same as PS-01 F-13). I did not
  install one: this working copy is not a git checkout, so a
  `package.json` / `package-lock.json` change would have no clean
  revert path. The AC-to-test mapping in §2 is the evidence. The owner
  may add coverage tooling in a later step.

### What I attacked hardest and what held

- **F-01-pattern concurrency for points:** 10-way race on case/whitespace
  code variants, 3/3 rounds exactly one winner (RT-1); concurrent
  renames to the same code, exactly one winner (RT-2). Held.
- **AC-03 isolation:** wrong-scope get/update/archive/observation all fail
  like missing records; dataset B byte-identical and its version
  unchanged (RT-3). Held.
- **Archived freeze (F-03/F-08):** dataset- and project-level, all writes
  fail, reads work (RT-4). Held.
- **CRS freeze (D-06):** change on a non-empty dataset rejected; declare
  on an empty dataset allowed with no version bump (RT-5). Held — the
  gap is the UI wording in F-03, not the rule.
- **Observation immutability (D-05):** no `updateObservation` in the module
  or the store; no edit control in the UI (RT-6). Held.
- **§6.5 matrix:** field reads allowed, field writes denied with an
  explicit denial; outsider gets the exact not-found string on reads
  and writes, with no "permission" word (RT-7). Held.
- **Membership loss:** a removed member becomes an outsider immediately
  (RT-9). Held.
- **Version atomicity on failure paths:** rejected writes do not bump;
  a storage failure thrown mid-transaction leaves no point and no bump
  and returns a `Result` error (RT-8b). Held — the gap is the no-op
  case in F-02, not the failure case.
- **Tampered persisted state:** a dataset id from another project is
  deselected on restore (RT-10). Held — the gap is the message text
  in F-04, not the behavior.
- **CRS catalog:** all three entries pass `validateCrsDescriptor`;
  `towgs84` is recorded only and never consumed (RT-12). Held.
- **CRS selector:** closes the P-07 headline gap — the E2E now declares
  the CRS through the UI form and `seedCrs` has 0 matches in
  `e2e/points-smoke.spec.ts`; the remaining `seedCrsProject` matches
  are the legitimate data-layer test helper (seeds via `createDataset`).
  Held.
- **Security:** no secrets, no service-role key (only prose saying it
  must never be used), `.env.local` holds the public URL with an empty
  anon key, Supabase client is env-only, Auth wiring unchanged from its
  verified state. Held — see §5.

## 4. Security check

| Check | Result |
|---|---|
| Secrets in the tree (grep for `eyJ`, keys, tokens) | **None.** No JWT, no API key value anywhere in code, docs, README or config. |
| `service_role` | Appears only in prose/comments stating it must never be used (`lib/supabase.ts:7`, README, `scripts/live-auth-probe.ts:18`). No key value anywhere. |
| `.env.local` | Exists locally only. `NEXT_PUBLIC_SUPABASE_URL` is the public project URL; `NEXT_PUBLIC_SUPABASE_ANON_KEY` is **empty**, as the README claims. `.gitignore` excludes `.env*` except `.env.example`; `.env.example` holds empty placeholders only. |
| Supabase usage | Client is built from environment only (`lib/supabase.ts:35-36` — URL + anon key, nothing hardcoded); Auth wiring (session, acting user, strategy doc) is unchanged since its verified state. No code claims cloud sync exists; no Postgres tables, no RLS policies, no sync. |
| RLS / audit trail | Nothing to review yet: no cloud tables exist, Auth wiring is a later step. The README documents the D-01 decision, the project URL, and that the anon key lives in the secure vault — and that the service_role key must never be requested or used. |
| PII | No user PII in the tree. Test fixtures use synthetic ids and names only. |
| `test-results/`, `tsconfig.tsbuildinfo`, `.next/` | Local build/test artifacts present in the working copy; covered by `.gitignore` and not part of the deliverable. |

## 5. Release gates (§9) — verdicts

| Gate | Verdict | Reason |
|---|---|---|
| Foundation Gate | **PASS** | Canonical model matches §4 field-for-field (types read against §4.1/§4.2/§4.4); closed enums; stack exactly Baseline-pinned (installed versions verified); routes match §6.1; no file over 500 lines; no `any` in models; spec copy byte-identical to the approved original. |
| Engineering Gate | **FAIL** | Two defined rules are not honored by the implementation: the §6.3 list-query shape (F-01) and D-03's "only on material change" (F-02). Both are small, defined fixes — not open questions. |
| QA/QC Gate | **FAIL** | Blocked by F-01 and F-02: AC-09's intent is not fully held for multi-dataset databases, and AC-08/D-03 is not fully held for no-op edits. Everything else in AC-01–AC-10 is verified by evidence I ran myself. |
| Security Gate | **NOT VERIFIED** | Local authorization is verified and holds (matrix, AC-07, no secrets, no sync claims). The Auth/RLS/audit half has nothing to review yet — no tables, no policies, no sync — so it cannot pass or fail here; RLS review is due at the Auth-wiring step, before any cloud sync. |
| Release Gate | **FAIL** | Blocked by the F-01/F-02 fixes, re-verification (bench + suite + E2E), and human approval. Tests, build and E2E are green (verified by me); the gate fails on the findings, not on missing evidence. |

## 6. Ranked findings

1. **F-01 MAJOR** — list query cost grows with total DB points, not the
   dataset's size (`lib/points.ts:227`, `lib/observations.ts:222`).
   Fix first.
2. **F-02 MAJOR** — a no-op `updatePoint` bumps the dataset version
   (`lib/points.ts`, `updatePointImpl`). Fix with F-01.
3. **F-03 MINOR** — registry CRS check counts active points only; the
   data layer counts all (`app/projects/[projectId]/datasets/page.tsx:77-83`
   vs `lib/datasets.ts:369-380`).
4. **F-04 MINOR** — misleading restore errors (`lib/store.ts:359`, `:383`;
   F-06 class).
5. **F-05 MINOR** — freeze checks run pre-transaction only (TOCTOU, not
   deterministically reproducible here).
6. **F-06 MINOR** — `lib/points.ts` exactly 500 lines; registry 485,
   `lib/datasets.ts` 489.
7. **F-07 NOTE** — archived points' codes still block reuse
   (`lib/dataset-write.ts:183-195`).
8. **F-08 NOTE** — `listObservationsByPoint` / `listObservationsByTargetCode`
   load all matches, then slice (`lib/observations.ts:243`, `:282`).
9. **F-09 NOTE** — failure Results returned from inside Dexie transactions
   would commit partial writes (currently unreachable).
10. **F-10 NOTE** — coverage unmeasured (no provider configured).

## Recommendation

Fix F-01 (use the spec's dataset-scoped list query — `where("datasetId")`
then `sortBy("createdAt")` — in `listPoints` and `listObservations`, keeping
result sets and order identical) and F-02 (no-op detection in `updatePoint`,
returning the current record without a bump; owner to decide whether a
note-only update is a documented no-op or a rejection), then re-run the
suite + bench + E2E and re-check the Engineering, QA/QC and Release gates.
F-03 and F-04 are one-line wording fixes that can ride along. F-05–F-10 are
recorded as known limitations. After that, PS-02 is closable and the next
spec can start from a foundation that has actually been attacked.

---

## Fixes applied 2026-12-04

Owner approved the F-02 decision and the fix scope on 2026-12-04; the
fixes below implement them exactly. Nothing in this section changes
the findings above — it records what changed in response to them.
The §9 gates in the spec file are still unchecked: the owner checks
them when he closes PS-02.

### F-01 (MAJOR) — fixed, per the spec shape

- `lib/dataset-write.ts` — new shared helper `listDatasetRecords`
  (generic over `DatasetScopedRecord`): the §6.3-prescribed shape —
  `where("datasetId").equals(id).sortBy("createdAt")`, in-memory
  status filter, then the existing `paginate` slice. The helper's
  comment records the fix, the RT-11 numbers, and the honest cost
  (see below).
- `lib/points.ts:227` (`listPoints`) and
  `lib/observations.ts:222` (`listObservations`) now call it; their
  doc comments rewritten; the now-unused `validateListOptions`
  imports removed from both files. No public API changed; no schema
  change.
- `lib/points.ts` was exactly 500 lines, so the F-01/F-02 work
  needed a split first (F-06 consequence): `setPointStatus` +
  `archivePoint` / `unarchivePoint` moved VERBATIM to new
  `lib/points-status.ts` (135 lines); `lib/points.ts` 500 → 429.
  Imports updated in `lib/points-store.ts` and three test files
  (the fourth was caught by `tsc`). Pure move — the full suite
  passing unchanged is the evidence.
- New tests `lib/__tests__/points-list-scoped.test.ts` (4 tests):
  pages return the same rows in the same order as the old
  global-walk shape (checked against the old query computed inline);
  an RT-11-style probe — 5 datasets × 2,000 points, seeded
  sequentially — first-dataset page median **18.5 ms**, last-dataset
  page median **17.0 ms**, ratio **0.92×** (the old shape measured
  ~27× here; the permanent test asserts last < 5× first, median of
  3); pages concatenate to the dataset in creation order;
  `listObservations` rows/order for two datasets.
- **Deviation from the task's AC-09 requirement, stated plainly:**
  the §6.3 shape loads the whole dataset per page, so the
  single-dataset page got SLOWER under fake-indexeddb — the bench
  (median of 3) now reads listPoints(page 100): **8.1 ms @1k,
  46.0 ms @5k, 121.3 ms @10k, 512.4 ms @50k**, against ~2–3 ms flat
  at all sizes under the old walk. The task's "AC-09 numbers must
  hold or improve" does NOT hold for the page number. What improved:
  `listPoints(all)` 1,148 ms → **512.6 ms @50k** (7.3 ms @1k);
  `createPoint` 2.6 ms @1k / **68.2 ms @50k** (was 50.3 ms — its
  code path is untouched by these fixes, so the delta is reported,
  not explained away). `selectDataset` in the bench reads 514.3 ms
  @50k because it loads the first page — same root cause, not a
  separate bug. Real-browser page time was NOT re-measured for the
  new shape; P-07's real-browser numbers (11.4 ms @50k) were for
  the old walk. The shape that is O(page) in BOTH cases needs a
  `[datasetId+createdAt]` compound index — a Dexie schema v4 +
  spec §6.2 amendment, which this pass forbids. It is the
  recommended follow-up, not something implemented silently, and
  NOT a reason to revert to the global walk (that re-opens F-01).

### F-02 (MAJOR) — fixed, per owner decision

- Owner decision 2026-12-04: **a note-only update is a documented
  no-op.** An `updatePoint` that changes no stored field — an empty
  update, or an update whose only content is the change note — is a
  no-op: it must NOT bump the dataset version (D-03). Recorded in
  the code comment at the check site (`lib/points.ts`), in the
  module header, in the README (D-03 entry), and as a §10.4
  addendum entry in the spec (the PS-01 F-04 pattern).
- `lib/points.ts` — new `isSamePointEdit` + `isSameAccuracy`
  helpers (deep compare on code [trimmed], easting, northing,
  elevation, heightKind, accuracy, description). The check runs
  BEFORE note validation and the transaction, so a no-op needs no
  documentation and performs no write; it returns the current
  point unchanged. A case-only rename ("P-001" → "p-001") IS
  material — the stored code differs. `description` normalizes
  undefined and "" to the same "no description": the edit form
  cannot express the difference, and no UI displays it.
- New tests `lib/__tests__/points-noop.test.ts` (7 tests): empty
  update no bump, note-only update no bump, note-only update with
  an empty note still a no-op (no note validation applies),
  material update bumps by exactly 1, case-only rename bumps,
  description "" on a point with none is a no-op, identical
  accuracy is a no-op while a changed sigma bumps. Plus a
  component test in `components/__tests__/points-ui.test.tsx`:
  saving the edit form without changes (it sends the full field
  set on every save) leaves the dataset version unchanged — the
  form needs no change; the data layer makes it a no-op.

### F-03 (MINOR) — fixed

- `app/projects/[projectId]/datasets/page.tsx` (`handleEditClick`):
  the point-presence check now passes
  `{ limit: 1, includeArchived: true }`, counting ALL points as the
  data layer does (§4.3) — a dataset whose only points are archived
  now shows the CRS frozen, not an edit it cannot complete.
- New test in `components/__tests__/crs-selector.test.tsx`:
  dataset with only archived points shows the CRS frozen read-only.

### F-04 (MINOR) — fixed

- `lib/store.ts` — all three sites now say "no longer available to
  you" instead of guessing why: restore project (`:359`, was "no
  longer exists" on membership loss), restore dataset (`:383`, was
  "no longer available (archived)" for a dataset from another
  project), and the `refreshDatasets` twin (`:329`, same "(archived)"
  wording). The doc comment on `restore` now states the discipline
  explicitly: archived, missing, and membership loss all read the
  same, so no detail leaks to someone who lost access (AC-07).
- Tests in `lib/__tests__/store.test.ts`: the "no longer exists"
  assertion updated to `/no longer available to you/`; new RT-10
  test — a tampered persisted state naming a dataset from another
  project deselects it with an error matching
  `/no longer available to you/` and NOT matching `/archived/`.

### F-05–F-10 — not fixed, recorded as known limitations

- **F-05 (TOCTOU freeze):** freeze checks still run
  pre-transaction only. Not deterministically reproducible (needs a
  second tab racing); same class as PS-01's accepted limitation.
- **F-06 (no headroom):** handled as a consequence, not a fix —
  `lib/points.ts` split to 429 lines (see F-01). Largest files now:
  `lib/datasets.ts` and the registry page, 489 lines each.
- **F-07 (NOTE — owner question, NOT decided):** archived points'
  codes still block reuse; no behavior changed. Left open for the
  owner.
- **F-08:** `listObservationsByPoint` / `listObservationsByTargetCode`
  still load-then-slice.
- **F-09:** failure Results inside transactions would still commit
  partial writes (currently unreachable).
- **F-10:** coverage still unmeasured (no provider configured).

### Re-verification after the fixes (2026-12-04)

All checks run sequentially and alone (parallel heavy runs once
produced load-artifact build/E2E failures).

| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean — zero errors |
| `npm run build` | succeeds — 5 routes |
| `npm test` | **41 files, 330/330 pass** (316 before + 14 new: 4 F-01, 7 F-02, 1 F-03, 1 F-04, 1 component F-02) |
| `npm run bench` | points (median of 3): page 8.1 / 46.0 / 121.3 / **512.4 ms** @1k/5k/10k/50k; all 7.3 / 47.9 / 95.4 / **512.6 ms**; selectDataset 7.5 / 41.0 / 93.1 / 514.3 ms; createPoint 2.6 / 9.5 / 10.6 / 68.2 ms. Multi-dataset probe (5×2,000, sequential seed): first page 18.5 ms, last page 17.0 ms, ratio 0.92× |
| `npm run test:e2e` | **3 passed** (46.1 s, real headless Chromium, 1 worker) |
| File size rule | largest files `lib/datasets.ts` + registry page, 489 lines — under 500 |
| Secrets | none (no new credentials; no secrets touched) |
| Temporary files | the F-01 timing probe (`f01-probe.test.ts`, then `f01-timing-probe.test.ts`) was deleted after its runs; the permanent regression test is `lib/__tests__/points-list-scoped.test.ts` |

### Gate status on evidence after the fixes (not checked in the spec)

- **Foundation Gate: PASS** — unchanged from this review.
- **Engineering Gate: PASS on the findings, with a noted
  regression** — F-01–F-04 are fixed as specified (F-01 per the
  spec shape, F-02 per owner decision). The 50k single-dataset
  page number regressed vs the P-07 baseline (512.4 ms vs ~2.6 ms)
  and is documented above as a known limitation with the v4
  compound-index follow-up; the owner decides whether to accept
  the §6.3 shape's cost or authorize that follow-up.
- **QA/QC Gate: PASS** — F-01 and F-02 fixed and proved by the new
  regression nets (multi-dataset probe + no-op tests + component
  test); 330/330 tests, E2E 3/3, bench re-run and recorded.
- **Security Gate: NOT VERIFIED** — unchanged: the local half
  holds, the Auth/RLS/audit half has nothing to review until cloud
  tables + RLS exist.
- **Release Gate: pending the owner's sign-off** — the evidence is
  complete; the human approval step is the owner's.
- **Still open:** F-07 (owner question — archived codes blocking
  reuse); F-05, F-08–F-10 (known limitations); the v4
  compound-index follow-up for the 50k page regression.

## Addendum — v4 compound-index follow-up (2026-12-04)

v4 applied (owner decision 2026-12-04, "v4 first, then push"): Dexie schema v4 adds the `[datasetId+createdAt]` and `[datasetId+status+createdAt]` compound indexes to `points` and `observations` (additive, non-destructive, no upgrade function), spec §6.2 is amended (both copies byte-identical), and `listDatasetRecords` is now a pure `between` range on the compound index with no JS `.filter()` — the filter itself was the slow step (probe: ~14 s for a 5k-row range with it, ~0.06 s without it, under fake-indexeddb; `Dexie.startsWith` on a compound index returns zero rows and is not a substitute). The 50k regression from the fixes addendum is closed: bench (median of 3, 2026-12-04) — page 2.1 / 1.3 / 1.3 / **1.8 ms** @1k/5k/10k/50k; all 10.7 / 48.3 / 110.2 / 826.7 ms; RT-11 probe first 4.1 ms vs last 4.1 ms, ratio 1.01×. Re-verified sequentially and alone: tsc clean, build OK, 338/338 tests (43 files), E2E 3/3 (59.9 s). Engineering Gate on evidence no longer carries the 50k regression; the only still-open owner item from this review is F-07.
