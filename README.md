# SURVEM

Surveying Engineering Platform — engineering-grade survey operations and
data-intelligence platform. This repo is the web app (Next.js App Router).

**Current state (2026-12-15):** the full roadmap **PS-01–PS-21 is
CLOSED** — foundation, points/observations, import, COGO, traverse,
QA/QC, export, map, CRS, cloud sync + audit, Arabic RTL, leveling,
reports, review/approval, stakeout/as-built, terrain/surfaces, volumes,
mobile/offline + tasks/handoff, Esri basemap, drone/LiDAR point cloud,
and the hybrid AI assistant (deterministic core shipped offline; cloud
path code-complete, not deployed — pending owner provider/account).
Decisions D-01–D-308 were owner-approved as packages. Specs live in
`docs/specs/`; live RLS evidence (runs 3–12) in
`docs/CLOUD-RLS-TEST-RESULTS.md`; deployment in `docs/DEPLOYMENT.md`.

Declared limits still open: Egypt 1907 converted export/basemap blocked
until owner ground-truth control points (D-99/D-260); Esri tiles need
the owner's ArcGIS key; PWA icon PNGs are local-only (not yet in repo);
owner-device offline measurements outstanding; live test data cleanup
is an owner dashboard decision.

Everything below the Run section is the historical build log
(PS-01/PS-02 era) kept for provenance — it does not describe the
current app.

## Stack (Engineering Baseline v3.4; Functional Spec v2.4; Development Cycle v1.3)

Controlling docs supersede Baseline v3.2 / Functional v2.2 / Cycle v1.1
cited in historical spec bodies and the build log below; spec headers
re-pointed 2026-12-17 (P0-B3). Traceability: `docs/TRACEABILITY.md`.

| Layer | Version installed |
|---|---|
| Next.js (App Router) | 15.5.29 |
| React | 19.3.1 |
| TypeScript (`strict: true`) | 5.9.3 |
| Tailwind CSS | 3.4.19 |
| Zustand | 5.1.0 |
| Dexie (IndexedDB) | 4.4.7 |
| Vitest | 5.1.2 |
| proj4 (pinned, D-96) | 2.23.0 |
| @supabase/supabase-js | 2.120.0 |
| fake-indexeddb (dev-only, tests) | 6.2.8 |
| @testing-library/react (dev-only, tests) | 16.3.3 |
| jsdom (dev-only, tests) | 31.0.1 |
| vite-node (dev-only, benchmark) | 6.0.0 |
| @playwright/test (dev-only, browser E2E) | 1.65.2 |

No other runtime dependencies. In particular there is **no validator library** —
Project/Dataset validation is hand-written guard functions in `lib/`.

## Run

```bash
npm install
npm run dev        # http://localhost:3000
npm run build      # production build
npm run typecheck  # tsc --noEmit
npm test           # vitest run
npm run bench      # performance benchmark (vite-node; NOT part of npm test)
npm run test:e2e   # Playwright browser smoke test (needs browsers installed, see below)
```

## Routes (SURVEM-PS-01 §6.1)

- `/` — home, links to `/projects`
- `/projects` — project list + create-project form (FR-01, FR-02)
- `/projects/[projectId]` — Project Overview: summary, datasets,
  edit name/description, archive/unarchive (FR-03, FR-10)
- `/projects/[projectId]/datasets` — Dataset Registry: list, creator,
  edit, archive/unarchive (FR-04, FR-05, FR-08, FR-10)
- `/projects/[projectId]/datasets/[datasetId]` — Dataset Workspace
  shell: active dataset details + the Switcher. Points / Import /
  Map land in later specs. No dataset-scoped operation may run from a
  route without an explicit `datasetId`.
- The Dataset Switcher (`components/DatasetSwitcher.tsx`) is visible
  on every project-workspace screen and shows name, type, status and
  version per dataset (FR-06); archived datasets are shown disabled.

## What P-02 delivered (`lib/`)

- `lib/types.ts` — canonical Project / Dataset model (§4). Field names are
  binding. Timestamps are epoch milliseconds.
- `lib/validation.ts` — hand-written runtime validators. Rejects: records
  without `datasetId` (FR-09 / AC-05), duplicate dataset names within the
  same project (D-04), any `type` outside the closed enum
  `field | design | as-built | imported` (D-02).
- `lib/versioning.ts` — the D-03 rule: `version` increments **only** on a
  documented material change to the engineering data. Metadata-only edits
  (name, description, owner) must not bump it. A material change without
  a `changeNote` is rejected.
- `lib/__tests__/` — 27 Vitest tests covering valid/invalid cases,
  duplicate-name rejection, the closed enum, and the D-03 version rule.

## What P-03 delivered (`lib/`)

- `lib/db.ts` — the Dexie database (`SurvemDb`, schema v1): tables
  `projects` and `datasets`, indexes on `projectId` and `status`, plus
  the compound indexes `[projectId+status]` (active-selection listing)
  and `[projectId+name]` (exact lookups). Name uniqueness (D-04) is
  enforced in code, not by a unique DB index, because the rule compares
  names case-insensitively on trimmed values. The app singleton is
  `db`; tests create their own named instance instead.
- `lib/projects.ts` — create / list / get / update / archive /
  unarchive for projects. An archived project cannot be edited except
  by unarchiving it (FR-03). No membership filtering yet — that lands
  in P-06.
- `lib/datasets.ts` — create / list / get / update / archive /
  unarchive for datasets, plus `resolveDatasetScope()`. Every dataset
  read or write is scoped by (`projectId`, `datasetId`), so an
  operation on Dataset A can never silently touch Dataset B (AC-03);
  a wrong-scope access fails exactly like a missing record. Archiving
  keeps the data readable and never bumps `version` (AC-06, D-03).
  `resolveDatasetScope()` is the data-layer gate future specs call
  before writing a record: it rejects a record without `datasetId` or
  one pointing at a missing dataset (FR-09 / AC-05).
