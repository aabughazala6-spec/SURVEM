# SURVEM

Surveying Engineering Platform — engineering-grade survey operations and
data-intelligence platform. This repo is the web app (Next.js App Router).

**Current state:** scaffold + P-02 + P-03 of SURVEM-PS-01 (Project &
Multi-Dataset Foundation, approved for implementation 2026-12-03). The
four routes exist as placeholders; the Dexie layer (P-03) is done, the
Zustand store (P-04) and UI (P-05) are not built yet.

## Stack (Baseline v3.2)

| Layer | Version installed |
|---|---|
| Next.js (App Router) | 14.2.35 |
| React | 18.2.0 |
| TypeScript (`strict: true`) | 5.9.3 |
| Tailwind CSS | 3.4.19 |
| Zustand | 5.1.0 |
| Dexie (IndexedDB) | 4.4.7 |
| Vitest | 2.1.9 |
| @supabase/supabase-js | 2.120.0 |
| fake-indexeddb (dev-only, tests) | 6.2.8 |

No other runtime dependencies. In particular there is **no validator library** —
Project/Dataset validation is hand-written guard functions in `lib/`.

## Run

```bash
npm install
npm run dev        # http://localhost:3000
npm run build      # production build
npm run typecheck  # tsc --noEmit
npm test           # vitest run
```

## Routes (SURVEM-PS-01 §6.1)

- `/` — home placeholder, links to `/projects`
- `/projects` — project list (placeholder, P-05)
- `/projects/[projectId]` — Project Overview (placeholder, P-05)
- `/projects/[projectId]/datasets` — Dataset Registry (placeholder, P-05)
- `/projects/[projectId]/datasets/[datasetId]` — Dataset Workspace
  (placeholder, P-05). No dataset-scoped operation may run from a route
  without an explicit `datasetId`.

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
  errors. Total suite: 55 tests, all passing.

**fake-indexeddb:** added as a dev-only dependency (6.2.8) because
Dexie needs an IndexedDB implementation to run under Vitest in Node.
It ships no code into the app bundle and is used only by the test
suite (`import "fake-indexeddb/auto"` in `lib/__tests__/db-helpers.ts`).

## Approved decisions baked in (2026-12-03)

- **D-01:** Supabase Auth. Project created 2026-12-03: https://hyhlvhcowzonahzpvatb.supabase.co — URL is in local `.env.local`; anon key pending.
- **D-02:** `Dataset.type` is a closed enum: `field | design | as-built |
  imported`. New types only via spec revision + migration.
- **D-03:** version bumps only on documented material change.
- **D-04:** permissions matrix (§6.3 of the spec) + dataset name unique
  within its project (enforced case-insensitively on trimmed names).

## Still missing (next: P-04)

1. **Supabase project** — created 2026-12-03: https://hyhlvhcowzonahzpvatb.supabase.co. The URL is in local `.env.local`; the anon key is connected via the secure vault (`custom.supabase`), verified live 2026-12-03, and is not stored in `.env.local`. No Supabase client is instantiated in this scaffold on purpose; auth wiring is a later step. Never commit real keys.
2. **P-04 (Zustand):** central store with explicit `activeProjectId` and
   `activeDatasetId`, plus switch behaviour.
3. **P-05 (UI):** project list/creation, overview, Dataset Registry,
   Dataset creator, Dataset Switcher.
4. **P-06:** permissions enforcement at the data layer (not UI only).

## Rules

- No file over 500 lines (Baseline rule).
- No secrets in the tree — `.env*` is gitignored except `.env.example`.
- Build from scratch; no inherited SurveyPro code.
- The spec is the authority: `docs/specs/SURVEM-PS-01-project-multidataset.md`
  in the repo.
