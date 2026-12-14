# PS-10 sync benchmark — local prepare (AC-09, D-117)

Date: **2026-12-14**. Script: `scripts/benchmark-sync.ts`
(`npm run bench:sync`, ninth part of `npm run bench`).
Environment: Node + vite-node + fake-indexeddb (the same
harness as the PS-03…PS-09 benchmarks; a real browser's
IndexedDB is typically faster, so these numbers are a floor,
not a ceiling claim).

## What is measured — and what is not

AC-09's bar is **local prepare** — the real pre-network work,
not a narrowed subset (PS-10 review minor): load the whole
local project from Dexie (`loadLocalProject`), run the
first-sync scan judgement (B3), build assessments including
content fingerprints over every record (M1), build the
planner's batches (collapse per record, foreign-key order,
500-record batches, batched-update grouping M6), and convert
every record to its cloud row. **Network and
cloud time are outside the bar, declared** (§5.6, D-117): the
bar proves the interface does not freeze preparing a 50k push
and that batches stay bounded, cancellable between batches,
and resumable from the outbox. It claims nothing about the
owner's connection.

Seeding is untimed. Each timed run asserts batch count
(`ceil(n/500)`), record count, and a checksum over converted
rows outside the interval — a fast wrong answer fails. A 50k
median at/over 2,000 ms exits nonzero.

## Results (5 runs per size, median + range)

| Pending records | Median | Range |
|---|---|---|
| 1,000 | 42.4 ms | 29.6–71.7 ms |
| 5,000 | 209.4 ms | 143.5–277.8 ms |
| 10,000 | 317.0 ms | 308.6–330.3 ms |
| 50,000 | **1,875.6 ms** | 1,737.8–2,269.6 ms |

**PASS, thin margin**: 50k median 1,875.6 ms < 2,000 ms bar
(D-117) — ~6% headroom, and individual runs cross the bar
(range to 2,269.6 ms). The earlier 1,163.8 ms figure measured
a narrower prepare (planner + conversion over in-memory
arrays); the review-required honest prepare above costs more,
dominated by the Dexie load of 50k points + 50k outbox rows
under fake-indexeddb and content hashing every record.
Declared: the bar statistic is the median; on a slower
machine this can fail, and the fix path is cheaper load/hash,
not a narrower definition. One real defect was found and
fixed by widening the measurement: `loadLocalProject` used
Dexie `anyOf` over dataset ids — quadratic in practice
(~36 s at 10k points in this harness); it now reads
per-dataset `equals`.
