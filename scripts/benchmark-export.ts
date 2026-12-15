/**
 * Performance benchmark — SURVEM-PS-07 P-06 (AC-09 literal).
 *
 * Run with `npm run bench:export` (vite-node; NOT part of
 * `npm test`), or as the sixth part of `npm run bench`.
 *
 * AC-09's bar, exactly as written (§8, D-74): a complete points
 * export generation on 50,000 points under 2,000 ms on the data
 * layer (median of documented runs), PER FORMAT, with
 * measurements at 1k/5k/10k/50k (Engineering Truth §11 sizes).
 * AC-09 names CSV, DXF, and KML; §7 says "every format", so TXT
 * and XYZ are measured against the same line too rather than
 * assumed from CSV.
 *
 * What is measured: `generateExport` from lib/export-runs.ts —
 * the exact call the panel makes — over a seeded Dexie dataset
 * (fake-indexeddb under Node, the PS-01/PS-02 bench harness):
 * scope/role gates, the consistent snapshot read of the points,
 * serialization by the pure writers, UTF-8 encoding, SHA-256,
 * and the export-record write (D-71/D-77). Browser download time
 * is not in the bar (D-74) and is not measured here; the real
 * browser check is e2e/export-smoke.spec.ts on a small fixture.
 *
 * CRS per format, and why: CSV/TXT/XYZ/DXF run on one projected
 * dataset (EPSG:22992 Egypt 1907 / Red Belt, the bench harness
 * CRS) — DXF is only eligible projected (D-68), and running the
 * tabular formats on the same dataset keeps the comparison
 * honest. KML runs on a geographic dataset (EPSG:4326), the only
 * CRS KML accepts; its coordinates are a real lon/lat grid near
 * Cairo, never projected coordinates relabelled as degrees.
 *
 * Data shape (realistic, documented): points on a ~10 m grid
 * with description, recorded accuracy, and orthometric elevation
 * on every point, so every writer carries its full field set
 * (DXF with its default code labels). Seeding bypasses the
 * data-layer validators (bulkAdd of shape-valid records, PS-01
 * bench pattern) and is not timed. Every timed run asserts the
 * result afterwards — record count, file name, CRS, size, hash
 * recomputed over the returned bytes, entity/row counts in the
 * content, first/last codes, identical hash across the repeated
 * runs (D-73), and zero dataset-version movement — so a fast
 * wrong answer fails the bench. Assertions run outside the timed
 * interval.
 *
 * 5 runs per size/format (the shared harness uses 3; this VM is
 * noisy, so two extra runs), interleaved across formats so VM
 * noise is shared, reported per run with median and range. Full
 * results, environment and limits in
 * docs/PS-07-EXPORT-BENCHMARK.md.
 */
import "fake-indexeddb/auto";

import { ACTOR, POINT_CRS, SIZES, median, timed } from "./bench-common";
import { SurvemDb } from "../lib/db";
import {
  generateExport,
  type GeneratedExport,
} from "../lib/export-runs";
import {
  DEFAULT_EXPORT_PARAMETERS,
  type ExportFormat,
} from "../lib/export-types";
import { sha256Hex } from "../lib/import-parse";
import type {
  CrsDescriptor,
  Dataset,
  Project,
  ProjectMembership,
  SurveyPoint,
} from "../lib/types";

const RUNS = 5;
const BAR_MS = 2000;

const GEOGRAPHIC_CRS: CrsDescriptor = {
  id: "EPSG:4326",
  name: "WGS84",
  family: "wgs84-geographic",
};

interface FormatCase {
  format: ExportFormat;
  dataset: "projected" | "geographic";
  crsId: string;
  slug: string;
}

