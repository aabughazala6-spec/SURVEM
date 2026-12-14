# Acceptance evidence — SURVEM-PS-09 (P-07 + P-08 review fix round)

Date: **2026-12-14**. Environment: Node v24.22.1, npm 10.9.4,
Vitest 5.1.2, Playwright 1.65.2, headless Chromium, proj4
2.23.0 (pinned, D-96), parameter set `crs-params-v1`.
Everything below is a result that was actually run; nothing
is claimed from a run that did not happen.

**Status: NOT closed.** This document assembles the evidence
and updates the §9 gate paperwork; closure is the
coordinator's decision after independent verification.
**Egypt 1907 ground truth is still absent** (see below):
converted export touching EPSG:22992 remains blocked for
every role (D-99) and readout carries the permanent
unvalidated warning. No control points were supplied and
none were fabricated.

## Egypt 1907 definition, conflict, and ground-truth state (owner review record)

- **Definition documented** (`lib/crs-definitions.ts`, D-98):
  EPSG Geodetic Parameter Dataset via the PROJ 9.5.1 mirror
  — datum Egypt 1907 on the Helmert 1906 ellipsoid
  (a = 6,378,200 m, 1/f = 298.3), Transverse Mercator,
  latitude of origin 30°N, central meridian 31°E, k0 = 1,
  false easting 615,000 m, false northing 810,000 m; area
  of use Egypt onshore 29°E–33°E plus the declared offshore
  extent (bounding box longitude 29°–34.27°, latitude
  21.99°–33.82°), enforced as the validity range (§5.5).
- **Conflict declared, not resolved in code:** the EPSG
  registry's published Egypt 1907 → WGS84 operation is a
  7-parameter Helmert transformation; the controlled project
  requirement recorded in the context pack and approved as
  D-97 is the 3-parameter
  `towgs84=-130.5,-105.3,145.6,0,0,0,0`, mounted exactly as
  recorded. The two disagree by well over 100 m in places.
  No parameter was invented, "corrected", or silently
  swapped for the registry operation.
- **Ground truth pending (§5.4):** owner control points
  (≥5, distributed, known in both Egypt 1907 / Red Belt and
  WGS84, with source/accuracy) have **not** been supplied,
  and no acceptance threshold has been approved before any
  residual computation — so no residuals exist and none are
  claimed. Until §5.4 passes with owner approval:
  `validationStatus` for Egypt-touching conversions stays
  `unvalidated`, readout warns permanently, and converted
  export touching EPSG:22992 is blocked for Admin included
  (FR-05, AC-05). Identity Egypt→Egypt applies no
  parameters, warns about nothing, and is not blocked
  (P-08 m6) — that is not a validation claim.

## AC-01 to AC-10 — proving tests

