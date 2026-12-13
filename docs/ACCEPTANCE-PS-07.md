# Acceptance evidence — SURVEM-PS-07 (P-06)

Date: **2026-12-13**. Environment: Node v24.22.1, npm 10.9.4,
Vitest 2.1.9, Playwright 1.65.2, headless Chromium. Everything
below is a result that was actually run; nothing is claimed
from a run that did not happen.

## AC-01 to AC-10 — proving tests

| AC | Criterion (spec §8) | Proving test(s) | Result |
|---|---|---|---|
| AC-01 | Known reference cases for every format and content kind (points with Arabic description, missing elevations, recorded accuracy; observations with nested value keys; known traverse stations; known QA issues) match the expected file in content and structure: columns/order/quoting tabular, entities/layers/units DXF, Placemarks/coordinates KML. **True strength:** DXF/KML are proven by exact structural assertions on the generated text; DXF was additionally parsed and audited by a real reader in the P-07 fix round — ezdxf 1.4.5 (local validation tooling only, never an app dependency, D-78) `readfile` OK, dxfversion AC1015, audit 0 errors / 0 fixes on full (active+archived, labels on), empty, and labels-off files, before and after the $HANDSEED/owner-handle hardening. AutoCAD itself was not run; KML has no external-validator proof | `lib/__tests__/export-tabular.test.ts` ("writes exact CSV bytes: BOM, CRLF, quoting, empty cells, code order", "TXT is the same columns tab-delimited; XYZ is headerless minimal", "observations flatten value keys as a sorted union, empty when absent", "traverse stations carry run closure context in every row", "QA runs export one row per check; issues export canonical JSON"), `lib/__tests__/export-dxf-kml.test.ts` ("writes R2000 header, metre units, layers, POINT+TEXT, XDATA, context comments", "escapes Arabic codes as \\U+XXXX and flags missing elevation", "writes Document context, Active folder, lon/lat order, ExtendedData") | Pass |
| AC-02 | **Determinism:** same snapshot + same parameters = same file bytes and same SHA-256 in every generation, same record order; changing one parameter (archived inclusion) changes the fingerprint understandably | `lib/__tests__/export-assessment.test.ts` ("same snapshot + parameters = identical content in every format", "point input order does not affect the bytes", "changing one parameter changes the content understandably"), `lib/__tests__/export-runs.test.ts` ("regenerating the same export yields identical bytes and a second record (D-73)"), `lib/__tests__/export-acceptance.test.ts` — composed journey (new in P-06: Admin generates, Engineer regenerates byte-identical content/hash/file name with only the audit actor different; `includeArchived` then changes the hash and adds the archived row distinguished by status), `scripts/benchmark-export.ts` (identical hash asserted across 5 runs at every size/format) | Pass |
| AC-03 | **Dataset isolation:** exporting dataset A must not read or silently include dataset B's records (points, observations, runs), and the export record lands in dataset A only | `lib/__tests__/export-records.test.ts` ("exporting dataset A never reads dataset B and records only in A", "a dataset from another project reads as not-found at export scope"), `lib/__tests__/export-permissions-scope.test.ts` ("a record id from dataset A reads as not-found through dataset B", "a dataset id addressed under another project is the exact not-found error on every export call"), `lib/__tests__/export-acceptance.test.ts` — "exports every content kind from A without reading B's records" (new in P-06: B in the **same** project with its own point/observation/traverse run/QA run+issue under B-only markers; all five kinds exported from A contain only A markers, records land only in A, B's version and record counts unchanged). **True strength:** B's traverse/QA records are seeded directly as stored records, because export reads stored runs; points/observations go through the data layer | Pass |
| AC-04 | Preview + generate + download: preview shows correct counts/context/warnings with no write; generation writes an export record whose hash matches the downloaded bytes, with correct size/count/version; dataset version does **not** rise. **True strength:** the browser test matches the downloaded bytes' SHA-256 against the 12-hex short hash the panel displays; full-hash equality over the exact returned bytes is proven at the data layer. **P-07 M1:** generation is bound to the preview fingerprint — data drift after preview (point added, status changed without a version move, QA issue resolved) refuses by name with zero records, proven in `lib/__tests__/export-p07-fixes.test.ts` and through the store in `lib/__tests__/export-p07-store.test.ts` | `lib/__tests__/export-runs.test.ts` ("reports counts, context and file name, and writes nothing", "generates CSV, records hash/size/count/version, and bumps nothing"), `lib/__tests__/export-acceptance.test.ts` — composed journey (new in P-06: preview zero writes → generate → hash recomputed over returned bytes → Field lists/gets the record → zero bump), `lib/__tests__/export-store.test.ts` ("generation requires a preview, then records before returning bytes (D-77)"), `components/__tests__/export-panel.test.tsx` ("previews counts and context, then downloads the exact recorded bytes"), `e2e/export-smoke.spec.ts` ("Export panel previews, downloads, and records in the browser (AC-04)": real Chromium download event, exact suggested file name, BOM/CRLF content with the seeded points, downloaded SHA-256 prefix equals the displayed record hash, record list, reload persistence, generation disarmed after reload) | Pass |
| AC-05 | Honest CRS eligibility: KML for a projected/undeclared dataset refused with a named error and no file/record; DXF for geographic/undeclared refused likewise; tabular without CRS proceeds with warning and declared empty context; projected coordinates never appear in a generated KML | `lib/__tests__/export-dxf-kml.test.ts` ("KML refuses projected and undeclared CRS with a named error", "DXF refuses geographic and undeclared CRS; Egypt 1907 is eligible", "tabular carries every CRS family and undeclared, with declaration"), `lib/__tests__/export-runs.test.ts` ("shows KML ineligibility for a projected dataset as a preview error (D-68)", "refuses KML for a projected dataset: no content, no record (AC-05)", "generates KML from a geographic dataset with degrees units"), `lib/__tests__/export-acceptance-failures.test.ts` — eligibility end to end (new in P-06: KML on **UTM** EPSG:32636 and on undeclared CRS, DXF on undeclared and on geographic EPSG:4326 — exact named errors in preview and generation, zero records; the same UTM dataset then generates DXF; tabular on undeclared CRS proceeds with `undeclared-crs` warning and null record CRS; geographic KML carries lon/lat only, no projected coordinate values) | Pass |
| AC-06 | Round-trip re-import: an exported points CSV is imported into another dataset with the same CRS through the PS-03 path with automatic base-column mapping, yielding the same codes, coordinates, and elevations at full precision. **True strength:** codes/coordinates/elevations (and description) are proven exact; heightKind, origin, status, and timestamps are exported columns but are **not** restored by PS-03 auto-mapping and are not claimed. **P-07 m2 exception (declared, spec §5.2/§10.4):** a formula-like text cell (`=`, `+`, `-`, `@` led) is neutralized with a leading apostrophe and does not round-trip byte-exact; numeric cells stay numeric and exact — proven in `lib/__tests__/export-p07-fixes.test.ts` ("formula-like text cells are neutralized; numeric cells stay exact") | `lib/__tests__/export-tabular.test.ts` ("header binds PS-03 import detection with no missing base columns (D-70)", "numbers round-trip exactly, -0 writes as 0, exponents expand plain"), `lib/__tests__/export-acceptance.test.ts` — "re-imports the exact exported CSV bytes into a same-CRS dataset at full precision" (new in P-06: the exact recorded/downloaded bytes feed `previewImport` with `detectMapping` on the exported header — missing = [] — then `commitImport`; imported codes/eastings/northings/elevations/descriptions equal the source exactly, including an Arabic description with comma, quote, and newline and a null elevation) | Pass |
| AC-07 | Field cannot preview or generate (explicit refusal) and can read export records; a non-member cannot export or learn details from error messages; membership removal or role demotion mid-generation blocks the record and the download | `lib/__tests__/export-permissions.test.ts` (named rows as data; preview/generate × admin/engineer/field/outsider/anonymous with exact denial/not-found strings; denied generates write zero records), `lib/__tests__/export-permissions-scope.test.ts` (record list/get matrix incl. Field reads; cross-dataset/project exact safe errors), `lib/__tests__/export-records.test.ts` ("removal between snapshot and record write blocks the export", "demotion between snapshot and record write blocks the export"), `components/__tests__/export-panel.test.tsx` ("Field sees the explanation and records, no form or controls (D-72)") | Pass |
| AC-08 | Export from an archived dataset/project proceeds with an audit record, no data change, no version rise; non-finite values or an invalid format/content combination refuse the whole generation with no partial file and no record | `lib/__tests__/export-runs.test.ts` ("generates from an archived dataset and writes the audit record (D-71, AC-08)", "generates from an archived project too (D-71)", "record-write failure returns an error and no content (D-77)"), `lib/__tests__/export-permissions-scope.test.ts` (archived preview+generate allowed, Field still role-denied, zero bump), `lib/__tests__/export-assessment.test.ts` ("non-finite coordinates reject with count and first codes", "invalid format/kind combinations are named problems", "labelHeightM outside declared bounds is a named problem"), `lib/__tests__/export-acceptance-failures.test.ts` — "refuses whole generation with no partial file or record" (new in P-06: DXF/observations, KML/qa-issues, `runId` on points, `labelHeightM` 0 on DXF with labels on (bounds scoped to where the height affects content, P-07 m7) — preview errors equal generation errors, zero records) | Pass |
| AC-09 | **Literal performance:** complete points export generation on 50,000 points under 2,000 ms on the data layer (median of documented runs) **per format** (CSV and DXF and KML on a geographic dataset), with 1k/5k/10k/50k measurements; UI stays responsive — documented data-layer numbers + a real browser check. **True strength:** TXT/XYZ were also measured (§7 "every format"); the browser check is a 3-point panel flow (221 ms export-only run, 209 ms full-suite run) — it proves the panel path in a real browser, not 50k UI responsiveness; the 50k numbers are data-layer only (fake-indexeddb under Node) | `scripts/benchmark-export.ts` via `npm run bench:export` (numbers in docs/PS-07-EXPORT-BENCHMARK.md) + `e2e/export-smoke.spec.ts` ("Export preview and download stay responsive in the browser (AC-09)", 3-point fixture) | **Pass on the median for every format — margin documented (see below)** |
| AC-10 | `tsc --noEmit` zero errors, `npm run build` succeeds, all relevant tests 100% green | P-06 run: 972/972 (114 files), Playwright 13/13, bench PASS ×2. **P-07 fix-round run (2026-12-13):** `npx tsc --noEmit` clean; `npm run build` succeeds; `npm test` **996/996 (117 files)** on rerun (first run 995/996 — one cogo-panel component flake under full-suite load, the known intermittent; both numbers reported); `npm run test:e2e` **13/13**; `npm run bench:export` PASS all formats on the median (50k medians CSV 1,279.15 / TXT 1,020.82 / XYZ 753.18 / DXF 1,626.93 / KML 1,428.89 ms; one individual DXF run 2,072.22 ms over the bar, median passes) | Pass |

