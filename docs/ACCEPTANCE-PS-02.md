# Acceptance evidence — SURVEM-PS-02 (P-07)

Date: **2026-12-04**. Environment: Node v24.22.1, npm 10.9.4,
Vitest 2.1.9, Playwright 1.65.2, headless Chromium (Google Chrome for
Testing 159.0.8154.6, cache `chromium-1255`). Everything below is a
result that was actually run; nothing is claimed from a run that did
not happen.

## AC-01 to AC-10 — proving tests

| AC | Criterion (spec §8) | Proving test(s) | Result |
|---|---|---|---|
| AC-01 | Creating a point creates a valid record and shows it in the dataset table, for the authorized user only | `lib/__tests__/points.test.ts` (create, valid + 2D), `lib/__tests__/store-points.test.ts` (create through the store), `components/__tests__/points-ui.test.tsx` (table render + create form), `lib/__tests__/acceptance-points.test.ts` (journey incl. outsider sees nothing), `e2e/points-smoke.spec.ts` (browser journey) | Pass |
| AC-02 | One dataset holds multiple independent points; each accepts edit and status alone | `lib/__tests__/points.test.ts` (list in creation order), `lib/__tests__/points-update.test.ts` (edit geometry/elevation/description, rename), `lib/__tests__/points-freeze.test.ts` (archive/unarchive one point) | Pass |
| AC-03 | **Record-level dataset isolation:** an operation on dataset A's points must not modify or silently include dataset B's points | `lib/__tests__/points.test.ts` — "a point from dataset A is invisible and unusable in dataset B (AC-03)", "getPoint … fails like a missing one"; `lib/__tests__/observations.test.ts` — "list by point of another dataset fails like a missing point", "getObservation … fails like a missing one" | Pass |
| AC-04 | Switching dataset A → B replaces the points list entirely and zeroes `selectedPointId`, with no residue after reload | `lib/__tests__/store-points.test.ts` (switch + restore, selection not persisted), `lib/__tests__/acceptance-points.test.ts` (journey incl. reload restore), `e2e/points-smoke.spec.ts` — "switching datasets replaces the points list and survives reload (AC-04)" (real browser, with page reload — closes the PS-01 F-12 gap for points) | Pass |
| AC-05 | A record without `datasetId`, or pointing at a missing / invisible / archived dataset, is rejected at the data layer | `lib/__tests__/validation-points.test.ts` (required fields, CRS ranges, finite numbers), `lib/__tests__/points.test.ts` (missing dataset, CRS mismatch), `lib/__tests__/dataset-crs.test.ts` (no-CRS dataset takes no points), `lib/__tests__/points-freeze.test.ts` (archived dataset/project freeze) | Pass |
| AC-06 | Archiving a point deletes no data and changes no other point, and removes it from the active list; archiving a dataset freezes writes inside it and keeps reads | `lib/__tests__/points-freeze.test.ts` (archive hides / unarchive restores, idempotent archive, archived point not editable, freeze reads still work), `lib/__tests__/observations.test.ts` (archive/unarchive + freeze), `lib/__tests__/store-points.test.ts` ("loadPoints still reads a dataset archived mid-session") | Pass |
| AC-07 | A user with no membership in the project can neither read nor modify a point nor learn details from error messages; a member with the wrong role gets an explicit denial | `lib/__tests__/permissions-points.test.ts` (12 tests, §6.5 rows), `lib/__tests__/permissions-observations.test.ts` (9 tests), `lib/__tests__/permissions-ac07.test.ts`, `lib/__tests__/points.test.ts` (non-member gets the dataset not-found error) | Pass |
| AC-08 | Every point/observation mutation bumps the dataset version by exactly 1 with a change note, write and bump in one transaction; a dataset metadata edit does not bump it | `lib/__tests__/points.test.ts` ("bumps the version by exactly 1 per accepted write, and not on reads", "a rejected write does not move the version"), `lib/__tests__/observations.test.ts` (same two), `lib/__tests__/points-update.test.ts` (explicit changeNote), `lib/__tests__/dataset-crs.test.ts` (declaring CRS on an empty dataset does not bump) | Pass |
| AC-09 | **Literal performance (closes F-05):** point lists, point creation and dataset switching stay responsive at real POINT volumes 1k / 5k / 10k / 50k — no UI freeze | `scripts/benchmark.ts` via `npm run bench` (numbers below) + real-browser cross-check (numbers below) | Pass |
| AC-10 | Release bar: `tsc --noEmit` zero errors, `npm run build` succeeds, full suite 100% green | This run: `npx tsc --noEmit` clean; `npm run build` succeeds; `npm test` 305/305; `npm run test:e2e` 3/3 (see below) | Pass |

