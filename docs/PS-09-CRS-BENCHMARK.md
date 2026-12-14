# CRS benchmark — SURVEM-PS-09 (P-07, AC-09 literal)

Date: **2026-12-14**. Environment: Node v24.22.1, npm 10.9.4,
Vitest 5.1.2, Playwright 1.65.2, headless Chromium, proj4
2.23.0 (pinned, D-96), parameter set `crs-params-v1`.
Data-layer numbers are under Node on this VM (1.5 shared
CPUs, 6 GB RAM) — a slow, noisy harness, not a fast machine;
treat the numbers as order of magnitude, not a performance
promise. Everything below is a result that was actually run;
nothing is claimed from a run that did not happen.

Run with `npm run bench:crs` (`scripts/benchmark-crs.ts`,
vite-node; NOT part of `npm test`), or as the eighth part of
`npm run bench`. Shared harness in `scripts/bench-common.ts`
(`median`, `timed`, `SIZES`).

## What is measured, honestly

AC-09's bars, exactly as written (§8, D-104), at 50,000
points with measurements at 1k/5k/10k/50k (Engineering Truth
§11): a complete batch conversion (any catalog pair) under
2,000 ms median, and a complete converted export (conversion
+ serialization + SHA-256 + record) under 2,000 ms median.

- **Batch conversion** times `convertBatch`
  (lib/crs-engine.ts, the pure engine) for **all six directed
  pairs** of the three-CRS catalog — "any pair" measured
  literally, including the Egypt 1907 pairs. Those are
  readout-leg conversions: allowed with the permanent
  unvalidated warning. Converted **export** touching
  EPSG:22992 stays blocked for every role until owner
  ground-truth validation (D-99) — control points have not
  been supplied and none are fabricated here — so no Egypt
  1907 export series exists to measure.
- **Converted export** times `generateExport`
  (lib/export-runs.ts — the exact call the panel makes) for
  the two eligible directions that can leave the system: KML
  from a UTM dataset (EPSG:32636 → EPSG:4326, the D-68
  amendment) and tabular CSV from a geographic dataset
  (EPSG:4326 → EPSG:32636), over a seeded Dexie dataset
  (fake-indexeddb under Node, the PS-01/PS-02 bench harness):
  scope/role gates, consistent snapshot read, assessment
  (including the D-103 conversion-failure check),
  serialization, UTF-8 encoding, SHA-256, and the
  export-record write with its §4.3 conversion context.
  Browser download time is not in the bar and is not
  measured; the real-browser check is
  `e2e/crs-smoke.spec.ts` on a 2-point fixture (full CRS
  journey 16,296 ms wall including project/dataset/point
  creation through the UI — an anti-freeze check, not a 50k
  UI proof; the panel has no bulk entry path for 50,000
  points).

Data shape: one geographic grid near Cairo (lon 30.2°E+,
lat 29.8°N+, ~10 m spacing, inside the intersection of all
three validity ranges), expressed in each CRS through the
engine itself at seed time (untimed), with description,
recorded accuracy, and orthometric elevation on every
exported point. Seeding bypasses the data-layer validators
(bulkAdd of shape-valid records, PS-01 bench pattern) and is
not timed.

Every timed run asserts its result afterwards, outside the
timed interval: batch success/failure counts, §4.1 context,
identical coordinate checksum across runs (D-105); export
record count, §4.3 conversion context, file size, SHA-256
recomputed over the returned bytes, Placemark/row counts,
first/last codes, conversion header line, identical hash
across runs, and zero dataset-version movement (D-94). A
fast wrong answer fails the bench. 5 runs per size/series,
interleaved across series with the series order rotating
every round (the first timed series after a round's export
assertions absorbs their GC debt; a fixed order billed that
debt to one series — observed as a ~740 ms median on a
~100 ms series before rotation), reported per run in the
script output and as median + range below.

## The bar failed first, and what fixed it

The first two runs of this benchmark (before the fix below)
**failed AC-09** on converted KML export at 50,000 points:
median **1,992.56 ms** (range 1,928.65–2,195.06) in one run
and **2,132.33 ms** (range 2,067.43–2,332.47) in the next —
a median over the bar is a failure, not noise to average
away. Profiling showed three costs, all fixed with
byte-identical output (converted KML content length
38,239,389 bytes before and after; full suite green):

1. `convertBatch` rebuilt a §4.1 context and re-resolved
   proj4 converters through string cache keys **per point**.
   The engine now resolves the route's three leg converters
   once (`legsFor`) and converts values on them; same
   definitions, same legs, same refinement, same results.