| AC | Criterion (spec §8) | Proving test(s) | Result |
|---|---|---|---|
| AC-01 | Reference vectors WGS84↔UTM 36N within §5.3 tolerance, both directions, grid coverage | `lib/__tests__/crs-engine.test.ts` (published Cairo vector both directions, definitional equator/central-meridian vectors, symmetry axis-swap guard), `lib/__tests__/crs-acceptance.test.ts` AC-02 grid | Pass |
| AC-02 | Round-trip ≤1 mm / 1e-8° every catalog pair on validity grids; determinism; order-free | `crs-engine.test.ts` round-trip grids (UTM + Egypt consistency), determinism/order test; `crs-acceptance.test.ts` "every catalog pair round-trips on a validity grid"; bench checksum/hash identity asserted per run | Pass |
| AC-03 | Dataset isolation: readout/export of A never reads B | `crs-data.test.ts` isolation, `crs-acceptance.test.ts` "batch readout and converted export read one dataset only", `crs-store.test.ts` dataset-switch clearing | Pass |
| AC-04 | Readout original beside converted, full context, no version bump, stored coordinates untouched | `crs-data.test.ts`, `crs-acceptance.test.ts` "readout value is the file value; nothing is written", `components/__tests__/crs-panel.test.tsx`, `e2e/crs-smoke.spec.ts` | Pass |
| AC-05 | Egypt 1907 block: converted export refused in preview, no file/record, every role; readout warns; WGS84↔UTM unblocked | `export-converted.test.ts` block for Admin+Engineer both directions, `crs-acceptance.test.ts` TXT/XYZ + both directions, `crs-permissions.test.ts` block above permissions, panel block reason + identity-Egypt no-warning (P-08 m6) | Pass — block live, ground truth pending |
| AC-06 | Converted KML from UTM: lon/lat order, header context, §4.3 record + hash, binding preview | `export-converted.test.ts` KML + tabular re-import + binding drift refusal; P-08: converted XYZ `#` context + target filename + re-import, geographic axis/sigma headers (`crs-review-fixes.test.ts`) | Pass |
| AC-07 | Field reads converted, cannot export converted; non-member exact not-found; revocation bites | `crs-permissions.test.ts` (matrix, non-member, revocation, archived), `export-converted.test.ts` Field refusal, `crs-acceptance-degenerate.test.ts` revocation on next export | Pass |
| AC-08 | Degenerate §5.6: non-finite, out-of-range, undeclared CRS, identity, one-failure batch refusal, empty/archived, zero network | `crs-engine.test.ts` named refusals + boundaries, `crs-acceptance*.test.ts` degenerate matrix + network monitor, P-08 m3 unknown/corrupt CRS named refusal (engine/assess/preview/readout, never TypeError/storage wording) | Pass |
| AC-09 | Literal performance: 50k batch any pair <2,000 ms median; 50k converted export <2,000 ms median; 1k/5k/10k/50k | `scripts/benchmark-crs.ts` via `npm run bench:crs` (numbers in docs/PS-09-CRS-BENCHMARK.md; bar failure now exits nonzero, P-08 m4) + `e2e/crs-smoke.spec.ts` browser check | Pass on the median — see benchmark doc for the fix-round run and KML margin |
| AC-10 | `tsc --noEmit` zero errors, build succeeds, tests green | Fix-round verification below | Pass with load flakes declared |

## P-08 independent review — fix round evidence (0B/2M/7m)