**Coverage history (audit first, then fill):** AC-01–AC-08 were already
covered by the P-02–P-06 suites (299 tests). AC-09 had no test at
all. AC-10 is the gate itself. P-07 added 6 tests (305 total):
`lib/__tests__/acceptance-points.test.ts` (4 tests: the AC-01+AC-04
end-to-end points journey through the store incl. reload restore and
a mid-session archive, plus 3 storage-failure tests for point /
observation writes) and
`components/__tests__/save-failure-points.test.tsx` (2 tests: the
point and observation forms show a storage error inline and reset
from "saving").

## §8 failure cases — outcomes

| Failure case | Proving test(s) | Outcome |
|---|---|---|
| Duplicate point code in the same dataset (same code, different case, concurrent creates) | `lib/__tests__/points.test.ts` — "rejects a duplicate code, case-insensitively and after trimming"; `lib/__tests__/points-concurrency.test.ts` — two concurrent creates with codes differing only by case leave exactly one point; two concurrent renames to the same code leave exactly one renamed point | Rejected with a validation error; no second record. Pass |
| Point in another dataset | `lib/__tests__/points.test.ts` (AC-03 tests above) | Fails exactly like a missing record. Pass |
| Create/edit a point in an archived dataset | `lib/__tests__/points-freeze.test.ts` — "an archived dataset freezes point writes but not reads" | Rejected with a clear error; reads still work. Pass |
| Create/edit a point in an archived project (F-03 freeze) | `lib/__tests__/points-freeze.test.ts` — "an archived project freezes point writes but not reads" | Rejected; reads still work. Pass |
| Lost connection during a point/observation save | `lib/__tests__/acceptance-points.test.ts` (3 tests: failing point add, failing observation add, failing point update — forced with `vi.spyOn` on Dexie table methods) + `components/__tests__/save-failure-points.test.tsx` (2 tests) | The write returns a `Result` error instead of throwing; the UI shows it inline (in every place the store error renders) and the form leaves "saving" state; no partial point/observation, no version bump, record unchanged. Pass |
| Coordinates outside the CRS family range, or non-finite | `lib/__tests__/validation-points.test.ts`, `lib/__tests__/points.test.ts` — "rejects coordinates outside the dataset CRS family range", `lib/__tests__/points-update.test.ts` — "rejects an edit with out-of-range coordinates and leaves the point unchanged" | Rejected; record unchanged. Pass |
| Point without a declared CRS on the dataset | `lib/__tests__/dataset-crs.test.ts` — "a dataset without a CRS takes no points (FR-09)"; `lib/__tests__/store-points.test.ts` — "createPoint fails on a dataset with no CRS and keeps the list" | Rejected with a clear FR-09 error. Pass |

**No defect found while covering the storage-failure case:** unlike
PS-01 P-07 (where a Dexie failure escaped as a throw), the point
and observation functions were already wrapped in
`withStorageErrors` by P-04, and the tests above prove the contract
holds for point/observation writes too. The two defects P-07 did
find came from the benchmark (below), not from the failure cases.

## Defects found and fixed while benchmarking

