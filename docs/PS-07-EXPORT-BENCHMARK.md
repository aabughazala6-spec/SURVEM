# Export benchmark — SURVEM-PS-07 (P-06, AC-09)

Date: **2026-12-13**. Environment: Node v24.22.1, npm 10.9.4,
Vitest 2.1.9, Playwright 1.65.2, headless Chromium. Data-layer
numbers are under Node on this VM (1.5 shared CPUs, 6 GB RAM) —
a slow, noisy harness, not a fast machine; treat the numbers as
order of magnitude, not a performance promise. Everything below
is a result that was actually run; nothing is claimed from a
run that did not happen.

Run with `npm run bench:export` (`scripts/benchmark-export.ts`,
vite-node; NOT part of `npm test`), or as the sixth part of
`npm run bench`. Shared harness in `scripts/bench-common.ts`
(`median`, `timed`, `SIZES`).

## What is measured, honestly

AC-09's bar, exactly as written (§8, D-74): a complete points
export generation on 50,000 points under 2,000 ms on the data
layer (median of documented runs), **per format**, with
measurements at 1k/5k/10k/50k. AC-09 names CSV, DXF, and KML;
§7 says "every format", so TXT and XYZ are measured against
the same line too rather than assumed from CSV.

The timed call is `generateExport` from `lib/export-runs.ts` —
the exact call the panel makes — over a seeded Dexie dataset
(fake-indexeddb under Node, the PS-01/PS-02 bench harness):
scope/role gates, the consistent snapshot read of the points,
serialization by the pure writers, UTF-8 encoding, SHA-256,
and the export-record write (D-71/D-77). Browser download time
is not in the bar (D-74) and is not measured here.

CRS per format, and why:

- **CSV/TXT/XYZ/DXF — EPSG:22992** (Egypt 1907 / Red Belt,
  projected metres): DXF is only eligible on a projected CRS
  (D-68), and running the tabular formats on the same dataset
  keeps the comparison honest.
- **KML — EPSG:4326** (WGS84 geographic): the only CRS KML
  accepts. Its coordinates are a real lon/lat grid near Cairo
  (31.25°, 30.05° origin, ~10 m spacing), never projected
  coordinates relabelled as degrees.

Data shape (realistic, documented in the script header):
points on a ~10 m grid, with description, recorded accuracy,
and orthometric elevation on every point, so every writer
carries its full field set; DXF uses its default code labels.
Archived records are excluded (the default, D-67), so the
snapshot read is the active-points index path. Seeding
bypasses the data-layer validators (bulkAdd of shape-valid
records, PS-01 bench pattern) and is not timed.

Every timed run asserts the result afterwards, outside the
timed interval: record count, dataset version, CRS, exact
file name, recorded size against the returned bytes, SHA-256
recomputed over those bytes, first/last point codes, row or
entity counts in the content (CRLF lines for tabular, POINT +
TEXT entities for DXF, Placemarks for KML), identical hash
across the repeated runs (D-73), exactly one export record
per generation, and zero dataset-version movement. A fast
wrong answer fails the bench. 5 runs per size/format,
interleaved across formats so VM noise is shared, reported
per run with median and range.

## Numbers — first run (`npm run bench:export`, 2026-12-13)