| Finding | Fix | Proof |
|---|---|---|
| M1 converted XYZ: no CRS/context in file, filename collides | Leading `# SURVEM converted export:` context line (import parser skips exactly that line in XYZ; `#`-led point codes survive); explicit-target filename suffix `-to-epsgNNNN` for converted and identity, unconverted unchanged; spec §4.3 amended | `crs-review-fixes.test.ts` M1: header content, row format declared, re-import rows exact, unconverted headerless, three-way filename distinctness |
| M2 duplicate exact codes misassign batch/export joins | Batch results carry input `index` + record `id`; readout, tabular, XYZ, KML all join by index — code is never identity | `crs-review-fixes.test.ts` M2: corrupt duplicate `DUP` records inserted past validators keep exact own coordinates/elevations in readout (by pointId), CSV rows, KML placemarks; pure batch index/id |
| m1 stale readout on point change/update/archive | Selection change/null and update/archive/unarchive of the readout point clear it; dataset version moving past the readout context marks it "(stale)" in the panel; data moving during conversion refuses install | `crs-store.test.ts` m1 sequence; panel stale marking in `components/CrsPanel.tsx` |
| m2 hidden target trap; in-flight preview installs on changed inputs | Kind→non-points and format→DXF clear the target with the switch; request builder normalizes hidden values; preview captures inputs and drops its result if they changed mid-flight | `export-store.test.ts` m2; `crs-review-fixes.test.ts` request-half normalization |
| m3 unknown/corrupt CRS → TypeError / storage misreport | Engine validates source/target/coordinate shape (`CrsError unknown-crs`); readout extracts descriptor id defensively; export resolution gains unknown-source/unknown-target named assessment problems | `crs-review-fixes.test.ts` m3: engine both sides + corrupt shapes, assess, preview (binding null, no "storage"), readout |
| m4 KML margin; benchmark exits 0 on bar FAIL | Byte-identical optimizations (decorate-sort points once, ExtendedData suffix cache, string-concat Placemarks, lone-surrogate count without cell array, index joins); `bench:crs` collects 50k bar failures and throws → nonzero exit | Benchmark doc fix-round run; existing exact-content KML/tabular suites green |
| m5 geographic headers easting/northing; sigma units implied | Converted geographic tabular headers `longitude`/`latitude` (import detection binds them); sigmas declared "as recorded in source CRS, metres, not transformed" in every converted header/description and renamed `sigmaE_source_metres` etc. in tabular; re-import provenance declared (context not stored, values at declared precision) in spec §4.3 and here | `crs-review-fixes.test.ts` m5: header line, renamed columns, `detectMapping` missing=[] + sigma binding, KML declaration |
| m6 identity Egypt wording inconsistent | One wording everywhere: "same system — no conversion, parameters not applied"; identity shows no unvalidated warning and preview states the D-99 block does not apply | `crs-review-fixes.test.ts` m6; `crs-panel.test.tsx` m6 (warning present for real conversion, absent for identity) |
| m7 acceptance/gates paperwork | This document; spec §9 gates updated to evidence-assembled (not closed), §10.4 decision record incl. Egypt definition/conflict; spec amendments in all 3 copies byte-identical | Spec md5 in the fix-round report |

**Re-import provenance (m5), declared plainly:** a converted
file's context line/header is recipient provenance. Re-importing
it into a target-CRS dataset writes points at the file's
declared precision (geographic 8 decimals, projected 3) with
sigmas as recorded source-CRS metres; the conversion context
(source, parameter version, validation status) is **not**
stored on the re-imported points. Keep the original file and
its export record for provenance.

## Fix-round verification (2026-12-14, sequential)

- `npm test`: **1197/1199 (138 files)** in two full runs —
  the same two component load flakes both times
  (`points-ui` findByText timeout, `map-panel-p07` 30-coincident
  5 s test timeout under full-suite load); both files green
  alone together (**16/16**), and `cogo-panel` green alone.
  Baseline was 1190; the fix round adds 9 tests
  (6 review-fixes + 1 crs-store + 1 export-store + 1 panel).
  Both numbers are reported; no full-suite 1199/1199 is claimed.
- `npx tsc --noEmit`: clean.
- `npm run build`: succeeds.
- Playwright: full suite **13/17** — one failure was the
  intended M1 filename suffix against the old e2e regex
  (expectation updated to `-to-epsg4326`), three were
  cold-compile navigation timeouts (COGO ×2, export AC-09).
  Rerun of crs+export+cogo: **5/6** (CRS and export green,
  COGO navigation timeout again); COGO alone also hit the
  known cold-compile navigation flake (0/2, both failures
  at the 5 s `toHaveURL` before any COGO interaction).
  No warm full-suite 17/17 is claimed.
- `npm run bench:crs`: exit 0, all AC-09 bars PASS —
  50k KML median 1,852.13 ms (range 1,675.88–1,979.11),
  CSV 1,163.96 ms, worst batch pair 343.45 ms; bar failure
  now exits nonzero (m4). Full tables in
  docs/PS-09-CRS-BENCHMARK.md.

## Gates (§9) — paperwork state

Foundation / Engineering / QA-QC: evidence assembled above
and in the benchmark doc. Security: conditional (local text
reviewed in P-08; no cloud CRS tables; sync deferred; O-4
audit writes still open). Release: **not closed** — the
coordinator closes after verification, and any closure must
record the Egypt 1907 ground-truth condition (D-99 block
live) explicitly.
