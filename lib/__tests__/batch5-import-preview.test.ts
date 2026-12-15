/**
 * Batch5 data-layer wiring: structured imports run the SAME
 * dry-run preview / session / commit rails as tabular
 * (hash, counters, duplicates), GeoJSON lon/lat converts into
 * UTM 35N and refuses Egypt 1907 (D-99), and XLSX/GeoJSON
 * generation writes the export record with the hash of the
 * exact bytes.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findCrsById } from "../crs";
import type { SurvemDb } from "../db";
import { generateExport, previewExport } from "../export-runs";
import { DEFAULT_EXPORT_PARAMETERS } from "../export-types";
import { previewImport } from "../import";
import { commitImport } from "../import-commit";
import { readPickedFile } from "../import-file";
import { detectMapping } from "../import-mapping";
import { STRUCTURED_IMPORT_HEADERS } from "../import-structured";
import { listPoints } from "../points";
import { createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import {
  ADMIN_ID,
  addMemberAs,
  makeDatasetAs,
  makeProjectAs,
  seedCrsProject,
} from "./permissions-helpers";

let db: SurvemDb;
beforeEach(() => {
  db = createTestDb();
});
afterEach(async () => {
  await destroyTestDb(db);
});

function bytesOf(text: string): ArrayBuffer {
  const encoded = new TextEncoder().encode(text);
  return encoded.buffer.slice(
    encoded.byteOffset,
    encoded.byteOffset + encoded.byteLength,
  ) as ArrayBuffer;
}

async function seedUtm35() {
  const project = await makeProjectAs(db, ADMIN_ID, "West Desert");
  await addMemberAs(db, project.id, ADMIN_ID, ADMIN_ID, "admin").catch(
    () => undefined,
  );
  const crs = findCrsById("EPSG:32635");
  if (crs === undefined) throw new Error("no 32635");
  const dataset = await makeDatasetAs(
    db,
    project.id,
    ADMIN_ID,
    "UTM35 Dataset",
    "field",
    crs,
  );
  return { project, dataset };
}

const GEOJSON = JSON.stringify({
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [27, 30, 120] },
      properties: { code: "W1", description: "west" },
    },
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [31.2357, 30.0444] },
      properties: { code: "CAIRO" },
    },
  ],
});

describe("GeoJSON import preview/commit (batch5)", () => {
  it("converts lon/lat into UTM 35N, rejects out-of-zone row, commits atomically", async () => {
    const { project, dataset } = await seedUtm35();
    const bytes = bytesOf(GEOJSON);
    const { mapping } = detectMapping(STRUCTURED_IMPORT_HEADERS);
    const preview = await previewImport(
      project.id,
      dataset.id,
      {
        fileName: "west.geojson",
        fileSizeBytes: bytes.byteLength,
        bytes,
        format: "geojson",
        fileCrs: "EPSG:4326",
        mapping,
      },
      db,
      ADMIN_ID,
    );
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.value.session.format).toBe("geojson");
    expect(preview.value.session.fileCrs).toBe("EPSG:4326");
    expect(preview.value.session.fileHash).toMatch(/^[0-9a-f]{64}$/);
    expect(preview.value.session.totalRows).toBe(2);
    expect(preview.value.session.acceptedRows).toBe(1);
    expect(preview.value.session.rejectedRows).toBe(1);
    expect(preview.value.session.rowErrors[0]?.reason).toContain(
      "UTM zone 35N",
    );
    expect(preview.value.warnings.join(" ")).toContain(
      "converted to EPSG:32635",
    );
    const candidate = preview.value.points[0];
    expect(candidate?.code).toBe("W1");
    expect(candidate?.easting).toBeCloseTo(500000, 6);
    expect(candidate?.northing).toBeCloseTo(3318785.353, 3);
    expect(candidate?.crs).toBe("EPSG:32635");
    expect(candidate?.origin).toBe("imported");

    // Dry-run wrote no points.
    const before = await listPoints(project.id, dataset.id, {}, db, ADMIN_ID);
    expect(before.ok && before.value).toHaveLength(0);

    const committed = await commitImport(
      project.id,
      dataset.id,
      preview.value.session.id,
      preview.value.points,
      db,
      ADMIN_ID,
    );
    expect(committed.ok).toBe(true);
    const after = await listPoints(project.id, dataset.id, {}, db, ADMIN_ID);
    expect(after.ok && after.value.map((p) => p.code)).toEqual(["W1"]);
  });

  it("refuses GeoJSON conversion into Egypt 1907 (D-99), no session points", async () => {
    const { project, dataset } = await seedCrsProject(db);
    const bytes = bytesOf(GEOJSON);
    const { mapping } = detectMapping(STRUCTURED_IMPORT_HEADERS);
    const preview = await previewImport(
      project.id,
      dataset.id,
      {
        fileName: "west.geojson",
        fileSizeBytes: bytes.byteLength,
        bytes,
        format: "geojson",
        fileCrs: "EPSG:4326",
        mapping,
      },
      db,
      ADMIN_ID,
    );
    expect(preview.ok).toBe(false);
    if (!preview.ok) expect(preview.errors[0]).toContain("D-99");
  });

  it("readPickedFile auto-fills GeoJSON file CRS and detects mapping", async () => {
    const file = new File([GEOJSON], "west.geojson", {
      type: "application/geo+json",
    });
    const picked = await readPickedFile(file);
    expect(picked.ok).toBe(true);
    if (!picked.ok) return;
    expect(picked.value.file.format).toBe("geojson");
    expect(picked.value.file.fileCrs).toBe("EPSG:4326");
    expect(picked.value.rowCount).toBe(2);
    expect(picked.value.mapping.code.kind).toBe("column");
  });
});

describe("LandXML / DXF import preview (batch5)", () => {
  it("LandXML CgPoints preview into UTM 35N with declared CRS check", async () => {
    const { project, dataset } = await seedUtm35();
    const text =
      `<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2">` +
      `<Units><Metric linearUnit="meter"/></Units>` +
      `<CoordinateSystem epsgCode="32635"/>` +
      `<CgPoints><CgPoint name="L1" desc="control">3318785.353 500000 120</CgPoint></CgPoints></LandXML>`;
    const bytes = bytesOf(text);
    const { mapping } = detectMapping(STRUCTURED_IMPORT_HEADERS);
    const preview = await previewImport(
      project.id,
      dataset.id,
      {
        fileName: "points.landxml",
        fileSizeBytes: bytes.byteLength,
        bytes,
        format: "landxml",
        fileCrs: "EPSG:32635",
        mapping,
      },
      db,
      ADMIN_ID,
    );
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.value.points[0]?.easting).toBe(500000);
    expect(preview.value.points[0]?.northing).toBe(3318785.353);
    expect(preview.value.points[0]?.description).toBe("control");
  });

  it("DXF POINT preview: layer description, generated codes when codeless", async () => {
    const { project, dataset } = await seedUtm35();
    const dxf = [
      "0", "SECTION", "2", "ENTITIES",
      "0", "POINT", "8", "TREE", "10", "500100", "20", "3318800", "30", "121",
      "0", "ENDSEC", "0", "EOF", "",
    ].join("\r\n");
    const bytes = bytesOf(dxf);
    const { mapping } = detectMapping([
      "code", "easting", "northing", "elevation", "description",
      "heightKind", "layer", "status", "origin",
    ]);
    const preview = await previewImport(
      project.id,
      dataset.id,
      {
        fileName: "points.dxf",
        fileSizeBytes: bytes.byteLength,
        bytes,
        format: "dxf",
        fileCrs: "EPSG:32635",
        mapping: { ...mapping, code: { kind: "generated", prefix: "DXF-" } },
      },
      db,
      ADMIN_ID,
    );
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.value.points[0]?.code).toBe("DXF-0001");
    expect(preview.value.points[0]?.description).toBe("TREE");
    expect(preview.value.warnings.join(" ")).toContain("layers as codes");
  });
});

describe("XLSX / GeoJSON generation records (batch5)", () => {
  it("XLSX preview binds and generate records hash of exact zip bytes", async () => {
    const { project, dataset } = await seedUtm35();
    await makePoint(db, project.id, dataset.id, "W1", {
      easting: 500000,
      northing: 3318785.353,
      crs: "EPSG:32635",
    }, ADMIN_ID);
    const parameters = { ...DEFAULT_EXPORT_PARAMETERS, format: "xlsx" as const };
    const preview = await previewExport(
      project.id,
      dataset.id,
      parameters,
      db,
      ADMIN_ID,
    );
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.value.fileName).toMatch(/\.xlsx$/);
    expect(preview.value.binding).not.toBeNull();

    const generated = await generateExport(
      project.id,
      dataset.id,
      parameters,
      db,
      ADMIN_ID,
      preview.value.binding,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    // ZIP magic + record describes the exact bytes.
    expect([...generated.value.bytes.slice(0, 2)]).toEqual([0x50, 0x4b]);
    expect(generated.value.record.format).toBe("xlsx");
    expect(generated.value.record.fileSizeBytes).toBe(
      generated.value.bytes.byteLength,
    );
    expect(generated.value.record.fileHash).toBe(
      preview.value.binding?.fileHash,
    );
  });

  it("GeoJSON converted generation records conversion context", async () => {
    const { project, dataset } = await seedUtm35();
    await makePoint(db, project.id, dataset.id, "W1", {
      easting: 500000,
      northing: 3318785.353,
      crs: "EPSG:32635",
    }, ADMIN_ID);
    const generated = await generateExport(
      project.id,
      dataset.id,
      {
        ...DEFAULT_EXPORT_PARAMETERS,
        format: "geojson",
        targetCrs: "EPSG:4326",
      },
      db,
      ADMIN_ID,
    );
    expect(generated.ok).toBe(true);
    if (!generated.ok) return;
    expect(generated.value.record.fileName).toMatch(/\.geojson$/);
    expect(generated.value.record.parameters.conversion).toMatchObject({
      sourceCrs: "EPSG:32635",
      targetCrs: "EPSG:4326",
      parameterSetVersion: "crs-params-v2",
      validationStatus: "reference-validated",
    });
    const text = new TextDecoder().decode(generated.value.bytes);
    expect(text).toContain('"type":"FeatureCollection"');
  });
});