const FORMAT_CASES: readonly FormatCase[] = [
  {
    format: "csv",
    dataset: "projected",
    crsId: POINT_CRS.id,
    slug: "Bench-Export-Projected",
  },
  {
    format: "txt",
    dataset: "projected",
    crsId: POINT_CRS.id,
    slug: "Bench-Export-Projected",
  },
  {
    format: "xyz",
    dataset: "projected",
    crsId: POINT_CRS.id,
    slug: "Bench-Export-Projected",
  },
  {
    format: "dxf",
    dataset: "projected",
    crsId: POINT_CRS.id,
    slug: "Bench-Export-Projected",
  },
  {
    format: "kml",
    dataset: "geographic",
    crsId: GEOGRAPHIC_CRS.id,
    slug: "Bench-Export-Geographic",
  },
];

function code(i: number): string {
  return `P-${String(i + 1).padStart(6, "0")}`;
}

function elevation(i: number): number {
  return 100 + ((i * 37) % 100) / 100;
}

/** Projected grid points (EPSG:22992 metres, ~10 m spacing). */
function makeProjectedPoints(
  datasetId: string,
  total: number,
): SurveyPoint[] {
  const stamp = 1_700_000_000_000;
  const cols = Math.ceil(Math.sqrt(total));
  return Array.from({ length: total }, (_, i) => ({
    id: crypto.randomUUID(),
    datasetId,
    code: code(i),
    easting: 500_000 + (i % cols) * 10 + ((i * 37) % 100) / 1000,
    northing:
      1_000_000 + Math.floor(i / cols) * 10 + ((i * 53) % 100) / 1000,
    elevation: elevation(i),
    heightKind: "orthometric" as const,
    crs: POINT_CRS.id,
    description: "benchmark point",
    accuracy: { sigmaE: 0.01, sigmaN: 0.01, sigmaH: 0.02 },
    origin: "manual" as const,
    status: "active" as const,
    createdBy: ACTOR,
    createdAt: stamp + i,
    updatedAt: stamp + i,
  }));
}

/** Geographic grid points (EPSG:4326 degrees near Cairo). */
function makeGeographicPoints(
  datasetId: string,
  total: number,
): SurveyPoint[] {
  const stamp = 1_700_000_000_000;
  const cols = Math.ceil(Math.sqrt(total));
  return Array.from({ length: total }, (_, i) => ({
    id: crypto.randomUUID(),
    datasetId,
    code: code(i),
    easting: 31.25 + (i % cols) * 0.0001 + ((i * 37) % 10) * 0.000001,
    northing:
      30.05 + Math.floor(i / cols) * 0.0001 + ((i * 53) % 10) * 0.000001,
    elevation: elevation(i),
    heightKind: "orthometric" as const,
    crs: GEOGRAPHIC_CRS.id,
    description: "benchmark point",
    accuracy: { sigmaE: 0.01, sigmaN: 0.01, sigmaH: 0.02 },
    origin: "manual" as const,
    status: "active" as const,
    createdBy: ACTOR,
    createdAt: stamp + i,
    updatedAt: stamp + i,
  }));
}

interface SeededBench {
  projectId: string;
  projectedId: string;
  geographicId: string;
}

async function seedBench(
  db: SurvemDb,
  total: number,
): Promise<SeededBench> {
  const stamp = Date.now();
  const projectId = crypto.randomUUID();
  const projectedId = crypto.randomUUID();
  const geographicId = crypto.randomUUID();
  const project: Project = {
    id: projectId,
    name: "Bench Export project",
    description: "benchmark seed",
    status: "active",
    createdBy: ACTOR,
    createdAt: stamp,
    updatedAt: stamp,
  };
  const membership: ProjectMembership = {
    id: crypto.randomUUID(),
    projectId,
    userId: ACTOR,
    role: "admin",
    createdAt: stamp,
    updatedAt: stamp,
  };
  const dataset = (
    id: string,
    name: string,
    crs: CrsDescriptor,
  ): Dataset => ({
    id,
    projectId,
    name,
    type: "field",
    status: "active",
    version: 1,
    ownerId: ACTOR,
    source: { kind: "benchmark" },
    crs,
    createdAt: stamp,
    updatedAt: stamp,
  });
  await db.projects.bulkAdd([project]);
  await db.memberships.bulkAdd([membership]);
  await db.datasets.bulkAdd([
    dataset(projectedId, "Bench Export Projected", POINT_CRS),
    dataset(geographicId, "Bench Export Geographic", GEOGRAPHIC_CRS),
  ]);
  await db.points.bulkAdd(makeProjectedPoints(projectedId, total));
  await db.points.bulkAdd(makeGeographicPoints(geographicId, total));
  return { projectId, projectedId, geographicId };
}