**Defect 1 — `listPoints` / `listObservations` paid the full-scan
cost on every page.** The query was the single-`datasetId`-index +
`sortBy("createdAt")` + in-memory slice inherited from the P-07
lesson: one page at 50k points took ~500 ms under
fake-indexeddb (measured before the fix: page 9.4 / 43.1 / 91.1 /
497.6 ms at 1k / 5k / 10k / 50k). Fix (same signatures, same
result sets, same order): walk the `createdAt` index in order and
stop at the page boundary (`orderBy` + `filter` + `offset` +
`limit`), with the limit/offset validation factored into
`validateListOptions` in `lib/dataset-write.ts` so the in-memory
`paginate` and the index query cannot drift on invalid input.
`createdAt` is monotonic (`lib/time.ts`), so index order is
creation order. One page is now ~2.5 ms at every size. The
`listObservationsByPoint` / `listObservationsByTargetCode` lists
were left unchanged: they query selective compound indexes, so
their sorted sets are small. All 299 pre-existing tests still
pass — the list/pagination assertions prove the result sets and
order did not change.

**Defect 2 — `createPoint` / `updatePoint` fetched EVERY sibling
point of the dataset just to compare codes.** Inside the write
transaction, the duplicate check did
`where("datasetId").equals(datasetId).toArray()` and passed all
codes to `validatePoint` — a single create at 50k points took
~450 ms (measured before the fix: 13.0 / 45.7 / 90.9 / 452.0 ms at
1k / 5k / 10k / 50k). Fix: the check now queries the `code` index
case-insensitively (`findCodeClashes` in `lib/dataset-write.ts`;
Dexie's `equalsIgnoreCase` is a bounded range query on the index,
not a scan) and passes only the matching codes to `validatePoint`
as `siblingCodes`, so the comparison and the error message stay
the validator's own — still inside the write transaction, so F-01
atomicity is untouched. A create at 50k points is now ~50 ms.
The duplicate and concurrency tests (same code, different case,
concurrent creates/renames) all still pass, which proves the
index lookup enforces the same case-insensitive rule.

**Defect 3 — the benchmark itself crashed on the PS-01 section.**
The first `npm run bench` run in P-07 failed with
`DexieError [SchemaError]: KeyPath [projectId+status] on object
store datasets is not indexed`: the old profiling block still
queried the `[projectId+status]` compound index, which PS-02 P-03
removed (F-11) — `npm run bench` had not been run since P-03, so
nobody noticed. Fix: the dead profiling block is deleted (the
`listDatasets` measurement itself was unaffected); the historical
anyOf timings remain documented in `docs/ACCEPTANCE-PS-01.md` as
the evidence for the P-07 fix. `lib/points.ts` is exactly 500
lines after these fixes (the `findCodeClashes` helper moved to
`lib/dataset-write.ts` and three comments were condensed) — the
next change there needs a split.

## AC-09 — benchmark numbers (`npm run bench`)

`scripts/benchmark.ts` (vite-node; **not** part of `npm test`).
Seeds POINT records at 1k / 5k / 10k / 50k in ONE dataset (the
realistic case: one dataset holding thousands of points) and times,
as the median of 3 runs: one page (100 rows), the full unpaginated
scan (diagnostic only — the UI never lists unpaginated), store
`selectDataset` with points loaded, and a single `createPoint` at
volume. The PS-01 dataset section runs first, unchanged apart from
the dead profiling block (defect 3 above). Run 2026-12-04
(fake-indexeddb under Node — see the real-browser cross-check
below).

### Points (PS-02, literal — closes F-05)

| Size (total points) | Seed | listPoints (page 100) | listPoints (all rows) | selectDataset | createPoint |
|---|---|---|---|---|---|
| 1,000 | 32 ms | 2.9 ms | 21.3 ms | 2.4 ms | 2.5 ms |
| 5,000 | 135 ms | 2.1 ms | 104.5 ms | 2.4 ms | 6.0 ms |
| 10,000 | 254 ms | 2.2 ms | 191.8 ms | 2.5 ms | 11.6 ms |
| 50,000 | 2,656 ms | 2.3 ms | 1,148.4 ms | 2.4 ms | 50.3 ms |

**Before/after the two query fixes** (same run shape, median of 3):

