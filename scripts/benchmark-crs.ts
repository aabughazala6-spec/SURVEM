/**
 * Performance benchmark — SURVEM-PS-09 P-07 (AC-09 literal).
 * Run with `npm run bench:crs` (vite-node; NOT part of
 * `npm test`), or as the eighth part of `npm run bench`.
 * A 50k median at/over the bar exits nonzero (P-08 m4).
 *
 * AC-09's bars (§8, D-104) at 50,000 points, measured at
 * 1k/5k/10k/50k: complete batch conversion (ANY catalog
 * pair — all six directed pairs, Egypt 1907 readout pairs
 * included) under 2,000 ms median, and complete converted
 * export (conversion + serialization + SHA-256 + record)
 * under 2,000 ms median. Converted EXPORT touching
 * EPSG:22992 stays blocked until owner ground-truth
 * validation (D-99; not supplied, not fabricated), so the
 * export series are the two eligible directions: KML
 * EPSG:32636→EPSG:4326 and CSV EPSG:4326→EPSG:32636,
 * through `generateExport` over a seeded Dexie dataset
 * (fake-indexeddb): gates, snapshot, assessment,
 * serialization, UTF-8, SHA-256, record write. Browser
 * download is not measured; e2e/crs-smoke.spec.ts is the
 * real-browser check on a small fixture.
 *
 * Data: geographic grid near Cairo inside every validity
 * range, expressed in each CRS at seed time (untimed),
 * description + accuracy + elevation on every point.
 * Every timed run asserts its result outside the interval
 * (counts, context, checksum/hash identity, zero version
 * movement) — a fast wrong answer fails. 5 interleaved,
 * order-rotated runs per size/series; median + range.
 * Full results in docs/PS-09-CRS-BENCHMARK.md.
 */
import "fake-indexeddb/auto";

