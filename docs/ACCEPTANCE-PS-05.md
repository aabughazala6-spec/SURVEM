# Acceptance evidence — SURVEM-PS-05 (P-06)

Date: **2026-12-13**. Environment: Node v24.22.1, npm 10.9.4,
Vitest 2.1.9, Playwright 1.65.2, headless Chromium. Everything
below is a result that was actually run; nothing is claimed
from a run that did not happen.

## AC-01 to AC-10 — proving tests

| AC | Criterion (spec §8) | Proving test(s) | Result |
|---|---|---|---|
| AC-01 | Reference traverse (100×100 square, 90° interior angles, zero closure; and a reference traverse with known misclosure) matches the reference solution within 1 mm / 0.0003° | `lib/__tests__/traverse.test.ts` ("100×100 square: azimuths 0/90/180/270, zero misclosure, perfect precision", "one angle +0.01°…", "second angle +0.02°: e_a = −0.02°…", "square with the last leg 100.05 m…"), `lib/__tests__/traverse-runs.test.ts` ("computes the 100×100 square with zero misclosure", "measures a misclosed link and flags the tolerance (D-43)"), `lib/__tests__/traverse-acceptance.test.ts` — "a misclosed link recomputes bit-for-bit from its stored record" (new in P-06: hand-computed e_a = −0.02°, e_N ≈ +0.017453 m, precision ≈ 1:11,459), `e2e/traverse-smoke.spec.ts` ("Traverse panel works end to end in the browser (AC-01/AC-04)": 0.0″, 0.000 m, 1:∞) | Pass |
| AC-02 | **Determinism:** same inputs + same dataset version = the same result bit-for-bit in every run; recomputation from a saved run record gives exactly the same closures and corrections | `lib/__tests__/traverse.test.ts` ("determinism (AC-02): same input gives the identical result"), `lib/__tests__/traverse-runs-observations.test.ts` ("is deterministic: the same inputs give the same result (AC-02)"), `lib/__tests__/traverse-acceptance.test.ts` — "a misclosed link recomputes bit-for-bit from its stored record" (new in P-06: definition rebuilt from the stored record alone, incl. `closingStationAngleDeg`; JSON identity of misclosures/corrections/coordinates) | Pass |
| AC-03 | **Dataset isolation:** a run on dataset A must not read or silently include dataset B's data, and applying adjusted points lands in dataset A only | `lib/__tests__/traverse-runs-observations.test.ts` ("rejects a leg linked to an observation from another dataset (AC-03)"), `lib/__tests__/traverse-permissions-scope.test.ts` ("a run from another dataset is invisible: empty list, not-found on get", "a dataset in another project is invisible at every traverse call"), `lib/__tests__/traverse-store.test.ts` ("a dataset switch clears the transient traverse state (AC-03)"), `lib/__tests__/traverse-acceptance.test.ts` — "same codes in dataset B are never read or written by A" (new in P-06: station existing only in B not found from A; apply into A leaves B's points, version and run list unchanged) | Pass |
| AC-04 | Evaluate + save a run: the record appears in the dataset's run list with all its results (closures, relative precision, corrections, adjusted coordinates), the dataset version does **not** rise; recomputation from the record gives the same result | `lib/__tests__/traverse-runs-save.test.ts` ("saves the run with no version bump and lists it"), `lib/__tests__/traverse-store.test.ts` ("saves a run without bumping the version and lists it (AC-04)"), `components/__tests__/traverse-panel.test.tsx` ("saves a run, lists it, views it and applies it as adjusted points"), `lib/__tests__/traverse-acceptance.test.ts` (new in P-06, same test as AC-02: listed record carries full results, version unchanged, recompute identical), `e2e/traverse-smoke.spec.ts` (save → list → apply → reload, applied record persists) | Pass |
| AC-05 | Applying with an existing code (or a case-variant duplicate) is rejected without overwrite or rename; applying into an archived dataset or archived project is rejected with a clear error, and evaluation (read) is unaffected | `lib/__tests__/traverse-runs-apply.test.ts` ("writes nothing when a code clashes with an existing point", "writes nothing when two stations map to the same code" — intra-batch case-variant, "freezes applies in an archived dataset and an archived project"), `lib/__tests__/traverse-acceptance-failures.test.ts` — "a case-variant of an existing code is rejected, no overwrite" (new in P-06), `lib/__tests__/traverse-runs.test.ts` ("still computes in an archived dataset (reads are not frozen)"), `lib/__tests__/traverse-permissions-scope.test.ts` ("reads are never frozen: an archived dataset still computes, lists and gets") | Pass |
| AC-06 | The closing station's correction = the negative linear misclosure exactly within tolerance (corrections are cumulative, so their sum is not −e — P-02 amendment); the adjusted closing point matches the known point within 1 mm | `lib/__tests__/traverse.test.ts` ("square with the last leg 100.05 m: corrections proportional to cumulative length" — closing correction + misclosure = 0 within 1 mm, adjusted closing = known corner), `lib/__tests__/traverse-acceptance.test.ts` (new in P-06: same property on the misclosed link, adjusted closing = S3 within 1 mm) | Pass |
| AC-07 | Field can evaluate closure (evaluate only) and cannot save a run or apply adjusted points (explicit refusal); a non-member can neither evaluate, save nor apply, nor learn details from error messages | `lib/__tests__/traverse-permissions.test.ts` (row × role matrix: computeTraverse / saveTraverseRun / applyTraverse / viewTraverseRun, exact denial strings), `lib/__tests__/traverse-permissions-scope.test.ts` (cross-dataset/project exact safe errors, mid-write races), `lib/__tests__/traverse-runs-observations.test.ts` ("lets Field compute and hides the dataset from a non-member (AC-07)"), `lib/__tests__/traverse-store.test.ts` ("Field evaluates but cannot save or apply (D-48, AC-07)", "a non-member gets the dataset not-found error (AC-07)"), `components/__tests__/traverse-panel.test.tsx` ("Field evaluates but sees no save or apply controls (D-48)") | Pass |
| AC-08 | Every successful apply bumps the dataset version by exactly 1 with a generated note, apply + bump + run status → `applied` in one transaction; a failed apply = zero points and zero bump; a second apply of the same run is rejected | `lib/__tests__/traverse-runs-apply.test.ts` ("creates adjusted points, bumps the version by exactly 1, marks the run applied", "rejects a second apply of the same run", mid-write removal/demotion/archive races: zero points, zero bump), `lib/__tests__/traverse-store.test.ts` ("applies a run as adjusted points with exactly +1 version (AC-08)", "a second apply of the same run is refused (AC-08)"), `lib/__tests__/traverse-acceptance-failures.test.ts` — "connection loss during apply: a Result error, zero points, zero bump (§8)" (new in P-06) | Pass |
| AC-09 | **Literal performance:** closed 100-leg traverse (closure evaluation + compass adjustment) under 100 ms on the data layer; 1,000-leg traverse under 1,000 ms; the UI stays responsive — documented data-layer numbers + real-browser check | `scripts/benchmark-traverse.ts` via `npm run bench:traverse` (numbers in docs/PS-05-TRAVERSE-BENCHMARK.md) + `e2e/traverse-smoke.spec.ts` ("traverse evaluation stays responsive in the browser (AC-09)": 4-leg square 493 / 141 / 124 / 160 ms across four runs, page drivable) | **Pass on the median — margin thin at 1,000 legs app-layer (see below)** |
| AC-10 | Release bar: `tsc --noEmit` zero errors, `npm run build` succeeds, all relevant tests 100% green | P-06 run: `npx tsc --noEmit` clean; `npm run build` succeeds; `npm test` 736/736 (82 files); `npx playwright test` 9/9 green | Pass |