- `lib/__tests__/db.test.ts` and `lib/__tests__/db-rules.test.ts` —
  28 Vitest tests (plus shared setup in `db-helpers.ts`): schema
  indexes, AC-02 independence, the AC-03 negative isolation test,
  AC-05 scope rejection, AC-06 archive behaviour, AC-08 version rule,
  D-04 name uniqueness, and the FR-10 empty-state / missing-project
  errors. Total suite at that point: 55 tests, all passing.

**fake-indexeddb:** added as a dev-only dependency (6.2.8) because
Dexie needs an IndexedDB implementation to run under Vitest in Node.
It ships no code into the app bundle and is used only by the test
suite (`import "fake-indexeddb/auto"` in `lib/__tests__/db-helpers.ts`).

## What P-04 delivered (`lib/`)

- `lib/store.ts` — the Zustand store (`createSurvemStore` factory plus
  the app singleton `useSurvemStore`): project list, explicit
  `activeProjectId`, active project's datasets, explicit
  `activeDatasetId`, loading/error state, and actions `loadProjects`,
  `selectProject`, `selectDataset`, `refreshDatasets`, `restore`,
  `clearError`, `reset`. All data flows through the P-03 modules; the
  store never calls Dexie directly and never duplicates P-03 logic.
- The active project/dataset are derived via `selectActiveProject()` /
  `selectActiveDataset()`, never stored twice, so a switch cannot leave
  a stale record behind (AC-04). Only the two ids are persisted
  (localStorage key `survem-store`, schema version 1); `restore()`
  reloads the data and validates the ids after a reload.
- Switch failures are visible, never silent: switching to a dataset
  archived mid-session, selecting a dataset of another project, or
  selecting with no active project all set `error` and leave the
  previous valid context untouched. `refreshDatasets()` deselects an
  active dataset that was archived meanwhile (AC-06).
- `lib/__tests__/store.test.ts` — 14 Vitest tests: initial state,
  loading, selection, the AC-04 switch and reload cases, the §8
  failure cases, refresh-after-archive, and restore edge cases.
- Fixed a pre-existing P-03 ordering defect found while verifying
  P-04: two records created in the same millisecond got equal
  `createdAt` stamps and Dexie ordered them by random UUID, so the
  AC-02 creation-order test failed about 1 run in 6. `lib/time.ts`
  now provides a monotonic `now()` (never returns a value less than
  or equal to the previous one in-process) used by `lib/projects.ts`
  and `lib/datasets.ts`; no public API or data model changed. Covered
  by `lib/__tests__/time.test.ts` (2 tests).
  Total suite: 71 tests, all passing (10 consecutive full runs
  green).

## What P-05 delivered (`app/`, `components/`)

- `app/projects/page.tsx` — project list from the store + the
  create-project form. Creating a project navigates to its overview
  (§3.2 journey). FR-02: the list shows only the current user's
  projects (P-06 membership filtering at the data layer).
- `app/projects/[projectId]/page.tsx` — Project Overview: summary,
  dataset counts and list (all datasets, archived included), edit
  name/description (disabled while archived except unarchiving,
  FR-03), archive/unarchive, and the Switcher. A missing project
  shows a clear error, never an empty page (FR-10).
- `app/projects/[projectId]/datasets/page.tsx` — Dataset Registry:
  full list with name, type, status, version, owner; inline edit
  (metadata only, never bumps `version`, D-03); archive/unarchive
  (FR-08); the creator form; the FR-10 empty state inviting the
  first dataset.
- `app/projects/[projectId]/datasets/[datasetId]/page.tsx` —
  Dataset Workspace shell: selects the dataset from the route ids,
  shows its details and the Switcher, and states plainly that
  Points / Import / Map land in later specs. A dataset of another
  project fails with a clear error (FR-10).
- `components/DatasetSwitcher.tsx` — the FR-06 switcher. The active
  dataset always comes from the P-04 store; the full list (archived
  included, shown disabled) is read from the P-03 data layer for
  display only, because the store's list is the active-selection
  list (archived hidden, AC-06).
- `components/CreateProjectForm.tsx` / `components/CreateDatasetForm.tsx`
  — the creators. Name is required (checked in the form, then again
  by the P-02 validators); dataset type comes only from the closed
  enum (D-02); owner defaults to the local-user placeholder.
- `lib/local-user.ts` — `LOCAL_USER_ID = "local-user"`: FR-01
  requires a creator and every dataset an owner, but there is no
  signed-in user yet. This placeholder is recorded until Supabase
  Auth wiring turns it into a session; it is the one place the auth
  step replaces.
- Pages select their context from the route ids (`loadProjects()`
  then `selectProject()`, then `selectDataset()`): the URL is the
  source of truth for the active context, so deep links work. The
  store's `restore()` (persisted ids) is not used by P-05 pages.
- `components/__tests__/` — 23 Vitest component tests (Testing
  Library + jsdom): form validation, list rendering, switcher
  FR-06 fields and switching, empty states, archive/edit flows,
  and the wrong-project failure case. Total suite: 94 tests, all
  passing (5 consecutive full runs green).

**@testing-library/react and jsdom:** added as dev-only
dependencies (16.3.3 and 31.0.1) because component tests need a
DOM: the existing Vitest setup runs in node. They ship no code
into the app bundle. `vitest.config.ts` keeps `lib/` tests in
node and runs `app/` + `components/` tests in jsdom
(`environmentMatchGlobs`), with the automatic JSX runtime
(`esbuild.jsx: "automatic"`) so component files do not need a
React import. Test files import `components/__tests__/ui-setup`
first: it installs fake-indexeddb before Dexie loads, polyfills
`crypto.randomUUID` for jsdom, and wipes the app store + database
between tests (table clears, not `db.delete()`, which would close
the shared singleton). The teardown clears all three tables,
including `memberships` (P-06), so memberships never leak between
tests.

## What P-06 delivered (`lib/`)

- `lib/types.ts` — `ProjectRole` (`admin | engineer | field`) and the
  `ProjectMembership` record (`id`, `projectId`, `userId`, `role`,
  timestamps). Roles are per project: a user can be admin of one
  project and a field member of another at the same time.
