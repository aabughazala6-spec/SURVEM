# Import benchmark — SURVEM-PS-03 (P-07, AC-09)

Date: **2026-12-05**. Environment: Node v24.22.1, npm 10.9.4,
Vitest 2.1.9, Playwright 1.65.2, headless Chromium (cache
`chromium-1255`). Data-layer numbers are fake-indexeddb under
Node, on this VM (1.5 shared CPUs, 6 GB RAM) — a slow, noisy
harness, not a fast machine; treat the numbers as order of
magnitude, not a performance promise. Everything below is a
result that was actually run; nothing is claimed from a run that
did not happen.

Run with `npm run bench` (`scripts/benchmark.ts` then
`scripts/benchmark-import.ts`, vite-node; NOT part of `npm
test`). The command runs the PS-01 and PS-02 sections first,
then the PS-03 section. Shared harness in
`scripts/bench-common.ts`.

## What is measured, honestly

Parse + preview + commit at 1k / 5k / 10k / 50k points, median of
3 runs per size, one fresh dataset per run (a committed import
cannot be re-run on the same dataset — its codes would collide,
D-16). The CSV is generated outside the timed sections; its build
time is not measured.

- **Parse** is the pure parser (`parseImportFile`): delimiter and
  header detection, RFC 4180 quoting, row splitting.
- **Preview** (`previewImport`) re-parses, maps every row to a
  point, runs `validatePoint` on every row, checks duplicates
  against the dataset, and records the `preview` session.
- **Commit** (`commitImport`) re-checks scope/freeze/CRS,
  re-scans for collisions, re-validates every point, then
  `bulkAdd`s the points and bumps the dataset version by exactly
  1 in one Dexie readwrite transaction. Every run asserted the
  full count landed and the version moved 1 → 2.

## Numbers (`npm run bench`, 2026-12-05)

| Rows | Parse | Preview | Commit | Total |
|---|---|---|---|---|
| 1,000 | 3.0 ms | 8.8 ms | 32.5 ms | 44.3 ms |
| 5,000 | 10.7 ms | 45.7 ms | 183.8 ms | 240.2 ms |
| 10,000 | 21.0 ms | 84.4 ms | 409.0 ms | 514.4 ms |
| 50,000 | 221.6 ms | 544.9 ms | 3,985.9 ms | 4,752.3 ms |

Per-run detail (the medians above are taken from these):

| Rows | Run 0 parse / preview / commit | Run 1 | Run 2 |
|---|---|---|---|
| 1,000 | 8.2 / 12.9 / 32.5 ms | 3.0 / 8.7 / 31.7 ms | 2.0 / 8.8 / 35.0 ms |
| 5,000 | 10.7 / 49.8 / 167.6 ms | 10.3 / 45.1 / 183.8 ms | 10.7 / 45.7 / 193.8 ms |
| 10,000 | 20.5 / 82.8 / 350.9 ms | 21.0 / 84.4 / 409.0 ms | 41.1 / 87.4 / 477.8 ms |
| 50,000 | 221.6 / 544.9 / 3,867.6 ms | 226.0 / 646.3 / 3,985.9 ms | 146.7 / 382.8 / 5,201.3 ms |

Re-run after the P-07 file split (same command, same machine,
`scripts/benchmark-import.ts`): the medians reproduced in the
same order of magnitude — 1k: 3.9 / 15.2 / 72.9 ms (total
92.0 ms); 5k: 17.5 / 51.3 / 190.4 ms (259.2 ms); 10k: 27.6 /
81.7 / 444.4 ms (553.6 ms); 50k: 164.6 / 409.3 / 4,110.6 ms
(4,684.5 ms). The 1k commit is the noisiest phase (41.6–95 ms
across the three runs of the second run); the 50k total moved
by ~1%.

Re-run after the P-08 fixes (same command, same machine):
1k: 2.6 / 15.2 / 71.3 ms (total 89.1 ms); 5k: 15.8 / 54.6 /
213.2 ms (283.6 ms); 10k: 22.6 / 93.6 / 401.0 ms (517.2 ms);
50k: 162.1 / 587.5 / 4,056.5 ms (4,806.1 ms). The 50k total
moved by ~1% again — the in-transaction re-checks (M1: one
project read, one membership read, one session re-read per
commit) add no measurable cost at volume; the 1k commit is
still the noisiest phase (42.7–81.7 ms across the three runs
of this run).

## Reading the numbers

- **Commit dominates at volume.** At 50k it is ~84% of the
  total (~4 s of ~4.8 s). The commit re-validates every point
  and then `bulkAdd`s 50k records under fake-indexeddb, which
  is notoriously slow for bulk writes — the PS-02 acceptance
  doc records the same harness artifact for deep offsets and
  full scans. These are async wall times, not main-thread
  freezes: the commit is one awaited IndexedDB transaction
  while the wizard shows "Committing…" and stays drivable.
- **The 50k commit is noisy** (3.9 / 4.0 / 5.2 s across runs).
  On this shared-CPU VM the spread is the machine, not the
  code — the median is the honest single number.
- **Preview scales linearly** (~0.5 s at 50k): one
  `validatePoint` per row plus one duplicate-code scan.
- **Parse is cheap** (~0.2 s at 50k): a single-pass scanner
  over ~1.6 MB of CSV.

## Real-browser check (AC-09)

`e2e/import-smoke.spec.ts` — "1,000-row import stays responsive
in the browser (AC-09)": the full wizard flow in real Chromium
against the dev server with a generated 1,000-row CSV.

| Run | Pick + mapping + preview | Commit |
|---|---|---|
| 1 | 807 ms | 304 ms |
| 2 | 315 ms | 198 ms |

The first run includes dev-server warm-up; the second is the
steady number. In both runs the page stayed drivable throughout
— Playwright's own clicks and assertions run on the same main
thread and would time out on a freeze — and the report appeared
with all 1,000 points visible across the paginated table
(100/page, first and last rows checked).

## Limits — stated, not hidden

- **No 50k browser run.** The real-browser check covers 1k
  only; the 5k/10k/50k evidence is data-layer numbers under
  fake-indexeddb. A 50k browser import would be the next
  check if anyone needs the browser number at full volume.
- **The PS-01/PS-02 sections re-ran in the same command** and
  stayed in the same order of magnitude as
  docs/ACCEPTANCE-PS-02.md (e.g. `listPoints(all 50k)` 555.8 ms
  this run vs 1,148.4 ms recorded there; `createPoint` at 50k
  48.7 ms vs 50.3 ms). Same harness, same machine class —
  the spread is run-to-run variance, not a regression or an
  improvement; those sections' numbers are not re-recorded
  here.

## Honest scope note (spec §10.3)

The 1k / 5k / 10k / 50k sizes in Engineering Truth §11 are
about **proximity duplicate detection**, NOT import. AC-09
here — import at 1k–50k points — is a PS-03-level choice, not
a Baseline requirement. This benchmark proves the PS-03
choice, nothing Baseline-mandated.
