# Traverse benchmark — SURVEM-PS-05 (P-06, AC-09)

Date: **2026-12-13**. Environment: Node v24.22.1, npm 10.9.4,
Vitest 2.1.9, Playwright 1.65.2, headless Chromium. Data-layer
numbers are under Node on this VM (1.5 shared CPUs, 6 GB RAM) —
a slow, noisy harness, not a fast machine; treat the numbers as
order of magnitude, not a performance promise. Everything below
is a result that was actually run; nothing is claimed from a
run that did not happen.

Run with `npm run bench:traverse`
(`scripts/benchmark-traverse.ts`, vite-node; NOT part of
`npm test`), or as the fourth part of `npm run bench`. Shared
harness in `scripts/bench-common.ts` (`median`, `timed`).

## What is measured, honestly

AC-09's bar, exactly as written (§8): a closed 100-leg traverse
(closure evaluation + compass adjustment) under 100 ms on the
data layer; a 1,000-leg traverse under 1,000 ms; the UI stays
responsive. Save/apply are not in the bar, so they are not
timed.

Two layers are timed, both reported:

- **Pure** — `computeTraverse` from `lib/traverse.ts` (azimuth
  propagation, closure, compass corrections; O(n), no Dexie).
- **App-layer** — `computeTraverse` from `lib/traverse-runs.ts`
  over a seeded Dexie dataset (fake-indexeddb under Node, the
  PS-01/PS-02 bench harness): scope/role/CRS gates, resolving
  every station code to its point, then the same pure math.
  This is the call the panel makes, so it is the literal
  data-layer number.

Geometry: a regular n-gon, 10 m legs, interior angle
(n−2)·180/n, start azimuth 0° — it closes exactly, so every
timed run also asserts the result (linear misclosure < 1 mm,
adjusted closing station within 1 mm of the start, §5.4).
Seeding bypasses the data-layer validators (bulkAdd of
shape-valid records, PS-01 bench pattern) and is not timed.
5 runs per size (the shared harness uses 3; traverse compute
is cheap and this VM is noisy, so two extra runs), reported
per run with median and range.

## Numbers — canonical run (`npm run bench:traverse`, 2026-12-13)

| Legs | Layer | Median | Range | Bar | Verdict |
|---|---|---|---|---|---|
| 100 | pure | 0.44 ms | 0.24–1.61 ms | < 100 ms | PASS |
| 100 | app-layer | 45.18 ms | 29.82–60.78 ms | < 100 ms | PASS |
| 1,000 | pure | 0.96 ms | 0.88–1.21 ms | < 1,000 ms | PASS |
| 1,000 | app-layer | 778.75 ms | 753.46–916.12 ms | < 1,000 ms | PASS |

An earlier run the same day measured: pure 100 median
0.31 ms (0.14–1.23), app-layer 100 median 47.87 ms
(27.73–61.65), pure 1,000 median 1.06 ms (0.83–1.25),
app-layer 1,000 median 857.73 ms (833.02–1,027.49) — **one
individual app-layer run at 1,000 legs exceeded the bar**
(1,027.49 ms, the first/warm-up run of that process). The
median passes in both runs; the margin at 1,000 legs is
about 1.2–1.3× on the median and is **not** comfortable.

## Where the app-layer time goes

The mathematics is ~1 ms at 1,000 legs. The remaining ~99% is
station resolution: `computeTraverse` resolves the from- and
to-code of every leg with a separate Dexie query
(`where("code").equalsIgnoreCase(...)` + dataset/status
filter in `lib/traverse-guards.ts`) — 2,000 queries for a
1,000-leg traverse, each a fake-indexeddb round-trip under
Node. Real-browser IndexedDB is a different implementation
and was not measured at this size (the panel has no bulk
entry path for 1,000 legs, D-50), so no browser number at
1,000 legs is claimed.

Batch-resolving the unique station codes once (one dataset
scan or an `anyOf` lookup instead of two queries per leg)
would remove almost all of this cost, but it is a production
change and P-06 does not chase the number: it is recorded
here as a P-07 review candidate, exactly as PS-04 recorded
its AC-09 finding for P-07. Nothing was changed, skipped, or
re-barred in P-06.

## P-07 fix round — batch station resolution (2026-12-13)

The P-07 independent review rated the thin margin a MINOR
(m1) and recommended the batch-resolve in the fix round. It
landed: `resolveStationPoints` in `lib/traverse-guards.ts`
resolves every unique station code in ONE indexed query
(`where("code").anyOfIgnoreCase(...)` + dataset/status filter,
matched under station identity) instead of two queries per
leg. The benchmark's backsight also moved to the previous
station T_{n−1} (P-07 M1: α₀ = β − θ₁); geometry and
assertions unchanged. Two runs the same day:

| Legs | Layer | Median | Range | Bar | Verdict |
|---|---|---|---|---|---|
| 100 | pure | 0.25 ms | 0.15–1.44 ms | < 100 ms | PASS |
| 100 | app-layer | 9.38 ms | 6.56–39.19 ms | < 100 ms | PASS |
| 1,000 | pure | 1.54 ms | 0.91–1.96 ms | < 1,000 ms | PASS |
| 1,000 | app-layer | 307.97 ms | 300.06–375.53 ms | < 1,000 ms | PASS |

Second run: pure 100 median 0.44 ms (0.31–1.62), app-layer
100 median 9.16 ms (6.67–45.57), pure 1,000 median 1.67 ms
(1.28–3.08), app-layer 1,000 median 288.37 ms
(287.46–317.56). The app-layer 1,000-leg median dropped from
778.75 ms to ~290–310 ms (≈3.2–3.5× headroom under the bar,
every individual run under it in both runs); the remaining
cost is materializing ~1,000 point records from
fake-indexeddb plus the pure math. The pre-fix numbers above
stay as the P-06 record.

## Browser check (AC-09 responsiveness half)

`e2e/traverse-smoke.spec.ts` — "traverse evaluation stays
responsive in the browser (AC-09)": the closed 100×100 square
evaluated through the real panel in headless Chromium,
click-to-result measured at 493 / 141 / 124 / 160 ms across
four runs (includes Playwright action + render + assertion
polling, not just compute). The page stayed drivable
throughout; the anti-freeze bound in the spec is 30 s.

## Verdict

AC-09 is recorded as **met on the median** at both sizes on
both layers, with the thin app-layer margin at 1,000 legs
and the one over-bar individual run documented above — not
hidden. If the owner wants headroom rather than a pass, the
batch-resolution change is the lever, for P-07 to judge.

After the P-07 fix round (batch station resolution, m1):
AC-09 is met with headroom — app-layer medians 9.38 ms at
100 legs and 307.97 ms at 1,000 legs, every individual run
under the bar in two same-day runs.