- `lib/permissions.ts` — the pure policy: the approved §6.3 matrix as
  data (`PERMISSION_MATRIX`), `canPerform()`, the acting-user
  resolver, and the safe error strings. The matrix is the single
  source of truth — no call site re-types which role may do what.
- `lib/memberships.ts` — the Dexie-backed membership layer:
  `getMembershipRole`, `listMembers`, `addMember`, `removeMember`,
  `changeMemberRole`, plus the guards `requireProjectAccess` /
  `requireProjectRole` every data-layer function calls first, and
  `canCreateProject`. Membership changes are admin-only, data-layer
  only (no member-management UI in this spec). Removing or demoting
  the last admin is rejected.
- `lib/db.ts` — schema v2: new `memberships` table with indexes on
  `projectId`, `userId`, `[projectId+userId]` and `[userId+projectId]`.
  The v1 declaration is kept; Dexie upgrades an existing v1 database
  in place, non-destructively.
- Enforcement points: `createProject` requires an admin (or no
  memberships at all for the bootstrap first project — a role only
  exists inside a project, so the matrix row alone does not say how
  the first project is created; see `canCreateProject`) and inserts
  the creator's admin membership in the same transaction as the
  project. `listProjects` (FR-02) returns only the acting user's
  projects. Reads need any membership; project writes need admin;
  dataset writes need admin or engineer; field is read-only
  everywhere. A non-member gets exactly the same "not found" error
  as for a missing record (AC-07); a member with the wrong role gets
  an explicit permission-denied error.
- The acting user is an explicit final parameter on every data-layer
  function, defaulting to the `local-user` placeholder
  (`lib/local-user.ts`). The store and UI pass nothing and get the
  default; Auth wiring replaces that one source. Permission failures
  surface through the store's existing `error` state — no store
  redesign, no UI redesign.
- `lib/__tests__/permissions-matrix.test.ts` and
  `lib/__tests__/permissions-ac07.test.ts` — the full §6.3 matrix
  (every operation crossed with admin / engineer / field /
  non-member), AC-07 error-equivalence, membership filtering,
  creator-becomes-admin, role change and removal taking effect,
  last-admin protection, and the archived-project matrix.

## What P-07 delivered (acceptance tests + performance)

Full evidence: `docs/ACCEPTANCE-PS-01.md` — the AC-to-test table, the
four §8 failure cases, benchmark numbers, gate results and known gaps.

- **Acceptance audit first:** AC-01–AC-08 were already covered by the
  P-02–P-06 suites (121 tests); AC-09 (performance) had no coverage
  at all. P-07 added 6 tests (127 total):
  `lib/__tests__/acceptance.test.ts` (4 tests: the AC-01+AC-04
  end-to-end journey through the store incl. reload restore and a
  mid-session archive, plus 3 storage-failure tests) and
  `components/__tests__/save-failure.test.tsx` (2 tests: the project
  and dataset forms show a storage error inline and reset from
  "saving"). Every AC now has at least one proving test; the four §8
  failure cases (duplicate dataset name; switch to a dataset archived
  mid-session; dataset link of another project; lost connection during
  local save) all pass.
- **Defect found and fixed while covering the save-failure case:**
  a Dexie write failure used to escape the data layer as a thrown
  exception, breaking the `Result` contract and leaving forms stuck
  on "Creating…" with no error. `lib/storage-errors.ts` adds
  `withStorageErrors`, applied to the 18 public Result-returning
  data-layer functions (5 in `lib/projects.ts`, 7 in
  `lib/datasets.ts`, 6 in `lib/memberships.ts`). No public API
  signature changed.
- **Benchmark:** `scripts/benchmark.ts` + `npm run bench` (vite-node,
  dev-only, not part of `npm test`). Seeds 1k / 5k / 10k / 50k dataset
  records across 10 projects; median of 3 runs. At 50k: listProjects
  0.6 ms, listDatasets (5,000 rows) 44.2 ms, selectProject 47.8 ms,
  selectDataset 0.4 ms (fake-indexeddb under Node). A real-browser
  cross-check in headless Chromium put the 5,000-row list at ~0.7 s —
  a pause, not a freeze. The Point model lands in a later spec, so
  the benchmark measures the PS-01 surfaces (lists and switching),
  not point rendering.
- **Defect found and fixed while benchmarking:** `listDatasets`
  queried the compound index with `anyOf` — ~13 s for a 5,000-row
  list at 50k records under fake-indexeddb (~0.5 s in real Chromium).
  It now queries the single `projectId` index and filters
  `draft`/`active` in memory: same signature, same result set, same
  ordering. The `[projectId+status]` index was unused by this query
  and was removed in PS-02 schema v3 (P-03).
- **Browser E2E:** `e2e/smoke.spec.ts` + `playwright.config.ts`
  (`npm run test:e2e`): the first-project journey in real headless
  Chromium — app boots, project list renders, create-project and
  create-dataset work. 1 passed. **Browser binaries are not in this
  repo:** run `npx playwright install chromium` on a fresh checkout
  (in this environment the installer failed twice on a dropped
  download, and the same zips were fetched with resumable `curl` into
  `~/.cache/ms-playwright/` — see the evidence doc).

## What P-08 fixes delivered (review findings F-01–F-04)

Full report: `docs/REVIEW-PS-01.md` — the independent review found
one blocker and three undefined rules. All four are fixed here
(2026-12-04); the minors F-05–F-14 are recorded as known
limitations, not fixed in this pass.

- **F-01 (blocker):** dataset-name uniqueness (D-04) is now atomic.
  The sibling-name check and the add/put run in one Dexie readwrite
  transaction (`lib/datasets.ts`), so IndexedDB serializes
  overlapping writers and two concurrent creates/renames with the
  same name (differing only by case) cannot both succeed. Proved by
  `lib/__tests__/dataset-concurrency.test.ts` (2 tests).
