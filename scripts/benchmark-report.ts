/**
 * Performance benchmark — SURVEM-PS-13 P-06 (D-163, AC-08).
 *
 * Run with `npm run bench:report` (vite-node; NOT part of
 * `npm test`).
 *
 * The bar: building the coordinate-table content model +
 * canonical serialization + SHA-256 hash for 50,000 points under
 * 2,000 ms median. Print rendering is capped separately
 * (REPORT_PRINT_ROW_CAP, declared in the preview and the print
 * view) — the model and hash always cover every row.
 *
 * Data shape: points on a ~10 m grid with description and
 * orthometric elevation, the export-bench shape. Every run
 * asserts record count, first/last codes, and identical hash
 * across runs (D-162), so a fast wrong answer fails the bench.
 */
import { median, timed } from "./bench-common";
import { buildReportModel } from "../lib/report-model";
import { hashReportModel, serializeReportModel } from "../lib/report-serialize";
import type { ReportParameters, ReportSnapshot } from "../lib/report-types";
import type { SurveyPoint } from "../lib/types";

const SIZES = [1000, 5000, 10000, 50000];
const RUNS = 5;
const BAR_MS = 2000;

function snapshot(size: number): ReportSnapshot {
  const points: SurveyPoint[] = [];
  for (let i = 0; i < size; i += 1) {
    points.push({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      datasetId: "bench-dataset",
      code: `P${String(i).padStart(6, "0")}`,
      easting: 500000 + (i % 250) * 10,
      northing: 1000000 + Math.floor(i / 250) * 10,
      elevation: 25 + (i % 100) / 100,
      heightKind: "orthometric",
      crs: "EPSG:22992",
      description: "bench point",
      origin: "imported",
      status: "active",
      createdBy: "bench",
      createdAt: i,
      updatedAt: i,
    });
  }
  return {
    projectName: "Bench",
    datasetName: "Bench dataset",
    datasetType: "field",
    datasetStatus: "active",
    datasetVersion: 1,
    crs: "EPSG:22992",
    points,
    qaRun: null,
    qaIssues: [],
    traverseRun: null,
    levelingRun: null,
  };
}

const parameters: ReportParameters = {
  reportType: "coordinate-table",
  sourceRecordId: null,
  language: "ar",
  includeArchived: false,
  orientation: "portrait",
};

async function main(): Promise<void> {
  let failed = false;
  for (const size of SIZES) {
    const snap = snapshot(size);
    const times: number[] = [];
    let hash = "";
    for (let run = 0; run < RUNS; run += 1) {
      const { value, ms } = await timed(async () => {
        const model = buildReportModel(snap, parameters);
        const serialized = serializeReportModel(model);
        const contentHash = await hashReportModel(model);
        return { model, serialized, contentHash };
      });
      times.push(ms);
      if (value.model.recordCount !== size) {
        throw new Error(`recordCount ${value.model.recordCount} != ${size}`);
      }
      const rows = value.model.sections[0]?.rows ?? [];
      if (rows[0]?.[0] !== "P000000" || rows[size - 1]?.[0] !== `P${String(size - 1).padStart(6, "0")}`) {
        throw new Error("first/last row codes wrong");
      }
      if (hash === "") hash = value.contentHash;
      if (value.contentHash !== hash) {
        throw new Error("hash not deterministic across runs (D-162)");
      }
    }
    const med = median(times);
    const range = `${Math.min(...times).toFixed(0)}–${Math.max(...times).toFixed(0)}`;
    // eslint-disable-next-line no-console
    console.log(
      `report coordinate-table ${size} rows: median ${med.toFixed(0)}ms (range ${range}ms, ${RUNS} runs) hash ${hash.slice(0, 12)}…`,
    );
    if (size === 50000 && med >= BAR_MS) {
      failed = true;
      // eslint-disable-next-line no-console
      console.error(`FAIL: 50k median ${med.toFixed(0)}ms >= ${BAR_MS}ms bar (D-163)`);
    }
  }
  if (failed) process.exit(1);
}

void main();
