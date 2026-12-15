/**
 * Batch5 interchange round-trips: LandXML / GeoJSON / DXF
 * import parsers against the export writers, XLSX validated
 * by independently unzipping (central directory walk + CRC
 * check) and parsing the sheet XML, and the declared CRS
 * refusals (GeoJSON lon/lat rules, Egypt 1907 D-99, LandXML/
 * DXF projected-only). Pure layer — preview/commit wiring is
 * in batch5-import-preview.test.ts.
 */
import { describe, expect, it } from "vitest";
import { assessExport, serializeExport } from "../export";
import { crc32 } from "../export-xlsx";
import {
  DEFAULT_EXPORT_PARAMETERS,
  type ExportParameters,
  type ExportSnapshot,
} from "../export-types";
import { parseStructuredImportFile } from "../import-structured";
import type { SurveyPoint } from "../types";

const UTM36 = { id: "EPSG:32636", name: "WGS84 / UTM zone 36N", family: "utm" } as const;
const UTM35 = { id: "EPSG:32635", name: "WGS84 / UTM zone 35N", family: "utm" } as const;
const EGYPT = { id: "EPSG:22992", name: "Egypt 1907 / Red Belt", family: "egypt-1907" } as const;
const WGS84 = { id: "EPSG:4326", name: "WGS84", family: "wgs84-geographic" } as const;