- **F-02:** schema v2 now has an `upgrade` function (`lib/db.ts`):
  a database created at v1 gets one admin membership per
  pre-existing project, seeded from its `createdBy`, so no legacy
  project is orphaned by the upgrade. Proved by
  `lib/__tests__/db-upgrade.test.ts` (builds a real v1 database,
  seeds a project + dataset, reopens with `SurvemDb`).
- **F-03:** archiving a project freezes ALL dataset writes inside it
  (owner decision 2026-12-04). `requireProjectNotArchived`
  (`lib/projects.ts`) is checked after the role check in dataset
  create / update / archive / unarchive; reads are unaffected
  (AC-06). The dataset registry UI disables the creator form and
  the row Edit / Archive buttons while the parent project is
  archived. Proved by `lib/__tests__/archived-project-freeze.test.ts`
  (5 tests) and a registry-page UI test.
- **F-04 (documentation decision, no behavior change):**
  "documented" in D-03 is boundary-only — the `changeNote` is
  required and validated at the edit boundary but is not stored; a
  full version-history table is deferred to a later spec. Recorded
  in the comment at the validation site (`lib/datasets.ts`), in
  `lib/versioning.ts`, in the D-03 entry below, and in the spec's
  §10 decisions log.
- Suite after the fixes: 136 tests, all passing (127 before + 9
  new). `lib/datasets.ts` is 497 lines — still under the 500-line
  Baseline rule.

## Auth wiring (Supabase Auth, decision D-01, 2026-12-04)

- `lib/supabase.ts` — lazy browser client from `NEXT_PUBLIC_SUPABASE_URL`
  + `NEXT_PUBLIC_SUPABASE_ANON_KEY` (environment only, nothing
  hardcoded). Missing env = a clear error, never a crash and never a
  fake session.
- `lib/auth.ts` — session functions returning the codebase's Result
  pattern: `getSessionUser`, `signInWithEmail`, `signUpWithEmail`,
  `signOutUser`, `subscribeToAuthChanges`. No throws to the UI.
- `components/AuthProvider.tsx` — resolves the session at startup and
  follows it; when the session user changes, the store's
  `actingUserId` is set, the store resets (the previous user's
  context must not linger), and the projects reload for the new
  actor. Token refreshes do not reset anything.
- `components/AuthForm.tsx` — minimal header form: sign-in /
  sign-up, signed-in email + sign-out, inline errors, and a visible
  "Auth not configured — local-only mode" state when the env is
  missing.
- The store (`lib/store.ts`) holds `actingUserId` — the session
  user's id when signed in, the local-user placeholder while signed
  out — and passes it explicitly to every data-layer call; pages and
  forms do the same for their direct calls. All 136 pre-existing
  tests still pass unchanged (they exercise the signed-out path).
- **Still local-only:** signing in changes *who* the local data
  layer acts as; it moves, copies, or syncs no data. No tables, no
  sync code, no sync claims. The RLS strategy for the later cloud
  step is in `docs/AUTH-RLS-STRATEGY.md` — it states plainly that no
  tables or policies exist yet, so the Security Gate's remaining half
  stays open.
- **Running locally with Auth:** the anon key is never written to
  `.env.local` (its `NEXT_PUBLIC_SUPABASE_ANON_KEY=` stays empty)
  and never committed. For live runs it is injected into the process
  environment at launch time from the secure vault
  (`custom.supabase`): a launcher resolves a fresh surrogate and
  execs the command with the key in env only — never printed, never
  persisted. Without the key the app boots fine in local-only mode
  and says so in the header.
- Live verification 2026-12-04 (probe `scripts/live-auth-probe.ts`,
  key injected as above): `getSession()` returns a null session
  without error; a sign-in with dummy credentials returns the
  expected invalid-credentials error. No user account was created.
  The dev server boots with the key injected and renders the auth UI.

## What PS-02 P-02 delivered (`lib/`)

Types and hand-written validators for SurveyPoint / Observation and
the CRS descriptor (spec `docs/specs/SURVEM-PS-02-points-observations.md`,
§4–§5; decisions D-05–D-12 approved 2026-12-04). No Dexie schema
change, no data-layer functions, no store/UI changes — those are
P-03–P-05.

- `lib/types.ts`: `SurveyPoint` (code, easting/northing, nullable
  elevation in metres, `heightKind`, `crs` id string, as-recorded
  `accuracy`, `origin`, `status`), `Observation` (immutable raw
  measurement: `targetCode`, `instrument`, closed-enum `method`,
  generic numeric `values` map), `CrsDescriptor` (`family`
  `wgs84-geographic | utm | egypt-1907`, `towgs84` recorded only —
  never used for conversion), plus the closed enums. `Dataset` gains
  the optional `crs` field, closing the PS-01 §5.3 gap (§4.3);
  datasets without `crs` stay valid.
- `lib/validation.ts` + `lib/validation-points.ts`: `validatePoint` /
  `validateObservation` / `validateCrsDescriptor` in the existing
  Result style, plus `crs` checking inside `validateDataset` when
  present. The point/observation validators live in
  `validation-points.ts` because a single file would exceed the
  500-line Baseline rule (361 + 350 lines); it shares the primitive
  guards from `validation.ts`. `validatePoint` takes
  `{ crsFamily?, siblingCodes? }`: CRS range guards per
  family (§5.3 — **broad guards, not geodetic facts**; see the
  comment in code), code 1–64 chars after trimming with
  case-insensitive sibling clash, finite numbers only, sigmas 0–100 m.
  There is deliberately NO edit validator for observations (D-05:
  a correction is a new observation).
- Tests: `lib/__tests__/validation-points.test.ts` — valid cases plus
  every invalid case (bad code, out-of-range coordinates per family
  and at the boundaries, NaN/Infinity, bad accuracy, bad enums,
  missing `targetCode`, non-finite `values` entries, dataset with
  and without `crs`).

## What PS-02 P-03 delivered (`lib/`)

Dexie schema v3 (spec §6.2) plus the `lib/datasets.ts` split. No
data-layer point/observation functions yet — those are P-04.

