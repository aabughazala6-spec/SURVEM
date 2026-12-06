# Acceptance evidence — SURVEM-PS-04 (P-06)

Date: **2026-12-06**. Environment: Node v24.22.1, npm 10.9.4,
Vitest 2.1.9, Playwright 1.65.2, headless Chromium. Everything
below is a result that was actually run; nothing is claimed
from a run that did not happen.

## AC-01 to AC-10 — proving tests

| AC | Criterion (spec §8) | Proving test(s) | Result |
|---|---|---|---|
| AC-01 | `inverse` on known reference solutions (e.g. 3-4-5 triangle: distance 5.000 m, azimuth from the formula) matches within 1 mm / 0.0003° | `lib/__tests__/cogo.test.ts` ("3-4-5 triangle: distance 5, azimuth atan2(3, 4)"), `lib/__tests__/cogo-points.test.ts` ("inverse: 3-4-5 triangle — distance, azimuth, deltaH, 3D distance, context"), `lib/__tests__/cogo-store.test.ts` ("runs inverse with full context and no version bump (AC-01, AC-02)"), `e2e/cogo-smoke.spec.ts` ("COGO panel works end to end in the browser (AC-01/AC-02/AC-04)": 5.000 m, 36.8699°) | Pass |
| AC-02 | **Determinism:** same inputs + same dataset version = the same result, bit for bit, in every run; `forward` undone by `inverse` returns the start point within tolerance (round-trip test) | `lib/__tests__/cogo.test.ts` ("forward then inverse returns the start point (AC-02)"), `lib/__tests__/cogo-points.test.ts` ("determinism: the same inputs give the same outputs (AC-02)"), `lib/__tests__/cogo-acceptance.test.ts` — "AC-02: the same inputs give the same result bit-for-bit" (new in P-06: JSON identity of outputs, identical context except `computedAt`) | Pass |
| AC-03 | **Dataset isolation:** a computation on dataset A must not read or silently include dataset B's data, and saving a derived point lands in dataset A only | `lib/__tests__/cogo-permissions-scope.test.ts` ("a member of project A calling into project B gets the exact not-found error naming B, and learns nothing about A's points", "a result from dataset A passed to dataset B is rejected; a result computed in B saves into B only (AC-03)"), `lib/__tests__/cogo-points.test.ts` ("dataset isolation: a same-code point in dataset B is never read (AC-03)"), `lib/__tests__/cogo-store.test.ts` ("switching datasets clears the transient result (AC-03)") | Pass |
| AC-04 | `forward` + save as a derived point: the point shows in the table with `origin: "derived"` and `derivedFrom` encoding the function, source and inputs, the dataset version rises by exactly 1; recomputation from `derivedFrom` gives the same coordinate | `lib/__tests__/cogo-points-save.test.ts` ("saves a forward result as a derived point, version +1 exactly (AC-04/AC-08)"), `lib/__tests__/cogo-acceptance.test.ts` — "AC-04: a saved point's derivedFrom recomputes to the same coordinate (forward)" and "AC-04: a distanceDistance derivedFrom with sol= recomputes to the saved solution" (new in P-06), `lib/__tests__/cogo-store.test.ts` ("saves a derived point with origin derived and version +1 (AC-04, D-35)"), `components/__tests__/cogo-panel.test.tsx` ("runs forward with a DMS azimuth and saves the derived point"), `e2e/cogo-smoke.spec.ts` (same test as AC-01: C-01 saved, in the table, survives reload) | Pass |
| AC-05 | Saving with an existing code (or a case-variant duplicate) is rejected without overwrite or rename; saving into an archived dataset or archived project is rejected with a clear error, and running (read) is unaffected | `lib/__tests__/cogo-points-save.test.ts` ("duplicate code is rejected — no overwrite, no rename, zero bump (D-07)", "duplicate code is case-insensitive (D-07)", "archived dataset rejects the save (F-08) — zero points, zero bump", "archived project rejects the save (FR-03)"), `lib/__tests__/cogo-store.test.ts` ("saving with a duplicate code fails with zero bump (AC-05)", "archived dataset blocks the save but not the run (FR-12)") | Pass |
| AC-06 | `polygon` on the same vertices in both directions (CW and CCW) gives the same area and centroid within tolerance; the reported area is always positive | `lib/__tests__/cogo.test.ts` ("CW and CCW give identical area and centroid within tolerance (AC-06)", "100×100 square: area 10000, perimeter 400, centroid (50,50)"), `lib/__tests__/cogo-points.test.ts` ("polygon: 100×100 square — area, perimeter, centroid; CW equals CCW") | Pass |
| AC-07 | Field can run COGO (run only) and cannot save a derived point (explicit refusal); a non-member can neither run nor save nor learn details from error messages | `lib/__tests__/cogo-permissions.test.ts` (function × role matrix: runCogo / saveCogoPoint), `lib/__tests__/cogo-permissions-scope.test.ts` (cross-project, exact safe-error strings), `lib/__tests__/cogo-points.test.ts` ("Field may run COGO (D-31)", "non-member gets exactly the dataset not-found error (AC-07)"), `lib/__tests__/cogo-store.test.ts` ("Field runs but cannot save (D-31, AC-07)"), `components/__tests__/cogo-panel.test.tsx` ("Field runs COGO but sees no save form (D-31)", "Field sees the save denial note on a savable result (D-31)") | Pass |
| AC-08 | Every successful derived-point save bumps the dataset version by exactly 1 with a generated note, save and bump in one transaction; a failed save = zero points and zero bump | `lib/__tests__/cogo-points-save.test.ts` ("saves a forward result as a derived point, version +1 exactly (AC-04/AC-08)", M1 races: "rejects a save when the dataset is archived between the gates and the transaction", "rejects a save when the actor is removed between the gates and the transaction"), `lib/__tests__/cogo-acceptance.test.ts` — "connection loss during save: a Result error, zero points, zero bump (§8)" (new in P-06: `db.points.add` forced to throw inside the transaction, `saveCogoPoint` returns the `Result` error) | Pass |
| AC-09 | **Literal performance:** `inverse` / `forward` / `angle` under 5 ms per single call; area + perimeter + centroid of a 50,000-vertex polygon under 100 ms on the data layer; the UI stays responsive — documented data-layer numbers + real-browser check | `scripts/benchmark-cogo.ts` via `npm run bench:cogo` (numbers in docs/PS-04-COGO-BENCHMARK.md) + `e2e/cogo-smoke.spec.ts` ("polygon run stays responsive in the browser (AC-09)": 4-vertex polygon 139 / 132 / 154 ms across three runs, page drivable) | **Pass — after the P-07 fixes (see below)** |
| AC-10 | Release bar: `tsc --noEmit` zero errors, `npm run build` succeeds, all relevant tests 100% green | P-07 fixes run: `npx tsc --noEmit` clean; `npm run build` succeeds; `npx vitest run` 628/628 (68 files); `npx playwright test` 7/7 green | Pass |