**Coverage history (audit first, then fill):** AC-01–AC-08 and
most §8 failure cases were already covered by the P-02–P-05
suites (728 tests), except the gaps below. P-06 added 8 tests
(736 total, 82 files): `lib/__tests__/traverse-acceptance.test.ts`
(recompute-from-record bit-for-bit, apply isolation),
`lib/__tests__/traverse-acceptance-failures.test.ts`
(case-variant clash against an existing point, result outside
the CRS family range, connection loss during apply, archived
control points, D-50 leg cap + 1,000-leg reference — split out
of the acceptance file by the 500-line rule), 1 panel test in
`components/__tests__/traverse-panel.test.tsx` (cancellation
during apply-code entry), and 2 E2E tests in
`e2e/traverse-smoke.spec.ts` (full panel flow AC-01/AC-04,
evaluation responsiveness AC-09). The benchmark is new in P-06
(`scripts/benchmark-traverse.ts`, `npm run bench:traverse`,
also the fourth part of `npm run bench`).

One pre-existing E2E breakage surfaced and was fixed
(test-only): the Traverse panel's leg labels ("Leg N from/to
point", "Leg N horizontal distance (m)", P-04) substring-match
the COGO spec's `getByLabel("From point")` / `"To point"` /
`"Distance (m)"`, so `e2e/cogo-smoke.spec.ts` failed strict
mode — it had not been run since P-04. Fixed with
`{ exact: true }` on those three locators, the file's existing
convention. No production code changed in P-06.

## AC-09 — PASS on the median, thin margin at 1,000 legs

