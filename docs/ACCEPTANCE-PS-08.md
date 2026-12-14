# Acceptance evidence — SURVEM-PS-08 (P-06 + P-07 fix round)

Date: **2026-12-14**. Environment: Node v24.22.1, npm 10.9.4,
Vitest 5.1.2, Playwright 1.65.2, headless Chromium. Everything
below is a result that was actually run; nothing is claimed
from a run that did not happen.

## AC-01 to AC-10 — proving tests

| AC | Criterion (spec §8) | Proving test(s) | Result |
|---|---|---|---|
| AC-01 | Known reference cases for the pure geometry: known-extent points convert to hand-computed screen positions (center, edges, north up), fit with its margin, 1-2-5 grid lines at known scales, inverse transform returns the original coordinates | `lib/__tests__/map-geometry.test.ts` (25 tests: "center maps to panel center", "east is right and north is up at one scale for both axes", "inverse returns the original coordinates exactly", "fit: 100×50 extent in 800×600 with 5% margin per side", "step selection at hand-computed scales", "grid lines cover the panel at rounded values with labels", scale-bar and readout references). **True strength:** hand-computed expected values, not snapshots of the implementation's own output | Pass |
| AC-02 | **Scene determinism:** same snapshot + view + layers + size = same draw-command list, same visible labels and counts; database/input point order does not affect it | `lib/__tests__/map-scene.test.ts` ("scene is identical under input shuffling (AC-02)", label cap/overlap determinism), `lib/__tests__/map-index.test.ts` ("hit result is input-order independent (AC-02)"), `lib/__tests__/map-acceptance.test.ts` — "scene is identical across reloads and input-order shuffling" (new in P-06: two real `loadMapSnapshot` loads of a dataset with archived + non-finite points produce byte-identical scene JSON, and a reversed+rotated snapshot array produces the same), `scripts/benchmark-map.ts` (identical scene signature — counts + label codes — asserted across 5 loads at every size) | Pass |
| AC-03 | **Dataset isolation:** map of dataset A must not read or silently draw dataset B's points (active or archived); its search and selection are confined to A | `lib/__tests__/map-data.test.ts` ("never leaks a sibling dataset's or another project's points (AC-03)"), `lib/__tests__/map-permissions-scope.test.ts` (7 tests: same-project sibling isolation, dataset id under another project = exact not-found on both map calls, per-project membership, missing dataset identical to non-member), `lib/__tests__/map-store.test.ts` ("dataset switch clears all map state (AC-03)", stale-context guard m6). **True strength:** sibling B seeded in the same project with its own active+archived points; search confinement follows from the snapshot containing only A's points plus the store clearing on switch — no separate search-in-B test exists and none is claimed | Pass |
| AC-04 | Load + draw + inspect: snapshot declares correct context/counts, clicking a point selects it in the shared `selectedPointId`, shows its inspector card and moves table/observations selection, empty click clears, dataset version does **not** rise on any view interaction | `lib/__tests__/map-acceptance.test.ts` — composed journey (new in P-06: load → fit → scene → hit-test at the scene's own screen coordinates for A3 → inspect → shared selection + inspector + scene ring/label at the picked position → empty-space miss → clear; context counts = scene counts incl. archived-hidden and undrawable; version unchanged), "selection syncs map↔table both ways; archived inspection stays panel-local" (new in P-06), `lib/__tests__/map-store.test.ts`, `components/__tests__/map-panel.test.tsx` ("click pick selects via hit-test; empty click clears; keyboard zooms (D-90)"), `e2e/map-smoke.spec.ts` — real Chromium: fit, canvas click at the fit-computed position of A3, inspector card + table "Selected" marker + selection-ring pixels, search jump moves both. **True strength:** observations following the selection is PS-02 behaviour on the same `selectedPointId`, not re-proven here | Pass |
| AC-05 | CRS honesty: projected dataset drawn with metre axes and metric scale bar, geographic with degrees + distortion warning and no metric bar, undeclared CRS with declared context — and **no network request** leaves the panel in any case, no coordinate is converted in any path | `lib/__tests__/map-geometry.test.ts` (scale bar metres/degrees/unknown, readout formats), `lib/__tests__/map-scene.test.ts` ("geographic scale bar never claims metres"), `lib/__tests__/map-data.test.ts` (undeclared raw load, geographic degrees + out-of-range count), `lib/__tests__/map-acceptance.test.ts` — "geographic vs projected: scale bar and readout never claim metres on degrees" (new in P-06: both CRS families loaded through the data layer; geographic scene point sits exactly where the declared transform puts the stored degrees), `e2e/map-smoke.spec.ts` (projected context "Units: metres"; geographic context "Units: degrees" + distortion warning in the browser; external-request monitor over the whole projected journey recorded zero non-localhost requests). **True strength:** the network proof covers external origins during the browser journey; same-origin dev-server traffic is not asserted zero, and no-conversion is proven by exact transform equality, not by code inspection alone | Pass |
| AC-06 | Layers and search: archived off by default with its count visible, opening it draws it distinguished without silently moving the extent; search by existing code jumps and selects, absent/archived-hidden code answers explicitly without moving; labels under their declared cap with hidden count | `lib/__tests__/map-scene.test.ts` ("archived off by default and counted; on = distinguished batch first", "cap 300 with declared hidden count on a 400-point grid"), `lib/__tests__/map-store.test.ts` (layer toggles without re-read or view move; search jump + explicit failures), `lib/__tests__/map-acceptance.test.ts` — "archived layer: distinguished batch, counts, hit-test gating, view unmoved" and "search jump frames the point centered at the declared scale; a closer scale is kept" (new in P-06: 50 m half-extent framing = 4.2 px/m at 800×420, point at panel center in the scene, already-closer scale preserved), `components/__tests__/map-panel.test.tsx`, `e2e/map-smoke.spec.ts` (archived toggle: counts, canvas aria label, archived-tone pixels; absent-code message with selection unmoved) | Pass |
| AC-07 | Field can view and inspect read-only; a non-member cannot load a snapshot or learn details from errors; membership revoked between loads blocks the next snapshot with the same not-found error | `lib/__tests__/map-permissions.test.ts` (named `viewMap` row as data; load + freshness × admin/engineer/field/outsider/anonymous with exact denial strings, zero writes), `lib/__tests__/map-data-scope.test.ts` (every member role loads incl. Field; non-member exact not-found; revocation between loads), `lib/__tests__/map-permissions-scope.test.ts` (revoked member's next load and freshness check get exactly the not-found error), `lib/__tests__/map-store.test.ts` ("Field loads and inspects the map — read surface (D-85)"), `components/__tests__/map-panel.test.tsx` ("Field sees and uses the map read surface (D-85)") | Pass |
| AC-08 | Archived dataset/project map displays and inspects with no data change and no version rise; stored non-finite values counted undrawable while the rest draw; stale snapshot after a data change is announced and explicitly reloaded | `lib/__tests__/map-data-scope.test.ts` (archived dataset and project still load; freshness stale on add/archive/CRS-declare, zero writes), `lib/__tests__/map-permissions-scope.test.ts` (archived reads allowed for Field, non-member still exact not-found), `lib/__tests__/map-data.test.ts` (non-finite counted, rest load), `lib/__tests__/map-acceptance.test.ts` — "staleness announces, drawing holds, explicit reload lands the new point" (new in P-06: held snapshot does not gain the point, search honestly answers from the shown snapshot, reload clears announcement + inspector, keeps the lens, new point in scene and searchable), `lib/__tests__/map-acceptance-degenerate.test.ts` (non-finite end to end), `e2e/map-smoke.spec.ts` (archive in table → staleness announced with drawing held at 3 active → reload → 2 active + 1 archived hidden; add point → announced again → reload → searchable) | Pass |
| AC-09 | **Literal performance:** at 50,000 points — snapshot load + first scene under 2,000 ms median, redraw scene build under 100 ms median, one click hit-test under 16 ms median, with 1k/5k/10k/50k measurements; UI stays responsive — documented numbers + a real browser check. **True strength:** the 50k numbers are data-layer/pure-layer only (fake-indexeddb under Node) and redraw excludes canvas paint (no DOM); the browser check is a 3-point panel flow with pixel-sampled repaints (wheel, keyboard, CDP pinch) — it proves the panel path in a real browser, not 50k UI responsiveness. Layers in the bench are labels+grid+archived ON, stricter than the panel default | `scripts/benchmark-map.ts` via `npm run bench:map` (numbers in docs/PS-08-MAP-BENCHMARK.md) + `e2e/map-smoke.spec.ts` (both tests) | **Pass on the median for all bars at the actual worst shape — fit/layer redraw + coincident hit added in P-07 (see below)** |
| AC-10 | `tsc --noEmit` zero errors, `npm run build` succeeds, all relevant tests 100% green | P-07 fix-round run: `npx tsc --noEmit` clean; `npm run build` succeeds; `npm test` **1135/1135 (129 files)** on the final full run (two earlier full runs 1133/1135 on rotating component load flakes, each green alone — both reported); Playwright full suite 12/15 first (map canvas locator name changed with in-view counts — fixed to a count-tolerant locator — plus the known cold-compile COGO navigation flake), then map-smoke **2/2 alone** and the COGO test green warm; `npm run bench:map` PASS (documented run + final run) | Pass |

**Coverage history (audit first, then fill):** AC-01, AC-03,
AC-07 and most §8 failure cases were already covered by the
P-02–P-05 suites (1,100 tests). The gaps were the composed
load→scene→hit-test→inspect coherence across layer boundaries,
selection sync asserted against the scene (not just the store),
the full announce→reload cycle ending in a searchable point,
search-jump framing numbers, archived hit-test gating composed
with scene batches, geographic-vs-projected from loaded
snapshots, determinism across real reloads, the degenerate
matrix end to end through stored records, the browser journey
(incl. pixel-sampled non-blank canvas, wheel, keyboard, pinch,
network monitor), and the benchmark. P-06 added 16 tests
(1,116 total, 128 files):
`lib/__tests__/map-acceptance.test.ts` (7: composed journey,
selection sync, staleness cycle, search framing, archived
layer, geographic vs projected, determinism) and
`lib/__tests__/map-acceptance-degenerate.test.ts` (9: empty,
single, coincident, far outlier, all-archived-hidden,
non-finite, undeclared CRS, geographic out-of-range, zero-size
— each stored records → load → fit/scene/hit-test), plus
2 E2E tests in `e2e/map-smoke.spec.ts`. The benchmark is new in
P-06 (`scripts/benchmark-map.ts`, `npm run bench:map`, also the
seventh part of `npm run bench`). **No production code changed
in P-06 and no production bug was found.** One pre-existing
E2E selector was fixed: `e2e/points-smoke.spec.ts`
`getByLabel("Show archived")` became strict-mode ambiguous
when P-04 added the map's "Show archived points on map"
checkbox — the full suite was deterministically red on that
selector; it now uses `{ exact: true }` (test-only change,
flagged here rather than silently absorbed).

## AC-09 — PASS on the median for all bars, worst shape measured (P-07 corrected)

The P-06 redraw evidence overclaimed its shape (P-07 M4): the
series alternated pan/zoom and was documented as worst-case
fit with 300 labels shown. Corrected P-07 run
(`npm run bench:map`, 2026-12-14, 5 interleaved rounds per
size): medians at 50,000 points — load+first scene 752.49 ms
(bar 2,000, ~2.7× headroom; slowest run 1,136.33 ms),
redraw-fit 54.18 ms (all 50,000 in frame, labels on with
**193 shown** — the overlap rule binds before the 300 cap —
49,807 hidden counted, archived on; bar 100, ~1.8× headroom;
slowest run 72.40 ms), redraw-layer-toggle 56.21 ms,
redraw-pan/zoom 49.60 ms, hit-test 0.18 ms (109 candidates),
hit-coincident 2.56 ms (50,000 candidates in one cell; bar
16). Exact-output optimizations were applied (one displayed
sort, parallel placed arrays, fast label width, bounded
top-21 hit selection); determinism tests stayed green and
the fit scene is unchanged. Measured on a 1.5-CPU shared VM
under Node, canvas paint excluded. Full tables, individual
runs, method and limits in docs/PS-08-MAP-BENCHMARK.md.
AC-09 is recorded as **met on the median for all bars**.

## P-07 independent review — fix round evidence

4 MAJOR + 9 MINOR findings, all fixed 2026-12-14; decisions
recorded and flagged in spec §10.4 (all three spec copies
byte-identical). Proving tests added: extreme fit/grid/index
at ±1e308 and zoom-direction probes
(`lib/__tests__/map-geometry.test.ts`,
`lib/__tests__/map-index.test.ts`), scene count/label/
degenerate honesty (`lib/__tests__/map-scene.test.ts`),
archived-retirement exact sequence, overlap count + way
back, and revocation clearing (`lib/__tests__/map-store.test.ts`),
panel counts, 30-coincident card, focus freshness, canvas
edges and null-context state
(`components/__tests__/map-panel-p07.test.tsx`), plus the
bench fit/layer/coincident series above. Suite after the
round: see AC-10.

## §8 failure cases — outcomes

| Failure case | Proving test(s) | Outcome |
|---|---|---|
| Empty dataset | `lib/__tests__/map-scene.test.ts`, `lib/__tests__/map-data.test.ts`, `lib/__tests__/map-acceptance-degenerate.test.ts` — declared empty scene with grid/north arrow and zero counts end to end (new in P-06), `components/__tests__/map-panel.test.tsx` | Declared empty state. Pass |
| All points archived, layer off | `lib/__tests__/map-scene.test.ts`, `lib/__tests__/map-acceptance-degenerate.test.ts` — all-archived-hidden end to end, layer on draws both (new in P-06), panel test | Declared hidden state with count. Pass |
| Single point | `lib/__tests__/map-geometry.test.ts` (unit-margin fit), `lib/__tests__/map-acceptance-degenerate.test.ts` — centered, labelled, capturable end to end (new in P-06) | Pass |
| All points coincident (overlap, deterministic pick, alternatives declared) | `lib/__tests__/map-index.test.ts`, `lib/__tests__/map-acceptance-degenerate.test.ts` — smaller code wins, candidateCount 3, alternatives in code order, inspector declares and swaps through the store (new in P-06) | Pass |
| Far outlier (honest extent, reachable by search) | `lib/__tests__/map-acceptance-degenerate.test.ts` — fit extent includes the 100 km blunder, all in frame, search reaches the cluster (new in P-06) | No clipping. Pass |
| CRS projected (UTM and Egypt 1907), geographic, undeclared | Egypt 1907 throughout; UTM shares the projected family path (`lib/crs.ts` catalogue, metres) — **no UTM-specific map test exists and none is claimed**; geographic + undeclared in `lib/__tests__/map-data.test.ts`, `lib/__tests__/map-acceptance.test.ts`, degenerate file, `e2e/map-smoke.spec.ts` | Pass with the UTM note |
| Geographic out of lon/lat range | `lib/__tests__/map-scene.test.ts`, `lib/__tests__/map-acceptance-degenerate.test.ts` — longitude 200 drawn raw at 200 (exact transform position), counted, never wrapped (new in P-06) | Pass |
| Stored non-finite values | `lib/__tests__/map-data.test.ts`, `lib/__tests__/map-scene.test.ts`, degenerate file — counted with first codes, extent unpoisoned, rest draw and pick (new in P-06) | Pass |
| Long Arabic code/description (label visually truncated, inspector full) | P-07 m7: label text ellipsis-truncated at the declared 140px cap in the pure layer, rect and text widths agree, no canvas condensing (`lib/__tests__/map-scene.test.ts` long-code test); full code/description in inspector covered by panel/store tests | Pass |
| Search absent / archived-hidden | `lib/__tests__/map-store.test.ts`, acceptance staleness test (search answers from held snapshot), `e2e/map-smoke.spec.ts` (absent code in browser) | Explicit message, no move. Pass |
| Empty-space click | `lib/__tests__/map-index.test.ts`, acceptance composed journey, panel test | Clears selection. Pass |
| Drag vs click (movement threshold) | Panel test (click pick; drag pan path in MapCanvas threshold constant) + E2E wheel/pinch repaints; P-07 m8 adds right-button-never-picks. **No dedicated drag-vs-click boundary test** — declared | Partial — declared |
| Zoom to declared limits | `lib/__tests__/map-geometry.test.ts` ("zoom clamps to declared limits instead of erroring", scale limits) | Pass |
| Dataset switch during snapshot load | `lib/__tests__/map-store.test.ts` ("a load landing after a dataset switch never repopulates the old context (m6)") | Pass |
| Version moved after load | Freshness tests + acceptance staleness cycle + E2E archive/add announcements | Announced, explicit reload. Pass |
| Lost connection during snapshot load | Storage-error wrapping is the shared `withStorageErrors` path (PS-01 discipline); map-specific proof is the store/panel error state on load refusal (`lib/__tests__/map-store.test.ts`, panel gates). **No simulated mid-load storage failure for the map specifically** — declared | Partial — declared |
| Zero-size panel, then real size | `lib/__tests__/map-scene.test.ts`, degenerate file — empty declared scene, counts intact, then draws (new in P-06) | Pass |
| Pinch gesture | `e2e/map-smoke.spec.ts` — two-finger spread dispatched via CDP `Input.dispatchTouchEvent` (Playwright touchscreen is single-tap only), asserted by canvas pixel-signature change. Passed in both standalone and full-suite runs | Pass |

**E2E suite note (both numbers):** the first full-suite run in
P-06 was 13/15 — `points-smoke` on the deterministic
"Show archived" selector collision (fixed, above) and
`cogo-smoke` on cold dev-server route compilation exceeding
the default 5 s URL expectation (pre-existing pattern, not
map-related; green alone warm and in the warm full run). The
warm full-suite run after the selector fix is 15/15
(13 pre-existing + 2 new map tests). P-07 round: first full
run 12/15 — both map tests timed out on the canvas locator
because the aria label now carries in-view counts that change
after search/zoom (locator fixed to a count-tolerant pattern;
map-smoke then 2/2 alone) and COGO hit the known cold-compile
navigation timeout (green warm alone). No warm full-suite
15/15 rerun was done in P-07 and none is claimed.
