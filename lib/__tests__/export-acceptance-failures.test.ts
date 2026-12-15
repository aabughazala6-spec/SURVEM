/**
 * Export acceptance failure/degenerate tests — SURVEM-PS-07 P-06
 * (§8 AC-05/AC-08, D-67/D-68/D-75).
 *
 * The pure writers already prove these rules over snapshots.
 * This file proves them through `previewExport`/`generateExport`
 * end to end: refused generations return no content and write no
 * record; empty exports still write their zero-count audit
 * record; archived inclusion is distinguished in each family.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findCrsById } from "../crs";
import type { SurvemDb } from "../db";
import type { ExportFormat } from "../export-types";
import { generateExport, previewExport } from "../export-runs";
import { archivePoint } from "../points-status";
import type { CrsDescriptor } from "../types";
import type { ValidationResult } from "../validation";
import {
  TEST_CRS,
  createTestDb,
  destroyTestDb,
  makePoint,
} from "./db-helpers";
import {
  params,
  seedExportDataset,
  seedGeographicDataset,
  generatedText,
} from "./export-runs-helpers";
import { ADMIN_ID, makeDatasetAs } from "./permissions-helpers";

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

function crs(id: string): CrsDescriptor {
  const descriptor = findCrsById(id);
  if (descriptor === undefined) throw new Error(`setup failed: no ${id}`);
  return descriptor;
}

async function datasetVersion(datasetId: string): Promise<number> {
  const dataset = await db.datasets.get(datasetId);
  if (dataset === undefined) throw new Error("setup failed: dataset missing");
  return dataset.version;
}

async function expectRefused(
  projectId: string,
  datasetId: string,
  format: ExportFormat,
  message: string,
): Promise<void> {
  const preview = must(
    await previewExport(
      projectId,
      datasetId,
      params({ format }),
      db,
      ADMIN_ID,
    ),
  );
  expect(preview.assessment.errors).toEqual([
    { code: "export-crs-ineligible", message },
  ]);
  const generated = await generateExport(
    projectId,
    datasetId,
    params({ format }),
    db,
    ADMIN_ID,
  );
  expect(generated).toEqual({ ok: false, errors: [message] });
}

describe("export acceptance — CRS eligibility end to end (AC-05)", () => {
  it("refuses KML on UTM and DXF/KML without a CRS; tabular proceeds declared", async () => {
    const { project } = await seedExportDataset(db);
    const utm = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "UTM Dataset",
      "field",
      crs("EPSG:32636"),
    );
    await makePoint(
      db,
      project.id,
      utm.id,
      "U1",
      {
        easting: 500_000,
        northing: 3_000_000,
        crs: "EPSG:32636",
      },
      ADMIN_ID,
    );
    const undeclared = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Undeclared Dataset",
      "field",
    );
    const versionBefore = await datasetVersion(utm.id);

    await expectRefused(
      project.id,
      utm.id,
      "kml",
      "KML export requires WGS84 geographic coordinates (EPSG:4326); this dataset is EPSG:32636 — choose target CRS EPSG:4326 for an explicit converted export",
    );
    await expectRefused(
      project.id,
      undeclared.id,
      "kml",
      "KML export requires WGS84 geographic coordinates (EPSG:4326); this dataset has no declared CRS, so there is nothing to convert from",
    );
    await expectRefused(
      project.id,
      undeclared.id,
      "dxf",
      "DXF export requires a declared projected CRS in metres; this dataset has no declared CRS",
    );
    expect(await db.exports.count()).toBe(0);

    // The same UTM dataset is DXF-eligible; no conversion is
    // invented in either direction.
    const dxf = must(
      await generateExport(
        project.id,
        utm.id,
        params({ format: "dxf" }),
        db,
        ADMIN_ID,
      ),
    );
    expect(generatedText(dxf)).toContain("999\r\ncrs: EPSG:32636\r\n");
    expect(generatedText(dxf)).toContain("code=U1");
    expect(await datasetVersion(utm.id)).toBe(versionBefore);

    // Tabular without a CRS proceeds, but the empty CRS context
    // is declared in the preview warnings and the record.
    const preview = must(
      await previewExport(project.id, undeclared.id, params(), db, ADMIN_ID),
    );
    expect(preview.crs).toBeNull();
    expect(preview.assessment.errors).toEqual([]);
    expect(preview.assessment.warnings.map((warning) => warning.code)).toEqual([
      "empty-export",
      "undeclared-crs",
    ]);
    const tabular = must(
      await generateExport(project.id, undeclared.id, params(), db, ADMIN_ID),
    );
    expect(tabular.record.crs).toBeNull();
    expect(tabular.record.recordCount).toBe(0);
    expect(generatedText(tabular)).toContain("code,easting,northing");
    expect(await db.exports.count()).toBe(2);
  });

  it("refuses DXF on a geographic dataset and writes KML lon/lat only", async () => {
    const { project, dataset } = await seedGeographicDataset(db);
    await expectRefused(
      project.id,
      dataset.id,
      "dxf",
      "DXF export requires a projected CRS in metres; this dataset is geographic (EPSG:4326)",
    );
    expect(await db.exports.count()).toBe(0);

    const kml = must(
      await generateExport(
        project.id,
        dataset.id,
        params({ format: "kml" }),
        db,
        ADMIN_ID,
      ),
    );
    expect(kml.record.crs).toBe("EPSG:4326");
    expect(generatedText(kml)).toContain("<coordinates>31.25,30.05,25</coordinates>");
    expect(generatedText(kml)).not.toContain("500000");
    expect(generatedText(kml)).not.toContain("1000000");
    expect(await db.exports.count()).toBe(1);
  });
});

describe("export acceptance — empty dataset per format (D-75)", () => {
  it("generates a valid empty file and zero-count record for every format", async () => {
    const { project } = await seedExportDataset(db);
    const projected = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Empty Projected",
      "field",
      TEST_CRS,
    );
    const geographic = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "Empty Geographic",
      "field",
      crs("EPSG:4326"),
    );
    const cases: Array<{
      datasetId: string;
      format: ExportFormat;
      marker: string;
    }> = [
      {
        datasetId: projected.id,
        format: "csv",
        marker: "code,easting,northing",
      },
      {
        datasetId: projected.id,
        format: "txt",
        marker: "code\teasting\tnorthing",
      },
      { datasetId: projected.id, format: "xyz", marker: "" },
      {
        datasetId: projected.id,
        format: "dxf",
        marker: "2\r\nENTITIES\r\n0\r\nENDSEC\r\n0\r\nEOF\r\n",
      },
      {
        datasetId: geographic.id,
        format: "kml",
        marker: "<Folder>\n<name>Active</name>\n</Folder>",
      },
    ];

    for (const testCase of cases) {
      const versionBefore = await datasetVersion(testCase.datasetId);
      const preview = must(
        await previewExport(
          project.id,
          testCase.datasetId,
          params({ format: testCase.format }),
          db,
          ADMIN_ID,
        ),
      );
      expect(preview.assessment.errors).toEqual([]);
      expect(preview.assessment.recordCount).toBe(0);
      expect(
        preview.assessment.warnings.map((warning) => warning.code),
      ).toEqual(["empty-export"]);

      const generated = must(
        await generateExport(
          project.id,
          testCase.datasetId,
          params({ format: testCase.format }),
          db,
          ADMIN_ID,
        ),
      );
      expect(generated.record.recordCount).toBe(0);
      expect(generated.record.fileSizeBytes).toBe(
        generated.bytes.byteLength,
      );
      expect(generatedText(generated)).toContain(testCase.marker);
      if (testCase.format === "xyz") {
        // PS-14 D-171: even an empty XYZ carries the UNAPPROVED
        // header line (declared byte change); no data rows.
        expect(generatedText(generated)).toBe(
          `# SURVEM UNAPPROVED (PS-14 D-171): dataset version ${versionBefore} has no current approval\r\n`,
        );
      }
      if (testCase.format === "dxf") {
        expect(generatedText(generated)).not.toContain("0\r\nPOINT\r\n");
        expect(generatedText(generated)).not.toContain("0\r\nTEXT\r\n");
      }
      if (testCase.format === "kml") {
        expect(generatedText(generated)).not.toContain("<Placemark>");
      }
      expect(await datasetVersion(testCase.datasetId)).toBe(versionBefore);
    }
    expect(await db.exports.count()).toBe(cases.length);
  });
});

describe("export acceptance — archived distinction per family (D-67)", () => {
  it("distinguishes included archived points in tabular, DXF, and KML", async () => {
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

    const csvExcluded = must(
      await generateExport(project.id, dataset.id, params(), db, ADMIN_ID),
    );
    expect(generatedText(csvExcluded)).not.toContain("OLD1");
    const csvIncluded = must(
      await generateExport(
        project.id,
        dataset.id,
        params({ includeArchived: true }),
        db,
        ADMIN_ID,
      ),
    );
    expect(generatedText(csvIncluded)).toContain("OLD1");
    expect(generatedText(csvIncluded)).toContain(",archived,EPSG:22992,");

    const dxfExcluded = must(
      await generateExport(
        project.id,
        dataset.id,
        params({ format: "dxf" }),
        db,
        ADMIN_ID,
      ),
    );
    expect(generatedText(dxfExcluded)).not.toContain("code=OLD1");
    const dxfIncluded = must(
      await generateExport(
        project.id,
        dataset.id,
        params({ format: "dxf", includeArchived: true }),
        db,
        ADMIN_ID,
      ),
    );
    expect(generatedText(dxfIncluded)).toContain("code=OLD1");
    expect(generatedText(dxfIncluded)).toContain(
      "8\r\nSURVEM_POINTS_ARCHIVED\r\n",
    );
    expect(generatedText(dxfIncluded)).toContain(
      "8\r\nSURVEM_LABELS_ARCHIVED\r\n",
    );
    expect(generatedText(dxfIncluded)).toContain("status=archived");

    const geo = await seedGeographicDataset(db);
    const geoOld = await makePoint(
      db,
      geo.project.id,
      geo.dataset.id,
      "G-OLD",
      {
        easting: 31.26,
        northing: 30.06,
        elevation: 26,
        crs: "EPSG:4326",
      },
      ADMIN_ID,
    );
    must(
      await archivePoint(
        geo.project.id,
        geo.dataset.id,
        geoOld.id,
        db,
        ADMIN_ID,
      ),
    );
    const kmlExcluded = must(
      await generateExport(
        geo.project.id,
        geo.dataset.id,
        params({ format: "kml" }),
        db,
        ADMIN_ID,
      ),
    );
    expect(generatedText(kmlExcluded)).not.toContain("G-OLD");
    expect(generatedText(kmlExcluded)).not.toContain("<name>Archived</name>");
    const kmlIncluded = must(
      await generateExport(
        geo.project.id,
        geo.dataset.id,
        params({ format: "kml", includeArchived: true }),
        db,
        ADMIN_ID,
      ),
    );
    expect(generatedText(kmlIncluded)).toContain("<name>G-OLD</name>");
    expect(generatedText(kmlIncluded)).toContain(
      "<Folder>\n<name>Archived</name>",
    );
  });
});

describe("export acceptance — invalid combinations (AC-08)", () => {
  it("refuses whole generation with no partial file or record", async () => {
    const { project, dataset } = await seedExportDataset(db);
    const invalid = [
      params({ format: "dxf", kind: "observations" }),
      params({ format: "kml", kind: "qa-issues" }),
      params({ runId: crypto.randomUUID() }),
      // Label-height bounds apply where the height affects
      // content: DXF with labels on (P-07 m7).
      params({ format: "dxf", labelHeightM: 0 }),
    ];

    for (const parameters of invalid) {
      const preview = must(
        await previewExport(project.id, dataset.id, parameters, db, ADMIN_ID),
      );
      expect(preview.assessment.errors.length).toBeGreaterThan(0);
      const generated = await generateExport(
        project.id,
        dataset.id,
        parameters,
        db,
        ADMIN_ID,
      );
      expect(generated.ok).toBe(false);
      if (!generated.ok) {
        expect(generated.errors).toEqual(
          preview.assessment.errors.map((error) => error.message),
        );
      }
    }
    expect(await db.exports.count()).toBe(0);
  });
});