function countOccurrences(content: string, needle: string): number {
  let count = 0;
  let index = content.indexOf(needle);
  while (index !== -1) {
    count += 1;
    index = content.indexOf(needle, index + needle.length);
  }
  return count;
}

/** Every timed run must also be the right answer (see header). */
async function assertGenerated(
  label: string,
  formatCase: FormatCase,
  total: number,
  generated: GeneratedExport,
): Promise<void> {
  const { record, bytes } = generated;
  const content = new TextDecoder().decode(bytes);
  const fail = (detail: string): never => {
    throw new Error(`${label}: ${detail}`);
  };
  if (record.recordCount !== total) {
    fail(`recordCount ${record.recordCount}, expected ${total}`);
  }
  if (record.datasetVersion !== 1) {
    fail(`datasetVersion ${record.datasetVersion}, expected 1`);
  }
  if (record.crs !== formatCase.crsId) {
    fail(`crs ${record.crs}, expected ${formatCase.crsId}`);
  }
  const expectedName =
    `${formatCase.slug}-points-v1.${formatCase.format}`;
  if (record.fileName !== expectedName) {
    fail(`fileName ${record.fileName}, expected ${expectedName}`);
  }
  if (record.fileSizeBytes !== bytes.byteLength) {
    fail(
      `fileSizeBytes ${record.fileSizeBytes}, bytes ${bytes.byteLength}`,
    );
  }
  const recomputed = await sha256Hex(
    bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer,
  );
  if (recomputed !== record.fileHash) {
    fail("record hash does not match the returned bytes");
  }
  const first = code(0);
  const last = code(total - 1);
  if (!content.includes(first) || !content.includes(last)) {
    fail(`content missing first/last code ${first}/${last}`);
  }
  const counts: Array<[string, number, number]> = [];
  if (formatCase.format === "csv" || formatCase.format === "txt") {
    // Header + PS-14 approval line + one row per point.
    counts.push(["CRLF lines", countOccurrences(content, "\r\n"), total + 2]);
  } else if (formatCase.format === "xyz") {
    // PS-14 approval line + one row per point.
    counts.push(["CRLF lines", countOccurrences(content, "\r\n"), total + 1]);
  } else if (formatCase.format === "dxf") {
    counts.push([
      "POINT entities",
      countOccurrences(content, "0\r\nPOINT\r\n"),
      total,
    ]);
    counts.push([
      "TEXT labels",
      countOccurrences(content, "0\r\nTEXT\r\n"),
      total,
    ]);
  } else {
    counts.push([
      "Placemarks",
      countOccurrences(content, "<Placemark>"),
      total,
    ]);
  }
  for (const [what, actual, expected] of counts) {
    if (actual !== expected) {
      fail(`${what} ${actual}, expected ${expected}`);
    }
  }
}

function report(
  formatCase: FormatCase,
  size: number,
  runsMs: number[],
  fileSizeBytes: number,
  fileHash: string,
): void {
  const med = median(runsMs);
  const range =
    `${Math.min(...runsMs).toFixed(2)}–${Math.max(...runsMs).toFixed(2)}`;
  const bar =
    size === 50000
      ? med < BAR_MS
        ? `BAR <${BAR_MS}ms: PASS`
        : `BAR <${BAR_MS}ms: FAIL`
      : "(bar is at 50k)";
  console.log(
    [
      `${size}`.padStart(6),
      formatCase.format.padEnd(4),
      formatCase.crsId.padEnd(10),
      `median ${med.toFixed(2).padStart(9)} ms`,
      `range ${range.padStart(15)} ms`,
      `${fileSizeBytes} bytes`,
      `sha256 ${fileHash.slice(0, 12)}…`,
      bar,
    ].join(" | "),
  );
}