| Size | listPoints (page) before → after | createPoint before → after |
|---|---|---|
| 1,000 | 9.4 ms → 2.9 ms | 13.0 ms → 2.5 ms |
| 5,000 | 43.1 ms → 2.1 ms | 45.7 ms → 6.0 ms |
| 10,000 | 91.1 ms → 2.2 ms | 90.9 ms → 11.6 ms |
| 50,000 | 497.6 ms → 2.3 ms | 452.0 ms → 50.3 ms |

### Datasets (PS-01 section, re-run for regression)

| Size (total datasets) | Seed | listProjects | listDatasets (rows in first project) | selectProject | selectDataset |
|---|---|---|---|---|---|
| 1,000 | 71 ms | 0.4 ms | 1.1 ms (100) | 1.6 ms | 1.4 ms |
| 5,000 | 161 ms | 0.4 ms | 5.5 ms (500) | 5.9 ms | 1.0 ms |
| 10,000 | 208 ms | 0.4 ms | 8.4 ms (1,000) | 8.0 ms | 0.7 ms |
| 50,000 | 2,786 ms | 0.5 ms | 50.7 ms (5,000) | 50.8 ms | 1.0 ms |

**Honest scope:** this measures the data layer (lists, switching,
creation), not point rendering: the UI pages points (100/page,
§6.4) and never renders 50,000 rows at once. The full-scan column
is diagnostic — it must materialize every row, so it grows with
volume by construction; no UI path does it.

**Real-browser cross-check (temporary probe, since deleted):**
`app/bench-points/page.tsx` + `e2e/bench-points.spec.ts` ran the
same four measurements against REAL IndexedDB in headless Chromium
(Chrome for Testing 159.0.8154.6), median of 3, run 2026-12-04.
The full unpaginated scan was NOT measured in the browser — it is
diagnostic only and no UI path does it.

| Size (total points) | Seed | listPoints (page 100) | selectDataset | createPoint |
|---|---|---|---|---|
| 1,000 | 252 ms | 17.9 ms | 16.3 ms | 8.0 ms |
| 5,000 | 478 ms | 12.7 ms | 11.9 ms | 5.8 ms |
| 10,000 | 947 ms | 13.2 ms | 11.2 ms | 8.1 ms |
| 50,000 | 4,871 ms | 11.4 ms | 13.9 ms | 16.1 ms |

Probe run: 1 passed in 20.8 s (including dev-server start). The
50k page load is 11.4 ms — well under the 1000 ms soft guard in
the probe spec. The numbers are near-flat across sizes: the
per-call transaction/cursor cost in real IndexedDB dominates, and
the two P-07 query fixes hold in a real browser too. Note
`createPoint` at 50k is 16.1 ms in the browser vs 50.3 ms under
fake-indexeddb — the real engine jumps the `equalsIgnoreCase`
range with Dexie's next-casing skip instead of stepping key by
key; fake-indexeddb is not a stand-in for real-browser cost in
either direction.

Honest probe history (a scaffolding defect, not an app defect —
no app code changed for it): the first probe runs "hung" for the
full 540 s wait without ever showing `done` or `ERROR`. Diagnosis,
in order: (1) a 1k-only run with per-step progress stuck at the
first step ("seeding — opening db…"); (2) finer progress showed
the hang was at `await db.open()`; (3) a minimal probe
(`app/bench-open/page.tsx`, since deleted) proved a fresh-named
`SurvemDb` opens and writes fine in the same browser in 13 s —
so the open itself was healthy; (4) the difference was the bench
page's `cancelled` flag, set by the effect cleanup: under React
StrictMode the simulated remount runs the cleanup while the
single ref-guarded run is still going, so every later
`setProgress`/`setResults` was swallowed and the page *looked*
stuck at the first step while the work ran underneath. Removing
the flag (the ref guard is the only double-run protection) fixed
it: the 1k run finished in ~15 s and the full run in 20.8 s. The
flag, the progress instrumentation and the open-probe were all
probe-only; the shipped page/spec carry none of it.

## Browser E2E — it ran