| Points | Format | CRS | Median | Range | File size | Bar | Verdict |
|---|---|---|---|---|---|---|---|
| 1,000 | CSV | EPSG:22992 | 24.67 ms | 17.67–51.08 ms | 158,742 B | — | — |
| 1,000 | TXT | EPSG:22992 | 19.52 ms | 16.80–27.27 ms | 158,742 B | — | — |
| 1,000 | XYZ | EPSG:22992 | 15.77 ms | 12.58–21.99 ms | 39,620 B | — | — |
| 1,000 | DXF | EPSG:22992 | 22.08 ms | 19.31–58.69 ms | 415,187 B | — | — |
| 1,000 | KML | EPSG:4326 | 20.36 ms | 16.50–29.83 ms | 521,783 B | — | — |
| 5,000 | CSV | EPSG:22992 | 90.90 ms | 83.87–148.81 ms | 793,222 B | — | — |
| 5,000 | TXT | EPSG:22992 | 83.59 ms | 80.17–98.03 ms | 793,222 B | — | — |
| 5,000 | XYZ | EPSG:22992 | 60.66 ms | 58.35–62.32 ms | 198,100 B | — | — |
| 5,000 | DXF | EPSG:22992 | 124.39 ms | 101.98–149.50 ms | 2,074,085 B | — | — |
| 5,000 | KML | EPSG:4326 | 97.20 ms | 88.52–102.20 ms | 2,606,862 B | — | — |
| 10,000 | CSV | EPSG:22992 | 171.69 ms | 168.47–182.29 ms | 1,586,322 B | — | — |
| 10,000 | TXT | EPSG:22992 | 169.94 ms | 165.25–186.06 ms | 1,586,322 B | — | — |
| 10,000 | XYZ | EPSG:22992 | 124.71 ms | 118.81–256.20 ms | 396,200 B | — | — |
| 10,000 | DXF | EPSG:22992 | 264.75 ms | 195.92–286.32 ms | 4,150,286 B | — | — |
| 10,000 | KML | EPSG:4326 | 211.81 ms | 173.88–288.90 ms | 5,210,020 B | — | — |
| 50,000 | CSV | EPSG:22992 | 1,205.52 ms | 959.01–1,315.53 ms | 7,931,122 B | < 2,000 ms | PASS |
| 50,000 | TXT | EPSG:22992 | 993.32 ms | 885.76–1,007.45 ms | 7,931,122 B | < 2,000 ms | PASS |
| 50,000 | XYZ | EPSG:22992 | 681.12 ms | 654.26–788.30 ms | 1,981,000 B | < 2,000 ms | PASS |
| 50,000 | DXF | EPSG:22992 | 1,314.85 ms | 1,270.03–1,592.54 ms | 20,794,384 B | < 2,000 ms | PASS |
| 50,000 | KML | EPSG:4326 | 1,338.43 ms | 1,276.68–1,641.22 ms | 26,067,061 B | < 2,000 ms | PASS |

Individual runs at 50,000 points, in run order:

- CSV: 959.01 / 1,205.52 / 1,275.58 / 1,315.53 / 1,186.73 ms
  (sha256 `a7045e6d6200…`)
- TXT: 993.32 / 1,007.45 / 909.78 / 885.76 / 1,000.35 ms
  (sha256 `32f95858f25f…`)
- XYZ: 788.30 / 702.22 / 681.12 / 654.26 / 664.45 ms
  (sha256 `cc68a58c6f54…`)
- DXF: 1,592.54 / 1,338.67 / 1,314.85 / 1,270.03 / 1,288.26 ms
  (sha256 `25888fbfea3e…`)
- KML: 1,641.22 / 1,276.68 / 1,338.43 / 1,410.48 / 1,319.21 ms
  (sha256 `2b3cebc60b59…`)

Every individual 50,000-point run is under the bar. The
slowest single run is KML at 1,641.22 ms, about 82% of the
bar; the median margins are about 1.5× for KML and DXF,
1.7× for CSV, 2.0× for TXT, and 2.9× for XYZ. That is a
pass with moderate headroom on this VM, not an order of
magnitude.

A second run the same day (after the full test suite, build
and Playwright, alone) measured:

| Points | Format | CRS | Median | Range | Bar | Verdict |
|---|---|---|---|---|---|---|
| 1,000 | CSV | EPSG:22992 | 16.08 ms | 15.55–46.90 ms | — | — |
| 1,000 | TXT | EPSG:22992 | 15.16 ms | 14.64–25.47 ms | — | — |
| 1,000 | XYZ | EPSG:22992 | 13.63 ms | 10.21–21.20 ms | — | — |
| 1,000 | DXF | EPSG:22992 | 24.66 ms | 17.86–52.87 ms | — | — |
| 1,000 | KML | EPSG:4326 | 22.18 ms | 16.73–25.35 ms | — | — |
| 5,000 | CSV | EPSG:22992 | 80.70 ms | 77.91–91.29 ms | — | — |
| 5,000 | TXT | EPSG:22992 | 81.94 ms | 79.04–87.38 ms | — | — |
| 5,000 | XYZ | EPSG:22992 | 62.68 ms | 59.09–63.13 ms | — | — |
| 5,000 | DXF | EPSG:22992 | 99.04 ms | 95.78–103.93 ms | — | — |
| 5,000 | KML | EPSG:4326 | 91.87 ms | 83.04–173.93 ms | — | — |
| 10,000 | CSV | EPSG:22992 | 168.26 ms | 166.22–170.35 ms | — | — |
| 10,000 | TXT | EPSG:22992 | 152.67 ms | 151.84–162.65 ms | — | — |
| 10,000 | XYZ | EPSG:22992 | 118.83 ms | 116.87–127.75 ms | — | — |
| 10,000 | DXF | EPSG:22992 | 199.94 ms | 196.36–227.15 ms | — | — |
| 10,000 | KML | EPSG:4326 | 184.47 ms | 175.25–311.89 ms | — | — |
| 50,000 | CSV | EPSG:22992 | 1,248.12 ms | 908.17–1,340.42 ms | < 2,000 ms | PASS |
| 50,000 | TXT | EPSG:22992 | 917.68 ms | 898.93–1,619.62 ms | < 2,000 ms | PASS |
| 50,000 | XYZ | EPSG:22992 | 683.63 ms | 674.67–761.84 ms | < 2,000 ms | PASS |
| 50,000 | DXF | EPSG:22992 | 1,447.50 ms | 1,423.56–1,730.26 ms | < 2,000 ms | PASS |
| 50,000 | KML | EPSG:4326 | 1,388.32 ms | 1,355.95–1,629.31 ms | < 2,000 ms | PASS |

