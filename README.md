# SURVEM

Surveying Engineering Platform — engineering-grade survey operations and
data-intelligence platform. This repo is the web app (Next.js App Router).

**Current state:** scaffold + P-02 of SURVEM-PS-01 (Project & Multi-Dataset
Foundation, approved for implementation 2026-12-03). The four routes exist
as placeholders; the Dexie layer (P-03), Zustand store (P-04), and UI
(P-05) are not built yet.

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

No other dependencies. In particular there is **no validator library** —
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

## Approved decisions baked in (2026-12-03)

- **D-01:** Supabase Auth. Project created 2026-12-03: https://hyhlvhcowzonahzpvatb.supabase.co — URL is in local `.env.local`; anon key pending.
- **D-02:** `Dataset.type` is a closed enum: `field | design | as-built |
  imported`. New types only via spec revision + migration.
- **D-03:** version bumps only on documented material change.
- **D-04:** permissions matrix (§6.3 of the spec) + dataset name unique
  within its project (enforced case-insensitively on trimmed names).

## Still missing before P-03 can start

1. **Supabase project** — created 2026-12-03: https://hyhlvhcowzonahzpvatb.supabase.co. The URL is in local `.env.local`; the anon key is still pending. No Supabase client is instantiated in this scaffold on purpose; auth wiring is a later step. Never commit real keys.
2. **P-03 (Dexie):** tables `projects` and `datasets`, indexes on
   `projectId` and `status`, built on the P-02 types.
3. **P-04 (Zustand):** central store with explicit `activeProjectId` and
   `activeDatasetId`, plus switch behaviour.
4. **P-05 (UI):** project list/creation, overview, Dataset Registry,
   Dataset creator, Dataset Switcher.
5. **P-06:** permissions enforcement at the data layer (not UI only).

## Rules

- No file over 500 lines (Baseline rule).
- No secrets in the tree — `.env*` is gitignored except `.env.example`.
- Build from scratch; no inherited SurveyPro code.
- The spec is the authority: `docs/specs/SURVEM-PS-01-project-multidataset.md`
  in the repo.
