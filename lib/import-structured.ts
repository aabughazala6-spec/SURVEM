/**
 * Structured import parsers — batch5 LandXML / GeoJSON (+ DXF
 * dispatch to lib/import-dxf.ts).
 *
 * Each parser turns the file's points into synthetic tabular
 * rows under declared headers (see StructuredImportParse), so
 * mapping, dry-run, duplicates, session/hash and commit are
 * the existing PS-03 rails — no second pipeline. Pure: bytes
 * in, rows/warnings out; the only computation beyond parsing
 * is the declared GeoJSON longitude/latitude conversion.
 *
 * Declared CRS rules (no guessing, ever):
 * - LandXML: CgPoints only, coordinate text is LandXML order
 *   "northing easting [elevation]", projected metres, identity
 *   CRS (file CRS must equal the dataset CRS, D-18). A
 *   CoordinateSystem epsgCode in the file must agree with the
 *   user declaration. Imperial/non-metre units refuse the
 *   file — no silent unit conversion. DOCTYPE refuses (no
 *   entity expansion surface).
 * - GeoJSON: RFC 7946 Point features, coordinates
 *   [longitude, latitude, altitude?] in EPSG:4326. Into a
 *   WGS84 dataset: identity. Into a UTM 35N/36N dataset: an
 *   explicit declared conversion through the CRS engine
 *   (reference-validated), warned in the preview, failures
 *   rejected per row. Into Egypt 1907: REFUSED — D-99's
 *   unvalidated parameters must not write engineering
 *   coordinates into a dataset either. A legacy `crs` member
 *   naming a projected catalog CRS means the coordinates are
 *   that CRS (declared legacy handling) and then identity
 *   rules apply; any other CRS name refuses the file.
 * - DXF: see lib/import-dxf.ts.
 */
import { CRS_PARAMETER_SET_VERSION } from "./crs-definitions";
import { convertCoordinate } from "./crs-engine";
import { CrsError, isCrsId, type CrsId } from "./crs-types";
import { parseDxfPoints } from "./import-dxf";
import {
  MAX_IMPORT_ROWS,
  decodeImportText,
  parseImportNumber,
  type ImportFileInput,
} from "./import-parse";
import type {
  ImportFormat,
  StructuredImportParse,
} from "./import-types";
import type { ValidationResult } from "./validation";

export const STRUCTURED_IMPORT_FORMATS = ["landxml", "geojson", "dxf"] as const;

export function isStructuredImportFormat(
  format: ImportFormat,
): format is (typeof STRUCTURED_IMPORT_FORMATS)[number] {
  return (STRUCTURED_IMPORT_FORMATS as readonly string[]).includes(format);
}

/** Declared headers the LandXML/GeoJSON rows arrive under. */
export const STRUCTURED_IMPORT_HEADERS = [
  "code",
  "easting",
  "northing",
  "elevation",
  "description",
  "heightKind",
  "sigmaE",
  "sigmaN",
  "sigmaH",
  "fix",
  "status",
  "origin",
];

export interface StructuredImportOptions {
  /** Dataset CRS id, when known (preview); absent at file pick. */
  datasetCrsId?: string;
  /** User-declared file CRS ("" / absent = not yet declared). */
  fileCrs?: string;
}

function fail(message: string): { ok: false; errors: string[] } {
  return { ok: false, errors: [message] };
}

function cell(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return "";
}

// ---------------------------------------------------------------------------
// LandXML
// ---------------------------------------------------------------------------

