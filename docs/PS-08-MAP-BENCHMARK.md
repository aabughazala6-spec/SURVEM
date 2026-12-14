# Map benchmark — SURVEM-PS-08 (P-06, AC-09)

Date: **2026-12-14**. Environment: Node v24.22.1, npm 10.9.4,
Vitest 5.1.2, Playwright 1.65.2, headless Chromium. Data-layer
numbers are under Node on this VM (1.5 shared CPUs, 6 GB RAM) —
a slow, noisy harness, not a fast machine; treat the numbers as
order of magnitude, not a performance promise. Everything below
is a result that was actually run; nothing is claimed from a
run that did not happen.

Run with `npm run bench:map` (`scripts/benchmark-map.ts`,
vite-node; NOT part of `npm test`), or as the seventh part of
`npm run bench`. Shared harness in `scripts/bench-common.ts`
(`median`, `timed`, `SIZES`).

## What is measured, honestly

AC-09's bars, exactly as written (§8, D-86), at 50,000 points
with measurements at 1k/5k/10k/50k (Engineering Truth §11):
snapshot load + first scene build under 2,000 ms median, redraw
scene build under 100 ms median, one click hit-test under
16 ms median.

- **Load + first scene** times `loadMapSnapshot`
  (lib/map-data.ts — scope/role gate on the named `viewMap`
  row, one consistent readonly transaction, full records →
  MapPoints, §4.1 context) over a seeded Dexie dataset
  (fake-indexeddb under Node, the PS-01/PS-02 bench harness),
  then assess + fit + `buildMapScene` — the exact first-frame
  work the panel does.
- **Redraw** times `buildMapScene` alone from the held
  snapshot with an alternating panned/zoomed view — no data
  re-read, as in the panel. **Canvas paint is not in this
  number** (no DOM under Node); AC-09's redraw bar is written
  against scene building, and the real-browser check is
  `e2e/map-smoke.spec.ts` on a 3-point fixture (pixel-sampled
  non-blank canvas, wheel/keyboard/pinch repaints). This does
  not claim 50k canvas-paint responsiveness.
- **Hit-test** times one `hitTestMap` click at a known point's
  screen position against the grid index the panel builds once
  per snapshot/layers. Index build is therefore not in the
  per-click bar; it is measured and reported separately in
  every table below so its cost is declared, not buried
  (~21 ms at 50k, once per snapshot/layer change).