- `lib/db.ts` — schema v3: new `points` table (`datasetId`, `code`,
  `status`, `createdAt`, `[datasetId+code]`, `[datasetId+status]`)
  and `observations` table (`datasetId`, `pointId`, `targetCode`,
  `status`, `createdAt`, `[datasetId+pointId]`,
  `[datasetId+targetCode]`) — the §6.2 lists exactly. The dead
  `[projectId+status]` index is removed from `datasets` (F-11). The
  v1/v2 declarations and the v2 `upgrade` function (F-02) are kept,
  so v1→v2→v3 runs in sequence; v2→v3 needs no upgrade function.
- `lib/dataset-scope.ts` (new) — `resolveDatasetScope()` moved here
  verbatim from `lib/datasets.ts` (497/500 → 451 lines; the new
  module is 66 lines). All import sites updated; behavior identical.
- Tests: `db-schema-v3.test.ts` — the §6.2 index lists, a v2 database
  reopening under v3 with data intact and identical `listDatasets`
  results, compound-index lookups working; `db-upgrade.test.ts`
  gains a v1→v3 case. The pre-existing `db.test.ts` schema
  assertion was updated for v3.

## What PS-02 P-04 delivered (`lib/`)

Points/observations data layer (spec §7, P-04): scope, validation,
atomic uniqueness, and the version bump in the same transaction.
No store/UI changes (P-05), no permissions-matrix enforcement
(P-06 — the actor is taken as an explicit trailing parameter and
passed through the scope checks, roles are not enforced).

- `lib/points.ts` (497 lines) — `createPoint`, `listPoints`
  (dataset-scoped, 100/page, active only by default),
  `getPoint`, `updatePoint`, `archivePoint` / `unarchivePoint`.
  Archive only — no delete anywhere. Code uniqueness (D-07) is
  enforced atomically: sibling-code check + `add`/`put` + version
  bump in one Dexie readwrite transaction (F-01 pattern), so
  concurrent creates/renames with case-differing codes leave
  exactly one point. An archived project (F-03) or archived
  dataset (F-08) freezes all point writes; reads stay allowed
  (AC-06). An archived point cannot be edited — unarchive first.
- `lib/observations.ts` (458 lines) — `createObservation`,
  `listObservations` (by dataset), `listObservationsByPoint`,
  `listObservationsByTargetCode`, `getObservation`,
  `archiveObservation` / `unarchiveObservation`. **No update
  function** (D-05: a correction is a new observation). `pointId`
  is optional; when given it must name a point of the same
  dataset, while `targetCode` is never checked against existing
  points (observations routinely precede their points).
- `lib/dataset-write.ts` (new, 145 lines) — the write mechanics
  shared by both modules so neither exceeds 500 lines:
  `requireDatasetWritable` (F-03/F-08 freeze), `paginate`
  (100/page), `openDatasetForWrite` (in-transaction dataset
  re-read + CRS equality check), `bumpDatasetVersion` (the single
  place the D-03 +1 happens for point/observation writes).
- `lib/datasets.ts` (489 lines) — `CreateDatasetInput.crs?` and
  `DatasetUpdate.crs?`: a dataset created with a `crs` takes
  points right away; one created without it takes points only
  after the CRS is declared (FR-09). Setting/changing the CRS on
  a dataset that already has points is rejected inside the
  transaction (it would silently reinterpret every coordinate).
  Declaring the CRS on an empty dataset is a metadata edit — no
  version bump.
- Versioning: every accepted point/observation write bumps the
  parent dataset's version by exactly 1 in the same transaction
  (D-03/D-12, AC-08); reads never bump it; rejected writes never
  bump it. ChangeNotes follow the F-04 pattern (validated at the
  boundary, not stored); single-point/observation ops get
  auto-generated notes (`added point P-001`, `edited point
  P-001`, …). A point's `crs` is the CRS id string copied from
  the dataset at write time (P-02 type); `origin` defaults to
  `manual` (Import passes `imported`).
- Tests: 55 new — `points.test.ts` (14), `points-freeze.test.ts`
  (5), `points-update.test.ts` (10), `points-concurrency.test.ts`
  (3), `observations.test.ts` (17), `dataset-crs.test.ts` (6).
  Total 256/256 pass. Test helpers: `TEST_CRS` (EPSG:22992) +
  `makePoint` / `makeObservation` in `db-helpers.ts`;
  `makeDatasetAs` takes an optional `crs`, plus
  `seedCrsProject` in `permissions-helpers.ts`.

## What PS-02 P-05 delivered (`lib/`, `components/`, `app/`)

Store + UI for points and observations (spec §7, P-05): points of
the active dataset in the store, `selectedPointId`, points table and
forms, observations section in the workspace. No permissions-matrix
enforcement (P-06 — the UI passes the acting user explicitly and
surfaces data-layer errors inline, roles are not enforced).

- `lib/points-store.ts` (new, 457 lines) — the points/observations
  slice, merged into the SURVEM store by `createSurvemStore`. It
  lives apart from `lib/store.ts` (407 lines) so neither exceeds 500:
  the slice receives the full store's set/get, so the active dataset,
  the acting user and `refreshDatasets` are the same ones the PS-01
  actions use. State: `points` (current page only), `selectedPointId`
  (never persisted — a fresh store starts with no selection, and
  `restore()` reloads the points but leaves it empty), `pointsPage`,
  `hasMorePoints`, `pointsIncludeArchived`, `observations`,
  `observationsPointId` (null = dataset scope), `hasMoreObservations`.
  Actions: `loadPoints` (100/page, limit 101 with a probe record so
  a next page is detected exactly), `selectPoint` (a point of another
  dataset fails exactly like a missing one; an archived point cannot
  be selected), `clearPoints`, `setShowArchivedPoints`,
  `createPoint` (the CRS is taken from the active dataset, D-06 —
  the caller never supplies it; a dataset with no CRS fails with a
  clear FR-09 error), `updatePoint`, `archivePoint` /
  `unarchivePoint` (archiving the selected point clears the
  selection), `loadObservations` (point scope when given, dataset
  scope when null), `createObservation`, `archiveObservation` /
  `unarchiveObservation`. Every mutation reloads the current page
  and refreshes the dataset list, so the version shown reflects the
  +1 the data layer applied (D-03/D-12).
