# Acceptance evidence — SURVEM-PS-06 (P-06)

Date: **2026-12-13**. Environment: Node v24.22.1, npm 10.9.4,
Vitest 2.1.9, Playwright 1.65.2, headless Chromium. Everything
below is a result that was actually run; nothing is claimed
from a run that did not happen.

## AC-01 to AC-10 — proving tests

| AC | Criterion (spec §8) | Proving test(s) | Result |
|---|---|---|---|
| AC-01 | Reference cases per check (known proximity cluster with membership/distances; elevation set with a known outlier and hand-computed modified z; point with known sigma exceedance; traverse run known to exceed and one known to pass; known height-kind mix) match expected issues and verdict in count, identity and severity, measured values within §5.4 tolerance | `lib/__tests__/qa-checks-proximity.test.ts` ("chains A-B-C into one cluster; far point stays out", "flags the hand-computed MAD outlier and only it" — med 10.025, MAD 0.1, Mz = 33.556375, "groups by heightKind: geoid offset does not flag either group"), `lib/__tests__/qa-checks.test.ts` ("combined sigma on the limit passes; above it is an error", "one dataset-level warning with exact counts; unknown is a kind", "flags out-of-family, out-of-elevation, and non-finite values"), `lib/__tests__/qa-checks-records.test.ts` ("angular exceedance is an error with measured vs limit" — 70″ against a 60″ limit, "linear exceedance errors; exactly 1:5,000 and perfect pass", "consistent observation passes; orphan target warns"), `lib/__tests__/qa-runs.test.ts` ("judges ALL traverse runs in the dataset (D-57)") | Pass |
| AC-02 | **Determinism:** same data + same dataset version + same parameters = same issues (count, identity, severity, order) and same verdict in every run. **True strength (P-07 m9):** the proofs show determinism on the same data/version and recomputation with a saved run's parameters against **unchanged** data — they do not show reconstruction of the original verdict from the record alone after the data has changed; the record preserves the verdict, counts, context and capped issues, and staleness is displayed instead (D-61) | `lib/__tests__/qa-checks.test.ts` ("same data in different input order = identical evaluation (AC-02)" — JSON-identical), `lib/__tests__/qa-runs-save.test.ts` ("runQaQc + save round-trip: recompute from saved context is identical (AC-02)"), `lib/__tests__/qa-acceptance.test.ts` — "two runQaQc calls on unchanged data give identical results" (new in P-06: repeated data-layer evaluation, JSON identity except `computedAt`) | Pass |
| AC-03 | **Dataset isolation:** a run on dataset A must not read or silently include dataset B's data (points, observations, traverse runs), and saving a run / resolving an issue lands in dataset A only | `lib/__tests__/qa-permissions-scope.test.ts` ("a run/issue from another dataset is invisible: empty list, not-found on get and on the issue list", "a dataset in another project is invisible at every QA call"), `lib/__tests__/qa-runs.test.ts` ("does not read another project's dataset (cross-project isolation)"), `lib/__tests__/qa-acceptance.test.ts` — "dirty dataset B is never read or written by evaluate/save/resolve in A" (new in P-06: B in the **same** project with a duplicate pair, bad sigma, exceeding traverse run and orphan observation under A's codes; A's evaluation sees only A, save+resolve write only A, B's version/points/run list unchanged; B's own evaluation sees all four findings) | Pass |
| AC-04 | Evaluate + save a run: the run and its issues appear in the dataset's run list with all summaries (verdict, per-check status, exact counts), the dataset version does **not** rise; recomputation with the saved parameters on unchanged data gives the same verdict (m9 strength note under AC-02) | `lib/__tests__/qa-runs-save.test.ts` ("saves the run and its issues; version does not move", recompute round-trip above), `lib/__tests__/qa-store.test.ts` ("saves a run, lists it newest-first, and never bumps the version (AC-04/D-61)"), `components/__tests__/qa-panel.test.tsx` ("saves a run, lists it, views it and resolves its issue", "shows staleness when the dataset version moved after saving (D-61)"), `lib/__tests__/qa-acceptance.test.ts` — correction/recheck (new in P-06: duplicate evaluated/saved/acknowledged, data corrected via `updatePoint` at exactly +1 version, re-evaluation on the new version passes with the issue gone, old run still listed on its old version), `e2e/qa-smoke.spec.ts` ("QA/QC panel works end to end in the browser (AC-04)": evaluate → verdict + skipped banner + issue → save → list → view → resolve with note → reload, run and resolution persist) | Pass |
| AC-05 | Saving a run or resolving an issue in an archived dataset or archived project is rejected with a clear error and no write, and evaluation (read) is unaffected; a duplicate run name inside the dataset is rejected without overwrite | `lib/__tests__/qa-runs-save.test.ts` ("archived dataset/project freeze the save with exact errors (AC-05)", "rejects a duplicate run name (case-insensitive) with zero writes"), `lib/__tests__/qa-issues.test.ts` ("archived dataset freezes resolution with the exact F-08 error (AC-05)"), `lib/__tests__/qa-permissions-scope.test.ts` ("reads are never frozen: an archived dataset still evaluates, lists and gets"), `lib/__tests__/qa-acceptance.test.ts` — "resolve in an archived project is frozen with the exact FR-03 error; evaluation still works (AC-05)" (new in P-06) | Pass |
| AC-06 | Verdict aggregation is correct: one `error` issue = check `fail` and run verdict `fail`; warnings only = `pass-with-warnings`; `info` issues only = `pass`; a skipped check (small sample / geographic CRS / disabled / no data) shows `skipped` with a declared reason and counts as neither pass nor fail | `lib/__tests__/qa-checks.test.ts` ("flags missing description/accuracy as info; verdict stays pass", "empty dataset: checks skip with reasons, verdict pass, zero context", "empty dataset with undeclared CRS fails on unit-crs alone", "disabled checks report skipped, never vanish"), `lib/__tests__/qa-checks-proximity.test.ts` (warnings-only `pass-with-warnings`, "group below minimum sample skips declared, never passes silently", "skips on geographic CRS with a declared reason (D-63)"), `lib/__tests__/qa-checks-records.test.ts` (error `fail`, "unmeasurable angular closure is a not-checked warning"), `lib/__tests__/qa-acceptance.test.ts` — geographic CRS at data-layer scale (new in P-06: full `runQaQc` on EPSG:4326, proximity `skipped` with reason, verdict not failed on degrees), `components/__tests__/qa-panel.test.tsx` ("evaluates, shows the fail verdict, skipped checks and grouped issues", "disabling a check shows it skipped by parameters, not passed") | Pass |
| AC-07 | Field can evaluate (evaluate only) and read run records and their issues, and cannot save a run or resolve an issue (explicit refusal); a non-member can neither evaluate, save nor resolve, nor learn details from error messages | `lib/__tests__/qa-permissions.test.ts` (row × role matrix: runQaQc / saveQaRun / resolveQaIssue / viewQaRun, exact denial strings, denied writes leave zero runs/issues and zero bump), `lib/__tests__/qa-permissions-scope.test.ts` (cross-dataset/project exact safe errors, archived reads), `lib/__tests__/qa-store.test.ts` ("Field evaluates and reads but cannot save or resolve (AC-07/D-60)", "a non-member gets exactly the dataset not-found error (AC-07)"), `components/__tests__/qa-panel.test.tsx` ("Field evaluates but sees no save or resolve controls (AC-07)") | Pass |
| AC-08 | Resolution lifecycle: issue `open` → `acknowledged`/`resolved` with note/who/when, issue content never edited; saving run + issues is atomic (failure = zero run and zero issues); neither save nor resolve moves the dataset version | `lib/__tests__/qa-issues.test.ts` ("open → acknowledged → resolved records note/who/when; content immutable; no bump", "open → resolved directly; reopening works; blank note clears the last note", "same-status move is a named error, never a silent no-op", mid-write removal/demotion/archive races), `lib/__tests__/qa-runs-save.test.ts` ("storage failure mid-save leaves zero run and zero issues (atomicity)", "caps stored issues at 500 per check with exact counts (FR-07)" — 600 accuracy errors, 500 stored, counts exact, mid-write races) | Pass |
| AC-09 | **Literal performance:** full QA run (all checks enabled) on 50,000 points under 2,000 ms on the data layer (median of documented runs), with 1k/5k/10k/50k measurements; the UI stays responsive. **True strength (P-07 m9):** the browser check is a 3-point panel evaluation (134 ms in the review reproduction) — it proves the panel path works in a real browser, not 50k UI responsiveness; the large-list UI evidence is the P-07 M3 component test (5,000 fresh issues render one bounded 100-card page), and the 50k number is the data-layer benchmark | `scripts/benchmark-qa.ts` via `npm run bench:qa` (numbers in docs/PS-06-QA-BENCHMARK.md) + `e2e/qa-smoke.spec.ts` ("QA evaluation stays responsive in the browser (AC-09)", 3-point fixture) + `components/__tests__/qa-p07-panel.test.tsx` (M3 bounded fresh-issue DOM) | **Pass on the median — margin documented (see below)** |
| AC-10 | `tsc --noEmit` zero errors, `npm run build` succeeds, all relevant tests 100% green | P-06 run: `npx tsc --noEmit` clean; `npm run build` succeeds; `npm test` 859/859 (98 files) in a complete run (flake note below); `npx playwright test` 11/11 green. **P-07 fix round re-run (2026-12-13):** `npm test` **886/886 (101 files)**, tsc clean, build succeeds, Playwright **11/11**, `npm run bench:qa` PASS (below) | Pass |

