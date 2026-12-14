# Acceptance evidence — SURVEM-PS-12 Leveling (P-04…P-06)

Date: **2026-12-14**. Scope of this document: steps P-04
(store + UI + i18n), P-05 (QA check + export kind) and P-06
(bench, E2E, this document), on top of P-02/P-03 (pure
engine, data layer, Dexie v10, sync entity, migration 0005
draft). Spec: `docs/specs/SURVEM-PS-12-leveling.md`,
decisions D-137–D-150 approved as a package.

**Status: NOT closed.** P-07 (independent review + fix round)
and P-08 (owner-present: apply migration 0005 live, extended
live RLS test, live sync proof) remain. The Security Gate
stays conditional exactly as the spec defines: **AC-08's live
part is pending migration 0005** — no live Supabase call was
made in P-04…P-06 and nothing live is claimed from local
evidence. Egypt 1907 ground truth (PS-09, D-99) is untouched.

## What was built

- **P-04 store + UI + i18n** (`lib/leveling-store.ts`,
  `lib/leveling-state.ts`, `lib/leveling-request.ts`,
  `lib/leveling-result.ts`; `components/LevelingPanel.tsx`,
  `LevelingSetupForm.tsx`, `LevelingResultView.tsx`,
  `LevelingRunsList.tsx`, `LevelingApplyForm.tsx`): panel in
  the dataset workspace after Traverse, before QA/QC. Full
  `level.*` keys in Arabic (professional MSA, glossary
  ميزانية / رصدة خلفية / رصدة أمامية / نقطة تحول / خطأ إغلاق /
  منسوب مرجعي) and English, Western digits, engineering
  values in `<Ltr>`, user content in `<Bidi>`. The UI
  declares: apply creates NEW adjusted points copying E/N
  (D-143), a station without an existing point is not
  applied and is declared by name, exceeds-tolerance is a
  flag not a block (D-140), and an unknown height kind is a
  declared warning. Field computes only; save/apply are
  Admin/Engineer in UI and data layer (D-146).
- **P-05 QA** (`lib/qa-types.ts`, `lib/qa-checks.ts`,
  `lib/qa-checks-records.ts`, `lib/qa-runs.ts`): check
  `leveling-closure` appended at the catalogue end (10th,
  D-147). No leveling runs = declared `skipped`
  ("no leveling runs to examine"), never a claimed pass.
  Every run is judged historically; exceedance is an `error`
  issue. The limit is recomputed from the QA parameters
  (`levelingToleranceMmPerSqrtKm` default 12,
  `levelingToleranceMmPerSqrtSetup` default 6), not copied
  from the run's recorded tolerance, so tightening the QA
  coefficients flips verdicts.
- **P-05 export** (`lib/export-leveling.ts` and the export
  pipeline): kind `leveling-runs`, tabular CSV/TXT/XYZ only
  (D-148), one row per station, preview-bound generation
  (D-77 binding), byte-identical across languages (D-130).
  Declared splits by the 500-line rule:
  `lib/export-warnings.ts` out of `export-assess.ts`, and
  `lib/export-source-runs.ts` out of `export-store.ts`.
- **P-06** (`scripts/benchmark-leveling.ts`,
  `e2e/leveling-smoke.spec.ts`, this document).

## AC-01…AC-12 evidence

| AC | Evidence | Status |
| --- | --- | --- |
| AC-01 numerical reference cases | `lib/__tests__/leveling.test.ts` (P-02 hand cases: link/closed, distance/equal distribution, intermediates); component hand case in `components/__tests__/leveling-panel.test.tsx`; same case end to end in `e2e/leveling-smoke.spec.ts` (+8 mm misclosure, TP1 100.996 / A2 99.996) | proved locally |
| AC-02 recompute bit-identical, corrections sum to −e | `lib/__tests__/leveling-runs.test.ts`, `leveling-apply.test.ts` (P-03); bench asserts closing correction = −e at 100/1,000 setups | proved locally |
| AC-03 dataset isolation | P-03 data-layer tests; export isolation extended to every kind incl. `leveling-runs` in `lib/__tests__/export-acceptance.test.ts` (A-LEVELING never reads B-LEVELING) | proved locally |
| AC-04 permissions (Field compute only, non-member = not found) | P-03 tests; UI reflection in `leveling-panel.test.tsx` (Field sees no save controls) | proved locally |
| AC-05 archive freeze | P-03 tests; UI in `leveling-panel.test.tsx` (evaluation stays, save frozen) | proved locally |
| AC-06 atomic apply, second apply refused | `lib/__tests__/leveling-apply.test.ts` (P-03); UI apply journey in component test + E2E (A1 declared not applied) | proved locally |
| AC-07 height-kind mixing refused, unknown warning | P-03 tests; unknown-kind warning in component test (typed benchmarks) and declared in result + apply form | proved locally |
| AC-08 sync round-trip/conflict; named cloud refusal before 0005 | Local: `lib/__tests__/leveling-sync.test.ts` (P-03, mock cloud). **Live part PENDING migration 0005 (P-08 owner-present step)** — 0005 is a draft in the repo, not applied; no live RLS/sync claim is made here | **pending live (P-08)** |
| AC-09 performance bars (D-150) | `npm run bench:leveling`, literal medians below | proved locally |
| AC-10 QA check + old 9-check runs readable/exportable/syncable | `lib/__tests__/leveling-qa-export.test.ts`: catalogue append, declared skip, error on exceedance, historical judging, distance vs setup coefficient, parameter flip; old-shape run read via list/get, exported as 9 qa-runs rows, sync converter round-trip unchanged, shape validation rejects it as a NEW run | proved locally |
| AC-11 tabular export byte-identical across languages; full Arabic RTL UI | `lib/__tests__/leveling-export.test.ts` (CSV/TXT/XYZ identical bytes under EN and AR translator contexts); Arabic rendering component test (glossary, Western digits); i18n parity/coverage guards green | proved locally |
| AC-12 degenerate inputs are named errors | P-02/P-03 tests; export representability named errors (inconsistent/non-finite station data, XYZ whitespace code) in `leveling-export.test.ts` | proved locally |