import { ACTOR, SIZES, median, timed } from "./bench-common";
import { convertBatch } from "../lib/crs-engine";
import type { CrsCoordinate, CrsId } from "../lib/crs-types";
import { SurvemDb } from "../lib/db";
import { generateExport, type GeneratedExport } from "../lib/export-runs";
import {
  DEFAULT_EXPORT_PARAMETERS,
  type ExportParameters,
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

const CRS: Record<CrsId, CrsDescriptor> = {
  "EPSG:4326": { id: "EPSG:4326", name: "WGS84", family: "wgs84-geographic" },
  "EPSG:32635": {
    id: "EPSG:32635",
    name: "WGS84 / UTM zone 35N",
    family: "utm",
  },
  "EPSG:32636": {
    id: "EPSG:32636",
    name: "WGS84 / UTM zone 36N",
    family: "utm",
  },
  "EPSG:22992": {
    id: "EPSG:22992",
    name: "Egypt 1907 / Red Belt",
    family: "egypt-1907",
    towgs84: "+towgs84=-130.5,-105.3,145.6,0,0,0,0",
  },
};

const PAIRS: ReadonlyArray<readonly [CrsId, CrsId]> = [
  ["EPSG:4326", "EPSG:32636"],
  ["EPSG:32636", "EPSG:4326"],
  ["EPSG:4326", "EPSG:22992"],
  ["EPSG:22992", "EPSG:4326"],
  ["EPSG:32636", "EPSG:22992"],
  ["EPSG:22992", "EPSG:32636"],
];

function code(i: number): string {
  return `P-${String(i + 1).padStart(6, "0")}`;
}

/** Geographic grid near Cairo, inside every validity range. */
function geographicGrid(total: number): CrsCoordinate[] {
  const cols = Math.ceil(Math.sqrt(total));
  return Array.from({ length: total }, (_, i) => ({
    kind: "geographic" as const,
    longitude: 30.2 + (i % cols) * 0.0001 + ((i * 37) % 10) * 0.000001,
    latitude: 29.8 + Math.floor(i / cols) * 0.0001 + ((i * 53) % 10) * 0.000001,
  }));
}

/** The same grid expressed in one CRS (seed-time, untimed). */
function gridIn(total: number, crs: CrsId): CrsCoordinate[] {
  const grid = geographicGrid(total);
  if (crs === "EPSG:4326") return grid;
  const batch = convertBatch(
    grid.map((coordinate, i) => ({ code: code(i), coordinate })),
    "EPSG:4326",
    crs,
  );
  if (batch.failures.length !== 0) {
    throw new Error(`seed grid failed into ${crs}: ${batch.failures[0]?.code}`);
  }
  return batch.successes.map((success) => success.coordinate);
}

function axes(coordinate: CrsCoordinate): [number, number] {
  return coordinate.kind === "geographic"
    ? [coordinate.longitude, coordinate.latitude]
    : [coordinate.easting, coordinate.northing];
}

function makePoints(
  datasetId: string,
  total: number,
  crs: CrsId,
): SurveyPoint[] {
  const stamp = 1_700_000_000_000;
  return gridIn(total, crs).map((coordinate, i) => {
    const [first, second] = axes(coordinate);
    return {
      id: crypto.randomUUID(),
      datasetId,
      code: code(i),
      easting: first,
      northing: second,
      elevation: 100 + ((i * 37) % 100) / 100,
      heightKind: "orthometric" as const,
      crs,
      description: "benchmark point",
      accuracy: { sigmaE: 0.01, sigmaN: 0.01, sigmaH: 0.02 },
      origin: "manual" as const,
      status: "active" as const,
      createdBy: ACTOR,
      createdAt: stamp + i,
      updatedAt: stamp + i,
    };
  });
}

interface SeededBench {
  projectId: string;
  utmId: string;
  geographicId: string;
}

async function seedBench(db: SurvemDb, total: number): Promise<SeededBench> {
  const stamp = Date.now();
  const projectId = crypto.randomUUID();
  const utmId = crypto.randomUUID();
  const geographicId = crypto.randomUUID();
  const project: Project = {
    id: projectId,
    name: "Bench CRS project",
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
  const dataset = (id: string, name: string, crs: CrsId): Dataset => ({
    id,
    projectId,
    name,
    type: "field",
    status: "active",
    version: 1,
    ownerId: ACTOR,
    source: { kind: "benchmark" },
    crs: CRS[crs],
    createdAt: stamp,
    updatedAt: stamp,
  });
  await db.projects.bulkAdd([project]);
  await db.memberships.bulkAdd([membership]);
  await db.datasets.bulkAdd([
    dataset(utmId, "Bench CRS UTM", "EPSG:32636"),
    dataset(geographicId, "Bench CRS Geographic", "EPSG:4326"),
  ]);
  await db.points.bulkAdd(makePoints(utmId, total, "EPSG:32636"));
  await db.points.bulkAdd(makePoints(geographicId, total, "EPSG:4326"));
  return { projectId, utmId, geographicId };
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

interface ExportCase {
  label: string;
  dataset: "utm" | "geographic";
  parameters: ExportParameters;
  sourceCrs: CrsId;
  targetCrs: CrsId;
}

const EXPORT_CASES: readonly ExportCase[] = [
  {
    label: "export kml EPSG:32636->EPSG:4326",
    dataset: "utm",
    parameters: {
      ...DEFAULT_EXPORT_PARAMETERS,
      format: "kml",
      targetCrs: "EPSG:4326",
    },
    sourceCrs: "EPSG:32636",
    targetCrs: "EPSG:4326",
  },
  {
    label: "export csv EPSG:4326->EPSG:32636",
    dataset: "geographic",
    parameters: {
      ...DEFAULT_EXPORT_PARAMETERS,
      format: "csv",
      targetCrs: "EPSG:32636",
    },
    sourceCrs: "EPSG:4326",
    targetCrs: "EPSG:32636",
  },
];

/** Every timed export must also be the right answer (header). */
async function assertGenerated(
  exportCase: ExportCase,
  total: number,
  generated: GeneratedExport,
): Promise<void> {
  const { record, bytes } = generated;
  const fail = (detail: string): never => {
    throw new Error(`${exportCase.label} ${total}: ${detail}`);
  };
  if (record.recordCount !== total) {
    fail(`recordCount ${record.recordCount}, expected ${total}`);
  }
  if (record.datasetVersion !== 1) {
    fail(`datasetVersion ${record.datasetVersion}, expected 1`);
  }
  if (record.crs !== exportCase.sourceCrs) {
    fail(`crs ${record.crs}, expected ${exportCase.sourceCrs}`);
  }
  const conversion = record.parameters.conversion;
  if (
    conversion === undefined ||
    conversion.sourceCrs !== exportCase.sourceCrs ||
    conversion.targetCrs !== exportCase.targetCrs ||
    conversion.parameterSetVersion !== "crs-params-v1" ||
    conversion.validationStatus !== "reference-validated" ||
    conversion.failedCount !== 0
  ) {
    fail(`conversion context ${JSON.stringify(conversion)}`);
  }
  if (record.fileSizeBytes !== bytes.byteLength) {
    fail(`fileSizeBytes ${record.fileSizeBytes}, bytes ${bytes.byteLength}`);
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
  const content = new TextDecoder().decode(bytes);
  if (!content.includes(code(0)) || !content.includes(code(total - 1))) {
    fail("content missing first/last code");
  }
  if (!content.includes("converted export: sourceCrs=")) {
    fail("content missing conversion header context");
  }
  const counted =
    exportCase.parameters.format === "kml"
      ? countOccurrences(content, "<Placemark>")
      : countOccurrences(content, "\r\n");
  const expected =
    // Header + conversion context + PS-14 approval line + rows.
    exportCase.parameters.format === "kml" ? total : total + 3;
  if (counted !== expected) {
    fail(`counted ${counted}, expected ${expected}`);
  }
}

/** Returns the bar-failure label at 50k, or null (P-08 m4). */
function report(label: string, size: number, runsMs: number[]): string | null {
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
      label.padEnd(38),
      `median ${med.toFixed(2).padStart(9)} ms`,
      `range ${range.padStart(15)} ms`,
      bar,
    ].join(" | "),
  );
  return size === 50000 && med >= BAR_MS ? `${label} median ${med.toFixed(2)}ms` : null;
}

async function benchSize(total: number): Promise<string[]> {
  const itemsBySource = new Map<CrsId, { code: string; coordinate: CrsCoordinate }[]>();
  for (const crs of ["EPSG:4326", "EPSG:32636", "EPSG:22992"] as const) {
    itemsBySource.set(
      crs,
      gridIn(total, crs).map((coordinate, i) => ({
        code: code(i),
        coordinate,
      })),
    );
  }
  const db = new SurvemDb(`bench-crs-${total}`);
  try {
    const seeded = await seedBench(db, total);
    const batchRuns = new Map<string, number[]>();
    const batchChecksums = new Map<string, number>();
    const exportRuns = new Map<string, number[]>();
    const exportHashes = new Map<string, string>();
    for (const [source, target] of PAIRS) {
      batchRuns.set(`${source}->${target}`, []);
    }
    for (const exportCase of EXPORT_CASES) {
      exportRuns.set(exportCase.label, []);
    }

    // Interleaved across series so VM noise is shared, and the
    // series order rotates every round: the first timed series
    // after a round's export assertions absorbs their GC debt,
    // and a fixed order would bill that debt to one series.
    for (let run = 0; run < RUNS; run += 1) {
      const rotatedPairs = PAIRS.map(
        (_, i) => PAIRS[(i + run) % PAIRS.length],
      );
      for (const [source, target] of rotatedPairs) {
        const label = `${source}->${target}`;
        const items = itemsBySource.get(source) ?? [];
        const start = performance.now();
        const batch = convertBatch(items, source, target);
        const ms = performance.now() - start;
        if (batch.successes.length !== total || batch.failures.length !== 0) {
          throw new Error(
            `batch ${label} ${total}: ${batch.successes.length} ok, ` +
              `${batch.failures.length} failed`,
          );
        }
        if (
          batch.context.sourceCrs !== source ||
          batch.context.targetCrs !== target ||
          batch.context.parameterSetVersion !== "crs-params-v1"
        ) {
          throw new Error(`batch ${label} ${total}: wrong context`);
        }
        let checksum = 0;
        for (const success of batch.successes) {
          const [first, second] = axes(success.coordinate);
          checksum += first + second;
        }
        const prior = batchChecksums.get(label);
        if (prior !== undefined && prior !== checksum) {
          throw new Error(
            `batch ${label} ${total}: checksum moved (determinism, D-105)`,
          );
        }
        batchChecksums.set(label, checksum);
        batchRuns.get(label)?.push(ms);
        console.log(
          `  run ${run}: batch ${label} ${total} points = ${ms.toFixed(2)}ms`,
        );
      }
      const rotatedCases = EXPORT_CASES.map(
        (_, i) => EXPORT_CASES[(i + run) % EXPORT_CASES.length],
      );
      for (const exportCase of rotatedCases) {
        const datasetId =
          exportCase.dataset === "utm" ? seeded.utmId : seeded.geographicId;
        const { value, ms } = await timed(() =>
          generateExport(
            seeded.projectId,
            datasetId,
            exportCase.parameters,
            db,
            ACTOR,
          ),
        );
        if (!value.ok) {
          throw new Error(
            `${exportCase.label} ${total}: generation failed: ` +
              value.errors.join("; "),
          );
        }
        await assertGenerated(exportCase, total, value.value);
        const priorHash = exportHashes.get(exportCase.label);
        if (
          priorHash !== undefined &&
          priorHash !== value.value.record.fileHash
        ) {
          throw new Error(
            `${exportCase.label} ${total}: hash moved (determinism, D-105)`,
          );
        }
        exportHashes.set(exportCase.label, value.value.record.fileHash);
        exportRuns.get(exportCase.label)?.push(ms);
        console.log(
          `  run ${run}: ${exportCase.label} ${total} points = ${ms.toFixed(2)}ms`,
        );
      }
    }

    const barFailures: string[] = [];
    for (const [source, target] of PAIRS) {
      const label = `${source}->${target}`;
      const failure = report(`batch ${label}`, total, batchRuns.get(label) ?? []);
      if (failure !== null) barFailures.push(failure);
    }
    for (const exportCase of EXPORT_CASES) {
      const failure = report(exportCase.label, total, exportRuns.get(exportCase.label) ?? []);
      if (failure !== null) barFailures.push(failure);
    }

    // Conversion/export never bump a dataset version (D-94), and
    // every generation wrote exactly one record (§4.3).
    for (const datasetId of [seeded.utmId, seeded.geographicId]) {
      const dataset = await db.datasets.get(datasetId);
      if (dataset?.version !== 1) {
        throw new Error(`${total}: dataset version moved to ${dataset?.version}`);
      }
    }
    const records = await db.exports.count();
    const expectedRecords = RUNS * EXPORT_CASES.length;
    if (records !== expectedRecords) {
      throw new Error(
        `${total}: ${records} export records, expected ${expectedRecords}`,
      );
    }
    return barFailures;
  } finally {
    await db.delete();
  }
}

async function main(): Promise<void> {
  console.log(
    "SURVEM-PS-09 benchmark (AC-09 literal) — batch conversion, every catalog pair",
  );
  console.log(
    "plus full converted export (KML EPSG:32636->EPSG:4326, CSV EPSG:4326->EPSG:32636).",
  );
  console.log(
    "Egypt 1907 batch pairs are readout-leg conversions; converted export touching",
  );
  console.log(
    "EPSG:22992 is blocked (D-99, ground truth not supplied) and is not measured.",
  );
  console.log(
    "Median of 5 interleaved runs, range reported. Bar: 50k < 2000 ms per series.",
  );
  console.log("");
  const barFailures: string[] = [];
  for (const total of SIZES) {
    barFailures.push(...(await benchSize(total)));
    console.log("");
  }
  // A bar failure is a failing benchmark (P-08 m4): nonzero
  // exit, never a printed FAIL beside a green process.
  if (barFailures.length > 0) {
    throw new Error(`AC-09 BAR FAIL: ${barFailures.join("; ")}`);
  }
  console.log("done — all AC-09 bars PASS");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
