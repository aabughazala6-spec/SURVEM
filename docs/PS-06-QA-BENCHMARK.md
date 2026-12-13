# QA/QC benchmark — SURVEM-PS-06 (P-06, AC-09)

Date: **2026-12-13**. Environment: Node v24.22.1, npm 10.9.4,
Vitest 2.1.9, Playwright 1.65.2, headless Chromium. Data-layer
numbers are under Node on this VM (1.5 shared CPUs, 6 GB RAM) —
a slow, noisy harness, not a fast machine; treat the numbers as
order of magnitude, not a performance promise. Everything below
is a result that was actually run; nothing is claimed from a
run that did not happen.

Run with `npm run bench:qa` (`scripts/benchmark-qa.ts`,
vite-node; NOT part of `npm test`), or as the fifth part of
`npm run bench`. Shared harness in `scripts/bench-common.ts`
(`median`, `timed`, `SIZES`).

## What is measured, honestly

AC-09's bar, exactly as written (§8, D-62): a full QA run
(all checks enabled) on 50,000 points under 2,000 ms on the
data layer (median of documented runs), with measurements at
1k/5k/10k/50k; the UI stays responsive. Save and resolve are
not in the bar, so they are not timed.

Two layers are timed, both reported:

- **Pure** — `runQaChecks` from `lib/qa-checks.ts` over an
  in-memory snapshot (the nine checks, no Dexie).
- **App-layer** — `runQaQc` from `lib/qa-runs.ts` over a
  seeded Dexie dataset (fake-indexeddb under Node, the
  PS-01/PS-02 bench harness): scope/role gates, reading the
  dataset's points/observations/traverse runs, building the
  snapshot, then the same pure checks. D-62 says the bar
  accounts for the reading plus all the checks, and this is
  the call the panel makes — so the app-layer number is the
  literal AC-09 number.

Data shape (realistic, documented in the script header):
points on a 10 m grid over a survey area (EPSG:22992),
description + recorded accuracy + orthometric elevation on
every point, planted findings at a normal density — every
100th point 0.03 m from its predecessor (duplicate-proximity
pair, 1%), every 1,000th with sigmaE 0.2 m (accuracy error),
every 5,000th with a 130 m elevation among ~100 m neighbours
(MAD outlier) — plus n/10 consistent total-station
observations and 20 traverse runs (half exceeding closure
tolerances), so all nine checks do real work. Every timed run
asserts the result (examined count, proximity and accuracy
issue counts, fail verdict). Seeding bypasses the data-layer
validators (bulkAdd of shape-valid records, PS-01 bench
pattern) and is not timed. 5 runs per size, reported per run
with median and range.

## Numbers — first run (`npm run bench:qa`, 2026-12-13)

| Points | Layer | Median | Range | Bar | Verdict |
|---|---|---|---|---|---|
| 1,000 | pure | 4.17 ms | 4.02–30.48 ms | — | — |
| 1,000 | app-layer | 35.74 ms | 29.87–57.68 ms | — | — |
| 5,000 | pure | 33.72 ms | 18.05–79.52 ms | — | — |
| 5,000 | app-layer | 201.44 ms | 108.18–234.99 ms | — | — |
| 10,000 | pure | 38.86 ms | 31.88–43.39 ms | — | — |
| 10,000 | app-layer | 214.49 ms | 203.80–230.15 ms | — | — |
| 50,000 | pure | 221.94 ms | 204.67–300.72 ms | < 2,000 ms | PASS |
| 50,000 | app-layer | 1,399.34 ms | 1,340.27–1,815.90 ms | < 2,000 ms | PASS |

Individual app-layer runs at 50,000: 1,399.34 / 1,383.51 /
1,340.27 / 1,463.55 / 1,815.90 ms — every run under the bar,
the slowest at 91% of it. The median margin is about 1.4×:
a pass, not a comfortable one.

A second run the same day (the canonical verification run,
after the full test suite, build and Playwright, alone)
measured:

| Points | Layer | Median | Range | Bar | Verdict |
|---|---|---|---|---|---|
| 1,000 | pure | 8.60 ms | 3.70–28.53 ms | — | — |
| 1,000 | app-layer | 37.26 ms | 29.65–46.45 ms | — | — |
| 5,000 | pure | 24.76 ms | 23.79–33.19 ms | — | — |
| 5,000 | app-layer | 132.64 ms | 100.74–224.70 ms | — | — |
| 10,000 | pure | 35.28 ms | 33.24–53.53 ms | — | — |
| 10,000 | app-layer | 203.16 ms | 197.70–273.42 ms | — | — |
| 50,000 | pure | 197.67 ms | 194.68–297.63 ms | < 2,000 ms | PASS |
| 50,000 | app-layer | 1,384.99 ms | 1,286.46–1,816.07 ms | < 2,000 ms | PASS |

Individual app-layer runs at 50,000 in that run: 1,416.81 /
1,384.99 / 1,287.00 / 1,286.46 / 1,816.07 ms — again every
run under the bar, again one run at ~91% of it. The two
medians (1,399.34 and 1,384.99 ms) agree; the margin is
consistently about 1.4×, not comfortable.

## Where the app-layer time goes