- `lib/store.ts` (438 lines) — wiring only: the slice is spread into
  the store, `selectProject` clears the points, `selectDataset`
  clears the selection and loads page 0 + dataset observations,
  `restore` reloads the points after restoring the ids,
  `refreshDatasets` clears the points when the dataset is deselected,
  `reset` clears the slice too. Persisted state is unchanged: only
  the two ids.
- `components/PointsTable.tsx` (235 lines) — code, easting,
  northing, elevation, height kind, accuracy as recorded, origin,
  status; Select / Edit / Archive / Unarchive per row; Previous/Next
  paging; "Show archived" toggle. Archived rows cannot be selected
  or edited.
- `components/CreatePointForm.tsx` (430 lines) — code, easting,
  northing, elevation (empty = 2D point), height kind (default
  `unknown`), description, accuracy (σE/σN/σH + fix); the dataset's
  CRS is shown read-only. Client-side validation through the P-02
  `validatePoint` (CRS ranges, code shape, sibling-code clash)
  before the data-layer call; either failure is shown inline.
- `components/EditPointForm.tsx` (425 lines) — the §4.5-editable
  fields only (code, coordinates, elevation, height kind, accuracy,
  description); CRS and origin are never editable, status changes
  only through Archive/Unarchive. Limitation, stated in the code:
  leaving every accuracy field empty keeps the existing accuracy —
  clearing accuracy entirely is not offered.
- `components/ObservationsSection.tsx` (467 lines) — list (first
  100) scoped to the selected point or the whole dataset, with a
  "Show all" switch; create form (target code, instrument, method,
  values as `name=value` pairs, measured at, notes; target code
  pre-filled once per selection from the selected point); Archive /
  Unarchive. **No edit control anywhere (D-05)** — a correction is a
  new observation.
- `app/projects/[projectId]/datasets/[datasetId]/page.tsx` (199
  lines) — the shell note is replaced by the real points UI: table,
  edit form (when editing), create form, observations section.
  Import and Map still land in later specs. The edit form resets on
  every dataset switch, so an edit for the previous dataset never
  survives into the new one. Write controls disable while the project
  or dataset is archived (F-03/F-08 pattern).
- Tests: 22 new — `store-points.test.ts` (12: load on select,
  AC-04 switch, selection not persisted, restore reloads points
  with an empty selection, create/update/archive through the store,
  cross-dataset and archived-point selection rejection,
  archived-mid-session write failure vs. read success, observations
  by dataset/point, 100/page pagination with 105 seeded points),
  `points-ui.test.tsx` (10: table render, create + inline errors +
  duplicate code, edit, archive + Show archived, selection scopes
  observations, observations create with no edit control, archived
  project disables writes, no-CRS dataset takes no points). Total
  278/278 pass. Test setup: `ui-setup.ts` now also clears the
  `points` and `observations` tables. Two pre-existing
  `workspace-page.test.tsx` queries were updated: the shell-note
  expectation (now "Import and Map land in later specs") and the
  combobox queries (now scoped to the Dataset switcher — the new
  Height kind / Method selects are comboboxes too).

## What PS-02 P-06 delivered (`lib/`)

Permissions-matrix enforcement on the point/observation data layer
(spec §7, P-06; matrix §6.5): the §6.5 rows are data in
`lib/permissions.ts`, and every point/observation function gates on
its row before any work. Writes are admin/engineer only; reads are
any assigned member; a non-member gets exactly the dataset
not-found error (AC-07) and a wrong-role member gets an explicit
permission-denied error.

- `lib/permissions.ts` (139 lines) — 7 new operations:
  `createPoint` / `updatePoint` / `archivePoint` (archive +
  unarchive) and `createObservation` / `archiveObservation` are
  `["admin", "engineer"]`; `viewPoint` / `viewObservation` are all
  three roles. No `updateObservation` row exists: observations are
  immutable (D-05), so there is no update operation to govern.
  The spec's "engineer — in their projects" is the per-project
  membership itself: an engineer of the project may write, an
  engineer of another project is a non-member there.
- `lib/dataset-scope.ts` (123 lines) — new `requireDatasetRole`
  helper: scope + role in one call, replacing the `getDatasetById`
  call at the same call sites. Scope runs first, so a non-member
  gets the dataset not-found error (`requireProjectRole` alone
  would answer with the project error); the role check runs before
  any write transaction, so F-01 atomicity is untouched. The helper
  lives here (not in the data-layer modules) so `lib/points.ts`
  stays at 497 lines and `lib/observations.ts` at 458 — no file
  grew past the 500-line rule.
- `lib/points.ts` (497 lines) — the 5 gate sites now call
  `requireDatasetRole` with `createPoint` / `viewPoint` /
  `updatePoint` / `archivePoint`; `lib/observations.ts` (458
  lines) — the 6 gate sites with `createObservation` /
  `viewObservation` / `archiveObservation`. No store/UI changes:
  denials surface through the same inline-error paths P-05 built.
- Tests: 21 new — `permissions-points.test.ts` (12: §6.5 rows,
  create/update/archive point × admin/engineer/field/non-member,
  reads for all three roles) and `permissions-observations.test.ts`
  (9: the same matrix for observations, incl. list by point and by
  target code, plus the bootstrap rule re-checked end to end: a
  fresh user creates a project, becomes admin, and may create
  points in it). Denied writes are asserted to leave no record and
  no version bump. The PS-01 matrix test's full-table expectation
  was updated for the 7 new rows (test-only change forced by the
  spec-mandated extension). Total 299/299 pass; the existing
  concurrency tests stay green — role checks do not break
  atomicity.

## What PS-02 P-07 delivered (acceptance tests + performance)

(spec §7, P-07; §8 AC-01–AC-10; evidence in
`docs/ACCEPTANCE-PS-02.md`).