let seq = 0;
function point(overrides: Partial<SurveyPoint> = {}): SurveyPoint {
  seq += 1;
  return {
    id: `point-${seq}`,
    datasetId: "dataset-1",
    code: `P${seq}`,
    easting: 321000.125,
    northing: 3320000.5,
    elevation: 25.75,
    heightKind: "orthometric",
    crs: "EPSG:32636",
    origin: "manual",
    status: "active",
    createdBy: "user-1",
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

function snapshot(overrides: Partial<ExportSnapshot> = {}): ExportSnapshot {
  return {
    datasetName: "Site A",
    datasetVersion: 9,
    crs: { ...UTM36 },
    points: [],
    observations: [],
    traverseRuns: [],
    qaRuns: [],
    qaIssues: [],
    levelingRuns: [],
    ...overrides,
  };
}

function params(overrides: Partial<ExportParameters> = {}): ExportParameters {
  return { ...DEFAULT_EXPORT_PARAMETERS, ...overrides };
}

function bytesOf(text: string): ArrayBuffer {
  const encoded = new TextEncoder().encode(text);
  return encoded.buffer.slice(
    encoded.byteOffset,
    encoded.byteOffset + encoded.byteLength,
  ) as ArrayBuffer;
}

function parseBack(
  format: "landxml" | "geojson" | "dxf",
  text: string,
  options?: { datasetCrsId?: string; fileCrs?: string },
) {
  const bytes = bytesOf(text);
  return parseStructuredImportFile(
    { fileName: `points.${format}`, fileSizeBytes: bytes.byteLength, bytes },
    format,
    options,
  );
}

/** Row as header->cell record for readable assertions. */
function rowRecord(
  headers: string[],
  row: string[],
): Record<string, string> {
  return Object.fromEntries(headers.map((h, i) => [h, row[i] ?? ""]));
}

describe("LandXML export/import round-trip", () => {
  it("writes CgPoints northing-first and reads them back exact", () => {
    const p = point({
      code: "CP-1",
      description: "نقطة تحكم & <test>",
      accuracy: { sigmaE: 0.01, sigmaN: 0.02, fix: "fixed" },
    });
    const flat = point({ code: "CP-2", elevation: null });
    const out = serializeExport(
      snapshot({ points: [p, flat] }),
      params({ format: "landxml" }),
    );
    expect(out.content).toContain("<LandXML");
    expect(out.content).toContain('epsgCode="32636"');
    // LandXML order: northing easting elevation.
    expect(out.content).toContain(">3320000.5 321000.125 25.75<");
    expect(out.recordCount).toBe(2);

    const back = parseBack("landxml", out.content, {
      datasetCrsId: "EPSG:32636",
      fileCrs: "EPSG:32636",
    });
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(back.value.declaredCrs).toBe("EPSG:32636");
    const first = rowRecord(back.value.headers, back.value.rows[0] ?? []);
    expect(first.code).toBe("CP-1");
    expect(Number(first.easting)).toBe(321000.125);
    expect(Number(first.northing)).toBe(3320000.5);
    expect(Number(first.elevation)).toBe(25.75);
    expect(first.description).toBe("نقطة تحكم & <test>");
    expect(first.sigmaE).toBe("0.01");
    expect(first.fix).toBe("fixed");
    const second = rowRecord(back.value.headers, back.value.rows[1] ?? []);
    expect(second.elevation).toBe("");
  });

  it("refuses geographic/undeclared datasets and converted LandXML", () => {
    const geo = assessExport(
      snapshot({ crs: { ...WGS84 }, points: [point()] }),
      params({ format: "landxml" }),
    );
    expect(geo.errors[0]?.code).toBe("export-crs-ineligible");
    const undeclared = assessExport(
      snapshot({ crs: null, points: [point()] }),
      params({ format: "landxml" }),
    );
    expect(undeclared.errors[0]?.message).toContain("declared projected CRS");
    const converted = assessExport(
      snapshot({ points: [point()] }),
      params({ format: "landxml", targetCrs: "EPSG:4326" }),
    );
    expect(converted.errors[0]?.code).toBe("invalid-export-combination");
    // Egypt 1907 identity stays allowed (not a conversion, D-99).
    const egypt = serializeExport(
      snapshot({ crs: { ...EGYPT }, points: [point({ crs: "EPSG:22992" })] }),
      params({ format: "landxml" }),
    );
    expect(egypt.content).toContain('epsgCode="22992"');
  });

  it("import refuses DOCTYPE, imperial units, and CRS disagreement", () => {
    const doctype = parseBack(
      "landxml",
      `<!DOCTYPE LandXML [<!ENTITY x "y">]><LandXML><CgPoints><CgPoint name="A">1 2</CgPoint></CgPoints></LandXML>`,
    );
    expect(doctype.ok).toBe(false);
    const imperial = parseBack(
      "landxml",
      `<LandXML><Units><Imperial linearUnit="foot"/></Units><CgPoints><CgPoint name="A">1 2</CgPoint></CgPoints></LandXML>`,
    );
    expect(imperial.ok).toBe(false);
    if (!imperial.ok) expect(imperial.errors[0]).toContain("Imperial");
    const mismatch = parseBack(
      "landxml",
      `<LandXML><CoordinateSystem epsgCode="32635"/><CgPoints><CgPoint name="A">3320000 500000</CgPoint></CgPoints></LandXML>`,
      { fileCrs: "EPSG:32636" },
    );
    expect(mismatch.ok).toBe(false);
  });
});

describe("GeoJSON export/import round-trip + CRS rules", () => {
  it("identity WGS84 round-trips exact, altitude + properties carried", () => {
    const p = point({
      code: "G1",
      easting: 31.2357,
      northing: 30.0444,
      elevation: 25,
      crs: "EPSG:4326",
      description: "Cairo",
    });
    const out = serializeExport(
      snapshot({ crs: { ...WGS84 }, points: [p] }),
      params({ format: "geojson" }),
    );
    const parsed = JSON.parse(out.content) as {
      type: string;
      survem: { crs: string };
      features: Array<{
        geometry: { coordinates: number[] };
        properties: { code: string };
      }>;
    };
    expect(parsed.type).toBe("FeatureCollection");
    expect(parsed.survem.crs).toBe("EPSG:4326");
    // RFC 7946 order: longitude, latitude, altitude.
    expect(parsed.features[0]?.geometry.coordinates).toEqual([
      31.2357, 30.0444, 25,
    ]);
    const back = parseBack("geojson", out.content, {
      datasetCrsId: "EPSG:4326",
      fileCrs: "EPSG:4326",
    });
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    const row = rowRecord(back.value.headers, back.value.rows[0] ?? []);
    expect(Number(row.easting)).toBe(31.2357);
    expect(Number(row.northing)).toBe(30.0444);
    expect(row.code).toBe("G1");
    expect(row.description).toBe("Cairo");
  });

  it("UTM dataset exports converted lon/lat; import converts back within a millimetre", () => {
    const p = point({ code: "U1" });
    const out = serializeExport(
      snapshot({ points: [p] }),
      params({ format: "geojson", targetCrs: "EPSG:4326" }),
    );
    const parsed = JSON.parse(out.content) as {
      survem: { sourceCrs: string; parameterSetVersion: string };
      features: Array<{ geometry: { coordinates: number[] } }>;
    };
    expect(parsed.survem.sourceCrs).toBe("EPSG:32636");
    expect(parsed.survem.parameterSetVersion).toBe("crs-params-v2");
    const [lon, lat] = parsed.features[0]?.geometry.coordinates ?? [];
    expect(lon).toBeGreaterThan(30);
    expect(lon).toBeLessThan(36);
    expect(lat).toBeGreaterThan(29);
    expect(lat).toBeLessThan(31);

    const back = parseBack("geojson", out.content, {
      datasetCrsId: "EPSG:32636",
      fileCrs: "EPSG:4326",
    });
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(back.value.warnings.join(" ")).toContain("converted to EPSG:32636");
    const row = rowRecord(back.value.headers, back.value.rows[0] ?? []);
    // 8-decimal degrees ≈ millimetre; round-trip within 2 mm.
    expect(Math.abs(Number(row.easting) - p.easting)).toBeLessThan(0.002);
    expect(Math.abs(Number(row.northing) - p.northing)).toBeLessThan(0.002);
  });

  it("refuses projected coordinates without conversion, Egypt 1907 both ways, undeclared", () => {
    const noTarget = assessExport(
      snapshot({ points: [point()] }),
      params({ format: "geojson" }),
    );
    expect(noTarget.errors[0]?.code).toBe("export-crs-ineligible");
    const projectedTarget = assessExport(
      snapshot({ points: [point()] }),
      params({ format: "geojson", targetCrs: "EPSG:32635" }),
    );
    expect(projectedTarget.errors[0]?.message).toContain("longitude/latitude");
    const egyptExport = assessExport(
      snapshot({ crs: { ...EGYPT }, points: [point({ crs: "EPSG:22992" })] }),
      params({ format: "geojson", targetCrs: "EPSG:4326" }),
    );
    expect(egyptExport.errors[0]?.code).toBe("export-conversion-blocked");
    const undeclared = assessExport(
      snapshot({ crs: null, points: [point()] }),
      params({ format: "geojson", targetCrs: "EPSG:4326" }),
    );
    expect(undeclared.errors.length).toBeGreaterThan(0);

    const egyptImport = parseBack(
      "geojson",
      JSON.stringify({
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            geometry: { type: "Point", coordinates: [31.2, 30] },
            properties: { code: "A" },
          },
        ],
      }),
      { datasetCrsId: "EPSG:22992", fileCrs: "EPSG:4326" },
    );
    expect(egyptImport.ok).toBe(false);
    if (!egyptImport.ok) expect(egyptImport.errors[0]).toContain("D-99");
  });

  it("legacy projected crs member is declared handling, unknown CRS refuses", () => {
    const legacy = JSON.stringify({
      type: "FeatureCollection",
      crs: {
        type: "name",
        properties: { name: "urn:ogc:def:crs:EPSG::32635" },
      },
      features: [
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [500000, 3318785.35] },
          properties: { code: "L1" },
        },
      ],
    });
    const ok = parseBack("geojson", legacy, {
      datasetCrsId: "EPSG:32635",
      fileCrs: "EPSG:32635",
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value.declaredCrs).toBe("EPSG:32635");
      expect(ok.value.warnings.join(" ")).toContain("legacy crs");
    }
    const wrongDeclaration = parseBack("geojson", legacy, {
      datasetCrsId: "EPSG:32635",
      fileCrs: "EPSG:4326",
    });
    expect(wrongDeclaration.ok).toBe(false);
    const unknown = parseBack(
      "geojson",
      legacy.replace("32635", "3857"),
      { datasetCrsId: "EPSG:32635", fileCrs: "EPSG:3857" },
    );
    expect(unknown.ok).toBe(false);
  });

  it("non-Point features and out-of-zone coordinates reject per row", () => {
    const text = JSON.stringify({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: { type: "LineString", coordinates: [[27, 30], [28, 30]] },
          properties: { code: "LINE" },
        },
        {
          type: "Feature",
          // Cairo: outside UTM 35N validity.
          geometry: { type: "Point", coordinates: [31.2357, 30.0444] },
          properties: { code: "CAIRO" },
        },
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [27, 30] },
          properties: { code: "OK" },
        },
      ],
    });
    const back = parseBack("geojson", text, {
      datasetCrsId: "EPSG:32635",
      fileCrs: "EPSG:4326",
    });
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(back.value.rows).toHaveLength(3);
    expect(back.value.preRejected.get(1)).toContain("not a Point");
    expect(back.value.preRejected.get(2)).toContain("UTM zone 35N");
    expect(back.value.preRejected.has(3)).toBe(false);
    const okRow = rowRecord(back.value.headers, back.value.rows[2] ?? []);
    expect(Number(okRow.easting)).toBeCloseTo(500000, 6);
  });
});

