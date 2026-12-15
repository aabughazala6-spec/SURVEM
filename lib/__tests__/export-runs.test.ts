/**
 * PS-07 P-03 export application-layer tests: preview + generate
 * (§6.3, D-71–D-77).
 *
 * Covers: preview counts/warnings/eligibility with zero writes;
 * generate per family with the record's hash/size/name matching
 * the returned bytes; deterministic regeneration (same hash,
 * second record); eligibility refusal with no file and no
 * record (AC-05); empty dataset as a valid empty export (D-75);
 * archived dataset/project generation + record (D-71, AC-08);
 * record-write failure returning no content (D-77); and zero
 * dataset-version bump throughout (D-73).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SurvemDb } from "../db";
import { archiveDataset } from "../datasets";
import { generateExport, previewExport } from "../export-runs";
import { sha256Hex } from "../import-parse";
import { archivePoint } from "../points-status";
import { archiveProject } from "../projects";
import { createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import {
  params,
  seedExportDataset,
  seedGeographicDataset,
  generatedText,
} from "./export-runs-helpers";
import { ADMIN_ID, ENGINEER_ID } from "./permissions-helpers";
import { datasetVersion } from "./qa-runs-helpers";

let db: SurvemDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await destroyTestDb(db);
});

describe("previewExport (D-77)", () => {
  it("reports counts, context and file name, and writes nothing", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const versionBefore = await datasetVersion(db, project.id, dataset.id);

    const result = await previewExport(
      project.id,
      dataset.id,
      params(),
      db,
      ADMIN_ID,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.assessment.errors).toEqual([]);
    expect(result.value.assessment.recordCount).toBe(2);
    expect(result.value.assessment.archivedCount).toBe(0);
    expect(result.value.datasetVersion).toBe(versionBefore);
    expect(result.value.crs).toBe("EPSG:22992");
    expect(result.value.units).toBe("metres");
    expect(result.value.fileName).toBe(
      `Dataset-A-points-v${versionBefore}.csv`,
    );
    // Preview is read-only: no record, no version movement.
    expect(await db.exports.count()).toBe(0);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      versionBefore,
    );
  });

  it("excludes archived points by default and counts them when included (D-67)", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const extra = await makePoint(
      db,
      project.id,
      dataset.id,
      "OLD1",
      {},
      ADMIN_ID,
    );
    const archived = await archivePoint(
      project.id,
      dataset.id,
      extra.id,
      db,
      ADMIN_ID,
    );
    expect(archived.ok).toBe(true);

    const excluded = await previewExport(
      project.id,
      dataset.id,
      params(),
      db,
      ADMIN_ID,
    );
    expect(excluded.ok).toBe(true);
    if (excluded.ok) {
      expect(excluded.value.assessment.recordCount).toBe(2);
      expect(excluded.value.assessment.archivedCount).toBe(0);
    }

    const included = await previewExport(
      project.id,
      dataset.id,
      params({ includeArchived: true }),
      db,
      ADMIN_ID,
    );
    expect(included.ok).toBe(true);
    if (included.ok) {
      expect(included.value.assessment.recordCount).toBe(3);
      expect(included.value.assessment.archivedCount).toBe(1);
    }
  });

  it("shows KML ineligibility for a projected dataset as a preview error (D-68)", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const result = await previewExport(
      project.id,
      dataset.id,
      params({ format: "kml" }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.assessment.errors).toHaveLength(1);
    expect(result.value.assessment.errors[0]?.code).toBe(
      "export-crs-ineligible",
    );
    expect(result.value.units).toBe("degrees");
    expect(await db.exports.count()).toBe(0);
  });
});

describe("generateExport (D-71/D-73/D-76/D-77)", () => {
  it("generates CSV, records hash/size/count/version, and bumps nothing", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const versionBefore = await datasetVersion(db, project.id, dataset.id);

    const result = await generateExport(
      project.id,
      dataset.id,
      params(),
      db,
      ENGINEER_ID,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { record, bytes } = result.value;
    const content = generatedText(result.value);
    expect(record.datasetId).toBe(dataset.id);
    expect(record.format).toBe("csv");
    expect(record.kind).toBe("points");
    // PS-14 D-171: parameters carry the recorded approval mark.
    expect(record.parameters).toEqual({
      ...params(),
      approval: {
        status: "unapproved",
        recordId: null,
        approvedBy: null,
        approvedAt: null,
        datasetVersion: null,
        qaVerdict: null,
        selfApproval: false,
        previousVersionApproval: false,
        previousVersion: null,
      },
    });
    expect(content).toContain("# SURVEM UNAPPROVED (PS-14 D-171)");
    expect(record.datasetVersion).toBe(versionBefore);
    expect(record.crs).toBe("EPSG:22992");
    expect(record.fileName).toBe(`Dataset-A-points-v${versionBefore}.csv`);
    expect(record.recordCount).toBe(2);
    expect(record.createdBy).toBe(ENGINEER_ID);
    // The record describes the exact bytes handed to download.
    expect(record.fileSizeBytes).toBe(bytes.byteLength);
    // Bytes carry the BOM (D-70); the default decode strips it.
    expect(
      new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes),
    ).toBe(`\ufeff${content}`);
    expect(record.fileHash).toBe(
      await sha256Hex(
        bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ) as ArrayBuffer,
      ),
    );
    expect(content).toContain("A1");
    expect(content).toContain("A2");
    // Persisted, and the dataset version did not move (D-73).
    expect(await db.exports.get(record.id)).toEqual(record);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      versionBefore,
    );
  });

  it("regenerating the same export yields identical bytes and a second record (D-73)", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const first = await generateExport(
      project.id,
      dataset.id,
      params({ format: "dxf" }),
      db,
      ADMIN_ID,
    );
    const second = await generateExport(
      project.id,
      dataset.id,
      params({ format: "dxf" }),
      db,
      ADMIN_ID,
    );
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.value.record.fileHash).toBe(first.value.record.fileHash);
    expect(second.value.record.fileName).toBe(first.value.record.fileName);
    expect(second.value.record.id).not.toBe(first.value.record.id);
    expect(await db.exports.count()).toBe(2);
  });

  it("generates KML from a geographic dataset with degrees units", async () => {
    const { project, dataset } = await seedGeographicDataset(db);
    const result = await generateExport(
      project.id,
      dataset.id,
      params({ format: "kml" }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.record.crs).toBe("EPSG:4326");
    expect(result.value.record.recordCount).toBe(1);
    expect(generatedText(result.value)).toContain("31.25,30.05");
  });

  it("refuses KML for a projected dataset: no content, no record (AC-05)", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const result = await generateExport(
      project.id,
      dataset.id,
      params({ format: "kml" }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(false);
    expect(await db.exports.count()).toBe(0);
  });

  it("exports an empty kind as a valid empty file with a warning and a zero record (D-75)", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const result = await generateExport(
      project.id,
      dataset.id,
      params({ kind: "observations" }),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.record.recordCount).toBe(0);
    expect(await db.exports.count()).toBe(1);
  });

  it("generates from an archived dataset and writes the audit record (D-71, AC-08)", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const versionBefore = await datasetVersion(db, project.id, dataset.id);
    const archived = await archiveDataset(
      project.id,
      dataset.id,
      db,
      ADMIN_ID,
    );
    expect(archived.ok).toBe(true);

    const result = await generateExport(
      project.id,
      dataset.id,
      params(),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.record.recordCount).toBe(2);
    expect(await db.exports.count()).toBe(1);
    expect(await datasetVersion(db, project.id, dataset.id)).toBe(
      versionBefore,
    );
  });

  it("generates from an archived project too (D-71)", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const archived = await archiveProject(project.id, db, ADMIN_ID);
    expect(archived.ok).toBe(true);

    const result = await generateExport(
      project.id,
      dataset.id,
      params(),
      db,
      ADMIN_ID,
    );
    expect(result.ok).toBe(true);
    expect(await db.exports.count()).toBe(1);
  });

  it("record-write failure returns an error and no content (D-77)", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const addSpy = vi
      .spyOn(db.exports, "add")
      .mockRejectedValueOnce(new Error("disk on fire"));
    try {
      const result = await generateExport(
        project.id,
        dataset.id,
        params(),
        db,
        ADMIN_ID,
      );
      expect(result.ok).toBe(false);
    } finally {
      addSpy.mockRestore();
    }
    expect(await db.exports.count()).toBe(0);
  });
});