**Coverage audit first, then fill (the PS-01 P-07 pattern):**
AC-01–AC-08 were already proved by the P-02–P-06 suites (299
tests). AC-09 had no coverage at all. P-07 added 6 tests (305
total): `lib/__tests__/acceptance-points.test.ts` (4: the AC-01+AC-04
end-to-end points journey through the store incl. reload restore and
a mid-session archive, plus 3 storage-failure tests for point /
observation writes) and
`components/__tests__/save-failure-points.test.tsx` (2: the point
and observation forms show a storage error inline and reset from
"saving"). The §8 failure cases are all covered — duplicate code
(same / different case / concurrent), cross-dataset isolation,
archived-dataset and archived-project freeze, lost connection during
a point/observation save (Result error, no partial record, no
version bump), out-of-range or non-finite coordinates, points
without a declared CRS.

**AC-09 literal benchmark** (`scripts/benchmark.ts`, `npm run bench`,
median of 3, fake-indexeddb; plus a real-browser cross-check — see
the evidence doc): point lists, creation and dataset switching at
1k / 5k / 10k / 50k POINTS in one dataset. After the v4 follow-up
(2026-12-04): one page (100 rows) loads in 2.1 / 1.3 / 1.3 /
1.8 ms; `selectDataset` with points loaded ~2 ms at every size; a
create at volume 10.2 ms (1k) → 73.7 ms (50k); the full
unpaginated scan is 10.7 ms (1k) → 826.7 ms (50k) and is
diagnostic only — the UI never lists unpaginated. Real-browser
cross-check (headless Chromium, real IndexedDB — measured on the
P-07 shape, not re-run for v4): one page 11–18 ms at every size,
50k page 11.4 ms; create at 50k 16.1 ms.

**Two real defects found and fixed while benchmarking** (the PS-01
P-07 pattern — fix, name plainly, prove with the test):

1. `listPoints` / `listObservations` paid the full-scan cost on
   every page: single-`datasetId`-index + `sortBy("createdAt")` +
   in-memory slice meant one page at 50k points took ~500 ms
   (fake-indexeddb; a real browser would be worse). Fix (same
   signatures, same result sets, same order): walk the `createdAt`
   index in order and stop at the page boundary (`orderBy` +
   `filter` + `offset` + `limit`), with the limit/offset validation
   factored into `validateListOptions` in `lib/dataset-write.ts`
   so the in-memory `paginate` and the index query cannot drift.
   One page is now ~2.5 ms at every size. All 299 pre-existing
   tests still pass — the list/pagination assertions prove the
   result sets and order did not change.
2. `createPoint` / `updatePoint` fetched EVERY sibling point of the
   dataset (`where("datasetId").toArray()`) just to compare codes —
   a single create at 50k points took ~450 ms. Fix: the duplicate
   check now queries the `code` index case-insensitively
   (`findCodeClashes` in `lib/dataset-write.ts`,
   `equalsIgnoreCase` is a bounded range query, not a scan) and
   passes only the matching codes to `validatePoint` as
   `siblingCodes`, so the comparison and the error message stay the
   validator's own — still inside the write transaction (F-01
   atomicity untouched; the duplicate/concurrency tests all still
   pass). A create at 50k points is now ~50 ms.
3. While running the benchmark the first time, it crashed on the
   PS-01 dataset section: the old profiling block still queried
   the `[projectId+status]` compound index, which PS-02 P-03
   removed (F-11) — `npm run bench` had not been run since P-03.
   Fix: the dead profiling block is deleted (the `listDatasets`
   measurement itself was unaffected); the historical anyOf timings
   remain documented in `docs/ACCEPTANCE-PS-01.md`.

**E2E** (`e2e/points-smoke.spec.ts`, real headless Chromium): the
points journey (create project + dataset, create a point, create an
observation for it, archive it) and the AC-04 switch + reload test
— 2 new tests, both passing, plus the PS-01 smoke (3 passed total).
**Known gap, stated plainly:** no UI anywhere lets a user declare
a CRS on a dataset, so the E2E seeds the CRS directly in IndexedDB
(test scaffolding — see the spec file header). A user in the
browser cannot create points at all until a CRS selector exists on
the dataset form; that is a P-05 follow-up for P-08 / owner
decision, not something P-07 silently added. `lib/points.ts` is
exactly 500 lines after the P-07 fixes — the next change there
needs a split.

## What PS-02 P-08 fixes delivered (review findings F-01–F-04)

Full report: `docs/REVIEW-PS-02.md` — the independent review found
no blocker and two MAJORs (F-01, F-02) plus two MINORs (F-03, F-04);
the fixes below (2026-12-04, owner-approved scope) close all four.
The review's §9 gates are still unchecked in the spec file — the
owner checks them when he closes PS-02.

- **F-01 (MAJOR):** `listPoints` / `listObservations` now use the
  §6.3-prescribed dataset-scoped query — shared helper
  `listDatasetRecords` in `lib/dataset-write.ts`
  (`where("datasetId").equals(id).sortBy("createdAt")` + in-memory
  status filter + `paginate`). Same rows, same order, same
  pagination (proved against the old query computed inline).
  Multi-dataset probe (5 datasets × 2,000 points, sequential seed):
  first page 18.5 ms, last page 17.0 ms, ratio 0.92× (was ~27×).
  **Honest cost, now closed by the v4 follow-up (2026-12-04):** the
  §6.3 shape loaded the whole dataset per page, so the
  single-dataset 50k page regressed in the bench — 512.4 ms vs
  ~2.6 ms under the old walk. v4 adds the `[datasetId+createdAt]`
  and `[datasetId+status+createdAt]` compound indexes (Dexie
  schema v4 + spec §6.2 amendment, owner decision 2026-12-04) and
  the list query is now a pure `between` range on the compound
  index with no JS `.filter()` — the filter itself was the slow
  step (probe: ~14 s for a 5k-row range with it, ~0.06 s without
  it). Bench after v4: 50k page **1.8 ms**; `listPoints(all)`
  826.7 ms @50k (linear, diagnostic only); RT-11 probe 1.01×.