describe("DXF import (POINT entities, layers as declared mapping)", () => {
  it("round-trips our DXF export: XDATA code, elevationMissing, Arabic code", () => {
    const p = point({ code: "نقطة-1", elevation: null });
    const out = serializeExport(
      snapshot({ points: [p] }),
      params({ format: "dxf" }),
    );
    const back = parseBack("dxf", out.content, {
      datasetCrsId: "EPSG:32636",
      fileCrs: "EPSG:32636",
    });
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(back.value.declaredCrs).toBe("EPSG:32636");
    const row = rowRecord(back.value.headers, back.value.rows[0] ?? []);
    expect(row.code).toBe("نقطة-1");
    expect(Number(row.easting)).toBe(p.easting);
    expect(Number(row.northing)).toBe(p.northing);
    expect(row.elevation).toBe("");
    expect(row.layer).toBe("SURVEM_POINTS");
    expect(row.description).toBe("");
    // TEXT label entities are declared ignored, not points.
    expect(back.value.rows).toHaveLength(1);
    expect(back.value.warnings.join(" ")).toContain("POINT entities only");
  });

  it("foreign DXF: layer is description + layer column, Z=0 declared, binary refused", () => {
    const dxf = [
      "0", "SECTION", "2", "ENTITIES",
      "0", "POINT", "8", "TREE", "10", "500100", "20", "3320100", "30", "0",
      "0", "LINE", "8", "ROAD", "10", "1", "20", "2",
      "0", "ENDSEC", "0", "EOF", "",
    ].join("\r\n");
    const back = parseBack("dxf", dxf);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    const row = rowRecord(back.value.headers, back.value.rows[0] ?? []);
    expect(row.code).toBe("");
    expect(row.description).toBe("TREE");
    expect(row.layer).toBe("TREE");
    expect(row.elevation).toBe("0");
    expect(back.value.warnings.join(" ")).toContain("layers as codes");
    expect(back.value.warnings.join(" ")).toContain("Z=0");

    const binary = parseBack("dxf", "AutoCAD Binary DXF\r\n\x1a\0");
    expect(binary.ok).toBe(false);
  });
});

