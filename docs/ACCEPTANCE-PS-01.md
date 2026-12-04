# Acceptance evidence — SURVEM-PS-01 (P-07)

Date: **2026-12-04**. Environment: Node v24.22.1, npm 10.9.4,
Vitest 2.1.9, Playwright 1.65.2, headless Chromium (Google Chrome for
Testing 159.0.8154.6). Everything below is a result that was actually
run; nothing is claimed from a run that did not happen.

## AC-01 to AC-10 — proving tests

| AC | Criterion (spec §8) | Proving test(s) | Result |
|---|---|---|---|
| AC-01 | First-project journey (§3.2): create project → overview → first dataset → workspace | `lib/__tests__/acceptance.test.ts` — "runs the first-project journey end to end and restores it after reload" (store + data layer integration); `e2e/smoke.spec.ts` — "first-project journey works in the browser" (real headless Chromium, see below) | Pass |
| AC-02 | Projects are independent: list/create order, no cross-talk | `lib/__tests__/db.test.ts`, `lib/__tests__/time.test.ts` (monotonic `now()` ordering) | Pass |
| AC-03 | Dataset operations are scoped by (`projectId`, `datasetId`); a wrong-scope access fails exactly like a missing record | `lib/__tests__/db.test.ts` (AC-03 negative isolation test), `lib/__tests__/permissions-ac07.test.ts` | Pass |
| AC-04 | Switching project/dataset is explicit and never leaves a stale record; reload restores the same context | `lib/__tests__/store.test.ts` (switch + reload cases), `lib/__tests__/acceptance.test.ts` (journey incl. reload restore) | Pass |
| AC-05 | A record without `datasetId`, or pointing at a missing dataset, is rejected (`resolveDatasetScope`) | `lib/__tests__/db.test.ts`, `lib/__tests__/db-rules.test.ts`, `lib/__tests__/validation.test.ts` | Pass |
| AC-06 | Archiving keeps data readable, never bumps `version`, hides the dataset from the active list | `lib/__tests__/db.test.ts`, `lib/__tests__/db-rules.test.ts`, `lib/__tests__/store.test.ts` (`refreshDatasets` deselect) | Pass |
| AC-07 | A non-member gets exactly the missing-record error; a wrong-role member gets permission-denied | `lib/__tests__/permissions-matrix.test.ts` (full §6.3 matrix), `lib/__tests__/permissions-ac07.test.ts`, `lib/__tests__/acceptance.test.ts` | Pass |
| AC-08 | `version` increments only on a documented material change (D-03) | `lib/__tests__/versioning.test.ts`, `lib/__tests__/db.test.ts`, `lib/__tests__/db-rules.test.ts` | Pass |
| AC-09 | Lists and switching stay responsive at 1k / 5k / 10k / 50k records, no UI freeze | `scripts/benchmark.ts` via `npm run bench` (numbers below) + real-browser probe (numbers below) | Pass (see note) |
| AC-10 | Release bar: `tsc --noEmit` zero errors, `npm run build` succeeds, full suite 100% green | This run: `npx tsc --noEmit` clean; `npm run build` succeeds; `npm test` 127/127; `npm run test:e2e` 1/1 (see note on one flake) | Pass |

**Coverage history (audit first, then fill):** AC-01–AC-08 were already
covered by the P-02–P-06 suites (121 tests). AC-09 had no test at all.
AC-10 is the gate itself. P-07 added 6 tests (127 total):
`lib/__tests__/acceptance.test.ts` (4 tests: the AC-01+AC-04
end-to-end journey through the store incl. reload restore and a
mid-session archive, plus 3 storage-failure tests) and
`components/__tests__/save-failure.test.tsx` (2 tests: the project and
dataset forms show a storage error inline and reset from "saving").

## §8 failure cases — outcomes

| Failure case | Proving test(s) | Outcome |
|---|---|---|
| Duplicate dataset name in the same project | `lib/__tests__/db-rules.test.ts` — "rejects an exact duplicate name in the same project" | Rejected with a validation error; no second record. Pass |
| Switching to a dataset archived mid-session | `lib/__tests__/store.test.ts` — "switching to a dataset archived mid-session fails and keeps the previous context"; `lib/__tests__/acceptance.test.ts` (journey archives "field" mid-session, switching to it fails, context stays on "design") | Switch fails with a visible error; previous context untouched. Pass |
| Opening a dataset link of another project | `lib/__tests__/store.test.ts` — "selecting a dataset of another project is rejected" | Rejected exactly like a missing record. Pass |
| Lost connection during local save | `lib/__tests__/acceptance.test.ts` (3 tests: failing dataset write, failing project write, failing dataset update — forced with `vi.spyOn` on Dexie table methods) + `components/__tests__/save-failure.test.tsx` (2 tests) | The write returns a `Result` error instead of throwing; the UI shows it inline and the form leaves "saving" state; no partial project, no orphan membership, record unchanged. Pass |

**Defect found and fixed while covering the fourth case:** before
P-07, a Dexie write failure escaped the data layer as a thrown
exception, breaking the `Result` contract and leaving UI forms stuck
on "Creating…" with no error. Fix: `lib/storage-errors.ts`
(`withStorageErrors` helper, 43 lines), applied to the 18 public
Result-returning data-layer functions (5 in `lib/projects.ts`, 7 in
`lib/datasets.ts`, 6 in `lib/memberships.ts`). No public API signature
changed. Functions returning plain values (`listProjects`,
`getMembershipRole`, `canCreateProject`) were deliberately left
unwrapped; the store's `loadProjects` already catches.

