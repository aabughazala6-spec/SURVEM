# Map benchmark — SURVEM-PS-08 (P-06, AC-09; P-07 fix round)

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
  snapshot in three series (P-07 M4) — fit view with every
  point in frame (the actual worst redraw), layer-toggle-on
  to that same worst shape, and alternating pan/zoom for
  continuity — no data re-read, as in the panel. The P-06
  series was pan/zoom only and its docs overclaimed it as
  worst-case fit; that claim is corrected below. **Canvas
  paint is not in this
  number** (no DOM under Node); AC-09's redraw bar is written
  against scene building, and the real-browser check is
  `e2e/map-smoke.spec.ts` on a 3-point fixture (pixel-sampled
  non-blank canvas, wheel/keyboard/pinch repaints). This does
  not claim 50k canvas-paint responsiveness.
- **Hit-test** times one `hitTestMap` click at a known point's
  screen position against the grid index the panel builds once
  per snapshot/layers, plus a coincident series (every point
  at one coordinate, P-07 m1). Index build is therefore not in the
  per-click bar; it is measured and reported separately in
  every table below so its cost is declared, not buried
  (~21 ms at 50k, once per snapshot/layer change).

Layers for every timed scene are labels ON, grid ON, archived
ON. Archived-on displays every loaded point, which is stricter
than the panel default (archived off, D-81) — declared here
and in the script header, not hidden. Panel size 1200×420 (the
panel's declared height at a desktop workspace width); under
fit, all points are in frame at every size. At 50,000 points
the fit scene shows **193 labels, not 300** — the overlap
rule binds before the cap — with 49,807 hidden counted; the
bench asserts and prints the actual shown count per size.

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
| 1,000 | redraw (pan/zoom, P-06 series) | 1.79 ms | 1.37–12.82 ms | — | — |
| 1,000 | hit-test | 0.05 ms | 0.04–1.11 ms | — | — |
| 1,000 | index build (once) | 0.90 ms | — | — | — |
| 5,000 | load+scene | 74.82 ms | 60.26–109.23 ms | — | — |
| 5,000 | redraw (pan/zoom, P-06 series) | 9.06 ms | 4.70–9.49 ms | — | — |
| 5,000 | hit-test | 0.09 ms | 0.06–0.31 ms | — | — |
| 5,000 | index build (once) | 4.21 ms | — | — | — |
| 10,000 | load+scene | 142.18 ms | 134.74–176.45 ms | — | — |
| 10,000 | redraw (pan/zoom, P-06 series) | 13.27 ms | 12.30–23.66 ms | — | — |
| 10,000 | hit-test | 0.07 ms | 0.06–0.11 ms | — | — |
| 10,000 | index build (once) | 6.59 ms | — | — | — |
| 50,000 | load+scene | 803.75 ms | 733.96–1,129.05 ms | <2,000 ms | **PASS** |
| 50,000 | redraw (pan/zoom, P-06 series) | 84.97 ms | 74.84–95.39 ms | <100 ms | **PASS** |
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
| 1,000 | redraw (pan/zoom, P-06 series) | 1.73 ms | 1.34–3.71 ms | — | — |
| 1,000 | hit-test | 0.05 ms | 0.04–0.40 ms | — | — |
| 1,000 | index build (once) | 1.05 ms | — | — | — |
| 5,000 | load+scene | 78.02 ms | 65.10–107.51 ms | — | — |
| 5,000 | redraw (pan/zoom, P-06 series) | 8.53 ms | 4.24–21.61 ms | — | — |
| 5,000 | hit-test | 0.08 ms | 0.07–0.29 ms | — | — |
| 5,000 | index build (once) | 2.15 ms | — | — | — |
| 10,000 | load+scene | 125.99 ms | 124.59–134.58 ms | — | — |
| 10,000 | redraw (pan/zoom, P-06 series) | 10.12 ms | 9.85–11.35 ms | — | — |
| 10,000 | hit-test | 0.07 ms | 0.06–0.22 ms | — | — |
| 10,000 | index build (once) | 3.68 ms | — | — | — |
| 50,000 | load+scene | 731.37 ms | 716.49–751.00 ms | <2,000 ms | **PASS** |
| 50,000 | redraw (pan/zoom, P-06 series) | 77.72 ms | 70.18–81.43 ms | <100 ms | **PASS** |
| 50,000 | hit-test | 0.19 ms | 0.16–0.36 ms | <16 ms | **PASS** |
| 50,000 | index build (once) | 21.69 ms | — | — | — |

Individual 50,000-point runs, second run: load+scene 716.49 /
729.44 / 751.00 / 731.37 / 740.10 ms; redraw 81.43 / 70.81 /
77.92 / 77.72 / 70.18 ms; hit-test 0.194 / 0.360 / 0.178 /
0.232 / 0.158 ms (109 candidates each).

## Numbers — P-07 fix round (`npm run bench:map`, 2026-12-14)

After the M4/m1 fixes: fit + layer-toggle redraw series and a
coincident hit-test series added; exact-output scene
optimizations applied (one displayed sort instead of two,
parallel placed arrays instead of a wrapper object per point,
fast label-width path, bounded top-21 hit selection).
Determinism tests stayed green and the fit scene is unchanged
(193 labels shown at 50k before and after).

| Points | Bar | Median | Range | Bar at 50k | Verdict |
|---|---|---|---|---|---|
| 1,000 | load+scene | 15.59 ms | 13.51–44.48 ms | — | — |
| 1,000 | redraw-fit | 1.76 ms | 1.45–24.46 ms | — | — |
| 1,000 | redraw-layer | 1.63 ms | 1.21–1.98 ms | — | — |
| 1,000 | redraw-pan/zoom | 1.52 ms | 1.08–2.24 ms | — | — |
| 1,000 | hit-test | 0.09 ms | 0.06–0.78 ms | — | — |
| 1,000 | hit-coincident | 0.32 ms | 0.20–0.57 ms | — | — |
| 1,000 | fit labels shown | 219 | cap 300 | — | — |
| 5,000 | load+scene | 96.00 ms | 58.37–130.27 ms | — | — |
| 5,000 | redraw-fit | 4.39 ms | 3.29–5.63 ms | — | — |
| 5,000 | redraw-layer | 4.14 ms | 3.29–5.58 ms | — | — |
| 5,000 | redraw-pan/zoom | 4.16 ms | 2.77–6.35 ms | — | — |
| 5,000 | hit-test | 0.08 ms | 0.05–0.16 ms | — | — |
| 5,000 | hit-coincident | 0.48 ms | 0.38–0.73 ms | — | — |
| 5,000 | fit labels shown | 149 | cap 300 | — | — |
| 10,000 | load+scene | 128.06 ms | 118.49–146.75 ms | — | — |
| 10,000 | redraw-fit | 9.28 ms | 8.36–9.67 ms | — | — |
| 10,000 | redraw-layer | 9.02 ms | 7.97–10.06 ms | — | — |
| 10,000 | redraw-pan/zoom | 9.22 ms | 7.42–10.69 ms | — | — |
| 10,000 | hit-test | 0.05 ms | 0.05–0.07 ms | — | — |
| 10,000 | hit-coincident | 0.53 ms | 0.52–1.01 ms | — | — |
| 10,000 | fit labels shown | 175 | cap 300 | — | — |
| 50,000 | load+scene | 752.49 ms | 701.04–1,136.33 ms | <2,000 ms | **PASS** |
| 50,000 | redraw-fit | 54.18 ms | 46.35–72.40 ms | <100 ms | **PASS** |
| 50,000 | redraw-layer | 56.21 ms | 47.71–69.74 ms | <100 ms | **PASS** |
| 50,000 | redraw-pan/zoom | 49.60 ms | 39.51–58.68 ms | <100 ms | **PASS** |
| 50,000 | hit-test | 0.18 ms | 0.16–0.72 ms | <16 ms | **PASS** |
| 50,000 | hit-coincident | 2.56 ms | 2.50–4.26 ms | <16 ms | **PASS** |
| 50,000 | fit labels shown | 193 | cap 300 | — | — |
| 50,000 | index build (once) | 18.89 ms | — | — | — |

Individual 50,000-point runs, P-07 run: load+scene 701.04 /
814.68 / 731.01 / 752.49 / 1,136.33 ms; redraw-fit 46.35 /
72.40 / 57.81 / 54.18 / 53.64 ms; redraw-layer 49.86 / 47.71 /
69.74 / 56.21 / 61.27 ms; redraw-pan/zoom 49.60 / 58.68 /
42.08 / 39.51 / 52.08 ms; hit-test 0.725 / 0.182 / 0.166 /
0.223 / 0.164 ms (109 candidates each); hit-coincident 4.259 /
2.538 / 2.505 / 2.559 / 4.068 ms (50,000 candidates each,
winner + 20 alternatives asserted).

## Reading the margins

- **Load + first scene** passes with ~2.7× headroom on the
  P-07 median (752.49 ms); the slowest individual run
  (1,136.33 ms) is ~57% of the bar. The read dominates.
- **Redraw, measured at the actual worst shape**: fit median
  54.18 ms and layer-toggle median 56.21 ms against 100 ms
  (~1.8× headroom), slowest individual fit run 72.40 ms.
  This replaces the P-06 claim: the P-06 redraw series
  alternated pan/zoom (fewer points in frame) and was
  documented as worst-case fit with 300 labels shown — both
  wrong (fit shows 193 labels; the overlap rule binds).
  The P-06 pan/zoom medians (84.97 / 77.72 ms) remain above
  as the historical pan/zoom series, not as fit evidence.
- **Hit-test** passes with ~89× headroom on the realistic
  shape (0.18 ms median, 109 candidates) and the coincident
  worst case — 50,000 points in one cell, previously ~19 ms
  with a full candidate sort — now medians 2.56 ms (~6×
  headroom) with bounded top-21 selection. Index build
  (~19 ms at 50k) happens once per snapshot/layer change.
- Growth is roughly linear in points for load+scene and
  redraw across 1k→50k; hit-test is flat, coincident hit
  grows with the one-cell scan. No quadratic step is visible
  at these sizes (§6.3).
