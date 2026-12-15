/**
 * Performance benchmark — SURVEM-PS-03 P-07 (AC-09 literal).
 *
 * Run with `npm run bench:import` (vite-node; NOT part of
 * `npm test`), or as the second half of `npm run bench`.
 *
 * What is measured, honestly: parse + preview + commit at 1k /
 * 5k / 10k / 50k points, median of 3 runs per size, one fresh
 * dataset per run (a committed import cannot be re-run on the
 * same dataset — its codes would collide, D-16). Parse is the
 * pure parser; preview re-parses and validates every row and
 * records the session; commit re-validates and bulkAdds in one
 * transaction with the version bump. CSV text is generated
 * outside the timed sections; its build time is not measured.
 *
 * Split out of `scripts/benchmark.ts` in P-07: that file crossed
 * the 500-line Baseline rule when this section landed. Shared
 * harness in `scripts/bench-common.ts`; numbers are unchanged
 * by the split. Full results, environment and limits in
 * docs/PS-03-IMPORT-BENCHMARK.md.
 */
import "fake-indexeddb/auto";

import { ACTOR, POINT_CRS, RUNS, SIZES, median, timed } from "./bench-common";
import { SurvemDb } from "../lib/db";
import { commitImport } from "../lib/import-commit";
import { previewImport } from "../lib/import";
import { detectMapping } from "../lib/import-mapping";
import { parseImportFile } from "../lib/import-parse";

async function runImportSize(totalRows: number): Promise<void> {
  const db = new SurvemDb(`bench-import-${totalRows}`);
  const stamp = Date.now();
  const projectId = crypto.randomUUID();
  await db.projects.bulkAdd([
    {
      id: projectId,
      name: "Bench import project",
      description: "benchmark seed",
      status: "active",
      createdBy: ACTOR,
      createdAt: stamp,
      updatedAt: stamp,
    },
  ]);
  await db.memberships.bulkAdd([
    {
      id: crypto.randomUUID(),
      projectId,
      userId: ACTOR,
      role: "admin",
      createdAt: stamp,
      updatedAt: stamp,
    },
  ]);

  // One CSV for the size, built once and reused by every run (the
  // bytes are identical, so the SHA-256 is identical too — each run
  // imports into its own fresh dataset, so D-16 never fires).
  const lines = ["code,easting,northing,elevation"];
  for (let i = 0; i < totalRows; i += 1) {
    lines.push(
      `P-${String(i + 1).padStart(6, "0")},${100_000 + (i % 800_000)},${1_000_000 + (i % 900_000)},100`,
    );
  }
  const text = `${lines.join("\n")}\n`;
  const encoded = new TextEncoder().encode(text);
  const bytes = encoded.buffer.slice(
    encoded.byteOffset,
    encoded.byteOffset + encoded.byteLength,
  ) as ArrayBuffer;
  const { mapping } = detectMapping(["code", "easting", "northing", "elevation"]);

  const parseMs: number[] = [];
  const previewMs: number[] = [];
  const commitMs: number[] = [];
  for (let run = 0; run < RUNS; run += 1) {
    const datasetId = crypto.randomUUID();
    await db.datasets.bulkAdd([
      {
        id: datasetId,
        projectId,
        name: `Bench import dataset ${run}`,
        type: "field",
        status: "active",
        version: 1,
        ownerId: ACTOR,
        source: { kind: "benchmark" },
        crs: POINT_CRS,
        createdAt: stamp + run,
        updatedAt: stamp + run,
      },
    ]);

    const parsed = await timed(async () =>
      parseImportFile(
        { fileName: "bench.csv", fileSizeBytes: bytes.byteLength, bytes },
        "csv",
      ),
    );
    if (!parsed.value.ok) {
      throw new Error(`bench parse failed: ${parsed.value.errors.join("; ")}`);
    }
    parseMs.push(parsed.ms);

    const previewed = await timed(() =>
      previewImport(
        projectId,
        datasetId,
        {
          fileName: "bench.csv",
          fileSizeBytes: bytes.byteLength,
          bytes,
          format: "csv",
          fileCrs: POINT_CRS.id,
          mapping,
        },
        db,
        ACTOR,
      ),
    );
    // Local binding (not `previewed.value`): narrowing a property
    // access does not survive into the `timed` closure below, so the
    // checked result is bound to a const first.
    const previewResult = previewed.value;
    if (!previewResult.ok) {
      throw new Error(
        `bench preview failed: ${previewResult.errors.join("; ")}`,
      );
    }
    if (previewResult.value.session.acceptedRows !== totalRows) {
      throw new Error(
        `bench preview accepted ${previewResult.value.session.acceptedRows} rows, expected ${totalRows}`,
      );
    }
    previewMs.push(previewed.ms);

    const committed = await timed(() =>
      commitImport(
        projectId,
        datasetId,
        previewResult.value.session.id,
        previewResult.value.points,
        db,
        ACTOR,
      ),
    );
    if (!committed.value.ok) {
      throw new Error(
        `bench commit failed: ${committed.value.errors.join("; ")}`,
      );
    }
    if (committed.value.value.points.length !== totalRows) {
      throw new Error(
        `bench commit wrote ${committed.value.value.points.length} points, expected ${totalRows}`,
      );
    }
    if (committed.value.value.datasetVersion !== 2) {
      throw new Error(
        `bench commit left version ${committed.value.value.datasetVersion}, expected 2`,
      );
    }
    commitMs.push(committed.ms);
    console.log(
      `  run ${run}: parse=${parsed.ms.toFixed(1)}ms preview=${previewed.ms.toFixed(1)}ms commit=${committed.ms.toFixed(1)}ms`,
    );
  }

  const parse = median(parseMs);
  const preview = median(previewMs);
  const commit = median(commitMs);
  console.log(
    [
      `${totalRows}`.padStart(6),
      `parse ${parse.toFixed(1).padStart(8)} ms`,
      `preview ${preview.toFixed(1).padStart(8)} ms`,
      `commit ${commit.toFixed(1).padStart(8)} ms`,
      `total ${(parse + preview + commit).toFixed(1).padStart(8)} ms`,
    ].join(" | "),
  );
  await db.delete();
}

async function main(): Promise<void> {
  console.log("SURVEM-PS-03 benchmark (AC-09 literal) — import parse + preview + commit");
  console.log("Median of 3 runs per size. One fresh dataset per run (a");
  console.log("committed import cannot be re-run on the same dataset —");
  console.log("its codes would collide, D-16). Parse is the pure parser;");
  console.log("preview re-parses and validates every row and records the");
  console.log("session; commit re-validates and bulkAdds in one");
  console.log("transaction with the version bump. CSV text is generated");
  console.log("outside the timed sections; its build time is not measured.");
  console.log(
    "  size | parse | preview | commit | total",
  );
  for (const size of SIZES) {
    await runImportSize(size);
  }
  console.log("done");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
