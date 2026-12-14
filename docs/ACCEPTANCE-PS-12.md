# Acceptance evidence — SURVEM-PS-12 Leveling (P-04…P-07)

Date: **2026-12-14**. Scope of this document: steps P-04
(store + UI + i18n), P-05 (QA check + export kind), P-06
(bench, E2E, this document) and P-07 (independent review +
fix round, §"P-07" below), on top of P-02/P-03 (pure
engine, data layer, Dexie v10, sync entity, migration 0005
draft). Spec: `docs/specs/SURVEM-PS-12-leveling.md`,
decisions D-137–D-150 approved as a package.

**Status: NOT closed.** P-07 is complete (review
0 BLOCKER / 3 MAJOR / 9 MINOR, every finding fixed with a
regression test). P-08 remains (owner-present: apply
migration 0005 live, extended live RLS test, live sync
proof). The Security Gate stays conditional exactly as the
spec defines: **AC-08's live part is pending migration
0005** — no live Supabase call was made in P-04…P-07 and
nothing live is claimed from local evidence. Egypt 1907
ground truth (PS-09, D-99) is untouched.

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

## P-07 independent review + fix round (2026-12-14)

Review verdict: **0 BLOCKER / 3 MAJOR / 9 MINOR**. All 12
findings fixed; each fix carries a regression test
reproducing the review case (`lib/__tests__/leveling-p07-fixes.test.ts`,
`lib/__tests__/leveling-p07-store.test.ts` — **16 new tests**).
Full decision record: spec §10.4 (3 copies byte-identical,
md5 `7522d1580743b9a36e1e048c1da514a2`).

- **M1 save trusted the computed object** — new
  `lib/leveling-validate.ts` (`validateComputedLevelingRun`):
  recompute from setups/benchmarks, bit-identical results
  (`Object.is`), warnings exactly as height kind + adjusted
  elevations imply, `datasetVersion` positive integer and
  not ahead of the dataset's current version, judged inside
  the save transaction with linked observations re-matched.
  A fabricated run refuses by name, zero writes.
- **M2 sync + migration accepted inconsistent runs** — the
  converter recomputes and compares in BOTH directions with
  the same validator; top-level unknown keys refused;
  name 1–64, non-blank codes, positive-integer
  `datasetVersion`; lengths/chaining/duplicates/closed tie/
  distribution-vs-totalDistance/misclosure-tolerance-exceeds
  all judged. Migration 0005 (still a draft, not applied)
  gained an immutable jsonb payload validator (shapes, keys,
  codes, bounds, station lengths tied to setups) plus named
  finite CHECKs (Infinity **and NaN** — Postgres `> 0` alone
  admits NaN), distribution/total-distance, exceeds, and
  closed-loop CHECKs, before any live application.
- **M3 overflow** — declared input bounds (elevations/
  readings/distance ≤1,000,000 m, tolerance coefficient
  ≤1000 mm) as named `invalid-input`, plus a finite-output
  assertion in the pure engine: no silent Infinity/NaN.
- **m1** typed benchmark vs same-code point kind: declared
  disagreement refuses as mixing; undeclared adopts the
  point's kind (one pre-existing test expectation updated to
  the new semantics, with the disagreement case added).
- **m2** QA corrupt runs (non-finite/negative/method-
  disagreeing total distance, NaN misclosure, no setups) are
  `leveling-run-data-invalid` errors, never NaN-comparison
  passes; limit form follows `distributionMethod`.
- **m3** export representability: `datasetVersion` NaN/
  non-positive-integer, empty station list, blank code,
  `isTurningPoint` mismatch across arrays refuse by name.
- **m4** total-stations cap 10,000; station-code bound 64.
- **m5** apply-range warning declared at compute/save for
  non-benchmark adjusted elevations outside -500..9000 m.
- **m6** observation link exact match (no 1 mm tolerance);
  NaN observation values refuse.
- **m7** store async actions re-check the active dataset
  after awaiting; a `__proto__` station keeps its apply code.
- **m8** description suggestion localized by the panel;
  finite/bound error field labels and all new refusal/
  warning messages localized EN/AR (English byte-identical).
- **m9** spec §5.1/AC-02 corrected to correction
  **increments** summing to −e; §10.4 review decisions +
  glossary recorded, status updated, gates marked except
  Security/live (P-08); conflict-copy header names leveling
  runs and a setup `observationId` outside the copy set is
  dropped, never left pointing at the original dataset.

### P-07 verification (2026-12-14, this VM)

- Vitest full sequential run alone
  (`npx vitest run --no-file-parallelism`): **1,467/1,467
  tests, 162 files, all passed** (1,451 + 16 new; no flake
  in the sequential run).
- `npx tsc --noEmit`: clean, zero errors, no new `any`.
- `npm run build`: passes.
- Playwright `e2e/leveling-smoke.spec.ts`: **1 passed**
  against a warm dev server (the known cold-compile
  5 s-expect timeouts on first route compiles preceded it,
  as recorded in P-06; green once routes were compiled).
- Every changed file ≤500 lines; no new dependencies;
  `lib/cogo.ts` untouched.

### Live readiness (P-08, owner-present)

Migration 0005 is split for the dashboard SQL editor into
statement-boundary chunks of at most 7 KB in
`~/workspace/survem-tools/ps12-live/` (`0005-chunk-01.sql`
… `0005-chunk-04.sql`) with `LEDGER.md` (sizes + sha256 per
chunk and for the source file, 21,444 bytes, sha256
`c668bccebd5526e5253745a10984f5880f8d6b8b6eb2838a8f378f93dc052955`);
concatenating the chunks in order reproduces
`supabase/migrations/0005_leveling.sql` byte-for-byte
(verified). **PS-12 is not closed**: closure waits for the
owner-present live application, the extended live RLS
matrix, and a live sync proof.