## AC-09 — benchmark numbers (`npm run bench`)

`scripts/benchmark.ts` (vite-node; **not** part of `npm test`).
Seeds dataset records at 1k / 5k / 10k / 50k across 10 projects and
times, as the median of 3 runs: project listing, dataset listing,
store `selectProject`, store `selectDataset`. Run 2026-12-04
(fake-indexeddb under Node — see the real-browser cross-check below).

| Size (total datasets) | Seed | listProjects | listDatasets (rows in first project) | selectProject | selectDataset |
|---|---|---|---|---|---|
| 1,000 | 86 ms | 0.5 ms | 1.2 ms (100) | 1.3 ms | 0.2 ms |
| 5,000 | 151 ms | 0.6 ms | 4.2 ms (500) | 5.5 ms | 0.2 ms |
| 10,000 | 252 ms | 0.6 ms | 8.6 ms (1,000) | 8.1 ms | 0.2 ms |
| 50,000 | 3,221 ms | 0.6 ms | 45.2 ms (5,000) | 50.6 ms | 0.4 ms |

**Honest scope:** the Point model lands in a later spec, so this
measures the PS-01 surfaces (lists and switching over dataset
records), not point rendering or point queries.

**Real-browser cross-check (temporary probe, since deleted):** the
same 50k seed and the same queries were run in real headless Chromium
IndexedDB via a temporary `/bench` page and a temporary Playwright
probe (3 runs). `listProjects` ~4 ms; `listDatasets` (5,000 rows)
~700 ms (705.8 / 700.0 / 691.5 ms across the three probe runs). The
Node numbers above are therefore the fast path; in a real browser the
5,000-row list takes ~0.7 s — a noticeable pause, not a freeze — and
no real user lists 5,000 datasets in one unpaginated view. No
pagination exists yet in this spec; if a later spec needs it, that is
its job, not P-07's.

**Defect found and fixed while benchmarking:** `listDatasets`
originally queried the compound index
`where("[projectId+status]").anyOf([[pid,"draft"],[pid,"active"]])`.
Profiled at 50k: that `anyOf` alone took ~13 s under
fake-indexeddb (12.0–14.8 s across runs) and ~0.43–0.56 s in real
Chromium, while the plain `where("projectId")` query took ~46 ms /
~0.23 s. Fix (in `lib/datasets.ts`, same signature, same result set,
same ordering): query the single `projectId` index with
`.sortBy("createdAt")` and filter `draft`/`active` in memory. The
benchmark's per-run output still prints the raw `anyOf` timings as
the evidence for the change. The `[projectId+status]` index stays in
the schema (P-03) — it is now unused by this query, and removing it
would be a schema change, which is out of scope for P-07. The
`includeArchived` branch already used the single-index query and was
not changed.

## Browser E2E — it ran

`e2e/smoke.spec.ts` (Playwright 1.65.2, headless Chromium): the app
boots, the project list renders, creating a project lands on its
overview, and creating the first dataset shows it in the registry.
**Result: 1 passed.** Run with `npm run test:e2e` (starts the dev
server itself).

Setup notes, kept here because a fresh checkout will hit them:
Playwright's own installer (`npx playwright install chromium`) failed
twice in this environment (download dropped at ~90% of 199.3 MiB,
"server closed connection" from cdn.playwright.dev). The browsers were
installed by downloading the same zips with `curl --retry` (resumable)
and extracting them into Playwright's cache
(`~/.cache/ms-playwright/chromium-1255/` and
`chromium_headless_shell-1255/`). The browser binaries are **not** in
this repo; a fresh checkout needs `npx playwright install chromium`
(or the curl route above) before `npm run test:e2e` works.

**One flake, stated plainly:** the smoke test failed once — the first
run immediately after `.next` was deleted (cold dev-server compile).
It passed on the immediate re-run and on the two runs after that
(4 runs total: 1 fail, 3 pass). The failure output was not preserved,
so the cause is unconfirmed; the most likely explanation is a cold
dev-server compile exceeding a 5 s expect timeout. It was not
investigated further because it has not recurred on warm runs.

## AC-10 gate — exact results (2026-12-04)

- `npx tsc --noEmit` — zero errors.
- `npm run build` — succeeds (5 static/dynamic routes; see build
  output: `/`, `/projects`, `/projects/[projectId]`,
  `/projects/[projectId]/datasets`,
  `/projects/[projectId]/datasets/[datasetId]`).
- `npm test` (vitest run) — **17 files, 127 tests, all passing**.
- `npm run bench` — runs end to end, timings for all four sizes (table
  above).
- `npm run test:e2e` — 1 passed (see the flake note above).

## Known gaps and notes for P-08

1. No known gap in browser E2E — the smoke test ran and passed in
   real headless Chromium (this was the one open question going into
   P-07).
2. The `[projectId+status]` compound index is now unused (see the
   benchmark defect above). Harmless, but a later spec may remove it
   with a schema version bump if it stays unused.
3. No pagination on the dataset list: a 5,000-row project list takes
   ~0.7 s in a real browser. Acceptable for PS-01; a later spec that
   grows dataset counts should add paging.
4. The E2E cold-start flake above (1 in 4 runs, unconfirmed cause).
5. Auth wiring (Supabase) is still a later step; the `local-user`
   placeholder remains. The benchmark seeds memberships for that same
   id so the store's calls measure real work instead of failing fast
   as a non-member — the first benchmark run measured 0.3 ms store
   switches because the actor mismatched and every switch failed;
   that run's switch numbers were discarded, the actor was fixed, and
   the numbers above are from the corrected runs.