Individual runs at 50,000 points in that run, in run order:
CSV 908.17 / 1,248.12 / 1,255.98 / 1,340.42 / 1,166.90 ms;
TXT 1,619.62 / 913.28 / 917.68 / 898.93 / 925.73 ms;
XYZ 761.84 / 682.62 / 674.67 / 706.16 / 683.63 ms;
DXF 1,730.26 / 1,535.18 / 1,423.56 / 1,447.50 / 1,444.55 ms;
KML 1,629.31 / 1,372.99 / 1,419.21 / 1,355.95 / 1,388.32 ms.
File sizes and hashes were identical to the first run at
every size and format. Again every individual run is under
the bar; the slowest is DXF at 1,730.26 ms, about 87% of
it, and one TXT run spiked to 1,619.62 ms against a
917.68 ms median — VM noise, reported rather than trimmed.
Across both runs the tightest median margins are DXF
(1,314.85 / 1,447.50 ms, about 1.4–1.5×) and KML
(1,338.43 / 1,388.32 ms, about 1.4–1.5×). AC-09 is met on
the median for every format, with moderate — not
comfortable — headroom on this VM.

## Where the time goes — what is and is not isolated

This benchmark times the whole data-layer call; it does not
separately probe snapshot read vs serialization vs hashing,
so no component split is claimed. What the numbers do show:
all five formats share the same 50,000-point snapshot read
shape, and the ordering tracks output size — XYZ (2.0 MB) is
fastest, CSV/TXT (7.9 MB) next, and DXF (20.8 MB, POINT +
TEXT per point) and KML (26.1 MB, Placemark + ExtendedData
per point) slowest. Serialization, UTF-8 encoding, and
SHA-256 all scale with those bytes. Nothing was tuned in
P-06; if the owner wants more headroom, the levers are the
snapshot read and the DXF/KML writers — production changes,
recorded here for the P-07 review exactly as PS-04–PS-06
recorded their AC-09 findings.

## Browser check — true strength

`e2e/export-smoke.spec.ts` drives the real panel in Chromium:
preview → generate → captured download → record list →
reload persistence, plus a timed responsiveness test on a
**3-point** fixture (preview + generate + download measured
at 221 ms in the export-only Playwright run and 209 ms in
the full 13-test Playwright run). That proves
the panel path works and stays drivable in a real browser;
it does **not** prove 50,000-point UI responsiveness — the
panel has no bulk entry path for 50,000 points, and no 50k
browser number is claimed. The 50k evidence is the
data-layer benchmark above. Real-browser IndexedDB is also
a different implementation from fake-indexeddb under Node
and was not measured at 50k.

## Limits of this evidence

- Points only: AC-09 bars points export generation.
  Observations/traverse/QA kinds are tabular row writers over
  far smaller record counts and were not benchmarked.
- Archived exclusion is the default path measured;
  `includeArchived` reads through the createdAt index instead
  and was not separately timed.
- DXF labels are on (the default); labels-off would write
  roughly half the entities and was not timed.
- Download time, disk write, and any external CAD/GIS
  reader's parse time are outside D-74 and unmeasured.

## P-07 fix-round rerun (2026-12-13)

After the P-07 fixes (preview binding, formula sanitization,
DXF $HANDSEED/owner handles, parameter normalization), one
full `npm run bench:export` rerun, same harness. 50,000-point
medians, all PASS against the <2,000 ms bar: CSV 1,279.15 ms
(range 1,021.44–1,324.64), TXT 1,020.82 ms
(1,004.86–1,031.89), XYZ 753.18 ms (711.49–778.82), DXF
1,626.93 ms (1,520.77–2,072.22 — one individual run over the
bar, median passes; reported, not trimmed), KML 1,428.89 ms
(1,184.65–1,542.65). DXF bytes/hash changed with the
$HANDSEED header (20,794,417 bytes, sha256 2898ecce44bf…);
other formats' hashes unchanged in shape. The timed call
remains `generateExport` without a preview binding (the
benchmark measures generation; preview serialization is the
same writer cost paid once at preview time in the UI flow).
