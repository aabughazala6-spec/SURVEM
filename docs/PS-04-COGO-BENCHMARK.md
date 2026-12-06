# COGO benchmark — SURVEM-PS-04 (P-06, AC-09; P-07 fixes)

Date: **2026-12-06**. Environment: Node v24.22.1, npm 10.9.4,
Vitest 2.1.9, Playwright 1.65.2, headless Chromium. Data-layer
numbers are pure functions under Node on this VM (1.5 shared
CPUs, 6 GB RAM) — a slow, noisy harness, not a fast machine;
treat the numbers as order of magnitude, not a performance
promise. Everything below is a result that was actually run;
nothing is claimed from a run that did not happen.

The P-06 numbers (below, "P-06 — canonical run") recorded
AC-09 as FAILED: the 50k polygon took ~18.6 s under the
§5.3 pairwise check. The P-07 fixes amended §5.3 to a
bounding-box pre-filter with a uniform grid index and
re-implemented `polygon()` — the "P-07 fixes" numbers below
are the same benchmark after that change, and AC-09 now
**passes**. Both runs are kept: the P-06 run is the evidence
for the finding, the P-07 run is the evidence for the fix.

Run with `npm run bench:cogo` (`scripts/benchmark-cogo.ts`,
vite-node; NOT part of `npm test`), or as the third half of
`npm run bench`. Shared harness in `scripts/bench-common.ts`
(median of 3, `timed`).

## What is measured, honestly

- **Single calls** (`inverse` / `forward` / `angle`): a loop of
  100,000 calls per function, median of 3 loop runs, reported
  per call. The AC-09 bar is < 5 ms per single call.
- **Polygon** (area + perimeter + centroid): convex rings of
  1k / 5k / 10k / 50k vertices (median of 3 runs), data-layer
  only — the pure `polygon()` function under Node, no Dexie, no
  browser. The AC-09 bar is < 100 ms at 50k vertices. The ring
  is points on a circle (radius 1,000 m), so it is convex and
  the self-intersection check finds nothing — it must examine
  every pair, the worst case for the check. Ring geometry is
  built outside the timed sections; its build time is not
  measured. Each run asserts the area is π·1000² within 0.1%
  and the centroid is the circle centre within 1 mm.
- **The check, separately**: the same ring through a
  hand-rolled shoelace-only baseline in the benchmark script
  (the same area/perimeter/centroid math, no O(n²) check), so
  the check cost is `polygon() − baseline`. The baseline is
  verified to agree with `polygon()`'s area on every run.

## Numbers — P-07 fixes (`npm run bench:cogo`, 2026-12-06 — canonical run)

Same benchmark, same harness, after the §5.3 amendment
(bounding-box pre-filter with a uniform grid index) and the
`polygon()` re-implementation. The check is now a grid index:
each edge is bucketed into every cell its bounding box
overlaps (cell size = the largest box extent, so each box
spans at most 2×2 cells), and only pairs sharing a cell reach
the exact segment test — the verdict is identical to testing
every non-adjacent pair. Two further costs surfaced while
profiling and were fixed in the same change: the
string-keyed "distinct vertices" `Set` (50k template strings,
52–120 ms on its own — replaced by an early-exit numeric
check that stops at 3 distinct points) and the flat numeric
grid key (`cx · 2³² + cy` — neighbouring cells collide into
one bucket past 2⁵³, so one edge can be inserted twice; the
pair loop skips `i === j`).

| Call | Per call (median) | Bar < 5 ms |
|---|---|---|
| `inverse` | 0.0955 µs (0.0001 ms) | PASS |
| `forward` | 0.1242 µs (0.0001 ms) | PASS |
| `angle` | 0.3187 µs (0.0003 ms) | PASS |

| Vertices | `polygon()` full | Shoelace-only | Check cost | Bar < 100 ms |
|---|---|---|---|---|
| 1,000 | 1.2 ms | 0.1 ms | 1.2 ms | PASS |
| 5,000 | 6.2 ms | 0.2 ms | 6.0 ms | PASS |
| 10,000 | 5.2 ms | 0.3 ms | 4.8 ms | PASS |
| 50,000 | 62.3 ms | 1.5 ms | 60.8 ms | PASS |