**Coverage history (audit first, then fill):** AC-01, AC-02,
AC-07, and most §8 failure cases were already covered by the
P-02–P-05 suites (962 tests). The gaps were the composed
preview → generate → record → regenerate journey, the actual
PS-03 re-import round-trip (only header detection was proven
before), same-project isolation across traverse/QA kinds,
app-level eligibility for UTM/undeclared/geographic pairs,
empty-dataset generation per format at the data layer,
archived distinction per family at the data layer,
invalid-combination refusal end to end, preview abandonment
in the panel, the browser download flow, and the benchmark.
P-06 added 10 tests (972 total, 114 files):
`lib/__tests__/export-acceptance.test.ts` (3: composed
journey, AC-06 round-trip, AC-03 all kinds),
`lib/__tests__/export-acceptance-failures.test.ts` (5:
eligibility ×2, empty per format, archived per family,
invalid combinations),
`components/__tests__/export-acceptance-panel.test.tsx` (2:
preview abandonment, refused-preview recovery), and 2 E2E
tests in `e2e/export-smoke.spec.ts` (full panel flow AC-04,
responsiveness AC-09). The benchmark is new in P-06
(`scripts/benchmark-export.ts`, `npm run bench:export`, also
the sixth part of `npm run bench`). No production code
changed in P-06, and no production bug was found by the
acceptance or E2E work.