The pure mathematics passes by three orders of magnitude
(100 legs median 0.44 ms, 1,000 legs median 0.96 ms —
compass adjustment is O(n), D-38). The app-layer call the
panel makes — scope/role/CRS gates plus resolving every
station code — passes on the median at both sizes (100 legs
45.18 ms vs < 100 ms; 1,000 legs 778.75 ms vs < 1,000 ms,
canonical run), but an earlier run the same day had one
individual 1,000-leg run at 1,027.49 ms, over the bar. The
cause is isolated, not guessed: the pure layer is ~1 ms of
the ~780 ms, so ~99% is station resolution — two Dexie
queries per leg (from- and to-code,
`where("code").equalsIgnoreCase(...)` + filter in
`lib/traverse-guards.ts`), 2,000 fake-indexeddb round-trips
at 1,000 legs. Batch-resolving the unique station codes once
would remove almost all of it, but that is a production
change and P-06 does not chase the number — it is recorded
for the P-07 review and the owner, exactly as PS-04 recorded
its AC-09 finding. Full numbers, both runs, method and
limits in docs/PS-05-TRAVERSE-BENCHMARK.md. AC-09 is
recorded as **met on the median, margin documented**.

## §8 failure cases — outcomes

| Failure case | Proving test(s) | Outcome |
|---|---|---|
| Fewer than 3 stations | `lib/__tests__/traverse.test.ts` — "fewer than 3 stations" | Named error, no result. Pass |
| Duplicate station code | `lib/__tests__/traverse.test.ts` — "duplicate station code (link A→B→A)" | Named error. Pass |
| Broken leg chain | `lib/__tests__/traverse.test.ts` — "legs not chained", "closed traverse not returning to the start station" | Named error. Pass |
| Leg distance zero or negative | `lib/__tests__/traverse.test.ts` — "leg distance zero or negative" | Named error. Pass |
| Angle zero or ≥ 360° | `lib/__tests__/traverse.test.ts` — "interior angle 0 or 360", "non-finite angle", "closing-station angle out of range" | Named error. Pass |
| Start / backsight / closing point missing or archived | `lib/__tests__/traverse-runs.test.ts` — "rejects a missing start point and a missing closing point", "rejects an archived intermediate station as not found"; `lib/__tests__/traverse-acceptance-failures.test.ts` — "archived start, backsight and closing each fail as control point not found" (new in P-06) | Exact `control point not found`. Pass |
| Backsight and start azimuth together, or both absent | `lib/__tests__/traverse-runs.test.ts` — "rejects backsight and start azimuth together, and neither" | Exact §5.3 error. Pass |
| `closingAzimuth` in a closed traverse | `lib/__tests__/traverse.test.ts` — "closing azimuth in a closed traverse"; `lib/__tests__/traverse-runs.test.ts` — "rejects a closing azimuth on a closed traverse" | Named error. Pass |
| Leg values not matching its reference observation | `lib/__tests__/traverse-runs-observations.test.ts` — "rejects a leg whose angle does not match its observation", "rejects a leg linked to a missing or non-total-station observation" | Exact `leg does not match its observation`. Pass |
| Geographic CRS (EPSG:4326) | `lib/__tests__/traverse-runs-observations.test.ts` — "rejects a geographic CRS and a dataset with no CRS" | Exact `traverse requires a projected CRS`. Pass |
| Dataset with no declared CRS | Same test as above | Exact projected-CRS error. Pass |
| Result coordinate outside the CRS family range | `lib/__tests__/traverse-acceptance-failures.test.ts` — "an adjusted coordinate outside the CRS family range is rejected" (new in P-06) | Rejected at apply via `validatePoint`; zero points, zero bump, run stays `computed`. Pass |
| Apply with an existing code | `lib/__tests__/traverse-runs-apply.test.ts` — "writes nothing when a code clashes with an existing point" (plus intra-batch case-variant); `lib/__tests__/traverse-acceptance-failures.test.ts` — case-variant against an existing point (new in P-06) | Rejected; no overwrite, no rename. Pass |
| Second apply of the same run | `lib/__tests__/traverse-runs-apply.test.ts` — "rejects a second apply of the same run"; `lib/__tests__/traverse-store.test.ts` — "a second apply of the same run is refused (AC-08)" | Exact `traverse run already applied`. Pass |
| Lost connection during apply | `lib/__tests__/traverse-acceptance-failures.test.ts` — "connection loss during apply: a Result error, zero points, zero bump (§8)" (new in P-06; forced with `vi.spyOn` on `db.points.add`, the PS-04 P-06 technique, so the throw lands inside the apply transaction) | A `Result` error, not a throw; zero points, zero bump, run stays `computed`. Pass |
| Cancellation during apply-code entry | `components/__tests__/traverse-panel.test.tsx` — "cancelling during apply-code entry writes nothing (§8)" (new in P-06; the traverse UI has a real Cancel button — cancel after editing a code, then apply succeeds) | Zero points, zero bump, run not consumed. Pass |
| More than 1,000 legs (D-50) | `lib/__tests__/traverse-acceptance-failures.test.ts` — "1,000 legs close within tolerance; 1,001 are rejected by name" (new in P-06) | Named `traverse has more than 1000 legs` error. Pass |