**Coverage history (audit first, then fill):** AC-01–AC-08 and
most §8 failure cases were already covered by the P-02–P-05
suites (851 tests), except the gaps below. P-06 added 8 tests
(859 total, 98 files): `lib/__tests__/qa-acceptance.test.ts`
(6: same-project isolation, correction/recheck + staleness,
600-point cluster, geographic-CRS full run, archived-project
resolve, repeated-evaluation determinism),
`components/__tests__/qa-acceptance-panel.test.tsx` (2:
cancellation during save-name entry and during resolution),
and 2 E2E tests in `e2e/qa-smoke.spec.ts` (full panel flow
AC-04, evaluation responsiveness AC-09). The benchmark is new
in P-06 (`scripts/benchmark-qa.ts`, `npm run bench:qa`, also
the fifth part of `npm run bench`). No production code changed
in P-06, and no production bug was found by the acceptance or
E2E work.

Test-run honesty: the full suite reached **859/859** in a
complete run. Other full runs the same day showed 1–2
intermittent failures in pre-existing component tests
(`cogo-panel.test.tsx`, `points-ui.test.tsx` — `findBy`
timeouts under full-suite load on this 1.5-CPU VM, the same
load-artifact class recorded since PS-04); both files pass
targeted and alone (22/22). One early failure was in the new
panel test's own async wait and was fixed in the test.