## AC-09 — PASS on the median for every format, margin documented

Two same-day benchmark runs, each 5 interleaved runs per
size/format, every individual 50,000-point run under the
2,000 ms bar. Medians at 50,000 points: CSV 1,205.52 /
1,248.12 ms (EPSG:22992), TXT 993.32 / 917.68 ms, XYZ
681.12 / 683.63 ms, DXF 1,314.85 / 1,447.50 ms, KML
1,338.43 / 1,388.32 ms (EPSG:4326). The tightest margins are
DXF and KML at about 1.4–1.5×; the slowest individual runs
were DXF 1,730.26 ms (~87% of the bar) and KML 1,641.22 ms
(~82%), with one TXT noise spike at 1,619.62 ms against a
917.68 ms median — reported, not trimmed. The ordering
tracks output size (XYZ 2.0 MB fastest; DXF 20.8 MB and KML
26.1 MB slowest); the benchmark times the whole
`generateExport` call and does not separately probe snapshot
read vs serialization vs hashing, so no component split is
claimed. Nothing was tuned in P-06. Full 1k/5k/10k/50k
tables, individual runs, method, and limits in
docs/PS-07-EXPORT-BENCHMARK.md. AC-09 is recorded as **met
on the median for every format, margin documented**.

## §8 failure cases — outcomes