Per-run detail (the medians above are taken from these):

| Vertices | Run 0 full / baseline | Run 1 | Run 2 |
|---|---|---|---|
| 1,000 | 3.3 / 0.4 ms | 1.2 / 0.0 ms | 1.2 / 0.1 ms |
| 5,000 | 6.2 / 0.2 ms | 7.3 / 0.2 ms | 5.7 / 0.2 ms |
| 10,000 | 13.1 / 0.3 ms | 5.2 / 0.3 ms | 5.0 / 0.3 ms |
| 50,000 | 88.1 / 1.5 ms | 47.2 / 2.4 ms | 62.3 / 1.5 ms |

**Stability across the fixes work.** The 50k median was
measured eight times while the fix was developed (plain
bounding-box skip, then the grid, then the flat key, then the
`Array.from` form): **79.4, 55.6, 71.0, 57.8, 45.2, 41.7,
47.2, 62.3 ms** — every median under the 100 ms bar.
Individual runs ranged 23.7–149.8 ms on this noisy shared
VM (one run spiked over the bar); the bar is a median of 3,
and the median has never exceeded 79.4 ms. The margin is
real but not large — about 1.3–2.4× — and it is a
harness property as much as a code property: the same code
on a faster machine would sit further under the bar.

**Worst case unchanged.** The grid index does not change
the adversarial bound: when all edge boxes overlap (e.g. a
star-shaped ring), every pair still reaches the exact test
and the check is O(n²) again. The benchmark ring (convex)
is the near-linear case; a star ring at 50k would still
fail the bar. That is the documented §5.3 trade-off, not a
hidden one.

## Numbers (`npm run bench:cogo`, 2026-12-06 — P-06 canonical run)

| Call | Per call (median) | Bar < 5 ms |
|---|---|---|
| `inverse` | 0.0955 µs (0.0001 ms) | PASS |
| `forward` | 0.1863 µs (0.0002 ms) | PASS |
| `angle` | 0.3001 µs (0.0003 ms) | PASS |

| Vertices | `polygon()` full | Shoelace-only | Check cost | Bar < 100 ms |
|---|---|---|---|---|
| 1,000 | 8.7 ms | 0.1 ms | 8.6 ms | PASS |
| 5,000 | 193.0 ms | 0.2 ms | 192.8 ms | **FAIL** |
| 10,000 | 958.7 ms | 0.6 ms | 958.2 ms | **FAIL** |
| 50,000 | 18,556.8 ms | 1.5 ms | 18,555.4 ms | **FAIL** |

Per-run detail (the medians above are taken from these):

| Vertices | Run 0 full / baseline | Run 1 | Run 2 |
|---|---|---|---|
| 1,000 | 13.1 / 0.4 ms | 8.7 / 0.1 ms | 8.0 / 0.1 ms |
| 5,000 | 193.0 / 0.2 ms | 186.3 / 0.2 ms | 236.1 / 0.2 ms |
| 10,000 | 1,001.8 / 2.8 ms | 958.7 / 0.6 ms | 958.3 / 0.5 ms |
| 50,000 | 18,631.2 / 1.5 ms | 18,314.1 / 1.5 ms | 18,556.8 / 4.2 ms |

An earlier run (before a display-only fix to the per-run
µs/call label) reproduced the same numbers: single calls
0.0933 / 0.1832 / 0.3418 µs; polygon 8.1 / 186.8 / 954.2 /
18,485.7 ms. The 50k figure is stable across runs (~18.5 s),
not noise.

## Reading the numbers — the AC-09 finding (P-06) and the fix (P-07)

- **P-06: the 50k polygon bar FAILED, and the cause was
  isolated.** At 50k vertices the full call took ~18.6 s
  against a < 100 ms bar — about 185× over. The shoelace
  math itself took 1.5 ms at 50k (it would pass the bar on
  its own); the O(n²) self-intersection check took 18,555
  ms, i.e. 99.99% of the cost. The bar failed at 5k vertices
  already (193 ms), so this was not a 50k-only edge: the
  check crossed 100 ms between 1k and 5k vertices.