## Benchmark (AC-09 / D-150, literal)

`npm run bench:leveling` — link run, 50 m setups, Δh = 0,
one intermediate per setup, −8 mm misclosure, median of 5.
Pure = `lib/leveling.ts`; app-layer = `computeLeveling`
over a seeded Dexie dataset (fake-indexeddb), the panel's
call. Run 2026-12-14 on this VM:

| Setups | Layer | Median | Range | Bar |
| --- | --- | --- | --- | --- |
| 100 | pure | 0.37 ms | 0.31–1.30 ms | <100 ms PASS |
| 100 | app-layer | 12.18 ms | 7.05–49.46 ms | <100 ms PASS |
| 1000 | pure | 1.95 ms | 1.63–3.41 ms | <1000 ms PASS |
| 1000 | app-layer | 301.96 ms | 297.39–321.85 ms | <1000 ms PASS |

The app-layer 1,000-setup number is dominated by resolving
1,001 station points through Dexie/fake-indexeddb, not by
the mathematics (pure 1.95 ms); margin to the bar is ~3.3×.

## Test totals (2026-12-14)

- Vitest: **1,451 tests / 160 files**. Full sequential run:
  1,448 passed, 3 component failures
  (`cogo-panel`, `map-panel-p07`, `points-ui`) that each
  pass when rerun alone — the known load-sensitive component
  flake, unchanged in character. New in P-04…P-06: 7
  component tests (leveling panel incl. Arabic), 20 QA/export
  tests (13 + 7 after the declared 500-line test split).
  Starting point was 1,419 tests at 103 commits.
- `npx tsc --noEmit`: clean (strict, no new `any`).
- `npm run build`: passes.
- Playwright: 22 tests / 12 spec files, including the new
  `e2e/leveling-smoke.spec.ts` (compute → save → apply,
  reload persistence). Note: on a cold dev server the first
  route compiles exceed Playwright's 5 s expect timeout
  (observed on pre-existing specs too, e.g. traverse/smoke);
  the suite is green against a warm server.

## Declared design decisions / deviations

1. **XYZ leveling form** is `stationCode adjustedElevationM`
   per station, no header: a leveling run record carries no
   station E/N, so XYZ carries the adjusted elevation only
   and never invents coordinates. A station code containing
   whitespace is a named representability error in XYZ.
2. **QA limit recomputed from QA parameters** (above), with
   the run's recorded tolerance kept in the issue's measured
   values for audit. Equality with the limit passes
   (exceedance is strict `>`).
3. **Old QA runs are never rewritten**: a pre-PS-12 run has
   no leveling parameters and no `examined.levelingRuns`;
   display shows 0 leveling runs examined (it examined
   none) and the parameter line omits the leveling segment
   rather than printing `undefined`. Shape validation
   applies only to new runs being saved (AC-10).
4. **Declared splits** (500-line rule): `export-warnings.ts`,
   `export-source-runs.ts`, and the QA/export test split
   (`leveling-qa-export.test.ts` + `leveling-export.test.ts`,
   shared fixture in `leveling-runs-helpers.ts`).
5. Two pre-existing test expectations updated for the wider
   catalogue/kinds, in the P-06 commit: the QA snapshot
   transaction spy (array-form tables, `levelingRuns` added)
   and the export isolation case (qa-runs count 9 → 10,
   leveling-runs case added). No production behaviour was
   changed to satisfy them.
6. No new dependencies; `lib/cogo.ts` untouched; every
   changed file ≤500 lines.