| Failure case | Proving test(s) | Outcome |
|---|---|---|
| Empty dataset for every format | `lib/__tests__/export-tabular.test.ts` ("empty dataset exports a valid header-only file with a warning"), `lib/__tests__/export-dxf-kml.test.ts` ("empty dataset is a valid DXF with no entities and a warning", "empty geographic dataset is a valid KML with an empty Active folder"), `lib/__tests__/export-acceptance-failures.test.ts` — "generates a valid empty file and zero-count record for every format" (new in P-06: CSV/TXT/XYZ/DXF projected + KML geographic through preview/generate, `empty-export` warning, zero-count record, zero bump) | Valid empty file + audit record per format. Pass |
| KML for projected (UTM and Egypt 1907) and undeclared CRS | `lib/__tests__/export-dxf-kml.test.ts` (pure matrix), `lib/__tests__/export-runs.test.ts` (Egypt 1907 end to end), `lib/__tests__/export-acceptance-failures.test.ts` (UTM + undeclared end to end, exact errors, zero records; new in P-06) | Named refusal, no file, no record. Pass |
| DXF for geographic and undeclared CRS | `lib/__tests__/export-dxf-kml.test.ts` (pure), `lib/__tests__/export-acceptance-failures.test.ts` (both end to end; new in P-06) | Named refusal, no file, no record. Pass |
| Tabular without CRS | `lib/__tests__/export-tabular.test.ts` ("undeclared CRS exports tabular with empty crs cells and a warning"), `lib/__tests__/export-acceptance-failures.test.ts` (preview warning + null record CRS end to end; new in P-06) | Proceeds declared. Pass |
| Point without elevation in every format (incl. XYZ refusal) | `lib/__tests__/export-tabular.test.ts` (empty elevation cell; XYZ refusal in `export-assessment.test.ts` "XYZ refuses missing elevation and whitespace codes; CSV carries both"), `lib/__tests__/export-dxf-kml.test.ts` (DXF Z=0 + `elevationMissing=true` + warning; KML clampToGround), AC-06 round-trip null elevation | Carried honestly per family; XYZ refuses. Pass |
| Whitespace code with XYZ; Arabic code/description in every format | `lib/__tests__/export-assessment.test.ts` (XYZ whitespace refusal), `lib/__tests__/export-tabular.test.ts` (Arabic description, BOM), `lib/__tests__/export-dxf-kml.test.ts` (Arabic code `\U+0646` escape, ASCII-only DXF, description omission declared; KML UTF-8 Arabic with XML escaping) | Pass |
| Description with comma, quote, newline (sound tabular quoting) | `lib/__tests__/export-tabular.test.ts` (exact CSV bytes), AC-06 round-trip re-imports the same description exactly | Pass |
| Stored non-finite values | `lib/__tests__/export-assessment.test.ts` ("non-finite coordinates reject with count and first codes", KML out-of-range refusal) | Whole generation refused by name. Pass |
| Geographic coordinates out of range with KML | `lib/__tests__/export-assessment.test.ts` ("KML refuses out-of-range geographic coordinates") | Named refusal. Pass |
| Invalid format/content combination; parameter out of bounds | `lib/__tests__/export-assessment.test.ts` (named problems), `lib/__tests__/export-acceptance-failures.test.ts` (end to end, zero records; new in P-06) | Pass |
| Archived inclusion on/off (counts, layers/folders, status column) | `lib/__tests__/export-tabular.test.ts`, `lib/__tests__/export-dxf-kml.test.ts` (archived layers/folder), `lib/__tests__/export-runs.test.ts` (preview counts), `lib/__tests__/export-acceptance-failures.test.ts` — per-family end to end (new in P-06) | Excluded by default; distinguished when included. Pass |
| QA run with capped issues | `lib/__tests__/export-tabular.test.ts` ("QA runs export one row per check; issues export canonical JSON" — `qa-issues-capped` warning asserted) | Stored issues exported, cap declared. Pass |
| Export from archived dataset/project | `lib/__tests__/export-runs.test.ts`, `lib/__tests__/export-permissions-scope.test.ts`, `components/__tests__/export-panel.test.tsx` (archived panel download) | Proceeds with audit record, zero bump. Pass |
| Dataset version moved between preview and generation | `lib/__tests__/export-p07-fixes.test.ts` — "reviewer reproduction: add point after preview refuses, zero records; re-preview succeeds" (the actual preview→generate window, P-07 M1), plus non-version drift (status change, QA resolve) in the same file and the store path in `lib/__tests__/export-p07-store.test.ts`. The narrower snapshot→record-write window remains proven by `lib/__tests__/export-records.test.ts` ("dataset version movement between snapshot and write refuses with re-preview (§6.3)") — that test alone did **not** prove this case before P-07, and this row previously overstated it | Named re-preview refusal, zero records; re-preview then generates. Pass |
| Lost connection during export-record write | `lib/__tests__/export-runs.test.ts` ("record-write failure returns an error and no content (D-77)") | `Result` error, no download content, no partial record. Pass |
| Cancellation during preview (no write) | `lib/__tests__/export-store.test.ts` ("parameter edits clear the preview so generation matches it"), `components/__tests__/export-acceptance-panel.test.tsx` — abandoning a ready preview by changing format disarms generation, zero records/downloads, then the new parameters generate normally; refused preview likewise writes nothing and recovers (new in P-06; there is no Cancel button, so abandonment is the shape) | Pass |

## P-07 fix round (2026-12-13, owner-approved: 1 MAJOR + 9 MINOR)

New proof: `lib/__tests__/export-p07-fixes.test.ts` (12: M1
binding ×3, m1 unrepresentable text ×2, m2 formula
sanitization, m3 DXF $HANDSEED/owner handles, m6 scoped
qa-issues read, m7 normalization ×2, m8 file-name cap, m9
bytes-only result), `lib/__tests__/export-p07-store.test.ts`
(7: m4 role clear + records error, M1 store path, m5 double
generate / double load-more / context switch during records
reload, m6 source-run paging past 100),
`components/__tests__/export-p07-panel.test.tsx` (5: m4
error≠empty ×2, m6 load-more button, m8 deferred revocation,
M1 panel copy). Existing tests changed only where behaviour
intentionally changed: generated `.content` assertions now
decode `bytes` (m9), the `labelHeightM: 0` refusal fixture is
DXF-scoped (m7), and the BOM assertion accounts for the
default decoder stripping it. DXF ezdxf validation: see AC-01
true strength. Spec amendments and every judgment call are
recorded in spec §10.4 (all three copies byte-identical).
