/**
 * XLSX export writer — batch5, hand-rolled, zero dependencies.
 *
 * A minimal Office Open XML workbook: a store-only (method 0,
 * no compression) ZIP container written byte by byte here —
 * local headers, central directory, CRC-32 — carrying
 * [Content_Types].xml, workbook + relationships, and two
 * worksheets. Declared scope/limits: points coordinates only
 * (the tabular point columns, numeric cells as numbers, text
 * as inline strings — an inline string can never be read as a
 * formula, so formula-like text round-trips exact, unlike the
 * CSV apostrophe rule); no styling, no shared-strings table,
 * no formulas, no zip64 (a file past 4 GiB is refused by name
 * in the assessment/writer, never truncated); Excel's
 * 1,048,576-row and 32,767-char cell limits are assessment
 * refusals. Sheet 1 "Points" is clean tabular data (header row
 * + one row per point); sheet 2 "Context" carries dataset,
 * version, CRS route, conversion and approval key/values, so
 * the data sheet stays machine-readable. Converted export is
 * allowed exactly like tabular (target CRS, D-99 block
 * included); undeclared CRS warns like tabular.
 * Deterministic (D-73 pattern): fixed ZIP timestamp
 * (1980-01-01, the DOS epoch), fixed part order, no random id.
 */
import type { SurveyPoint } from "./types";
import {
  ExportError,
  type ExportContent,
  type ExportParameters,
  type ExportSnapshot,
} from "./export-types";
import { requireExportable } from "./export-assess";
import {
  conversionHeaderLine,
  convertExportSnapshotPoints,
  formatConvertedAxes,
  resolveExportConversion,
} from "./export-convert";
import { approvalHeaderLine } from "./review-state";
import {
  formatExportNumber,
  formatExportTimestamp,
  xmlEscape,
} from "./export-format";
import { EXPORT_POINT_COLUMNS } from "./export-tabular";

// ---------------------------------------------------------------------------
// Store-only ZIP writer (no compression, no zip64)
// ---------------------------------------------------------------------------

const CRC_TABLE: readonly number[] = (() => {
  const table: number[] = [];
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table.push(c >>> 0);
  }
  return table;
})();

/** CRC-32 (IEEE) of one part's bytes — the ZIP checksum. */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipPart {
  name: string;
  bytes: Uint8Array;
}

/**
 * Assemble a deterministic store-only ZIP. Exported for the
 * round-trip test, which unzips/parses it back independently.
 */
export function buildStoreZip(parts: readonly ZipPart[]): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const push = (chunk: Uint8Array): void => {
    chunks.push(chunk);
    offset += chunk.byteLength;
  };
  for (const part of parts) {
    const name = encoder.encode(part.name);
    const crc = crc32(part.bytes);
    const size = part.bytes.byteLength;
    if (size > 0xffffffff || offset > 0xffffffff) {
      throw new ExportError(
        "export-unrepresentable",
        "XLSX file would exceed the 4 GiB store-only ZIP limit (no zip64)",
      );
    }
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true); // version needed
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 0, true); // method: store
    local.setUint16(10, 0, true); // DOS time 00:00:00
    local.setUint16(12, 0x21, true); // DOS date 1980-01-01
    local.setUint32(14, crc, true);
    local.setUint32(18, size, true);
    local.setUint32(22, size, true);
    local.setUint16(26, name.byteLength, true);
    local.setUint16(28, 0, true); // extra length
    const localOffset = offset;
    push(new Uint8Array(local.buffer));
    push(name);
    push(part.bytes);

    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true); // version made by
    entry.setUint16(6, 20, true); // version needed
    entry.setUint16(8, 0x0800, true);
    entry.setUint16(10, 0, true);
    entry.setUint16(12, 0, true);
    entry.setUint16(14, 0x21, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, size, true);
    entry.setUint32(24, size, true);
    entry.setUint16(28, name.byteLength, true);
    // extra/comment/disk/attrs stay 0; local header offset:
    entry.setUint32(42, localOffset, true);
    central.push(new Uint8Array(entry.buffer), name);
  }
  const centralOffset = offset;
  for (const chunk of central) push(chunk);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, parts.length, true);
  end.setUint16(10, parts.length, true);
  end.setUint32(12, offset - centralOffset, true);
  end.setUint32(16, centralOffset, true);
  push(new Uint8Array(end.buffer));

  const out = new Uint8Array(offset);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Worksheet XML (inline strings + numeric cells)
// ---------------------------------------------------------------------------

type Cell = { text: string } | { number: string } | null;