**Coverage history (audit first, then fill):** AC-01–AC-08 and
every §8 failure case were already covered by the P-02–P-05
suites (605 tests), except four gaps. P-06 added 5 tests (610
total, 65 files): `lib/__tests__/cogo-acceptance.test.ts`
(bit-for-bit determinism, two `derivedFrom` recompute tests,
connection loss during save, cancellation during save-code
entry) and 2 E2E tests in `e2e/cogo-smoke.spec.ts` (full panel
flow AC-01/AC-02/AC-04, polygon responsiveness AC-09). The
benchmark is new in P-06 (`scripts/benchmark-cogo.ts`,
`npm run bench:cogo`, also the third half of `npm run bench`).
The P-07 fixes added 18 tests (628 total, 68 files): 2
polygon grid tests in `lib/__tests__/cogo.test.ts` (tiny
convex square / tiny bow-tie at UTM coordinates), 4
in-transaction membership race tests in the new
`lib/__tests__/write-membership-race.test.ts`, 4 transient
chaining tests in the new
`lib/__tests__/cogo-points-transient.test.ts` (split out of
`cogo-points.test.ts` by the 500-line rule), 6 chaining
tests in the new
`lib/__tests__/cogo-store-transient.test.ts` (split out of
`cogo-store.test.ts` by the 500-line rule), 1 chaining panel
test in `components/__tests__/cogo-panel.test.tsx`, and 1
transient-source `derivedFrom` test in
`lib/__tests__/cogo-points-transient.test.ts` (moved from
`cogo-points-save.test.ts` by the 500-line rule). The
pure result helpers (`cogoResultSavable`,
`suggestCogoDescription`, `extractChainableCoordinate`)
were split out of `lib/cogo-store.ts` into the new
`lib/cogo-result.ts` by the same rule (the store was at
511 lines).

## AC-09 — PASS after the P-07 fixes (was FAIL in P-06)

The single-call half of AC-09 **passes by four orders of
magnitude** (inverse 0.0955 µs, forward 0.1242 µs, angle
0.3187 µs per call in the P-07 run — bar < 5 ms). The
50k-vertex polygon half **failed in P-06** and **passes
after the P-07 fixes**.

