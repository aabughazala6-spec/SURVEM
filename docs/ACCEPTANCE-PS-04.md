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
| AC-09 | **Literal performance:** `inverse` / `forward` / `angle` under 5 ms per single call; area + perimeter + centroid of a 50,000-vertex polygon under 100 ms on the data layer; the UI stays responsive — documented data-layer numbers + real-browser check | `scripts/benchmark-cogo.ts` via `npm run bench:cogo` (numbers in docs/PS-04-COGO-BENCHMARK.md) + `e2e/cogo-smoke.spec.ts` ("polygon run stays responsive in the browser (AC-09)": 4-vertex polygon 139 / 132 / 154 ms across three runs, page drivable) | **FAIL — see below** |
| AC-10 | Release bar: `tsc --noEmit` zero errors, `npm run build` succeeds, all relevant tests 100% green | P-06 run: `npx tsc --noEmit` clean; `npm run build` succeeds; `npx vitest run` 610/610 (65 files); `npx playwright test` 7/7 green (was 5/5 — the 2 new COGO specs) | Pass |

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

## AC-09 — FAIL (the P-06 headline finding)

The single-call half of AC-09 **passes by four orders of
magnitude** (inverse 0.0955 µs, forward 0.1863 µs, angle
0.3001 µs per call — bar < 5 ms). The 1k polygon also passes
(8.7 ms). But the 50k-vertex polygon half **fails**: the full
`polygon()` call takes **18,556.8 ms** against the < 100 ms
bar — about 185× over — and it already fails at 5k vertices
(193.0 ms).

The cause is isolated, not guessed: the shoelace-only
baseline in the same benchmark takes 1.5 ms at 50k (it would
pass the bar on its own), so the O(n²) self-intersection
check mandated by §5.3 costs 18,555.4 ms — 99.99% of the
total. The scaling is quadratic (8.7 → 193.0 → 958.7 →
18,556.8 ms for 1k / 5k / 10k / 50k vertices), and the 50k
figure reproduced across two full benchmark runs (18,485.7 ms
first run, 18,556.8 ms second).

This is a **spec-bar finding, not a code defect**: the
implementation follows §5.3 exactly ("every edge against
every non-adjacent edge"). A sweep-line or bounding-box
pre-filter would be a different algorithm and therefore a
spec change, not a P-06 fix — nothing was changed, skipped,
or re-barred here. The decision belongs to P-07 (independent
review) and the owner: accept the bar as failed with this
finding, relax the AC-09 polygon bar, cap the polygon size
the UI accepts below 50k, or amend §5.3 to a faster check.
Until then AC-09 is recorded as **not met**. Full numbers,
method and limits in docs/PS-04-COGO-BENCHMARK.md.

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