## AC-09 — PASS on the median, margin documented

The pure checks pass by an order of magnitude (50,000 points:
pure medians 221.94 ms and 197.67 ms in two same-day runs).
The app-layer call the panel makes — scope/role gates,
reading the dataset, building the snapshot, then the checks —
passes on the median at 50,000 points (1,399.34 ms and
1,384.99 ms against the 2,000 ms bar), with every individual
run under the bar in both runs and the slowest at ~91% of
it. The margin is about 1.4×: a pass, not a comfortable one.
The cause is isolated, not guessed: the checks are ~200 ms
of the ~1,390 ms; a same-day probe put the raw Dexie read of
50,000 point records alone at 650–714 ms, and
duplicate-proximity as the dominant check (~175 ms of the
pure layer). D-62 set the bar knowing the 50k read measured
~700 ms in PS-02. Nothing was tuned in P-06; the snapshot
read and the proximity index build are the levers, recorded
for the P-07 review. The quadratic stress shape (5,000
points in a 0.04 m patch: pure median 1,558.88 ms, second
run 1,669.03 ms) is documented in the benchmark doc; the
bar is not claimed for that shape at 50,000 points, which
was not measured. Full numbers, both runs, method and
limits in docs/PS-06-QA-BENCHMARK.md. AC-09 is recorded as
**met on the median, margin documented**.

**P-07 fix round (2026-12-13):** the review rejected the
quadratic stress shape (M2) and unpaginated fresh-issue
rendering (M3). After the dual-tree proximity rewrite
(rbush removed) and indexed snapshot reads, two bench runs
measured: realistic 50,000 app-layer medians **991.16 ms**
(range 942.52–1,307.86) and **1,224.82 ms** (range
1,137.88–1,586.79) — PASS, margin ~1.6–2×; pure medians
232.40 / 270.90 ms; stress 5,000 in the 0.04 m patch
**35.41 / 48.76 ms** (was 1,558.88 / 1,669.03) and stress
50,000 **237.50 / 340.81 ms** pure (was extrapolated
~100 s, unmeasured) — one exact cluster asserted at both
sizes. Full tables in docs/PS-06-QA-BENCHMARK.md.

## §8 failure cases — outcomes

