/**
 * PS-09 P-08 independent-review fix round (0B/2M/7m):
 * M1 converted XYZ context + filename, M2 duplicate-code
 * joins, m3 unknown/corrupt CRS, m5 axis/sigma honesty,
 * m6 identity-Egypt wording. Store-side m1/m2 proofs live
 * in crs-store.test.ts / export-store.test.ts.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findCrsById } from "../crs";
import { convertDatasetPoints } from "../crs-data";
import { convertBatch, convertCoordinate } from "../crs-engine";
import { CrsError, type CrsId } from "../crs-types";
import type { SurvemDb } from "../db";
import { assessExport } from "../export-assess";
import { exportFileName } from "../export-filename";
import { buildExportParameters, initialExportInputs } from "../export-request";
import { generateExport, previewExport } from "../export-runs";
import type { ExportSnapshot } from "../export-types";
import { detectMapping } from "../import-mapping";
import { parseImportFile } from "../import-parse";
import type { SurveyPoint } from "../types";
import { createTestDb, destroyTestDb, makePoint } from "./db-helpers";
import { generatedText, params } from "./export-runs-helpers";
import {
  ADMIN_ID,
  makeDatasetAs,
  seedCrsProject,
} from "./permissions-helpers";

const CAIRO_UTM = { easting: 329899.64304250357, northing: 3325016.736225272 };

describe("CRS review fixes (PS-09 P-08)", () => {
  let db: SurvemDb;
  beforeEach(() => {
    db = createTestDb();
  });
  afterEach(async () => {
    await destroyTestDb(db);
  });

  async function seedUtm() {
    const { project, dataset: egypt } = await seedCrsProject(db);
    const utmCrs = findCrsById("EPSG:32636");
    if (utmCrs === undefined) throw new Error("setup: no EPSG:32636");
    const utm = await makeDatasetAs(
      db, project.id, ADMIN_ID, "UTM Dataset", "field", utmCrs,
    );
    const point = await makePoint(
      db, project.id, utm.id, "U1",
      {
        ...CAIRO_UTM,
        elevation: 25,
        crs: "EPSG:32636",
        accuracy: { sigmaE: 0.01, sigmaN: 0.02, sigmaH: 0.03, fix: "fixed" },
      },
      ADMIN_ID,
    );
    return { project, egypt, utm, point };
  }

  it("M1: converted XYZ carries # context, target filename, re-imports; unconverted stays headerless", async () => {
    const { project, utm } = await seedUtm();
    const converted = await generateExport(
      project.id, utm.id,
      params({ format: "xyz", targetCrs: "EPSG:4326" }),
      db, ADMIN_ID,
    );
    expect(converted.ok).toBe(true);
    if (!converted.ok) return;
    const text = generatedText(converted.value);
    expect(text.startsWith("# SURVEM converted export: sourceCrs=EPSG:32636")).toBe(true);
    expect(text).toContain("targetCrs=EPSG:4326");
    expect(text).toContain("parameterSetVersion=crs-params-v1");
    expect(text).toContain("axes=longitude,latitude");
    expect(text).toContain("row format: code longitude latitude elevation(metres)");
    expect(text).toContain("U1 31.23570000 30.04440000 25\r\n");
    expect(converted.value.record.fileName).toMatch(
      /-points-v\d+-to-epsg4326\.xyz$/,
    );
    // Re-import: the parser skips exactly the context line.
    const parsed = parseImportFile(
      {
        fileName: converted.value.record.fileName,
        fileSizeBytes: converted.value.bytes.byteLength,
        bytes: converted.value.bytes.buffer.slice(
          converted.value.bytes.byteOffset,
          converted.value.bytes.byteOffset + converted.value.bytes.byteLength,
        ) as ArrayBuffer,
      },
      "xyz",
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.rows).toEqual([
        ["U1", "31.23570000", "30.04440000", "25"],
      ]);
    }
    const plain = await generateExport(
      project.id, utm.id, params({ format: "xyz" }), db, ADMIN_ID,
    );
    expect(plain.ok).toBe(true);
    if (!plain.ok) return;
    // PS-14 D-171 declared byte change: unconverted XYZ now carries
    // the UNAPPROVED header line (no conversion context).
    expect(generatedText(plain.value).startsWith(
      "# SURVEM UNAPPROVED (PS-14 D-171):",
    )).toBe(true);
    expect(generatedText(plain.value)).not.toContain("converted export");
    expect(plain.value.record.fileName).not.toContain("-to-epsg");
    expect(plain.value.record.fileName).not.toBe(converted.value.record.fileName);
    // Two targets never collide either.
    const a = exportFileName("D", params({ format: "csv", targetCrs: "EPSG:4326" }), 3);
    const b = exportFileName("D", params({ format: "csv", targetCrs: "EPSG:32636" }), 3);
    const c = exportFileName("D", params({ format: "csv" }), 3);
    expect(new Set([a, b, c]).size).toBe(3);
    expect(a).toBe("D-points-v3-to-epsg4326.csv");
  });

  it("M2: corrupt duplicate exact codes keep their own coordinates (readout, CSV, KML)", async () => {
    const { project, utm, point } = await seedUtm();
    // Corrupt stored duplicates, inserted past the validators:
    // same exact code, different coordinates/elevations/ids.
    const dupA: SurveyPoint = {
      ...point, id: crypto.randomUUID(), code: "DUP", elevation: 11,
    };
    const dupB: SurveyPoint = {
      ...point,
      id: crypto.randomUUID(),
      code: "DUP",
      easting: CAIRO_UTM.easting + 1000,
      northing: CAIRO_UTM.northing + 1000,
      elevation: 22,
    };
    await db.points.bulkAdd([dupA, dupB]);
    const expected = (p: SurveyPoint) => {
      const r = convertCoordinate(
        { kind: "projected", easting: p.easting, northing: p.northing },
        "EPSG:32636", "EPSG:4326",
      );
      if (r.coordinate.kind !== "geographic") throw new Error("setup");
      return r.coordinate;
    };
    const expA = expected(dupA);
    const expB = expected(dupB);
    expect(expA.longitude).not.toBeCloseTo(expB.longitude, 6);

    const readout = await convertDatasetPoints(
      project.id, utm.id, "EPSG:4326", false, db, ADMIN_ID,
    );
    expect(readout.ok).toBe(true);
    if (!readout.ok) return;
    const byId = new Map(readout.value.readouts.map((r) => [r.pointId, r]));
    expect(byId.get(dupA.id)?.converted).toEqual({
      kind: "geographic", longitude: expA.longitude, latitude: expA.latitude,
    });
    expect(byId.get(dupB.id)?.converted).toEqual({
      kind: "geographic", longitude: expB.longitude, latitude: expB.latitude,
    });
    expect(byId.get(dupA.id)?.elevation).toBe(11);
    expect(byId.get(dupB.id)?.elevation).toBe(22);

    const csv = await generateExport(
      project.id, utm.id,
      params({ format: "csv", targetCrs: "EPSG:4326" }),
      db, ADMIN_ID,
    );
    expect(csv.ok).toBe(true);
    if (!csv.ok) return;
    const csvText = generatedText(csv.value);
    expect(csvText).toContain(
      `DUP,${expA.longitude.toFixed(8)},${expA.latitude.toFixed(8)},11,`,
    );
    expect(csvText).toContain(
      `DUP,${expB.longitude.toFixed(8)},${expB.latitude.toFixed(8)},22,`,
    );

    const kml = await generateExport(
      project.id, utm.id,
      params({ format: "kml", targetCrs: "EPSG:4326" }),
      db, ADMIN_ID,
    );
    expect(kml.ok).toBe(true);
    if (!kml.ok) return;
    const kmlText = generatedText(kml.value);
    expect(kmlText).toContain(
      `<coordinates>${expA.longitude.toFixed(8)},${expA.latitude.toFixed(8)},11</coordinates>`,
    );
    expect(kmlText).toContain(
      `<coordinates>${expB.longitude.toFixed(8)},${expB.latitude.toFixed(8)},22</coordinates>`,
    );

    // Pure batch: index/id join keys ride every result.
    const batch = convertBatch(
      [
        { code: "DUP", id: "a", coordinate: { kind: "projected", ...CAIRO_UTM } },
        {
          code: "DUP", id: "b",
          coordinate: {
            kind: "projected",
            easting: CAIRO_UTM.easting + 1000,
            northing: CAIRO_UTM.northing,
          },
        },
      ],
      "EPSG:32636", "EPSG:4326",
    );
    expect(batch.successes.map((s) => [s.index, s.id])).toEqual([[0, "a"], [1, "b"]]);
  });

  it("m5: geographic converted headers name longitude/latitude; sigmas declared source metres", async () => {
    const { project, utm } = await seedUtm();
    const csv = await generateExport(
      project.id, utm.id,
      params({ format: "csv", targetCrs: "EPSG:4326" }),
      db, ADMIN_ID,
    );
    expect(csv.ok).toBe(true);
    if (!csv.ok) return;
    const text = generatedText(csv.value);
    expect(text).toContain("axes=longitude,latitude");
    expect(text).toContain(
      "sigmaE/sigmaN/sigmaH as recorded in source CRS (EPSG:32636), metres, not transformed",
    );
    // PS-14 D-171: line 0 = UNAPPROVED mark, line 1 = conversion
    // context, line 2 = column header.
    const headerLine = text.split("\r\n")[2]?.replace(/^\uFEFF/, "") ?? "";
    expect(headerLine).toContain("code,longitude,latitude,elevation");
    expect(headerLine).toContain("sigmaE_source_metres");
    expect(headerLine).not.toContain("easting");
    // Re-import detection binds the geographic/sigma headers.
    const detected = detectMapping(headerLine.split(","));
    expect(detected.missing).toEqual([]);
    expect(detected.mapping.accuracy?.sigmaE).toEqual({
      by: "header", name: "sigmaE_source_metres",
    });
    const kml = await generateExport(
      project.id, utm.id,
      params({ format: "kml", targetCrs: "EPSG:4326" }),
      db, ADMIN_ID,
    );
    expect(kml.ok).toBe(true);
    if (kml.ok) {
      expect(generatedText(kml.value)).toContain("not transformed");
      expect(generatedText(kml.value)).toContain(
        '<Data name="sigmaE"><value>0.01</value></Data>',
      );
    }
  });

  it("m3: unknown/corrupt CRS is a named refusal in engine, assess, preview, readout", async () => {
    const coord = { kind: "projected" as const, ...CAIRO_UTM };
    for (const [source, target] of [
      ["EPSG:9999", "EPSG:4326"],
      ["EPSG:32636", "EPSG:9999"],
      [null, "EPSG:4326"],
      ["EPSG:32636", { id: "x" }],
    ] as const) {
      let caught: unknown;
      try {
        convertCoordinate(coord, source as CrsId, target as CrsId);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(CrsError);
      expect(caught).not.toBeInstanceOf(TypeError);
      expect((caught as CrsError).code).toBe("unknown-crs");
    }
    expect(() =>
      convertBatch([{ code: "X", coordinate: coord }], "EPSG:9999" as CrsId, "EPSG:4326"),
    ).toThrowError(CrsError);

    const snapshot: ExportSnapshot = {
      datasetName: "Corrupt",
      datasetVersion: 1,
      crs: { id: "EPSG:9999", name: "?", family: "utm" },
      points: [], observations: [], traverseRuns: [], qaRuns: [], qaIssues: [], levelingRuns: [],
    };
    const assessment = assessExport(
      snapshot, params({ format: "csv", targetCrs: "EPSG:4326" }),
    );
    expect(assessment.errors[0]?.code).toBe("export-crs-ineligible");
    expect(assessment.errors[0]?.message).toContain("unknown or corrupt");

    const { project, utm } = await seedUtm();
    await db.datasets.update(utm.id, {
      crs: { id: "EPSG:9999", name: "?", family: "utm" },
    });
    const preview = await previewExport(
      project.id, utm.id,
      params({ format: "csv", targetCrs: "EPSG:4326" }),
      db, ADMIN_ID,
    );
    expect(preview.ok).toBe(true);
    if (preview.ok) {
      expect(preview.value.binding).toBeNull();
      expect(preview.value.conversion).toBeNull();
      expect(preview.value.assessment.errors[0]?.message).toContain(
        "unknown or corrupt",
      );
      expect(preview.value.assessment.errors[0]?.message).not.toContain("storage");
    }
    const readout = await convertDatasetPoints(
      project.id, utm.id, "EPSG:4326", false, db, ADMIN_ID,
    );
    expect(readout.ok).toBe(false);
    if (!readout.ok) {
      expect(readout.errors[0]).toContain("unknown or corrupt CRS");
      expect(readout.errors[0]).not.toContain("storage");
    }
    // Corrupt descriptor shape (not even an object).
    await db.datasets.update(utm.id, {
      crs: "EPSG:32636" as unknown as SurveyPoint["crs"] & object,
    });
    const readout2 = await convertDatasetPoints(
      project.id, utm.id, "EPSG:4326", false, db, ADMIN_ID,
    );
    expect(readout2.ok).toBe(false);
    if (!readout2.ok) expect(readout2.errors[0]).not.toContain("storage");
  });

  it("m6: identity Egypt wording — no parameters applied, D-99 block does not apply", async () => {
    const { project, egypt } = await seedUtm();
    await makePoint(db, project.id, egypt.id, "E1", {}, ADMIN_ID);
    const preview = await previewExport(
      project.id, egypt.id,
      params({ format: "csv", targetCrs: "EPSG:22992" }),
      db, ADMIN_ID,
    );
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.value.conversionIdentity).toBe(true);
    const warning = preview.value.assessment.warnings.find(
      (w) => w.code === "conversion-identity",
    );
    expect(warning?.message).toContain("no parameters applied");
    expect(warning?.message).toContain("D-99) does not apply");
    const generated = await generateExport(
      project.id, egypt.id,
      params({ format: "csv", targetCrs: "EPSG:22992" }),
      db, ADMIN_ID,
    );
    expect(generated.ok).toBe(true);
    if (generated.ok) {
      expect(generated.value.record.fileName).toContain("-to-epsg22992.csv");
    }
  });

  it("m2 (request half): hidden target normalizes away for DXF/non-points", () => {
    const base = { ...initialExportInputs(), targetCrs: "EPSG:4326" };
    const dxf = buildExportParameters({ ...base, format: "dxf" });
    expect(dxf.ok && dxf.value.targetCrs).toBeUndefined();
    const obs = buildExportParameters({ ...base, kind: "observations" });
    expect(obs.ok && obs.value.targetCrs).toBeUndefined();
    const points = buildExportParameters(base);
    expect(points.ok && points.value.targetCrs).toBe("EPSG:4326");
  });
});
