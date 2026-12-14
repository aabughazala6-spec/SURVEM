/**
 * Converted-export tests — SURVEM-PS-09 P-04 (§4.3/§5.6,
 * AC-05/AC-06, D-95 amending D-68 in part, D-99 block, D-103).
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findCrsById } from "../crs";
import type { SurvemDb } from "../db";
import { generateExport, previewExport } from "../export-runs";
import { parseImportFile } from "../import-parse";
import { createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import { generatedText, params } from "./export-runs-helpers";
import {
  ADMIN_ID,
  ENGINEER_ID,
  FIELD_ID,
  makeDatasetAs,
  seedCrsProject,
} from "./permissions-helpers";

describe("converted export (PS-09 P-04)", () => {
  let db: SurvemDb;

  beforeEach(() => {
    db = createTestDb();
  });

  afterEach(async () => {
    await destroyTestDb(db);
  });

  async function seedUtmDataset() {
    const { project, dataset: egypt } = await seedCrsProject(db);
    const utmCrs = findCrsById("EPSG:32636");
    if (utmCrs === undefined) throw new Error("setup: no EPSG:32636");
    const utm = await makeDatasetAs(
      db,
      project.id,
      ADMIN_ID,
      "UTM Dataset",
      "field",
      utmCrs,
    );
    await makePoint(
      db,
      project.id,
      utm.id,
      "U1",
      {
        easting: 329899.64304250357,
        northing: 3325016.736225272,
        elevation: 25,
        crs: "EPSG:32636",
      },
      ADMIN_ID,
    );
    return { project, egypt, utm };
  }

  it("KML from a UTM dataset converts explicitly (D-68 amendment, AC-06)", async () => {
    const { project, utm } = await seedUtmDataset();
    const versionBefore = (await db.datasets.get(utm.id))?.version;
    const preview = await previewExport(
      project.id,
      utm.id,
      params({ format: "kml", targetCrs: "EPSG:4326" }),
      db,
      ENGINEER_ID,
    );
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.value.assessment.errors).toEqual([]);
    expect(preview.value.conversion).toEqual({
      sourceCrs: "EPSG:32636",
      targetCrs: "EPSG:4326",
      parameterSetVersion: "crs-params-v1",
      validationStatus: "reference-validated",
      failedCount: 0,
    });
    expect(preview.value.units).toBe("degrees");

    const generated = await generateExport(
      project.id,
      utm.id,
      params({ format: "kml", targetCrs: "EPSG:4326" }),
      db,
      ENGINEER_ID,
      preview.value.binding,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    const text = generatedText(generated.value);
    // Longitude,latitude order at declared 8-decimal precision.
    expect(text).toContain("<coordinates>31.23570000,30.04440000,25</coordinates>");
    expect(text).toContain("converted export: sourceCrs=EPSG:32636");
    expect(text).toContain("parameterSetVersion=crs-params-v1");
    expect(text).toContain('<Data name="sourceCrs"><value>EPSG:32636</value></Data>');
    expect(generated.value.record.parameters.conversion).toEqual(
      preview.value.conversion,
    );
    expect(generated.value.record.parameters.targetCrs).toBe("EPSG:4326");
    expect(generated.value.record.crs).toBe("EPSG:32636");
    expect((await db.datasets.get(utm.id))?.version).toBe(versionBefore);
  });

  it("tabular converted export carries header context and re-imports", async () => {
    const { project, utm } = await seedUtmDataset();
    const generated = await generateExport(
      project.id,
      utm.id,
      params({ format: "csv", targetCrs: "EPSG:4326" }),
      db,
      ADMIN_ID,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    const text = generatedText(generated.value);
    expect(text).toContain("# SURVEM converted export: sourceCrs=EPSG:32636");
    expect(text).toContain("31.23570000,30.04440000");
    expect(text).toContain("EPSG:4326");
    const parsed = parseImportFile(
      {
        fileName: "converted.csv",
        fileSizeBytes: generated.value.bytes.byteLength,
        bytes: generated.value.bytes.buffer.slice(
          generated.value.bytes.byteOffset,
          generated.value.bytes.byteOffset + generated.value.bytes.byteLength,
        ) as ArrayBuffer,
      },
      "csv",
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.headers?.[0]).toBe("code");
      expect(parsed.value.rows).toHaveLength(1);
    }
  });

  it("Egypt 1907 converted export is blocked for Admin and Engineer, no file, no record (AC-05)", async () => {
    const { project, egypt, utm } = await seedUtmDataset();
    await makePoint(db, project.id, egypt.id, "E1", {}, ADMIN_ID);
    for (const actor of [ADMIN_ID, ENGINEER_ID]) {
      for (const format of ["kml", "csv"] as const) {
        const preview = await previewExport(
          project.id,
          egypt.id,
          params({ format, targetCrs: "EPSG:4326" }),
          db,
          actor,
        );
        expect(preview.ok).toBe(true);
        if (!preview.ok) continue;
        expect(preview.value.binding).toBeNull();
        expect(preview.value.conversion).toBeNull();
        expect(preview.value.assessment.errors[0]?.code).toBe(
          "export-conversion-blocked",
        );
        expect(preview.value.assessment.errors[0]?.message).toContain(
          "not ground-truth validated",
        );
        const generated = await generateExport(
          project.id,
          egypt.id,
          params({ format, targetCrs: "EPSG:4326" }),
          db,
          actor,
        );
        expect(generated.ok).toBe(false);
      }
    }
    // Target side is blocked too: UTM -> Egypt 1907.
    const toEgypt = await previewExport(
      project.id,
      utm.id,
      params({ format: "csv", targetCrs: "EPSG:22992" }),
      db,
      ADMIN_ID,
    );
    expect(toEgypt.ok).toBe(true);
    if (toEgypt.ok) {
      expect(toEgypt.value.assessment.errors[0]?.code).toBe(
        "export-conversion-blocked",
      );
    }
    expect(await db.exports.count()).toBe(0);
  });

  it("identity target is declared no-conversion and exports stored values", async () => {
    const { project, egypt } = await seedUtmDataset();
    await makePoint(db, project.id, egypt.id, "E1", {}, ADMIN_ID);
    const preview = await previewExport(
      project.id,
      egypt.id,
      params({ format: "csv", targetCrs: "EPSG:22992" }),
      db,
      ADMIN_ID,
    );
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.value.conversionIdentity).toBe(true);
    expect(preview.value.conversion).toBeNull();
    expect(
      preview.value.assessment.warnings.map((w) => w.code),
    ).toContain("conversion-identity");
    const generated = await generateExport(
      project.id,
      egypt.id,
      params({ format: "csv", targetCrs: "EPSG:22992" }),
      db,
      ADMIN_ID,
    );
    expect(generated.ok).toBe(true);
    if (generated.ok) {
      expect(generated.value.record.parameters.conversion).toBeUndefined();
      expect(generatedText(generated.value)).toContain("500000,1000000");
    }
  });

  it("invalid combinations refuse by name: DXF target, non-points target", async () => {
    const { project, utm } = await seedUtmDataset();
    const dxf = await previewExport(
      project.id,
      utm.id,
      params({ format: "dxf", targetCrs: "EPSG:4326" }),
      db,
      ADMIN_ID,
    );
    expect(dxf.ok).toBe(true);
    if (dxf.ok) {
      expect(dxf.value.assessment.errors[0]?.code).toBe(
        "invalid-export-combination",
      );
    }
    const observations = await previewExport(
      project.id,
      utm.id,
      params({ format: "csv", kind: "observations", targetCrs: "EPSG:4326" }),
      db,
      ADMIN_ID,
    );
    expect(observations.ok).toBe(true);
    if (observations.ok) {
      expect(observations.value.assessment.errors[0]?.code).toBe(
        "invalid-export-combination",
      );
    }
  });

  it("one unconvertible point refuses the whole converted export (D-103)", async () => {
    const { project, utm } = await seedUtmDataset();
    await makePoint(
      db,
      project.id,
      utm.id,
      "FAR-WEST",
      { easting: 100_000, northing: 3_325_016, crs: "EPSG:32636" },
      ADMIN_ID,
    );
    const preview = await previewExport(
      project.id,
      utm.id,
      params({ format: "kml", targetCrs: "EPSG:4326" }),
      db,
      ADMIN_ID,
    );
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.value.binding).toBeNull();
    const error = preview.value.assessment.errors.find(
      (entry) => entry.code === "export-conversion-failed",
    );
    expect(error?.count).toBe(1);
    expect(error?.examples).toEqual(["FAR-WEST"]);
    const generated = await generateExport(
      project.id,
      utm.id,
      params({ format: "kml", targetCrs: "EPSG:4326" }),
      db,
      ADMIN_ID,
    );
    expect(generated.ok).toBe(false);
    expect(await db.exports.count()).toBe(0);
  });

  it("Field cannot preview or generate a converted export (D-72/D-102)", async () => {
    const { project, utm } = await seedUtmDataset();
    const preview = await previewExport(
      project.id,
      utm.id,
      params({ format: "kml", targetCrs: "EPSG:4326" }),
      db,
      FIELD_ID,
    );
    expect(preview.ok).toBe(false);
    if (!preview.ok) {
      expect(preview.errors[0]).toContain("permission denied: exportDataset");
    }
  });

  it("preview binding covers the target: changed data refuses generation", async () => {
    const { project, utm } = await seedUtmDataset();
    const preview = await previewExport(
      project.id,
      utm.id,
      params({ format: "kml", targetCrs: "EPSG:4326" }),
      db,
      ADMIN_ID,
    );
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    await makePoint(
      db,
      project.id,
      utm.id,
      "U2",
      { easting: 330_000, northing: 3_325_100, crs: "EPSG:32636" },
      ADMIN_ID,
    );
    const generated = await generateExport(
      project.id,
      utm.id,
      params({ format: "kml", targetCrs: "EPSG:4326" }),
      db,
      ADMIN_ID,
      preview.value.binding,
    );
    expect(generated.ok).toBe(false);
    if (!generated.ok) {
      expect(generated.errors[0]).toContain("preview again");
    }
    expect(await db.exports.count()).toBe(0);
  });
});