2. One generation batch-converted the same snapshot
   **twice**: assessment for the D-103 failure check, then
   the writer for the file. `convertExportSnapshotPoints`
   memoizes that pure conversion per snapshot object
   (WeakMap, keyed by selection parameters + route).
3. The KML writer rebuilt the constant conversion
   ExtendedData prefix (4 entries, XML-escaped) **per
   Placemark** — 200,000 redundant calls at 50k. It is built
   once per file.

No parameter, tolerance, validity range, or file content
changed. The Egypt 1907 block (D-99) is untouched.

## Numbers — first post-fix run (`npm run bench:crs`, 2026-12-14)

| Points | Series | Median | Range | Bar at 50k | Verdict |
|---|---|---|---|---|---|
| 1,000 | batch EPSG:4326->EPSG:32636 | 1.07 ms | 0.98–1.89 ms | — | — |
| 1,000 | batch EPSG:32636->EPSG:4326 | 2.09 ms | 1.74–7.25 ms | — | — |
| 1,000 | batch EPSG:4326->EPSG:22992 | 2.17 ms | 1.46–12.00 ms | — | — |
| 1,000 | batch EPSG:22992->EPSG:4326 | 6.80 ms | 5.43–13.19 ms | — | — |
| 1,000 | batch EPSG:32636->EPSG:22992 | 3.61 ms | 3.12–6.52 ms | — | — |
| 1,000 | batch EPSG:22992->EPSG:32636 | 6.76 ms | 6.22–50.57 ms | — | — |
| 1,000 | export kml EPSG:32636->EPSG:4326 | 22.65 ms | 19.66–50.96 ms | — | — |
| 1,000 | export csv EPSG:4326->EPSG:32636 | 23.95 ms | 21.61–54.05 ms | — | — |
| 5,000 | batch EPSG:4326->EPSG:32636 | 5.18 ms | 5.12–9.91 ms | — | — |
| 5,000 | batch EPSG:32636->EPSG:4326 | 9.23 ms | 9.02–10.78 ms | — | — |
| 5,000 | batch EPSG:4326->EPSG:22992 | 8.30 ms | 7.71–12.45 ms | — | — |
| 5,000 | batch EPSG:22992->EPSG:4326 | 29.65 ms | 27.12–36.65 ms | — | — |
| 5,000 | batch EPSG:32636->EPSG:22992 | 16.50 ms | 15.75–22.22 ms | — | — |
| 5,000 | batch EPSG:22992->EPSG:32636 | 32.46 ms | 30.96–41.15 ms | — | — |
| 5,000 | export kml EPSG:32636->EPSG:4326 | 108.26 ms | 98.33–155.17 ms | — | — |
| 5,000 | export csv EPSG:4326->EPSG:32636 | 103.92 ms | 93.17–117.46 ms | — | — |
| 10,000 | batch EPSG:4326->EPSG:32636 | 9.64 ms | 9.49–9.97 ms | — | — |
| 10,000 | batch EPSG:32636->EPSG:4326 | 17.32 ms | 17.11–18.22 ms | — | — |
| 10,000 | batch EPSG:4326->EPSG:22992 | 14.87 ms | 14.77–15.19 ms | — | — |
| 10,000 | batch EPSG:22992->EPSG:4326 | 57.15 ms | 54.63–60.96 ms | — | — |
| 10,000 | batch EPSG:32636->EPSG:22992 | 30.82 ms | 30.69–32.65 ms | — | — |
| 10,000 | batch EPSG:22992->EPSG:32636 | 63.02 ms | 61.65–76.38 ms | — | — |
| 10,000 | export kml EPSG:32636->EPSG:4326 | 214.67 ms | 202.61–232.63 ms | — | — |
| 10,000 | export csv EPSG:4326->EPSG:32636 | 199.14 ms | 193.91–347.04 ms | — | — |
| 50,000 | batch EPSG:4326->EPSG:32636 | 51.14 ms | 48.34–51.75 ms | <2,000 ms | **PASS** |
| 50,000 | batch EPSG:32636->EPSG:4326 | 92.33 ms | 89.79–806.83 ms | <2,000 ms | **PASS** |
| 50,000 | batch EPSG:4326->EPSG:22992 | 78.47 ms | 74.89–98.29 ms | <2,000 ms | **PASS** |
| 50,000 | batch EPSG:22992->EPSG:4326 | 285.19 ms | 273.25–892.52 ms | <2,000 ms | **PASS** |
| 50,000 | batch EPSG:32636->EPSG:22992 | 161.95 ms | 158.15–197.49 ms | <2,000 ms | **PASS** |
| 50,000 | batch EPSG:22992->EPSG:32636 | 321.69 ms | 312.79–324.94 ms | <2,000 ms | **PASS** |
| 50,000 | export kml EPSG:32636->EPSG:4326 | 1865.49 ms | 1806.99–1987.10 ms | <2,000 ms | **PASS** |
| 50,000 | export csv EPSG:4326->EPSG:32636 | 1207.89 ms | 1122.16–1462.53 ms | <2,000 ms | **PASS** |