async function benchSize(total: number): Promise<void> {
  const db = new SurvemDb(`bench-export-${total}`);
  try {
    const seeded = await seedBench(db, total);
    const runsByFormat = new Map<ExportFormat, number[]>();
    const hashByFormat = new Map<ExportFormat, string>();
    const sizeByFormat = new Map<ExportFormat, number>();
    for (const formatCase of FORMAT_CASES) {
      runsByFormat.set(formatCase.format, []);
    }

    // Interleaved across formats so VM noise is shared.
    for (let run = 0; run < RUNS; run += 1) {
      for (const formatCase of FORMAT_CASES) {
        const datasetId =
          formatCase.dataset === "projected"
            ? seeded.projectedId
            : seeded.geographicId;
        const { value, ms } = await timed(() =>
          generateExport(
            seeded.projectId,
            datasetId,
            { ...DEFAULT_EXPORT_PARAMETERS, format: formatCase.format },
            db,
            ACTOR,
          ),
        );
        if (!value.ok) {
          throw new Error(
            `${formatCase.format} ${total}: generation failed: ` +
              value.errors.join("; "),
          );
        }
        await assertGenerated(
          `${formatCase.format} ${total} run ${run}`,
          formatCase,
          total,
          value.value,
        );
        const priorHash = hashByFormat.get(formatCase.format);
        if (
          priorHash !== undefined &&
          priorHash !== value.value.record.fileHash
        ) {
          throw new Error(
            `${formatCase.format} ${total}: hash moved between runs ` +
              "(determinism, D-73)",
          );
        }
        hashByFormat.set(formatCase.format, value.value.record.fileHash);
        sizeByFormat.set(
          formatCase.format,
          value.value.record.fileSizeBytes,
        );
        runsByFormat.get(formatCase.format)?.push(ms);
        console.log(
          `  run ${run}: ${formatCase.format} ${total} points ` +
            `(${formatCase.crsId}) = ${ms.toFixed(2)}ms`,
        );
      }
    }

    for (const formatCase of FORMAT_CASES) {
      report(
        formatCase,
        total,
        runsByFormat.get(formatCase.format) ?? [],
        sizeByFormat.get(formatCase.format) ?? 0,
        hashByFormat.get(formatCase.format) ?? "",
      );
    }

    // Export never bumps the dataset version (D-73), and every
    // generation wrote exactly one record (D-71).
    for (const datasetId of [seeded.projectedId, seeded.geographicId]) {
      const dataset = await db.datasets.get(datasetId);
      if (dataset?.version !== 1) {
        throw new Error(
          `${total}: dataset version moved to ${dataset?.version}`,
        );
      }
    }
    const records = await db.exports.count();
    const expectedRecords = RUNS * FORMAT_CASES.length;
    if (records !== expectedRecords) {
      throw new Error(
        `${total}: ${records} export records, expected ${expectedRecords}`,
      );
    }
  } finally {
    await db.delete();
  }
}

async function main(): Promise<void> {
  console.log(
    "SURVEM-PS-07 benchmark (AC-09 literal) — generateExport, points, per format",
  );
  console.log(
    "CSV/TXT/XYZ/DXF on EPSG:22992 (projected); KML on EPSG:4326 (geographic).",
  );
  console.log(
    "~10 m grid, description + accuracy + elevation on every point, DXF labels on.",
  );
  console.log(
    "Median of 5 interleaved runs, range reported. Bar: 50k < 2000 ms per format.",
  );
  console.log(
    "Data layer = lib/export-runs.ts generateExport over Dexie (fake-indexeddb):",
  );
  console.log(
    "snapshot read + serialize + UTF-8 + SHA-256 + record write. No download time.",
  );
  console.log("");
  for (const total of SIZES) {
    await benchSize(total);
    console.log("");
  }
  console.log("done");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