The checks themselves are ~222 ms of the ~1,399 ms median at
50,000 points. The rest is reading and materializing the
dataset from fake-indexeddb under Node. A same-day probe
(points-only snapshot, each check alone, mean of 3) put the
raw Dexie read of 50,000 point records at 650–714 ms, and
duplicate-proximity as the dominant check at ~175 ms of the
pure layer (rbush build + neighbour search over 50,000
points; next is z-outlier at ~79 ms, mostly the elevation
sort). Real-browser IndexedDB is a different implementation
and was not measured at this size (the panel has no bulk
entry path for 50,000 points), so no browser number at 50k
is claimed. D-62 anticipated this shape: its bar was set
knowing the 50k read alone measured ~700 ms in PS-02.

Nothing was tuned in P-06. If the owner wants headroom
rather than a pass, the levers are the snapshot read (the
app layer reads every point/observation/traverse record of
the dataset in full) and the proximity index build — both
production changes, recorded here for the P-07 review
exactly as PS-04 and PS-05 recorded their AC-09 findings.

## Stress shape — documented, not barred

The P-02 honest note: duplicate-proximity neighbour-pair
enumeration is quadratic when a huge crowd sits mutually
within the radius, despite rbush — the index returns the
whole crowd for every point, and pairs are then enumerated.
The spec risk table (§10.2) accepts this shape (one issue
per cluster + storage cap), and AC-09's bar is the realistic
run above. The benchmark times the pure layer on 5,000
distinct points inside a 0.04 m × 0.04 m patch (every point
within the 0.05 m radius of nearly every other): median
**1,558.88 ms** (range 1,465.03–1,562.44 ms, 3 runs; second
run median 1,669.03 ms, range 1,620.11–2,337.73 ms), one
cluster issue of 5,000 members — against 33.72 ms median for
the realistic 5,000-point shape. Pair count grows with the
square of the crowd, so the same shape at 50,000 points
would enumerate ~100× the pairs; that size was **not**
measured and the 2,000 ms bar is **not** claimed for it.
A dataset that is genuinely 50,000 points in a 4 cm patch
is a data catastrophe the check would still report correctly
(one cluster issue, exact count) — slowly. Recorded for
P-07, not hidden.

## Browser check (AC-09 responsiveness half)

`e2e/qa-smoke.spec.ts` — "QA evaluation stays responsive in
the browser (AC-09)": the duplicate-pair dataset evaluated
through the real panel in headless Chromium, click-to-result
measured at 141 ms and 153 ms across two runs (includes Playwright action +
render + assertion polling, not just compute). The page
stayed drivable throughout; the anti-freeze bound in the
spec is 30 s.

## Verdict

AC-09 is recorded as **met on the median** at 50,000 points
on both layers (pure medians 221.94 / 197.67 ms, app-layer
medians 1,399.34 / 1,384.99 ms against the 2,000 ms bar,
every individual app-layer run under the bar in both runs),
with the ~1.4× app-layer margin, the read-dominated cost
split, and the quadratic stress shape documented above —
not hidden.

## P-07 review-fix re-run (2026-12-13, after M2/m8)

The P-07 review rejected the quadratic stress shape above
against FR-02 (M2) and the full archived-record
materialization (m8). Fixes: proximity components are now
discovered by dual-tree traversal over a hand-written
kd-tree index with exact closest-pair per cluster
(`lib/qa-proximity-clusters.ts`; **rbush removed** — spec
§10.4), and evaluation reads active records by index with
archived ids/counts only, inside one read transaction
(M5/m8). The benchmark stress section now times **both**
5,000 and 50,000 points in the 0.04 m patch and asserts the
correct answer (one cluster, exact member count) at both
sizes. Two post-fix runs, same day, alone:

| Points | Layer | Run 1 median (range) | Run 2 median (range) | Bar |
|---|---|---|---|---|
| 1,000 | pure | — | 24.99 ms (6.46–28.49) | — |
| 1,000 | app-layer | — | 37.25 ms (25.00–73.55) | — |
| 5,000 | pure | — | 38.86 ms (29.00–67.01) | — |
| 5,000 | app-layer | 131.20 ms (76.90–179.78) | 156.59 ms (132.48–215.00) | — |
| 10,000 | pure | 43.06 ms (32.36–52.60) | 59.84 ms (45.03–69.22) | — |
| 10,000 | app-layer | 165.45 ms (149.25–177.16) | 250.00 ms (205.74–368.86) | — |
| 50,000 | pure | 232.40 ms (222.57–346.68) | 270.90 ms (269.16–413.66) | < 2,000 ms PASS |
| 50,000 | app-layer | 991.16 ms (942.52–1,307.86) | 1,224.82 ms (1,137.88–1,586.79) | < 2,000 ms PASS |
| 5,000 stress | pure | 35.41 ms (23.44–47.43) | 48.76 ms (25.60–85.95) | documented shape |
| 50,000 stress | pure | 237.50 ms (235.02–275.78) | 340.81 ms (323.68–350.24) | documented shape |

Stress shape, before → after: 5,000 points in the patch
1,558.88 / 1,669.03 ms → 35.41 / 48.76 ms (~35×); the
50,000-point shape that extrapolated to ~100 s now measures
237.50 / 340.81 ms pure — inside the same 2,000 ms line,
though no bar is claimed for it. The realistic 50,000-point
app-layer median moved 1,399.34 / 1,384.99 ms → 991.16 /
1,224.82 ms (margin ~1.6–2×; the benchmark has no archived
records, so the m8 indexed-read change is not what moved
this number — run-to-run VM noise and the proximity rewrite
are; reported as measured, not attributed beyond that).
AC-09 remains **met on the median**, now with the stress
shape measured at full size instead of extrapolated.
