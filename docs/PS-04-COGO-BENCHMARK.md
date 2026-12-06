# COGO benchmark — SURVEM-PS-04 (P-06, AC-09)

Date: **2026-12-06**. Environment: Node v24.22.1, npm 10.9.4,
Vitest 2.1.9, Playwright 1.65.2, headless Chromium. Data-layer
numbers are pure functions under Node on this VM (1.5 shared
CPUs, 6 GB RAM) — a slow, noisy harness, not a fast machine;
treat the numbers as order of magnitude, not a performance
promise. Everything below is a result that was actually run;
nothing is claimed from a run that did not happen.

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

## Numbers (`npm run bench:cogo`, 2026-12-06 — canonical run)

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

## Reading the numbers — the AC-09 finding

- **The 50k polygon bar FAILS, and the cause is isolated.**
  At 50k vertices the full call takes ~18.6 s against a
  < 100 ms bar — about 185× over. The shoelace math itself
  takes 1.5 ms at 50k (it would pass the bar on its own); the
  O(n²) self-intersection check takes 18,555 ms, i.e. 99.99%
  of the cost. The bar fails at 5k vertices already (193 ms),
  so this is not a 50k-only edge: the check crosses 100 ms
  between 1k and 5k vertices.
- **The scaling is quadratic, as specified.** Full-call
  medians 8.7 → 193.0 → 958.7 → 18,556.8 ms for ×5 / ×2 / ×5
  vertex counts track n² (×25 / ×4 / ×25 expected; observed
  ×22 / ×5.0 / ×19.4 — the 50k runs are the noisiest, 18.3–
  21.0 s across runs of the first measurement). The check
  examines ~n²/2 ≈ 1.25 billion segment pairs at 50k, with no
  early exit on a simple ring — exactly what §5.3 specifies
  ("every edge against every non-adjacent edge").
- **This is a spec-bar finding, not a code defect.** The
  implementation follows §5.3 exactly; a sweep-line or
  bounding-box pre-filter would be a different algorithm and
  therefore a spec change, not a P-06 fix. Nothing was
  changed, skipped, or re-barred here. The decision belongs
  to P-07 (independent review) and the owner: accept the bar
  as failed with this finding, relax the AC-09 polygon bar,
  cap the polygon size the UI accepts below 50k, or amend
  §5.3 to a faster check. Until then AC-09 is recorded as
  **not met** in docs/ACCEPTANCE-PS-04.md.
- **Single calls pass by four orders of magnitude.** The
  < 5 ms bar per call is met at ~0.0001–0.0003 ms; the bar
  was never the risk for these functions.
- **The 1k polygon passes.** At 1,000 vertices the full call
  is 8.7 ms — the check is affordable up to roughly 2–3k
  vertices on this harness.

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
- **The 50k polygon run takes ~18.5 s per call in the
  benchmark.** The full `npm run bench:cogo` takes about
  2 minutes, dominated by the three 50k runs (~55 s). That is
  a benchmark cost, not a test-suite cost — the benchmark is
  not part of `npm test`.
- **The PS-01/PS-02/PS-03 sections are not re-recorded
  here.** `npm run bench` runs them first; their numbers are
  in their own benchmark docs.

## Honest scope note (spec §10.3)

The 1k / 5k / 10k / 50k sizes in Engineering Truth §11 are
about **proximity duplicate detection**, NOT COGO. AC-09
here — single calls < 5 ms and a 50k-vertex polygon in
< 100 ms — is a PS-04-level choice, not a Baseline
requirement. This benchmark proves the PS-04 choice, and
proves that the polygon half of it is not met under the
current §5.3 check.