**P-06 (the finding).** The full `polygon()` call took
**18,556.8 ms** against the < 100 ms bar — about 185× over
— and it already failed at 5k vertices (193.0 ms). The
cause was isolated, not guessed: the shoelace-only baseline
in the same benchmark took 1.5 ms at 50k (it would pass the
bar on its own), so the O(n²) self-intersection check
mandated by §5.3 cost 18,555.4 ms — 99.99% of the total.
The scaling was quadratic (8.7 → 193.0 → 958.7 → 18,556.8
ms for 1k / 5k / 10k / 50k vertices), and the 50k figure
reproduced across two full benchmark runs (18,485.7 ms
first run, 18,556.8 ms second). This was a **spec-bar
finding, not a code defect**: the implementation followed
§5.3 exactly ("every edge against every non-adjacent
edge"). A sweep-line or bounding-box pre-filter would be a
different algorithm and therefore a spec change, not a P-06
fix — nothing was changed, skipped, or re-barred in P-06.
The decision belonged to P-07 (independent review) and the
owner.

**P-07 (the fix).** The owner chose the amendment: §5.3 now
mandates a bounding-box pre-filter with a uniform grid index
(verdict-preserving — intersecting segments share their
intersection point, which lies in both boxes and therefore
in a shared cell), and `polygon()` was re-implemented with
it. The 50k median is **62.3 ms** in the canonical P-07
run (runs 88.1 / 47.2 / 62.3 ms), and the bar passes at
every size (1k 1.2 ms, 5k 6.2 ms, 10k 5.2 ms). The plain
bounding-box skip alone was NOT enough (5,661.0 ms at 50k
— the pair enumeration itself is O(n²)); the grid index is
what removes the enumeration cost. Two further costs
surfaced while profiling and were fixed in the same change:
the string-keyed "distinct vertices" `Set` (52–120 ms on
its own — replaced by an early-exit numeric check) and the
flat numeric grid key (neighbouring cells collide into one
bucket past 2⁵³, so one edge can be inserted twice — the
pair loop skips `i === j`; regression-tested with a tiny
convex square at UTM coordinates). The 50k median was
measured eight times during the fixes (79.4, 55.6, 71.0,
57.8, 45.2, 41.7, 47.2, 62.3 ms) — every median under the
bar; individual runs ranged 23.7–149.8 ms on this noisy
shared VM, so the margin (about 1.3–2.4×) is real but not
large. The worst case is still O(n²) when all boxes overlap
(e.g. a star-shaped ring) — the documented §5.3 trade-off.
Full numbers, method and limits in
docs/PS-04-COGO-BENCHMARK.md. AC-09 is recorded as
**met**.

## §8 failure cases — outcomes

| Failure case | Proving test(s) | Outcome |
|---|---|---|
| Coincident points for `inverse` | `lib/__tests__/cogo.test.ts` — "coincident points throw the named error (D-33)", `lib/__tests__/cogo-points.test.ts` — "rejects coincident points for inverse (D-33)" | Named error, no result. Pass |
| Zero or negative distance for `forward` | `lib/__tests__/cogo.test.ts` — "zero or negative distance throws (D-33)", `lib/__tests__/cogo-points.test.ts` — "rejects zero distance for forward (D-33)" | Named error, no result. Pass |
| Parallel bearings for intersection | `lib/__tests__/cogo.test.ts` — "parallel bearings throw (D-33)", `lib/__tests__/cogo-points.test.ts` — "rejects parallel bearings (D-33)" | Named error, no result. Pass |
| Intersection behind a station | `lib/__tests__/cogo.test.ts` — "an intersection behind a station throws (D-33)" | Named error, no result. Pass |
| Non-intersecting circles | `lib/__tests__/cogo.test.ts` — "non-intersecting circles throw (D-33)", `lib/__tests__/cogo-points.test.ts` — "rejects non-intersecting circles (D-33)" | Named error, no result. Pass |
| Polygon with fewer than 3 distinct vertices | `lib/__tests__/cogo.test.ts` — "fewer than 3 distinct vertices throws (D-33)", `lib/__tests__/cogo-points.test.ts` — "rejects a polygon with fewer than 3 distinct vertices (D-33)" | Named error, no result. Pass |
| Self-intersecting polygon | `lib/__tests__/cogo.test.ts` — "self-intersecting (bow-tie) polygon throws (D-33)" | Named error, no result. Pass |
| Polygon vertices on one line (no centroid) | `lib/__tests__/cogo.test.ts` — "collinear vertices throw — no centroid (D-33)" | Named error, no result. Pass |
| Geographic CRS (EPSG:4326) | `lib/__tests__/cogo-points.test.ts` — "rejects a geographic CRS dataset (D-30)" | Exact `COGO requires a projected CRS` error, no computation. Pass |
| Dataset with no declared CRS | `lib/__tests__/cogo-points.test.ts` — "rejects a dataset with no declared CRS (D-30)" | Exact projected-CRS error, no computation. Pass |
| Result coordinate outside the CRS family range | `lib/__tests__/cogo-points-save.test.ts` — "a result outside the CRS family range is rejected — zero points, zero bump (§5.3)" | Rejected at save; zero points, zero bump. Pass |
| Save with an existing code | `lib/__tests__/cogo-points-save.test.ts` — "duplicate code is rejected — no overwrite, no rename, zero bump (D-07)" (plus case-insensitive variant) | Rejected; no overwrite, no rename. Pass |
| Lost connection during save | `lib/__tests__/cogo-acceptance.test.ts` — "connection loss during save: a Result error, zero points, zero bump (§8)" (new in P-06; forced with `vi.spyOn` on `db.points.add`, the PS-03 P-07 technique, so the throw lands inside the save transaction after the pre-checks) | A `Result` error, not a throw; zero points, zero bump. Pass |
| Cancellation during save-code entry | `lib/__tests__/cogo-acceptance.test.ts` — "cancellation during save-code entry writes nothing (§8)" (new in P-06; store level — the user runs a forward, types a code, then abandons the form via `clearCogo`; there is no Cancel button in the UI, abandoning the form is the cancel path) | Zero points, zero bump, result cleared. Pass |

## Defects found and fixed in the P-07 fixes

All six P-07 review findings were fixed (owner decision
2026-12-06: fix the majors and the 4 minors), plus two
implementation defects found while fixing M1. Final
verification: 628/628 tests (68 files), `tsc --noEmit`
clean, `npm run build` succeeds, Playwright 7/7,
`npm run bench:cogo` AC-09 passes (50k polygon median
62.3 ms).

- **M1 — AC-09 spec self-contradiction (§5.3 vs AC-09).**
  Spec amended in both copies: the pairwise
  self-intersection check is replaced by a bounding-box
  pre-filter with a uniform grid index (verdict-preserving);
  §6.3 performance note and §10.2 risk row updated to
  match. `polygon()` re-implemented with the grid. The
  plain bounding-box skip alone was measured first and
  failed (5,661.0 ms at 50k); the grid is what passes
  (62.3 ms median). No sweep-line, no relaxed bar, no
  polygon cap.
- **M2 — membership window in shared write paths.**
  `createPoint`, `updatePoint` and `createObservation`
  checked membership/role only at the pre-transaction
  gates. All three now re-check inside the transaction via
  the shared `requireMembershipInTransaction` helper
  (`lib/dataset-write.ts`, raw `getMembershipRole` +
  `canPerform` — the wrapped `requireProjectRole` must not
  run inside a transaction). Four deterministic race tests
  (`lib/__tests__/write-membership-race.test.ts`) prove
  removal/demotion mid-write rejects with zero writes and
  zero bump; each test was also run with the helper stubbed
  to always allow, and all four failed — the tests guard
  the fix.
- **m1 — §5.3 distance row.** Split: `forward` rejects
  zero/negative distance; `offset` rejects zero only
  (negative = left, §4.2/D-25). Spec wording only — the
  implementation already did this.
- **m2 — §6.3 "through createPoint" wording.** Amended in
  both copies (plus the overview bullet, FR-05 and the
  D-28 row, which stated the same mechanism): `saveCogoPoint`
  is its own transaction with clash check + `validatePoint`
  + add + bump (bump failure throws), with the rationale
  recorded — `createPoint`'s transaction has no
  in-transaction membership re-check, so delegating would
  reopen the M2 window. `saveCogoPoint` was NOT re-routed
  through `createPoint`.
- **m3 — transient-coordinate chaining (§4.2).**
  Implemented, not deferred: `runCogo` accepts a point
  code OR a transient `{ easting, northing }` as any point
  input (codes resolve as before; transients are validated
  for finiteness and used directly, never stored);
  `buildCogoRequest` takes the transient as the `from`
  slot; the store holds `cogoTransientFrom` with a "use
  this coordinate as the From point" button on chainable
  results (forward / intersections / offset / selected
  distance–distance solution / polygon centroid) and a
  read-only From display with a clear button. The transient
  survives function switches (chaining means taking one
  function's result into ANOTHER function) and is cleared
  by typing a From code, by the clear button, by a new
  transient, or by a dataset/project switch. Spec §6.3/§6.4
  amended with the mechanism and the lifetime rule.
- **m4 — dataset version in `derivedFrom` (§4.4).**
  `derivedFrom` now ends with `:v=<datasetVersion>` — the
  version at compute time (e.g.
  `cogo:forward:P1:az=45.0000:dist=100.000:v=7`) — and a
  transient source encodes as
  `transient:<easting>;<northing>` (3 decimals). The
  acceptance recompute tests now parse `v=` and assert it
  equals the result's `datasetVersion`, proving
  recompute-from-lineage uses the compute-time version.
- **Found while fixing M1 (implementation defect): the
  "distinct vertices" `Set`.** `polygon()` built 50k
  `${easting},${northing}` strings just to count distinct
  vertices — 52–120 ms on its own, more than the grid
  check. Replaced by an early-exit numeric check
  (`Map<number, Set<number>>`, stops at 3 distinct
  points). Same verdict, O(1) on a real ring.
- **Found while fixing M1 (implementation defect): false
  self-intersection from grid-key collision.** The flat
  numeric grid key (`cx · 2³² + cy`) collides past 2⁵³, so
  one edge whose box spans two colliding cells is inserted
  twice into the same bucket — and the pair loop tested the
  edge against itself (a segment "intersects" itself),
  throwing on a valid convex ring. Fixed with the
  `i === j` skip, regression-tested with a tiny convex
  square and a tiny bow-tie at UTM coordinates (the square
  test fails without the skip — verified by removing it).
- **Found while fixing M1 (build defect): `for...of` over a
  Map iterator.** This tsconfig has no `target` (so ES5)
  and no `downlevelIteration`; tsc rejects it (TS2802).
  Fixed with `Array.from(cells.values())` — the only
  Map-iterator loop in the codebase.
- **Found while fixing M2 — FIXED after owner decision
  (freeze-gap fix, before the P-07 fixes push).**
  `createObservation`'s transaction had no in-transaction
  freeze re-check, and `setObservationStatus`
  (archive/unarchive) had the identical gap: an archive
  landing between the gate and the transaction would let
  the write through. Both now call `openDatasetForWrite`
  inside the transaction (same as the point writes;
  `projects` added to the transaction scope), with
  deterministic race tests in
  `lib/__tests__/observation-freeze-race.test.ts`
  (dataset-archive → exact F-08, project-archive → exact
  FR-03, zero writes, zero bump — each test verified to
  fail against the unfixed code). Note: the
  in-transaction freeze error reads "changing its
  points (F-08)" (the `openDatasetForWrite` default),
  while the pre-transaction gate for observations reads
  "changing its observations (F-08)" — same error family,
  different noun by timing. Also note: `openDatasetForWrite`
  additionally requires a declared dataset CRS, so
  observation writes into a CRS-less dataset now fail
  with the FR-09 "no declared CRS" error (previously
  allowed — no test covered it).

## Defects found in P-06

**No product defect was found.** The AC-09 polygon-bar
failure is a spec-bar finding (above), not a defect — the
code does exactly what §5.3 specifies. Three failures
during P-06 were test-authoring bugs (mine, not the product):

1. **E2E heading collision.** The first E2E test asserted
   the panel heading with `getByRole("heading", { name:
   "COGO" })`, which also substring-matched the dataset
   title "E2E cogo A". Fixed with `{ exact: true }` — the
   same class as the PS-03 P-07 dataset-name collision.
2. **E2E vertex-label collision.** `getByLabel("Vertex 4")`
   matched both the input and the "Remove vertex 4" button
   (its accessible name contains "Vertex 4"). Fixed with
   `{ exact: true }` on all four vertex fills.
3. **Acceptance-test actor mismatch.** The cancellation
   test read the dataset version through the shared
   `datasetVersion` helper, which reads as ADMIN_ID — not a
   member of the LOCAL_USER_ID-seeded project in that test.
   Fixed with a local reader as the creator.

## §9 gates

Not marked here — marking gates is P-07 (independent review
+ Red Team + owner decision), like PS-01, PS-02 and PS-03.
The Security Gate stays conditional as the spec records it
(§9): the local Authorization/isolation half is reviewed in
P-07; there are no new cloud tables in PS-04 (derived points
sync as ordinary points).