## Numbers — second post-fix run (same day, same command)

| Points | Series | Median | Range | Bar at 50k | Verdict |
|---|---|---|---|---|---|
| 1,000 | batch EPSG:4326->EPSG:32636 | 1.08 ms | 0.91–2.01 ms | — | — |
| 1,000 | batch EPSG:32636->EPSG:4326 | 2.30 ms | 1.79–32.22 ms | — | — |
| 1,000 | batch EPSG:4326->EPSG:22992 | 2.66 ms | 1.43–19.38 ms | — | — |
| 1,000 | batch EPSG:22992->EPSG:4326 | 6.50 ms | 5.90–39.69 ms | — | — |
| 1,000 | batch EPSG:32636->EPSG:22992 | 4.60 ms | 3.19–11.38 ms | — | — |
| 1,000 | batch EPSG:22992->EPSG:32636 | 6.41 ms | 6.10–11.07 ms | — | — |
| 1,000 | export kml EPSG:32636->EPSG:4326 | 32.73 ms | 23.76–92.07 ms | — | — |
| 1,000 | export csv EPSG:4326->EPSG:32636 | 38.10 ms | 19.77–68.26 ms | — | — |
| 5,000 | batch EPSG:4326->EPSG:32636 | 5.30 ms | 4.90–9.68 ms | — | — |
| 5,000 | batch EPSG:32636->EPSG:4326 | 8.98 ms | 8.66–9.43 ms | — | — |
| 5,000 | batch EPSG:4326->EPSG:22992 | 7.77 ms | 7.62–12.58 ms | — | — |
| 5,000 | batch EPSG:22992->EPSG:4326 | 29.48 ms | 26.55–38.05 ms | — | — |
| 5,000 | batch EPSG:32636->EPSG:22992 | 16.97 ms | 15.80–19.83 ms | — | — |
| 5,000 | batch EPSG:22992->EPSG:32636 | 34.90 ms | 30.60–56.14 ms | — | — |
| 5,000 | export kml EPSG:32636->EPSG:4326 | 103.82 ms | 101.65–127.92 ms | — | — |
| 5,000 | export csv EPSG:4326->EPSG:32636 | 108.68 ms | 95.56–232.39 ms | — | — |
| 10,000 | batch EPSG:4326->EPSG:32636 | 10.92 ms | 10.62–11.64 ms | — | — |
| 10,000 | batch EPSG:32636->EPSG:4326 | 17.28 ms | 16.78–18.61 ms | — | — |
| 10,000 | batch EPSG:4326->EPSG:22992 | 17.47 ms | 16.88–17.84 ms | — | — |
| 10,000 | batch EPSG:22992->EPSG:4326 | 57.03 ms | 54.23–59.49 ms | — | — |
| 10,000 | batch EPSG:32636->EPSG:22992 | 31.21 ms | 30.69–33.83 ms | — | — |
| 10,000 | batch EPSG:22992->EPSG:32636 | 63.35 ms | 62.32–66.14 ms | — | — |
| 10,000 | export kml EPSG:32636->EPSG:4326 | 220.04 ms | 205.06–228.60 ms | — | — |
| 10,000 | export csv EPSG:4326->EPSG:32636 | 209.79 ms | 202.89–361.99 ms | — | — |
| 50,000 | batch EPSG:4326->EPSG:32636 | 49.10 ms | 45.60–55.43 ms | <2,000 ms | **PASS** |
| 50,000 | batch EPSG:32636->EPSG:4326 | 89.86 ms | 86.89–722.13 ms | <2,000 ms | **PASS** |
| 50,000 | batch EPSG:4326->EPSG:22992 | 76.50 ms | 75.79–83.50 ms | <2,000 ms | **PASS** |
| 50,000 | batch EPSG:22992->EPSG:4326 | 282.20 ms | 277.08–853.84 ms | <2,000 ms | **PASS** |
| 50,000 | batch EPSG:32636->EPSG:22992 | 158.86 ms | 157.85–162.37 ms | <2,000 ms | **PASS** |
| 50,000 | batch EPSG:22992->EPSG:32636 | 320.06 ms | 315.37–328.05 ms | <2,000 ms | **PASS** |
| 50,000 | export kml EPSG:32636->EPSG:4326 | 1697.57 ms | 1534.43–1969.37 ms | <2,000 ms | **PASS** |
| 50,000 | export csv EPSG:4326->EPSG:32636 | 1240.23 ms | 1200.03–1281.66 ms | <2,000 ms | **PASS** |