| Failure case | Proving test(s) | Outcome |
|---|---|---|
| Empty dataset | `lib/__tests__/qa-checks.test.ts` — "empty dataset: checks skip with reasons, verdict pass, zero context"; `lib/__tests__/qa-runs.test.ts` — "empty dataset completes with declared skips; undeclared CRS is an error (D-63)" | Completes, zero context. With a declared CRS **all** checks skip including `unit-crs` (§5.3; aligned in P-07 m1 — it previously reported `unit-crs: pass`); empty + undeclared CRS still fails on `unit-crs` (D-63). Pass |
| Dataset with no declared CRS | `lib/__tests__/qa-checks.test.ts` — "undeclared dataset CRS is a dataset-level error", "empty dataset with undeclared CRS fails on unit-crs alone"; `lib/__tests__/qa-checks-proximity.test.ts` — "runs on recorded numbers when the CRS is undeclared (D-63)" | `unit-crs` error, other checks run on recorded numbers. Pass |
| Geographic CRS (EPSG:4326) with proximity | `lib/__tests__/qa-checks-proximity.test.ts` — "skips on geographic CRS with a declared reason (D-63)"; `lib/__tests__/qa-acceptance.test.ts` — full `runQaQc` on EPSG:4326 (new in P-06) | Proximity `skipped` with reason, verdict not failed on degrees. Pass |
| Elevation group below minimum sample | `lib/__tests__/qa-checks-proximity.test.ts` — "group below minimum sample skips declared, never passes silently" | Declared skip, never a silent pass. Pass |
| All elevations identical (MAD = 0), one value off the median | `lib/__tests__/qa-checks-proximity.test.ts` — "MAD = 0: a value off the median is an unbounded-score issue" | Issue with `modifiedZScore: null` + `madZero: true`, JSON-safe. Pass |
| Null elevations mixed with values | `lib/__tests__/qa-checks-proximity.test.ts` — "null elevations are filtered, not counted as zero" | Deterministic filtering. Pass |
| Chained proximity cluster (A-B-C) | `lib/__tests__/qa-checks-proximity.test.ts` — "chains A-B-C into one cluster; far point stays out" | One connected-component cluster. Pass |
| Huge cluster over the storage cap (exact count, capped storage declared) | `lib/__tests__/qa-acceptance.test.ts` — "600 points at one location are one cluster issue, memberCount exact, affected capped at 50" (new in P-06); `lib/__tests__/qa-runs-save.test.ts` — "caps stored issues at 500 per check with exact counts (FR-07)" | One cluster issue, `memberCount` 600 exact, affected capped at 50; 600 accuracy issues → 500 stored, counts exact. Pass |
| Point exactly at the radius; value exactly at the accuracy limit (§5.4 equality) | `lib/__tests__/qa-checks-proximity.test.ts` — "distance exactly at the radius IS proximity (§5.4 equality)"; `lib/__tests__/qa-checks.test.ts` — "combined sigma on the limit passes; above it is an error"; `lib/__tests__/qa-checks-records.test.ts` — "exactly 1:5,000 and perfect pass" | Equality rule as declared in §5.4. Pass |
| Traverse run with unmeasurable angular closure | `lib/__tests__/qa-checks-records.test.ts` — "unmeasurable angular closure is a not-checked warning" | Warning, never a claimed pass. Pass |
| Orphan-target observation; observation pointing at an archived point | `lib/__tests__/qa-checks-records.test.ts` — "consistent observation passes; orphan target warns", "pointId to archived vs missing points are distinguished" | Warning with declared reason. Pass |
| Check parameter out of bounds | `lib/__tests__/qa-checks.test.ts` — "rejects out-of-bounds parameters with the named error"; `lib/__tests__/qa-runs.test.ts` — "records normalized parameters and rejects invalid ones by name (§5.3)"; `components/__tests__/qa-panel.test.tsx` — "invalid parameter text surfaces by name and exits working state" | Named error before any check, no partial run. Pass |
| Check disabled by parameters | `lib/__tests__/qa-checks.test.ts` — "disabled checks report skipped, never vanish"; `lib/__tests__/qa-store.test.ts` — "parameter edits clear the result; disabling a check skips it by name" | `skipped` with reason in the summary. Pass |
| Save/resolve in archived dataset or project | `lib/__tests__/qa-runs-save.test.ts`, `lib/__tests__/qa-issues.test.ts`, `lib/__tests__/qa-acceptance.test.ts` (archived-project resolve, new in P-06) | Exact F-08/FR-03 freeze errors, zero writes, evaluation unaffected. Pass |
| Duplicate run name | `lib/__tests__/qa-runs-save.test.ts` — "rejects a duplicate run name (case-insensitive) with zero writes" | Rejected, no overwrite. Pass |
| Lost connection during run save | `lib/__tests__/qa-runs-save.test.ts` — "storage failure mid-save leaves zero run and zero issues (atomicity)" | A `Result` error, no partial run, no orphan issues. Pass |
| Cancellation during save-name entry | `components/__tests__/qa-acceptance-panel.test.tsx` — "abandoning save-name entry writes nothing; saving afterwards still works", "cancelling the resolution form leaves the issue open and unwritten" (new in P-06; the save form has no Cancel button, so abandonment is the shape) | Zero run rows, zero issue rows; evaluation not consumed. Pass |