function xmlDecode(value: string): string {
  return value
    .replace(/&#x([0-9A-Fa-f]+);/g, (_m, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_m, dec: string) =>
      String.fromCodePoint(parseInt(dec, 10)),
    )
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function xmlAttrs(tag: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const re = /([A-Za-z_][\w.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(tag)) !== null) {
    attrs.set(match[1] as string, xmlDecode(match[2] ?? match[3] ?? ""));
  }
  return attrs;
}

function parseLandXml(
  fileName: string,
  text: string,
): ValidationResult<StructuredImportParse> {
  if (/<!DOCTYPE/i.test(text)) {
    return fail(
      `file "${fileName}" carries a DOCTYPE — LandXML import refuses entity declarations`,
    );
  }
  if (!/<LandXML[\s>]/.test(text)) {
    return fail(
      `file "${fileName}" is not a LandXML document (no LandXML root element)`,
    );
  }
  const imperial = /<Imperial\b([^>]*)>/.exec(text);
  const metric = /<Metric\b([^>]*)>/.exec(text);
  if (imperial !== null) {
    return fail(
      `file "${fileName}" declares Imperial units — LandXML import reads metres only, no silent unit conversion`,
    );
  }
  if (metric !== null) {
    const linear = xmlAttrs(metric[1] ?? "").get("linearUnit");
    if (
      linear !== undefined &&
      linear !== "meter" &&
      linear !== "metre"
    ) {
      return fail(
        `file "${fileName}" declares linearUnit "${linear}" — LandXML import reads metres only, no silent unit conversion`,
      );
    }
  }
  let declaredCrs: string | null = null;
  const coordSystem = /<CoordinateSystem\b([^>]*?)\/?>/.exec(text);
  if (coordSystem !== null) {
    const epsg = xmlAttrs(coordSystem[1] ?? "").get("epsgCode");
    if (epsg !== undefined && epsg !== "") {
      declaredCrs = `EPSG:${epsg.replace(/^EPSG:/i, "")}`;
    }
  }
  const rows: string[][] = [];
  const preRejected = new Map<number, string>();
  const pointRe =
    /<CgPoint\b([^>]*?)(?:\/>|>([\s\S]*?)<\/CgPoint>)/g;
  let match: RegExpExecArray | null;
  while ((match = pointRe.exec(text)) !== null) {
    const attrs = xmlAttrs(match[1] ?? "");
    const inner = match[2] ?? "";
    const rowNumber = rows.length + 1;
    const code = attrs.get("name") ?? attrs.get("code") ?? "";
    const coordChild = /<Coordinates>([\s\S]*?)<\/Coordinates>/.exec(inner);
    const coordText = (coordChild?.[1] ?? inner.replace(/<[^>]*>/g, " "))
      .trim()
      .split(/\s+/)
      .filter((part) => part.length > 0);
    // LandXML order: northing easting [elevation].
    const [northing, easting, elevation] = coordText;
    if (
      coordText.length < 2 ||
      coordText.length > 3 ||
      parseImportNumber(northing ?? "") === null ||
      parseImportNumber(easting ?? "") === null ||
      (elevation !== undefined && parseImportNumber(elevation) === null)
    ) {
      preRejected.set(
        rowNumber,
        `row ${rowNumber}: CgPoint coordinates "${coordText.join(" ")}" are not "northing easting [elevation]" numbers`,
      );
    }
    const props = new Map<string, string>();
    const propRe = /<Property\b([^>]*?)\/?>/g;
    let prop: RegExpExecArray | null;
    while ((prop = propRe.exec(inner)) !== null) {
      const propAttrs = xmlAttrs(prop[1] ?? "");
      const label = propAttrs.get("label");
      const value = propAttrs.get("value");
      if (label !== undefined && value !== undefined) {
        props.set(label, value);
      }
    }
    rows.push([
      code,
      easting ?? "",
      northing ?? "",
      elevation ?? "",
      attrs.get("desc") ?? "",
      props.get("heightKind") ?? "",
      props.get("sigmaE") ?? "",
      props.get("sigmaN") ?? "",
      props.get("sigmaH") ?? "",
      props.get("fix") ?? "",
      props.get("status") ?? "",
      props.get("origin") ?? "",
    ]);
  }
  if (rows.length === 0) {
    return fail(
      `file "${fileName}" has no CgPoint elements — LandXML import reads CgPoints only`,
    );
  }
  const warnings: string[] = [];
  const ignored = ["Surfaces", "Alignments", "Parcels", "PipeNetworks"]
    .filter((name) => new RegExp(`<${name}[\\s>]`).test(text));
  if (ignored.length > 0) {
    warnings.push(
      `LandXML import reads CgPoints only: ${ignored.join(", ")} ignored`,
    );
  }
  return {
    ok: true,
    value: {
      format: "landxml",
      headers: [...STRUCTURED_IMPORT_HEADERS],
      rows,
      warnings,
      declaredCrs,
      preRejected,
    },
  };
}

// ---------------------------------------------------------------------------
// GeoJSON
// ---------------------------------------------------------------------------

function legacyCrsName(root: Record<string, unknown>): string | null {
  const crs = root["crs"];
  if (crs === null || typeof crs !== "object") return null;
  const props = (crs as Record<string, unknown>)["properties"];
  if (props === null || typeof props !== "object") return null;
  const name = (props as Record<string, unknown>)["name"];
  return typeof name === "string" ? name : null;
}

function parseGeoJson(
  fileName: string,
  text: string,
  options: StructuredImportOptions,
): ValidationResult<StructuredImportParse> {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return fail(`file "${fileName}" is not valid JSON — GeoJSON import reads RFC 7946 JSON`);
  }
  if (root === null || typeof root !== "object") {
    return fail(`file "${fileName}" is not a GeoJSON FeatureCollection`);
  }
  const record = root as Record<string, unknown>;
  const features: unknown[] =
    record["type"] === "FeatureCollection" && Array.isArray(record["features"])
      ? (record["features"] as unknown[])
      : record["type"] === "Feature"
        ? [record]
        : [];
  if (features.length === 0) {
    return fail(
      `file "${fileName}" has no GeoJSON features — import reads Point features only`,
    );
  }
  // Effective file CRS: legacy crs member when present, else
  // RFC 7946 longitude/latitude (EPSG:4326) by definition.
  const legacy = legacyCrsName(record);
  let effectiveCrs = "EPSG:4326";
  if (legacy !== null) {
    const epsg = /EPSG(?:::|:)(\d+)$/i.exec(legacy.trim());
    if (epsg === null) {
      return fail(
        `file "${fileName}" declares CRS "${legacy}", which is not a catalog CRS — no CRS is guessed`,
      );
    }
    effectiveCrs = `EPSG:${epsg[1]}`;
    if (!isCrsId(effectiveCrs)) {
      return fail(
        `file "${fileName}" declares CRS ${effectiveCrs}, which is not in the catalog (EPSG:4326, EPSG:32635, EPSG:32636, EPSG:22992)`,
      );
    }
  }
  const declaredCrs = legacy !== null ? effectiveCrs : "EPSG:4326";
  if (
    options.fileCrs !== undefined &&
    options.fileCrs !== "" &&
    options.fileCrs !== effectiveCrs
  ) {
    return fail(
      `declared file CRS ${options.fileCrs} does not match the GeoJSON coordinates, which are ${effectiveCrs} — declare ${effectiveCrs} for this file`,
    );
  }
  const datasetCrs = options.datasetCrsId;
  let convertTo: CrsId | null = null;
  if (datasetCrs !== undefined && datasetCrs !== effectiveCrs) {
    if (effectiveCrs === "EPSG:4326" && datasetCrs === "EPSG:22992") {
      return fail(
        "GeoJSON longitude/latitude cannot be converted into an Egypt 1907 dataset — Egypt 1907 parameters are not ground-truth validated (D-99); import into a WGS84 or UTM dataset instead",
      );
    }
    if (
      effectiveCrs === "EPSG:4326" &&
      (datasetCrs === "EPSG:32635" || datasetCrs === "EPSG:32636")
    ) {
      convertTo = datasetCrs;
    } else {
      return fail(
        `GeoJSON coordinates are ${effectiveCrs} and the dataset is ${datasetCrs} — import conversion is declared only from longitude/latitude (EPSG:4326) into UTM; no other conversion is performed`,
      );
    }
  }
  const rows: string[][] = [];
  const preRejected = new Map<number, string>();
  features.forEach((feature, index) => {
    const rowNumber = index + 1;
    const f =
      feature !== null && typeof feature === "object"
        ? (feature as Record<string, unknown>)
        : {};
    const geometry =
      f["geometry"] !== null && typeof f["geometry"] === "object"
        ? (f["geometry"] as Record<string, unknown>)
        : {};
    const props =
      f["properties"] !== null && typeof f["properties"] === "object"
        ? (f["properties"] as Record<string, unknown>)
        : {};
    const code =
      cell(props["code"]) || cell(props["name"]) || cell(f["id"]);
    const coords = geometry["coordinates"];
    let easting = "";
    let northing = "";
    let elevation = "";
    if (
      geometry["type"] !== "Point" ||
      !Array.isArray(coords) ||
      coords.length < 2 ||
      typeof coords[0] !== "number" ||
      typeof coords[1] !== "number" ||
      !Number.isFinite(coords[0]) ||
      !Number.isFinite(coords[1])
    ) {
      preRejected.set(
        rowNumber,
        `row ${rowNumber}: GeoJSON feature is not a Point with finite coordinates — import reads Point features only`,
      );
    } else {
      const [first, second, third] = coords as number[];
      elevation =
        typeof third === "number" && Number.isFinite(third)
          ? String(third)
          : "";
      if (convertTo !== null) {
        try {
          const converted = convertCoordinate(
            { kind: "geographic", longitude: first, latitude: second },
            "EPSG:4326",
            convertTo,
          ).coordinate;
          if (converted.kind === "projected") {
            easting = String(converted.easting);
            northing = String(converted.northing);
          }
        } catch (caught) {
          if (caught instanceof CrsError) {
            preRejected.set(rowNumber, `row ${rowNumber}: ${caught.message}`);
          } else {
            throw caught;
          }
        }
      } else {
        easting = String(first);
        northing = String(second);
      }
    }
    rows.push([
      code,
      easting,
      northing,
      elevation,
      cell(props["description"]) || cell(props["desc"]),
      cell(props["heightKind"]),
      cell(props["sigmaE"]),
      cell(props["sigmaN"]),
      cell(props["sigmaH"]),
      cell(props["fix"]),
      cell(props["status"]),
      cell(props["origin"]),
    ]);
  });
  const warnings: string[] = [];
  if (convertTo !== null) {
    warnings.push(
      `GeoJSON longitude/latitude (EPSG:4326) converted to ${convertTo} with parameter set ${CRS_PARAMETER_SET_VERSION} (reference-validated) — the session records file CRS EPSG:4326`,
    );
  } else if (legacy !== null && effectiveCrs !== "EPSG:4326") {
    warnings.push(
      `GeoJSON legacy crs member declares ${effectiveCrs}: coordinates are taken as ${effectiveCrs}, not longitude/latitude`,
    );
  }
  return {
    ok: true,
    value: {
      format: "geojson",
      headers: [...STRUCTURED_IMPORT_HEADERS],
      rows,
      warnings,
      declaredCrs,
      preRejected,
    },
  };
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

/**
 * Parse a structured import file (LandXML/GeoJSON/DXF) under
 * the same intake guards as tabular (§4.5: 10 MB, UTF-8,
 * 50,000 rows). File-level problems return `{ ok: false }` —
 * the caller records the session `failed`, exactly like an
 * unreadable CSV.
 */
export function parseStructuredImportFile(
  input: ImportFileInput,
  format: (typeof STRUCTURED_IMPORT_FORMATS)[number],
  options: StructuredImportOptions = {},
): ValidationResult<StructuredImportParse> {
  const decoded = decodeImportText(input);
  if (!decoded.ok) return decoded;
  const text = decoded.value;
  if (text.includes("\u0000")) {
    return fail(
      `file "${input.fileName}" is not valid UTF-8 — only UTF-8 files can be imported (§4.5)`,
    );
  }
  const parsed =
    format === "landxml"
      ? parseLandXml(input.fileName, text)
      : format === "geojson"
        ? parseGeoJson(input.fileName, text, options)
        : parseDxfPoints(input.fileName, text);
  if (!parsed.ok) return parsed;
  // Declared-in-file CRS vs user declaration (LandXML/DXF):
  // a disagreement refuses — the file is never reinterpreted
  // under a CRS it did not declare.
  const { declaredCrs, rows } = parsed.value;
  if (
    format !== "geojson" &&
    declaredCrs !== null &&
    options.fileCrs !== undefined &&
    options.fileCrs !== "" &&
    options.fileCrs !== declaredCrs
  ) {
    return fail(
      `file "${input.fileName}" declares CRS ${declaredCrs} but the declared file CRS is ${options.fileCrs} — declare ${declaredCrs} for this file`,
    );
  }
  if (rows.length > MAX_IMPORT_ROWS) {
    return fail(
      `file "${input.fileName}" has ${rows.length} data rows — over the 50,000-row import limit (D-21)`,
    );
  }
  return parsed;
}