## Reading the numbers

- Batch conversion is comfortably inside the bar for every
  pair (worst 50k median 321.69 ms, EPSG:22992 → EPSG:32636 —
  the pair with datum shift plus pivot refinement on both
  legs). Occasional individual runs near ~800–900 ms are VM
  noise/GC debt landing in whichever series runs first that
  round; the rotation spreads them and the medians are
  stable across both runs.
- Converted CSV export passes with margin (50k medians
  1,207.89 / 1,240.23 ms).
- Converted KML export passes but **thinly**: 50k medians
  1,865.49 / 1,697.57 ms against the 2,000 ms bar, with
  individual runs up to 1,987.10 / 1,969.37 ms. The file is
  ~38 MB at 50k (per-point ExtendedData including the
  conversion context), and snapshot read + serialization +
  UTF-8 + SHA-256 of 38 MB under fake-indexeddb on this VM
  is most of the cost — conversion itself is ~90 ms of it.
  On a slower or busier machine this series could cross the
  bar again; that is declared here, not hidden, and P-08
  review should weigh it. Nothing in the bar was relaxed to
  make it pass.

## Fix-round run (P-08 review m4, 2026-12-14)

Two changes: (1) the benchmark now **exits nonzero when any
50k median is at/over the bar** — previously it printed FAIL
beside a green process; (2) byte-identical KML/export
optimizations: points decorate-sort (each code lower-cased
once, same ordering), Placemark string concatenation with
run-length caches for the ExtendedData suffix / escaped
description / formatted elevation (no per-point key strings
or arrays), lone-surrogate counting without materializing
the content-bound cell array, and index joins instead of
code-keyed maps. Exact-content suites stayed green; the
only KML byte change in the round is the m5 sigma
declaration in the Document description. An isolated
50k serialize profile moved from ~300 ms to ~190 ms median;
the remaining export cost is dominated by the
fake-indexeddb snapshot read plus UTF-8/SHA-256 of the
~38 MB file, which no writer change can remove.

First fix-round run: KML 50k median 1,914.22 ms
(range 1,867.72–2,059.38 — one run over the bar, median
passes), CSV 1,179.05 ms. Second run (after the run-length
cache replaced a key-join cache):

| Points | Series | Median | Range | Bar at 50k | Verdict |
|---|---|---|---|---|---|
| 50,000 | batch EPSG:4326->EPSG:32636 | 72.57 ms | 72.04–106.09 ms | <2,000 ms | **PASS** |
| 50,000 | batch EPSG:32636->EPSG:4326 | 122.75 ms | 114.78–763.27 ms | <2,000 ms | **PASS** |
| 50,000 | batch EPSG:4326->EPSG:22992 | 104.26 ms | 99.34–676.11 ms | <2,000 ms | **PASS** |
| 50,000 | batch EPSG:22992->EPSG:4326 | 308.31 ms | 296.90–899.27 ms | <2,000 ms | **PASS** |
| 50,000 | batch EPSG:32636->EPSG:22992 | 187.90 ms | 185.94–196.24 ms | <2,000 ms | **PASS** |
| 50,000 | batch EPSG:22992->EPSG:32636 | 343.45 ms | 340.89–350.29 ms | <2,000 ms | **PASS** |
| 50,000 | export kml EPSG:32636->EPSG:4326 | 1852.13 ms | 1675.88–1979.11 ms | <2,000 ms | **PASS** |
| 50,000 | export csv EPSG:4326->EPSG:32636 | 1163.96 ms | 1114.49–1750.14 ms | <2,000 ms | **PASS** |

Exit code 0 with `done — all AC-09 bars PASS`. The KML
margin is still thin (~7% on the median in this run) and
VM-noise-sensitive; that is declared, not hidden. The bar
was not relaxed.