/** Independent store-zip reader: walk local headers, verify CRCs. */
function unzipStore(bytes: Uint8Array): Map<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const parts = new Map<string, string>();
  let at = 0;
  while (view.getUint32(at, true) === 0x04034b50) {
    const method = view.getUint16(at + 8, true);
    const crc = view.getUint32(at + 14, true);
    const size = view.getUint32(at + 18, true);
    const nameLength = view.getUint16(at + 26, true);
    const extraLength = view.getUint16(at + 28, true);
    expect(method).toBe(0);
    const name = decoder.decode(
      bytes.slice(at + 30, at + 30 + nameLength),
    );
    const dataStart = at + 30 + nameLength + extraLength;
    const data = bytes.slice(dataStart, dataStart + size);
    expect(crc32(data)).toBe(crc);
    parts.set(name, decoder.decode(data));
    at = dataStart + size;
  }
  // Central directory + end record follow the local entries.
  expect(view.getUint32(at, true)).toBe(0x02014b50);
  const endAt = bytes.byteLength - 22;
  expect(view.getUint32(endAt, true)).toBe(0x06054b50);
  expect(view.getUint16(endAt + 10, true)).toBe(parts.size);
  return parts;
}

describe("XLSX export (hand-rolled store zip + inline strings)", () => {
  it("unzips, CRCs verify, sheet XML parses back to the coordinates", () => {
    const p = point({
      code: "=FORMULA",
      description: "وصف & <x>",
      accuracy: { sigmaE: 0.01, fix: "fixed" },
    });
    const flat = point({ code: "B2", elevation: null });
    const out = serializeExport(
      snapshot({ points: [p, flat] }),
      params({ format: "xlsx" }),
    );
    expect(out.content).toBe("");
    expect(out.bytes).toBeDefined();
    const parts = unzipStore(out.bytes as Uint8Array);
    expect([...parts.keys()]).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/workbook.xml",
      "xl/_rels/workbook.xml.rels",
      "xl/worksheets/sheet1.xml",
      "xl/worksheets/sheet2.xml",
    ]);
    const sheet = parts.get("xl/worksheets/sheet1.xml") ?? "";
    // Header + numeric coordinate cells + inline-string text.
    expect(sheet).toContain('<c r="A1" t="inlineStr"><is><t xml:space="preserve">code</t></is></c>');
    expect(sheet).toContain("<c r=\"B2\"><v>321000.125</v></c>");
    expect(sheet).toContain("<c r=\"C2\"><v>3320000.5</v></c>");
    expect(sheet).toContain("<c r=\"D2\"><v>25.75</v></c>");
    // Formula-like code is an inline string, never a formula.
    expect(sheet).toContain("> =FORMULA<".replace(" ", ""));
    expect(sheet).not.toContain("<f>");
    expect(sheet).toContain("وصف &amp; &lt;x&gt;");
    // Missing elevation = absent cell, not zero.
    expect(sheet).not.toContain('<c r="D3">');
    const context = parts.get("xl/worksheets/sheet2.xml") ?? "";
    expect(context).toContain("EPSG:32636");
    expect(context).toContain("Site A");
    // Deterministic: same snapshot, identical bytes.
    const again = serializeExport(
      snapshot({ points: [p, flat] }),
      params({ format: "xlsx" }),
    );
    expect(again.bytes).toEqual(out.bytes);
  });

  it("converted XLSX carries target-CRS coordinates; Egypt 1907 conversion blocked", () => {
    const p = point({ code: "U1" });
    const out = serializeExport(
      snapshot({ points: [p] }),
      params({ format: "xlsx", targetCrs: "EPSG:4326" }),
    );
    const sheet =
      unzipStore(out.bytes as Uint8Array).get("xl/worksheets/sheet1.xml") ??
      "";
    const lon = /<c r="B2"><v>([^<]+)<\/v>/.exec(sheet)?.[1];
    expect(Number(lon)).toBeGreaterThan(30);
    expect(Number(lon)).toBeLessThan(36);
    const egypt = assessExport(
      snapshot({ crs: { ...EGYPT }, points: [point({ crs: "EPSG:22992" })] }),
      params({ format: "xlsx", targetCrs: "EPSG:4326" }),
    );
    expect(egypt.errors[0]?.code).toBe("export-conversion-blocked");
    // Points-only + cell-length limit declared.
    const kind = assessExport(
      snapshot({ points: [p] }),
      params({ format: "xlsx", kind: "observations" }),
    );
    expect(kind.errors[0]?.code).toBe("invalid-export-combination");
    const long = assessExport(
      snapshot({ points: [point({ description: "x".repeat(32768) })] }),
      params({ format: "xlsx" }),
    );
    expect(long.errors[0]?.message).toContain("32767");
  });

  it("UTM 35N dataset exports LandXML/XLSX/GeoJSON-converted", () => {
    const p = point({
      code: "W1",
      easting: 500000,
      northing: 3318785.353,
      crs: "EPSG:32635",
    });
    const snap = snapshot({ crs: { ...UTM35 }, points: [p] });
    expect(serializeExport(snap, params({ format: "landxml" })).content)
      .toContain('epsgCode="32635"');
    const geo = serializeExport(
      snap,
      params({ format: "geojson", targetCrs: "EPSG:4326" }),
    );
    const parsed = JSON.parse(geo.content) as {
      features: Array<{ geometry: { coordinates: number[] } }>;
    };
    expect(parsed.features[0]?.geometry.coordinates[0]).toBeCloseTo(27, 6);
    expect(parsed.features[0]?.geometry.coordinates[1]).toBeCloseTo(30, 6);
  });
});

describe("batch5 sync hold (migration 0015 pending)", () => {
  it("labels only new-format import/export records; audit rows map to them", async () => {
    const { interchangeDependentLabel, interchangeHoldReason } =
      await import("../sync-push-interchange-hold");
    expect(interchangeDependentLabel("imports", { format: "geojson" })).toBe(
      "geojson import session",
    );
    expect(interchangeDependentLabel("exports", { format: "xlsx" })).toBe(
      "xlsx export record",
    );
    expect(interchangeDependentLabel("imports", { format: "csv" })).toBeNull();
    expect(interchangeDependentLabel("exports", { format: "kml" })).toBeNull();
    expect(interchangeDependentLabel("points", { format: "xlsx" })).toBeNull();
    expect(interchangeHoldReason("xlsx export record")).toContain("0015");
    const { auditRecordEntity } = await import("../sync-push-audit-hold");
    expect(
      auditRecordEntity({ action: "export.generate" } as never),
    ).toBe("exports");
    expect(auditRecordEntity({ action: "import.commit" } as never)).toBe(
      "imports",
    );
  });
});
