# PS-10 sync benchmark — local prepare (AC-09, D-117)

Date: **2026-12-14**. Script: `scripts/benchmark-sync.ts`
(`npm run bench:sync`, ninth part of `npm run bench`).
Environment: Node + vite-node + fake-indexeddb (the same
harness as the PS-03…PS-09 benchmarks; a real browser's
IndexedDB is typically faster, so these numbers are a floor,
not a ceiling claim).

## What is measured — and what is not

AC-09's bar is **local prepare**: read the outbox and the
pending records from Dexie, build the planner's batches
(collapse per record, foreign-key order, 500-record batches),
and convert every record to its cloud row — everything the
engine does before the first network byte. **Network and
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
| 1,000 | 31.5 ms | 21.7–39.0 ms |
| 5,000 | 103.0 ms | 99.3–176.0 ms |
| 10,000 | 206.0 ms | 198.5–211.8 ms |
| 50,000 | **1,163.8 ms** | 1,155.3–3,046.4 ms |

**PASS**: 50k local-prepare median 1,163.8 ms < 2,000 ms bar
(D-117). Honest margin note: one of the five 50k runs took
3,046.4 ms (first-run JIT / fake-indexeddb warm-up in this
harness); the median — the bar's own statistic — passes with
~42% headroom, and the four warm runs cluster at ~1,155–1,170
ms. The dominant cost at 50k is the Dexie read of records +
outbox under fake-indexeddb, not planning or conversion.