`e2e/points-smoke.spec.ts` (Playwright 1.65.2, headless Chromium):
the points journey — create a project and a dataset, create a
point and see it in the table, create an observation for it,
archive the point — and the AC-04 switch + reload test.
**Result: 2 passed, plus the PS-01 smoke (3 passed total).** Run
with `npm run test:e2e` (starts the dev server itself). No flake
on this run (both points tests passed on the first clean run after
two test-authoring fixes — a strict-mode label collision and a
text assertion matching the creation notice as well as the table
row; both were test bugs, not app bugs).

**Scaffolding, stated plainly:** no UI anywhere lets a user
declare a CRS on a dataset (the dataset form and the registry have
no CRS field; only the point forms show it read-only). A dataset
without a CRS takes no points (FR-09), so the E2E seeds the CRS
directly into the app's IndexedDB ("survem") with
`page.evaluate` before creating points. That is test scaffolding,
not a user path — and it is a real gap in the product, recorded
below for P-08 / owner decision: a user in the browser cannot
create points at all until a CRS selector exists on the dataset
form. Everything after the seed — point creation, observation
creation, archiving, switching, reload — runs through the real UI.

## AC-10 gate — exact results (2026-12-04)

- `npx tsc --noEmit` — zero errors.
- `npm run build` — succeeds (5 static/dynamic routes; see build
  output: `/`, `/projects`, `/projects/[projectId]`,
  `/projects/[projectId]/datasets`,
  `/projects/[projectId]/datasets/[datasetId]`).
- `npm test` (vitest run) — **37 files, 305 tests, all passing**.
- `npm run bench` — runs end to end, timings for all four sizes
  in both sections (tables above).
- `npm run test:e2e` — 3 passed (see above).

## Known gaps and notes for P-08

1. **No UI to declare a CRS on a dataset.** The data layer
   accepts `crs` on dataset create/update and the unit tests prove
   it, but no form exposes it — so the points UI is unreachable in
   a real browser without direct IndexedDB manipulation. The E2E
   works around it by seeding (see above). Recommended: a CRS
   selector on the dataset form, offering the spec's own examples
   (EPSG:4326, EPSG:32636, EPSG:22992) plus "No CRS yet" — a small
   P-05 follow-up, not something P-07 added silently.
2. `lib/points.ts` is exactly 500 lines — the next change there
   needs a split (the P-03 precedent: move a helper to a shared
   module first).
3. The README is 767 lines (docs, not code); the 500-line rule is
   applied to code in practice.
4. No E2E flake on this run (3/3 first clean run). The PS-01
   cold-start flake (1 in 4 runs) has not recurred.
5. Auth wiring (Supabase) is still a later step; the `local-user`
   placeholder remains. The benchmark seeds memberships for that
   same id so the store's calls measure real work instead of
   failing fast as a non-member.
6. The full-scan column (~1.1 s at 50k under fake-indexeddb) is
   the honest cost of materializing 50,000 rows; no UI path does
   it, and no pagination exists on the dataset list (PS-01 gap,
   unchanged).

## Addendum — CRS selector (2026-12-04, after P-07)

Gap 1 above is closed: a CRS selector now exists on the dataset
create form and in the registry edit (EPSG:4326, EPSG:32636,
EPSG:22992, plus "No CRS yet"); a dataset's CRS is frozen once it
has points (D-06) and is shown read-only. The E2E points journey in
`e2e/points-smoke.spec.ts` now declares the CRS through the UI
form — the IndexedDB seeding described in the scaffolding note
above is gone, and the point form shows the CRS name, not just the
id. Nothing else in this P-07 record changed.

## Addendum — v4 compound-index follow-up (2026-12-04)

The v4 bench numbers supersede both the P-07 numbers above and the P-08-fix numbers in `docs/REVIEW-PS-02.md`: 50k page 1.8 ms (was 512.4 ms), full scan 826.7 ms @50k (was 512.6 ms — linear, diagnostic only), RT-11 probe ratio 1.01×. Nothing else in this P-07 record changed.