- **F-02 (MAJOR):** no-op detection in `updatePoint`
  (`isSamePointEdit` / `isSameAccuracy` in `lib/points.ts`): an
  update changing no stored field returns the current point with
  no write and no version bump. Owner decision 2026-12-04: a
  note-only update IS a documented no-op (the changeNote is not a
  stored field). A case-only rename is material; `description`
  undefined vs "" counts as equal (the form cannot express the
  difference). Saving the edit form without changes is now a no-op
  save — no form change needed.
- **F-03 (MINOR):** the registry's point-presence check counts ALL
  points (`{ limit: 1, includeArchived: true }`), matching the data
  layer — a dataset whose only points are archived shows the CRS
  frozen.
- **F-04 (MINOR):** restore/refresh errors no longer guess why —
  all three sites say "no longer available to you" (archived,
  missing, and membership loss read the same; AC-07 discipline).
- **F-06 consequence:** `lib/points.ts` split 500 → 429 lines
  (`setPointStatus` / `archivePoint` / `unarchivePoint` moved
  verbatim to new `lib/points-status.ts`, 135 lines).
- **Still open:** F-07 (owner question — archived points' codes
  still block reuse, unchanged); F-05, F-08–F-10 (known
  limitations). The v4 compound-index follow-up is done (see the
  F-01 note above).
- **Re-verification (2026-12-04, sequential and alone):** `tsc`
  clean; build succeeds; **338/338 tests pass** (330 before + 8
  new: v4 declaration, v3→v4 upgrade, v1→v4 chain, list
  regression, 50k page); bench re-run (50k page 1.8 ms, RT-11
  1.01× — see the addendum); E2E 3/3 (59.9 s).

## Approved decisions baked in (2026-12-03)

- **D-01:** Supabase Auth. Project created 2026-12-03: https://hyhlvhcowzonahzpvatb.supabase.co — URL is in local `.env.local`; anon key connected via the secure vault (`custom.supabase`), verified live 2026-12-03, not stored in `.env.local`.
- **D-02:** `Dataset.type` is a closed enum: `field | design | as-built |
  imported`. New types only via spec revision + migration.
- **D-03:** version bumps only on documented material change.
  Owner decision 2026-12-04 (P-08, F-04): "documented" is
  boundary-only — the `changeNote` is required and validated at the
  edit boundary but is not stored; a full version-history table is
  deferred to a later spec. Owner decision 2026-12-04 (PS-02 P-08,
  F-02): an update changing no stored field — empty, or note-only —
  is a DOCUMENTED no-op: no write, no version bump.
- **D-04:** permissions matrix (§6.3 of the spec) + dataset name unique
  within its project (enforced case-insensitively on trimmed names).
  Owner decisions 2026-12-04 (P-08): the uniqueness check + write
  are atomic in one Dexie transaction (F-01), and an archived
  project freezes all dataset writes inside it (F-03).

## Still missing

1. **PS-01 closed 2026-12-04 (owner decision):** 4 of 5 §9 gates
   passed (Foundation, Engineering, QA/QC with the F-05 condition,
   Release). The Security Gate is **conditional** — the local half
   (Authorization + data isolation) is reviewed, but the Auth/RLS/
   audit review is still open: it needs cloud tables + RLS policies
   first (see `docs/AUTH-RLS-STRATEGY.md` for the intended design).
2. **Cloud tables + RLS policies + sync design** — the next step
   after Auth wiring. Tables mirror projects/datasets/memberships
   plus an append-only `audit_log`; policies keyed on `auth.uid()` +
   membership; service_role never used by the app. Until the tables
   and policies exist and are tested with several users, no sync
   may be claimed.
3. **Known limitations (P-08 minors F-05–F-14, not fixed in this
   pass):** the E2E smoke test flaked once on a cold dev-server
   start; no pagination on dataset lists; the `[projectId+status]`
   index was removed in PS-02 schema v3 (P-03); no coverage
   measurement is configured; a few small wording/state-machine
   nits (F-06–F-10, F-12) are documented in
   `docs/REVIEW-PS-01.md`. PS-02 AC-09 (literal point volumes) is
   now measured — see `docs/ACCEPTANCE-PS-02.md`.
4. **SURVEM-PS-02 (Points & Observations):** spec approved
   2026-12-04 (D-05–D-12 decided). P-02 (types + validators), P-03
   (schema v3, datasets.ts split, dead-index removal), P-04
   (points/observations data layer), P-05 (store + UI: points in
   the active dataset, `selectedPointId`, points table and forms,
   observations section), P-06 (permissions-matrix enforcement on
   the data layer, §6.5) and P-07 (full §8 tests, literal AC-09
   point-volume benchmark, E2E) are done. The P-07 headline gap is
   closed too: a CRS selector (EPSG:4326, EPSG:32636, EPSG:22992 +
   "No CRS yet") now lives on the dataset create form and in the
   registry edit — a dataset's CRS is frozen once it has points
   (D-06) — and the E2E points journey declares the CRS through the
   UI instead of seeding IndexedDB. The P-08 independent review
   (2026-12-04, `docs/REVIEW-PS-02.md`) found no blocker, two
   MAJORs and two MINORs; the fixes (F-01 dataset-scoped list
   query, F-02 no-op detection, F-03 registry CRS check, F-04
   restore errors) are applied and re-verified — 330/330 tests,
   E2E 3/3, bench re-run. The v4 compound-index follow-up is done
   too (Dexie schema v4, spec §6.2 amended, both spec copies
   byte-identical): the 50k page is 1.8 ms in the bench and the
   multi-dataset probe is flat (RT-11 ratio 1.01×). **Open owner
   items:** the five §9 gates (close decision); F-07 (archived
   points' codes block reuse — unchanged, undecided).

## Rules

- No file over 500 lines (Baseline rule).
- No secrets in the tree — `.env*` is gitignored except `.env.example`.
- Build from scratch; no inherited SurveyPro code.
- The spec is the authority: `docs/specs/SURVEM-PS-01-project-multidataset.md`
  in the repo.
