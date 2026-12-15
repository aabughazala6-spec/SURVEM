/**
 * DXF import parser — batch5 POINT entities only.
 *
 * Declared scope/limits: ASCII DXF (binary DXF refused by
 * name), ENTITIES section only, POINT entities only — every
 * other entity is counted and declared ignored in a warning,
 * never silently dropped. Declared mapping: code from SURVEM
 * XDATA `code=` when present (our own export round-trips);
 * otherwise the code cell is empty and the wizard's code
 * source decides (generated prefix or reject, §4.4) — the
 * layer is carried as its own column AND prefilled as the
 * description for foreign layers, and the user may rebind the
 * code field to the layer column in the mapping step (layers
 * as codes is a declared user choice; duplicate layer codes
 * then reject per D-16, never merge). SURVEM status layers
 * (SURVEM_POINTS/_ARCHIVED) do not invent a description.
 * Elevation is Z as recorded — Z=0 is an elevation of 0,
 * declared in a warning — unless SURVEM XDATA
 * `elevationMissing=true`, which restores a 2D point.
 * Coordinates are projected metres in the declared file CRS
 * (DXF carries no CRS; a SURVEM 999 header comment, when
 * present, auto-fills the declaration).
 */
import type { StructuredImportParse } from "./import-types";

export const DXF_IMPORT_HEADERS = [
  "code",
  "easting",
  "northing",
  "elevation",
  "description",
  "heightKind",
  "layer",
  "status",
  "origin",
];

/** Reverse the DXF text escape (`\\U+XXXX`, doubled backslash). */
export function dxfUnescape(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    if (value[i] === "\\" && value[i + 1] === "\\") {
      out += "\\";
      i += 1;
    } else if (
      value[i] === "\\" &&
      value[i + 1] === "U" &&
      value[i + 2] === "+"
    ) {
      const hex = value.slice(i + 3, i + 7);
      if (/^[0-9A-Fa-f]{4}$/.test(hex)) {
        out += String.fromCharCode(parseInt(hex, 16));
        i += 6;
      } else {
        out += value[i];
      }
    } else {
      out += value[i];
    }
  }
  return out;
}

interface DxfPoint {
  layer: string;
  x?: string;
  y?: string;
  z?: string;
  xdata: Map<string, string>;
}

/** Parse ASCII DXF text into structured rows (pure). */
export function parseDxfPoints(
  fileName: string,
  text: string,
): { ok: true; value: StructuredImportParse } | { ok: false; errors: string[] } {
  if (text.startsWith("AutoCAD Binary DXF")) {
    return {
      ok: false,
      errors: [
        `file "${fileName}" is a binary DXF — only ASCII DXF can be imported`,
      ],
    };
  }
  const lines = text.split(/\r\n|\n|\r/);
  const pairs: Array<[number, string]> = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number((lines[i] ?? "").trim());
    if (!Number.isInteger(code)) continue;
    pairs.push([code, lines[i + 1] ?? ""]);
  }
  let declaredCrs: string | null = null;
  const points: DxfPoint[] = [];
  let ignoredEntities = 0;
  let section = "";
  let current: DxfPoint | null = null;
  let inSurvemXdata = false;
  const flush = (): void => {
    if (current !== null) points.push(current);
    current = null;
    inSurvemXdata = false;
  };
  for (let i = 0; i < pairs.length; i += 1) {
    const [code, value] = pairs[i] as [number, string];
    const trimmed = value.trim();
    if (code === 999) {
      const match = /^crs:\s*(EPSG:\d+)\s*$/.exec(trimmed);
      if (match !== null) declaredCrs = match[1] ?? null;
      continue;
    }
    if (code === 0 && trimmed === "SECTION") {
      const next = pairs[i + 1];
      section = next !== undefined && next[0] === 2 ? next[1].trim() : "";
      continue;
    }
    if (code === 0 && trimmed === "ENDSEC") {
      flush();
      section = "";
      continue;
    }
    if (section !== "ENTITIES") continue;
    if (code === 0) {
      flush();
      if (trimmed === "POINT") {
        current = { layer: "0", xdata: new Map() };
      } else if (trimmed !== "EOF") {
        ignoredEntities += 1;
      }
      continue;
    }
    if (current === null) continue;
    if (code === 8) current.layer = dxfUnescape(trimmed);
    else if (code === 10) current.x = trimmed;
    else if (code === 20) current.y = trimmed;
    else if (code === 30) current.z = trimmed;
    else if (code === 1001) inSurvemXdata = trimmed === "SURVEM";
    else if (code === 1000 && inSurvemXdata) {
      const eq = value.indexOf("=");
      if (eq > 0) {
        current.xdata.set(
          value.slice(0, eq),
          dxfUnescape(value.slice(eq + 1)),
        );
      }
    }
  }
  flush();
  if (points.length === 0) {
    return {
      ok: false,
      errors: [
        `file "${fileName}" has no POINT entities in its ENTITIES section — DXF import reads points only`,
      ],
    };
  }
  const preRejected = new Map<number, string>();
  let zeroElevation = 0;
  let codeless = 0;
  const rows = points.map((point, index) => {
    const rowNumber = index + 1;
    if (point.x === undefined || point.y === undefined) {
      preRejected.set(
        rowNumber,
        `row ${rowNumber}: DXF POINT has no complete X/Y coordinate`,
      );
    }
    const code = point.xdata.get("code") ?? "";
    if (code === "") codeless += 1;
    const missing = point.xdata.get("elevationMissing") === "true";
    const elevation = missing ? "" : (point.z ?? "");
    if (!missing && Number(point.z ?? "0") === 0) zeroElevation += 1;
    const survemLayer =
      point.layer === "SURVEM_POINTS" ||
      point.layer === "SURVEM_POINTS_ARCHIVED";
    return [
      code,
      point.x ?? "",
      point.y ?? "",
      elevation,
      survemLayer ? "" : point.layer,
      point.xdata.get("heightKind") ?? "",
      point.layer,
      point.xdata.get("status") ?? "",
      point.xdata.get("origin") ?? "",
    ];
  });
  const warnings: string[] = [];
  if (ignoredEntities > 0) {
    warnings.push(
      `DXF import reads POINT entities only: ${ignoredEntities} other entit${ignoredEntities === 1 ? "y was" : "ies were"} ignored`,
    );
  }
  if (codeless > 0) {
    warnings.push(
      `${codeless} DXF point(s) carry no SURVEM code — the layer is the description (rebind code to the layer column to use layers as codes), or choose generated codes`,
    );
  }
  if (zeroElevation > 0) {
    warnings.push(
      `${zeroElevation} DXF point(s) have Z=0, taken as an elevation of 0 as recorded`,
    );
  }
  return {
    ok: true,
    value: {
      format: "dxf",
      headers: [...DXF_IMPORT_HEADERS],
      rows,
      warnings,
      declaredCrs,
      preRejected,
    },
  };
}
