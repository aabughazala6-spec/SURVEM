/**
 * Export acceptance tests — SURVEM-PS-07 P-06 (§8).
 *
 * P-02..P-05 already prove the writers, application layer, panel,
 * and permission rows in isolation. This file closes the composed
 * acceptance gaps: preview → generate → stored record → read back
 * → regenerate the same bytes as another writer role; the actual
 * PS-03 re-import round-trip (AC-06, not just header detection);
 * and same-project isolation across every export content kind
 * (AC-03), including traverse and QA records.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SurvemDb } from "../db";
import {
  generateExport,
  getExportRecord,
  listExportRecords,
  previewExport,
} from "../export-runs";
import { commitImport } from "../import-commit";
import { previewImport } from "../import";
import { detectMapping } from "../import-mapping";
import { sha256Hex } from "../import-parse";
import { listPoints } from "../points";
import { archivePoint } from "../points-status";
import {
  DEFAULT_QA_PARAMETERS,
  QA_CHECK_IDS,
  type QaIssue,
  type QaRun,
} from "../qa-types";
import type { ValidationResult } from "../validation";
import { fabricatedLevelingRun } from "./leveling-runs-helpers";
import {
  TEST_CRS,
  TEST_CRS_ID,
  createTestDb,
  destroyTestDb,
  makeObservation,
  makePoint,
} from "./db-helpers";
import {
  params,
  seedExportDataset,
  generatedText,
} from "./export-runs-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  makeDatasetAs,
} from "./permissions-helpers";
import { fabricatedTraverseRun } from "./qa-runs-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

function must<T>(result: ValidationResult<T>): T {
  if (!result.ok) {
    throw new Error(`expected success, got: ${result.errors.join("; ")}`);
  }
  return result.value;
}

async function datasetVersion(datasetId: string): Promise<number> {
  const dataset = await db.datasets.get(datasetId);
  if (dataset === undefined) throw new Error("setup failed: dataset missing");
  return dataset.version;
}

function qaRun(datasetId: string, name: string): QaRun {
  return {
    id: crypto.randomUUID(),
    datasetId,
    name,
    datasetVersion: 1,
    crs: TEST_CRS_ID,
    units: { distance: "metres" },
    parameters: DEFAULT_QA_PARAMETERS,
    examined: {
      points: 2,
      observations: 1,
      traverseRuns: 1, levelingRuns: 0,
      stakeoutRuns: 0, surfaces: 0, volumes: 0,
            archivedPoints: 0,
      archivedObservations: 0,
    },
    checkResults: QA_CHECK_IDS.map((checkId) => ({
      checkId,
      status: checkId === "duplicate-proximity" ? "warning" : "pass",
      issueCount: checkId === "duplicate-proximity" ? 1 : 0,
      storedIssueCount: checkId === "duplicate-proximity" ? 1 : 0,
    })),
    verdict: "pass-with-warnings",
    issueCounts: { error: 0, warning: 1, info: 0 },
    createdBy: ADMIN_ID,
    createdAt: 1_700_000_000_000,
    computedAt: 1_700_000_000_000,
  };
}

function qaIssue(run: QaRun, code: string): QaIssue {
  return {
    id: crypto.randomUUID(),
    runId: run.id,
    datasetId: run.datasetId,
    checkId: "duplicate-proximity",
    severity: "warning",
    status: "open",
    affected: [{ kind: "point", code }],
    measured: { memberCount: 2 },
    createdAt: 1_700_000_000_000,
  };
}

describe("export acceptance — composed journey (AC-02/AC-04)", () => {
  it("preview, generate, read the record back, and regenerate identical bytes as Engineer", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const old = await makePoint(
      db,
      project.id,
      dataset.id,
      "OLD1",
      { easting: 500_200 },
      ADMIN_ID,
    );
    must(await archivePoint(project.id, dataset.id, old.id, db, ADMIN_ID));
    const versionBefore = await datasetVersion(dataset.id);

    const preview = must(
      await previewExport(project.id, dataset.id, params(), db, ADMIN_ID),
    );
    expect(preview.assessment.errors).toEqual([]);
    expect(preview.assessment.recordCount).toBe(2);
    expect(preview.assessment.archivedCount).toBe(0);
    expect(preview.datasetVersion).toBe(versionBefore);
    expect(preview.crs).toBe(TEST_CRS_ID);
    expect(preview.fileName).toBe(
      `Dataset-A-points-v${versionBefore}.csv`,
    );
    expect(await db.exports.count()).toBe(0);

    const generated = must(
      await generateExport(project.id, dataset.id, params(), db, ADMIN_ID),
    );
    expect(generated.record.fileName).toBe(preview.fileName);
    expect(generated.record.datasetVersion).toBe(versionBefore);
    expect(generated.record.recordCount).toBe(2);
    expect(generated.record.fileSizeBytes).toBe(generated.bytes.byteLength);
    expect(generated.record.fileHash).toBe(
      await sha256Hex(
        generated.bytes.buffer.slice(
          generated.bytes.byteOffset,
          generated.bytes.byteOffset + generated.bytes.byteLength,
        ) as ArrayBuffer,
      ),
    );
    expect(generatedText(generated)).not.toContain("OLD1");

    // Field cannot generate (AC-07), but can read the audit record.
    const listed = must(
      await listExportRecords(project.id, dataset.id, {}, db, FIELD_ID),
    );
    expect(listed.map((record) => record.id)).toEqual([
      generated.record.id,
    ]);
    const fetched = must(
      await getExportRecord(
        project.id,
        dataset.id,
        generated.record.id,
        db,
        FIELD_ID,
      ),
    );
    expect(fetched).toEqual(generated.record);

    // Same snapshot + parameters, different writer role: the file
    // identity does not move; only the audit record's actor does.
    const regenerated = must(
      await generateExport(
        project.id,
        dataset.id,
        params(),
        db,
        ENGINEER_ID,
      ),
    );
    expect(generatedText(regenerated)).toBe(generatedText(generated));
    expect(regenerated.bytes).toEqual(generated.bytes);
    expect(regenerated.record.fileHash).toBe(generated.record.fileHash);
    expect(regenerated.record.fileName).toBe(generated.record.fileName);
    expect(regenerated.record.id).not.toBe(generated.record.id);
    expect(regenerated.record.createdBy).toBe(ENGINEER_ID);

    // Changing one parameter changes the fingerprint understandably:
    // the archived point enters, distinguished by its status cell.
    const includedPreview = must(
      await previewExport(
        project.id,
        dataset.id,
        params({ includeArchived: true }),
        db,
        ADMIN_ID,
      ),
    );
    expect(includedPreview.assessment.recordCount).toBe(3);
    expect(includedPreview.assessment.archivedCount).toBe(1);
    const included = must(
      await generateExport(
        project.id,
        dataset.id,
        params({ includeArchived: true }),
        db,
        ADMIN_ID,
      ),
    );
    expect(included.record.fileHash).not.toBe(generated.record.fileHash);
    expect(generatedText(included)).toContain("OLD1");
    expect(generatedText(included)).toContain(",archived,EPSG:22992,");

    expect(await db.exports.count()).toBe(3);
    expect(await datasetVersion(dataset.id)).toBe(versionBefore);
  });
});

describe("export acceptance — PS-03 round-trip (AC-06)", () => {
  it("re-imports the exact exported CSV bytes into a same-CRS dataset at full precision", async () => {
    const { project } = await seedExportDataset(db);
    const source = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Round Trip Source",
      "field",
      TEST_CRS,
    );
    const target = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Round Trip Target",
      "field",
      TEST_CRS,
    );
    const precise = [
      {
        code: "RT-1",
        easting: 500_000.123456789,
        northing: 1_000_000.987654321,
        elevation: 25.123456789,
        description: "نقطة, \"تحكم\"\nسطر ثانٍ",
      },
      {
        code: "RT-2",
        easting: 500_100.1 + 0.2,
        northing: 1_000_100.3333333333,
        elevation: null,
        description: "no elevation",
      },
    ] as const;
    for (const point of precise) {
      await makePoint(
        db,
        project.id,
        source.id,
        point.code,
        {
          easting: point.easting,
          northing: point.northing,
          elevation: point.elevation,
          description: point.description,
          accuracy: { sigmaE: 0.01, sigmaN: 0.02, sigmaH: 0.03 },
        },
        ADMIN_ID,
      );
    }

    const generated = must(
      await generateExport(project.id, source.id, params(), db, ADMIN_ID),
    );
    // PS-14 D-171: the file leads with the UNAPPROVED comment
    // line; the import parser skips leading `#` lines, and the
    // header is the first non-comment line.
    const headerLine = generatedText(generated)
      .replace(/^\uFEFF/, "")
      .split("\r\n")
      .find((line) => !line.startsWith("#")) ?? "";
    const detected = detectMapping(headerLine.split(","));
    expect(detected.missing).toEqual([]);

    // The exact bytes that were recorded/downloaded are the import
    // input — no re-serialization between export and import.
    const bytes = generated.bytes.buffer.slice(
      generated.bytes.byteOffset,
      generated.bytes.byteOffset + generated.bytes.byteLength,
    ) as ArrayBuffer;
    const preview = must(
      await previewImport(
        project.id,
        target.id,
        {
          fileName: generated.record.fileName,
          fileSizeBytes: bytes.byteLength,
          bytes,
          format: "csv",
          fileCrs: TEST_CRS_ID,
          mapping: detected.mapping,
        },
        db,
        ADMIN_ID,
      ),
    );
    expect(preview.session.acceptedRows).toBe(2);
    expect(preview.session.rejectedRows).toBe(0);

    const committed = must(
      await commitImport(
        project.id,
        target.id,
        preview.session.id,
        preview.points,
        db,
        ADMIN_ID,
      ),
    );
    expect(committed.points).toHaveLength(2);

    const imported = must(
      await listPoints(project.id, target.id, {}, db, ADMIN_ID),
    ).sort((a, b) => a.code.localeCompare(b.code));
    expect(
      imported.map((point) => ({
        code: point.code,
        easting: point.easting,
        northing: point.northing,
        elevation: point.elevation,
        description: point.description,
      })),
    ).toEqual(precise);
  });
});

describe("export acceptance — dataset isolation (AC-03)", () => {
  it("exports every content kind from A without reading B's records", async () => {
    const { project, dataset: datasetA } = await seedExportDataset(db);
    const datasetB = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Dataset B",
      "field",
      TEST_CRS,
    );

    await makeObservation(
      db,
      project.id,
      datasetA.id,
      "A-OBS",
      {},
      ADMIN_ID,
    );
    await makePoint(
      db,
      project.id,
      datasetB.id,
      "B-ONLY",
      { easting: 500_300 },
      ADMIN_ID,
    );
    await makeObservation(
      db,
      project.id,
      datasetB.id,
      "B-OBS",
      {},
      ADMIN_ID,
    );
    const traverseA = fabricatedTraverseRun(datasetA.id, {
      name: "A-TRAVERSE",
    });
    const traverseB = fabricatedTraverseRun(datasetB.id, {
      name: "B-TRAVERSE",
    });
    const qaA = qaRun(datasetA.id, "A-QA");
    const qaB = qaRun(datasetB.id, "B-QA");
    await db.traverses.bulkAdd([traverseA, traverseB]);
    await db.qaRuns.bulkAdd([qaA, qaB]);
    await db.levelingRuns.bulkAdd([
      fabricatedLevelingRun(datasetA.id, { name: "A-LEVELING" }),
      fabricatedLevelingRun(datasetB.id, { name: "B-LEVELING" }),
    ]);
    await db.qaIssues.bulkAdd([
      qaIssue(qaA, "A1"),
      qaIssue(qaB, "B-ONLY"),
    ]);
    const versionB = await datasetVersion(datasetB.id);

    const cases = [
      { kind: "points", count: 2, marker: "A1" },
      { kind: "observations", count: 1, marker: "A-OBS" },
      { kind: "traverse-runs", count: 5, marker: "A-TRAVERSE" },
      { kind: "qa-runs", count: 13, marker: "A-QA" }, // 13 checks, PS-17 D-223
      { kind: "qa-issues", count: 1, marker: "A-QA" },
      { kind: "leveling-runs", count: 3, marker: "A-LEVELING" },
    ] as const;
    for (const testCase of cases) {
      const generated = must(
        await generateExport(
          project.id,
          datasetA.id,
          params({ kind: testCase.kind }),
          db,
          ADMIN_ID,
        ),
      );
      expect(generated.record.datasetId).toBe(datasetA.id);
      expect(generated.record.recordCount).toBe(testCase.count);
      expect(generatedText(generated)).toContain(testCase.marker);
      expect(generatedText(generated)).not.toContain("B-ONLY");
      expect(generatedText(generated)).not.toContain("B-OBS");
      expect(generatedText(generated)).not.toContain("B-TRAVERSE");
      expect(generatedText(generated)).not.toContain("B-QA");
      expect(generatedText(generated)).not.toContain("B-LEVELING");
    }

    const recordsA = must(
      await listExportRecords(
        project.id,
        datasetA.id,
        { limit: 20 },
        db,
        ADMIN_ID,
      ),
    );
    const recordsB = must(
      await listExportRecords(project.id, datasetB.id, {}, db, ADMIN_ID),
    );
    expect(recordsA).toHaveLength(cases.length);
    expect(recordsA.every((record) => record.datasetId === datasetA.id)).toBe(
      true,
    );
    expect(recordsB).toEqual([]);
    expect(await datasetVersion(datasetB.id)).toBe(versionB);
    expect(
      await db.points.where("datasetId").equals(datasetB.id).count(),
    ).toBe(1);
    expect(
      await db.observations.where("datasetId").equals(datasetB.id).count(),
    ).toBe(1);
    expect(
      await db.traverses.where("datasetId").equals(datasetB.id).count(),
    ).toBe(1);
    expect(
      await db.qaRuns.where("datasetId").equals(datasetB.id).count(),
    ).toBe(1);
    expect(
      await db.qaIssues.where("datasetId").equals(datasetB.id).count(),
    ).toBe(1);
  });
});