- **The scaling was quadratic, as specified.** Full-call
  medians 8.7 → 193.0 → 958.7 → 18,556.8 ms for ×5 / ×2 / ×5
  vertex counts track n² (×25 / ×4 / ×25 expected; observed
  ×22 / ×5.0 / ×19.4 — the 50k runs are the noisiest, 18.3–
  21.0 s across runs of the first measurement). The check
  examined ~n²/2 ≈ 1.25 billion segment pairs at 50k, with no
  early exit on a simple ring — exactly what §5.3 specified
  ("every edge against every non-adjacent edge").
- **This was a spec-bar finding, not a code defect.** The
  implementation followed §5.3 exactly; a sweep-line or
  bounding-box pre-filter would be a different algorithm and
  therefore a spec change, not a P-06 fix. Nothing was
  changed, skipped, or re-barred in P-06. The decision
  belonged to P-07 (independent review) and the owner.
- **P-07: the owner chose the spec amendment, and the bar
  now passes.** §5.3 was amended to the bounding-box
  pre-filter with a uniform grid index (verdict-preserving:
  intersecting segments share their intersection point,
  which lies in both boxes and therefore in a shared cell),
  and `polygon()` was re-implemented with it. The 50k median
  is 62.3 ms in the canonical P-07 run (41.7–79.4 ms across
  eight medians during the fixes) against the < 100 ms bar —
  and the bar passes at every size (1k 1.2 ms, 5k 6.2 ms,
  10k 5.2 ms). The plain bounding-box skip alone was NOT
  enough (5,661.0 ms at 50k — the pair enumeration itself is
  O(n²)); the grid index is what removes the enumeration
  cost. AC-09 is recorded as **met** in
  docs/ACCEPTANCE-PS-04.md.
- **Single calls pass by four orders of magnitude.** The
  < 5 ms bar per call is met at ~0.0001–0.0003 ms; the bar
  was never the risk for these functions.
- **The 1k polygon passes.** At 1,000 vertices the full call
  is 8.7 ms in P-06 (1.2 ms after the P-07 fix) — the check
  is affordable up to roughly 2–3k vertices on this harness
  even under the pairwise check.

## Real-browser check (AC-09)

`e2e/cogo-smoke.spec.ts` — "polygon run stays responsive in
the browser (AC-09)": the 100×100 square (4 vertices) through
the COGO panel in real Chromium against the dev server, timed
from clicking "Run COGO" to the result assertions passing.

| Run | Polygon (4 vertices) |
|---|---|
| 1 | 139 ms |
| 2 | 132 ms |
| 3 (full suite) | 154 ms |

In all three runs the page stayed drivable throughout —
Playwright's own clicks and assertions run on the same main
thread and would time out on a freeze — and the result
(area 10000.000 m², perimeter 400.000 m, centroid
500050.000 / 1000050.000) rendered correctly. The ~130–155 ms
is dominated by Playwright's assertion polling and rendering,
not the computation (the same polygon is ~0.01 ms of pure
math).

## Limits — stated, not hidden

- **No 50k browser run.** The real-browser check covers a
  4-vertex polygon only; the 1k/5k/10k/50k evidence is
  data-layer numbers under Node. The panel is one operation
  at a time (D-36), so there is no bulk UI path to drive
  50k vertices through — typing 50k vertex codes is not a
  user journey. A 50k browser polygon would need a
  programmatic seed, not a panel flow.
- **The 50k polygon run takes ~40–90 ms per call in the
  benchmark after the P-07 fix** (was ~18.5 s in P-06). The
  full `npm run bench:cogo` takes a few seconds now,
  dominated by process start-up, not by the 50k runs. The
  benchmark is not part of `npm test`.
- **The PS-01/PS-02/PS-03 sections are not re-recorded
  here.** `npm run bench` runs them first; their numbers are
  in their own benchmark docs.

## Honest scope note (spec §10.3)

The 1k / 5k / 10k / 50k sizes in Engineering Truth §11 are
about **proximity duplicate detection**, NOT COGO. AC-09
here — single calls < 5 ms and a 50k-vertex polygon in
< 100 ms — is a PS-04-level choice, not a Baseline
requirement. This benchmark proves the PS-04 choice: the
single-call half passed in P-06, and the polygon half passed
after the P-07 §5.3 amendment (the P-06 run above is the
record that it did not pass under the pairwise check).