Layers for every timed scene are labels ON, grid ON, archived
ON. Archived-on displays every loaded point, which is stricter
than the panel default (archived off, D-81) — declared here
and in the script header, not hidden. Panel size 1200×420 (the
panel's declared height at a desktop workspace width); under
fit, all points are in frame at every size, so the label cap
(300) and hidden-label counting run at full load.

Data shape (realistic, documented in the script header):
EPSG:22992 (Egypt 1907 / Red Belt, the bench harness CRS),
points on a ~10 m grid with sub-metre jitter, description +
recorded accuracy + orthometric elevation on every point, and
every tenth point archived (10% archived fraction — the
snapshot carries archived points, §4.2). Seeding bypasses the
data-layer validators (bulkAdd of shape-valid records, PS-01
bench pattern) and is not timed.

Every timed run asserts its result afterwards, outside the
timed interval: loaded/displayed/in-frame counts against the
seeded shape, archived fraction, label cap (≤300) and
hidden-label consistency, first/last codes present in the
drawn batches, identical scene signature (counts + label
codes) across the repeated loads (AC-02), hit identity (the
clicked point itself, distance ~0, overlap candidates counted
— 109 candidates inside the 10 px radius at 50k fit scale),
and zero dataset-version movement after all loads (FR-09). A
fast wrong answer fails the bench. 5 runs per size, the three
bars interleaved per round so VM noise is shared, reported per
run in the script output and as median + range below.

## Numbers — first run (`npm run bench:map`, 2026-12-14)

| Points | Bar | Median | Range | Bar at 50k | Verdict |
|---|---|---|---|---|---|
| 1,000 | load+scene | 19.73 ms | 13.37–37.09 ms | — | — |
| 1,000 | redraw | 1.79 ms | 1.37–12.82 ms | — | — |
| 1,000 | hit-test | 0.05 ms | 0.04–1.11 ms | — | — |
| 1,000 | index build (once) | 0.90 ms | — | — | — |
| 5,000 | load+scene | 74.82 ms | 60.26–109.23 ms | — | — |
| 5,000 | redraw | 9.06 ms | 4.70–9.49 ms | — | — |
| 5,000 | hit-test | 0.09 ms | 0.06–0.31 ms | — | — |
| 5,000 | index build (once) | 4.21 ms | — | — | — |
| 10,000 | load+scene | 142.18 ms | 134.74–176.45 ms | — | — |
| 10,000 | redraw | 13.27 ms | 12.30–23.66 ms | — | — |
| 10,000 | hit-test | 0.07 ms | 0.06–0.11 ms | — | — |
| 10,000 | index build (once) | 6.59 ms | — | — | — |
| 50,000 | load+scene | 803.75 ms | 733.96–1,129.05 ms | <2,000 ms | **PASS** |
| 50,000 | redraw | 84.97 ms | 74.84–95.39 ms | <100 ms | **PASS** |
| 50,000 | hit-test | 0.21 ms | 0.20–0.36 ms | <16 ms | **PASS** |
| 50,000 | index build (once) | 20.55 ms | — | — | — |

Individual 50,000-point runs, first run: load+scene 849.60 /
803.75 / 733.96 / 1,129.05 / 792.34 ms; redraw 79.85 / 87.14 /
95.39 / 74.84 / 84.97 ms; hit-test 0.207 / 0.360 / 0.210 /
0.201 / 0.212 ms (109 candidates each).

## Numbers — second run (same day, same command)

| Points | Bar | Median | Range | Bar at 50k | Verdict |
|---|---|---|---|---|---|
| 1,000 | load+scene | 18.18 ms | 12.34–36.34 ms | — | — |
| 1,000 | redraw | 1.73 ms | 1.34–3.71 ms | — | — |
| 1,000 | hit-test | 0.05 ms | 0.04–0.40 ms | — | — |
| 1,000 | index build (once) | 1.05 ms | — | — | — |
| 5,000 | load+scene | 78.02 ms | 65.10–107.51 ms | — | — |
| 5,000 | redraw | 8.53 ms | 4.24–21.61 ms | — | — |
| 5,000 | hit-test | 0.08 ms | 0.07–0.29 ms | — | — |
| 5,000 | index build (once) | 2.15 ms | — | — | — |
| 10,000 | load+scene | 125.99 ms | 124.59–134.58 ms | — | — |
| 10,000 | redraw | 10.12 ms | 9.85–11.35 ms | — | — |
| 10,000 | hit-test | 0.07 ms | 0.06–0.22 ms | — | — |
| 10,000 | index build (once) | 3.68 ms | — | — | — |
| 50,000 | load+scene | 731.37 ms | 716.49–751.00 ms | <2,000 ms | **PASS** |
| 50,000 | redraw | 77.72 ms | 70.18–81.43 ms | <100 ms | **PASS** |
| 50,000 | hit-test | 0.19 ms | 0.16–0.36 ms | <16 ms | **PASS** |
| 50,000 | index build (once) | 21.69 ms | — | — | — |

Individual 50,000-point runs, second run: load+scene 716.49 /
729.44 / 751.00 / 731.37 / 740.10 ms; redraw 81.43 / 70.81 /
77.92 / 77.72 / 70.18 ms; hit-test 0.194 / 0.360 / 0.178 /
0.232 / 0.158 ms (109 candidates each).

## Reading the margins

- **Load + first scene** passes with ~2.5–2.7× headroom on
  the median; the slowest individual run (1,129.05 ms, first
  run) is ~56% of the bar. The read dominates — scene build
  is the redraw number below.
- **Redraw is the tight bar**: medians 84.97 / 77.72 ms
  against 100 ms (~1.2–1.3× headroom), slowest individual run
  95.39 ms (~95% of the bar). This is the worst case by
  construction — fit view with all 50,000 points in frame,
  labels on (300 shown, ~49,700 hidden counted), archived
  layer on — and on a 1.5-CPU shared VM under Node; a zoomed
  view with fewer in-frame points builds faster. Nothing was
  tuned in P-06; if P-07 wants more margin, the label
  selection sort over in-frame candidates is the first place
  to look. Recorded as **met on the median, margin thin and
  documented** — not rounded up to comfortable.
- **Hit-test** passes with ~75× headroom (0.19–0.21 ms
  median vs 16 ms) even with 109 candidates inside the pick
  radius at fit scale; the grid index does its job. Index
  build (~21 ms at 50k) happens once per snapshot/layer
  change in the panel, not per click.
- Growth is roughly linear in points for load+scene and
  redraw across 1k→50k; hit-test is flat. No quadratic step
  is visible at these sizes (§6.3).