function columnName(index: number): string {
  let name = "";
  let n = index + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

function sheetXml(rows: readonly (readonly Cell[])[]): string {
  const body = rows
    .map((row, r) => {
      const cells = row
        .map((cell, c) => {
          if (cell === null) return "";
          const ref = `${columnName(c)}${r + 1}`;
          return "number" in cell
            ? `<c r="${ref}"><v>${cell.number}</v></c>`
            : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(cell.text)}</t></is></c>`;
        })
        .join("");
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join("");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetData>${body}</sheetData></worksheet>\n`
  );
}

function numCell(value: number | undefined | null): Cell {
  return value === undefined || value === null
    ? null
    : { number: formatExportNumber(value) };
}

function pointRow(
  point: SurveyPoint,
  datasetCrs: string | null,
  convertedAxes?: [string, string],
): Cell[] {
  return [
    { text: point.code },
    convertedAxes !== undefined
      ? { number: convertedAxes[0] }
      : numCell(point.easting),
    convertedAxes !== undefined
      ? { number: convertedAxes[1] }
      : numCell(point.northing),
    numCell(point.elevation),
    { text: point.heightKind },
    point.description ? { text: point.description } : null,
    numCell(point.accuracy?.sigmaE),
    numCell(point.accuracy?.sigmaN),
    numCell(point.accuracy?.sigmaH),
    point.accuracy?.fix ? { text: point.accuracy.fix } : null,
    { text: point.origin },
    { text: point.status },
    datasetCrs ? { text: datasetCrs } : null,
    { text: formatExportTimestamp(point.createdAt) },
    { text: formatExportTimestamp(point.updatedAt) },
  ];
}

const CONTENT_TYPES =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
  `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
  `<Default Extension="xml" ContentType="application/xml"/>` +
  `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
  `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
  `<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
  `</Types>\n`;

const ROOT_RELS =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
  `</Relationships>\n`;

const WORKBOOK =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
  `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
  `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
  `<sheets>` +
  `<sheet name="Points" sheetId="1" r:id="rId1"/>` +
  `<sheet name="Context" sheetId="2" r:id="rId2"/>` +
  `</sheets></workbook>\n`;

const WORKBOOK_RELS =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
  `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>` +
  `</Relationships>\n`;

/** Serialize an XLSX export (points coordinates + context sheet). */
export function serializeXlsxExport(
  snapshot: ExportSnapshot,
  parameters: ExportParameters,
): ExportContent {
  if (parameters.format !== "xlsx") {
    throw new ExportError(
      "invalid-export-combination",
      `XLSX writer cannot write ${parameters.format}`,
    );
  }
  const { assessment, selection } = requireExportable(snapshot, parameters);
  const points = selection.kind === "points" ? selection.points : [];
  const conversion = resolveExportConversion(snapshot, parameters);
  const axesByIndex = new Map<number, [string, string]>();
  if (conversion.kind === "converted") {
    for (const entry of convertExportSnapshotPoints(
      snapshot,
      points,
      parameters,
      conversion.context,
    ).converted) {
      axesByIndex.set(
        entry.index,
        formatConvertedAxes(entry.coordinate, conversion.context.targetCrs),
      );
    }
  }
  const effectiveCrs = parameters.targetCrs ?? snapshot.crs?.id ?? null;
  const pointRows: Cell[][] = [
    EXPORT_POINT_COLUMNS.map((column) => ({ text: column })),
    ...points.map((point, index) =>
      pointRow(point, effectiveCrs, axesByIndex.get(index)),
    ),
  ];
  const contextRows: Cell[][] = [
    [{ text: "key" }, { text: "value" }],
    [{ text: "datasetName" }, { text: snapshot.datasetName }],
    [
      { text: "datasetVersion" },
      { number: formatExportNumber(snapshot.datasetVersion) },
    ],
    [{ text: "crs" }, effectiveCrs ? { text: effectiveCrs } : null],
    [{ text: "kind" }, { text: parameters.kind }],
    [
      { text: "recordCount" },
      { number: formatExportNumber(assessment.recordCount) },
    ],
    ...(conversion.kind === "converted"
      ? [
          [
            { text: "conversion" },
            { text: conversionHeaderLine(conversion.context) },
          ] as Cell[],
        ]
      : []),
    ...(snapshot.approval !== undefined
      ? [
          [
            { text: "approval" },
            {
              text: approvalHeaderLine(
                snapshot.approval,
                snapshot.datasetVersion,
              ),
            },
          ] as Cell[],
        ]
      : []),
  ];
  const encoder = new TextEncoder();
  const bytes = buildStoreZip([
    { name: "[Content_Types].xml", bytes: encoder.encode(CONTENT_TYPES) },
    { name: "_rels/.rels", bytes: encoder.encode(ROOT_RELS) },
    { name: "xl/workbook.xml", bytes: encoder.encode(WORKBOOK) },
    {
      name: "xl/_rels/workbook.xml.rels",
      bytes: encoder.encode(WORKBOOK_RELS),
    },
    {
      name: "xl/worksheets/sheet1.xml",
      bytes: encoder.encode(sheetXml(pointRows)),
    },
    {
      name: "xl/worksheets/sheet2.xml",
      bytes: encoder.encode(sheetXml(contextRows)),
    },
  ]);
  return {
    content: "",
    bytes,
    warnings: assessment.warnings,
    recordCount: assessment.recordCount,
    archivedCount: assessment.archivedCount,
  };
}
