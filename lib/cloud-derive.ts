/**
 * Derived products from a stored cloud — SURVEM-PS-20
 * (D-276–D-278, D-283/D-284/D-287). Deterministic; ground
 * selection is exactly what params say, DTM empty cells
 * stay null and counted, caps/geographic CRS refuse named.
 */
import {
  CLOUD_GROUND_CLASS,
  CLOUD_GROUND_SELECTIONS,
  geographicCrsRefusal,
  isGeographicCloudCrs,
  CLOUD_MAX_DERIVE_POINTS,
  CLOUD_MAX_DTM_CELLS,
  CLOUD_MAX_SECTION_POINTS,
  cloudRefusal,
  type CloudColorMode,
  type CloudDtmParams,
  type CloudDtmResult,
  type CloudGroundSelection,
  type CloudPointArrays,
  type CloudResult,
  type CloudSectionParams,
  type CloudSectionPoint,
  type CloudSectionResult,
  type CloudStats,
} from "./cloud-types";
import { pickPoints } from "./cloud-decimate";

/** Declared fallback cell for lowest-in-cell when none is recorded. */
export const CLOUD_DEFAULT_GROUND_CELL_M = 2;

// Ground selection (D-277/D-278)

export function selectGround(
  points: CloudPointArrays,
  selection: CloudGroundSelection,
  groundCellSizeM: number | null,
): CloudPointArrays {
  if (selection === "all-points") {
    return pickPoints(
      points,
      Array.from({ length: points.count }, (_, i) => i),
    );
  }
  if (selection === "ground-class") {
    const indices: number[] = [];
    for (let i = 0; i < points.count; i += 1) {
      if (points.classification[i] === CLOUD_GROUND_CLASS) indices.push(i);
    }
    return pickPoints(points, indices);
  }
  // lowest-in-cell: one lowest per cell; declared simple
  // filter, never labelled a professional DTM.
  const cell =
    groundCellSizeM !== null &&
    Number.isFinite(groundCellSizeM) &&
    groundCellSizeM > 0
      ? groundCellSizeM
      : CLOUD_DEFAULT_GROUND_CELL_M;
  const best = new Map<string, number>();
  for (let i = 0; i < points.count; i += 1) {
    const ix = Math.floor((points.easting[i] ?? 0) / cell);
    const iy = Math.floor((points.northing[i] ?? 0) / cell);
    const key = `${ix},${iy}`;
    const current = best.get(key);
    if (
      current === undefined ||
      (points.elevation[i] ?? 0) < (points.elevation[current] ?? 0)
    ) {
      best.set(key, i);
    }
  }
  const indices = [...best.values()].sort((a, b) => a - b);
  return pickPoints(points, indices);
}

function groundOrRefusal(
  points: CloudPointArrays,
  selection: CloudGroundSelection,
  groundCellSizeM: number | null,
  crs?: string,
): CloudResult<CloudPointArrays> {
  // Metres assumed (cell/strip/chainage): degrees refuse.
  if (isGeographicCloudCrs(crs)) {
    return geographicCrsRefusal("point-cloud derivation");
  }
  if (!(CLOUD_GROUND_SELECTIONS as readonly string[]).includes(selection)) {
    return cloudRefusal(
      "cloud-input-invalid",
      "Ground selection is outside the declared list (D-278).",
    );
  }
  for (let i = 0; i < points.count; i += 1) {
    if (!Number.isFinite(points.easting[i]) ||
        !Number.isFinite(points.northing[i]) ||
        !Number.isFinite(points.elevation[i])) {
      return cloudRefusal(
        "cloud-input-invalid",
        `Point ${i} carries a non-finite coordinate.`,
      );
    }
  }
  if (
    selection === "lowest-in-cell" &&
    (groundCellSizeM === null ||
      !Number.isFinite(groundCellSizeM) ||
      groundCellSizeM <= 0)
  ) {
    return cloudRefusal(
      "cloud-input-invalid",
      "Lowest-in-cell ground selection needs a positive ground cell size.",
    );
  }
  const ground = selectGround(points, selection, groundCellSizeM);
  if (ground.count === 0) {
    return cloudRefusal(
      "cloud-no-ground-points",
      selection === "ground-class"
        ? "No points carry the ASPRS ground class (2); choose lowest-in-cell or all-points, declared."
        : "No ground points could be selected from this cloud.",
    );
  }
  return { ok: true, value: ground };
}

// DTM grid (D-284)

export function deriveDtm(
  points: CloudPointArrays,
  params: CloudDtmParams,
  crs?: string,
): CloudResult<CloudDtmResult> {
  if (isGeographicCloudCrs(crs)) return geographicCrsRefusal("DTM grid");
  if (!["min", "mean", "median"].includes(params.cellRule)) {
    return cloudRefusal("cloud-input-invalid",
      "DTM cell rule must be min, mean or median (D-284).");
  }
  if (!Number.isFinite(params.cellSizeM) || params.cellSizeM <= 0) {
    return cloudRefusal(
      "cloud-input-invalid",
      "DTM cell size must be a positive number of metres.",
    );
  }
  const groundResult = groundOrRefusal(
    points, params.groundSelection, params.groundCellSizeM, crs,
  );
  if (!groundResult.ok) return groundResult;
  const ground = groundResult.value;
  const cell = params.cellSizeM;
  let minE = Infinity, maxE = -Infinity;
  let minN = Infinity, maxN = -Infinity;
  for (let i = 0; i < ground.count; i += 1) {
    const e = ground.easting[i] ?? 0;
    const n = ground.northing[i] ?? 0;
    if (e < minE) minE = e;
    if (e > maxE) maxE = e;
    if (n < minN) minN = n;
    if (n > maxN) maxN = n;
  }
  const originEasting = Math.floor(minE / cell) * cell;
  const originNorthing = Math.floor(minN / cell) * cell;
  const columns = Math.floor((maxE - originEasting) / cell) + 1;
  const rows = Math.floor((maxN - originNorthing) / cell) + 1;
  if (
    columns > CLOUD_MAX_DTM_CELLS ||
    rows > CLOUD_MAX_DTM_CELLS ||
    columns * rows > CLOUD_MAX_DTM_CELLS
  ) {
    return cloudRefusal(
      "cloud-cap-exceeded",
      `DTM grid would be ${columns} x ${rows} cells, over the ${CLOUD_MAX_DTM_CELLS}-cell cap; use a larger cell size.`,
    );
  }
  const cellCount = columns * rows;
  const counts = new Uint32Array(cellCount);
  const sums = new Float64Array(cellCount);
  const mins = new Float64Array(cellCount).fill(Infinity);
  const medianValues: Map<number, number[]> | null =
    params.cellRule === "median" ? new Map() : null;
  for (let i = 0; i < ground.count; i += 1) {
    const col = Math.floor(((ground.easting[i] ?? 0) - originEasting) / cell);
    const row = Math.floor(((ground.northing[i] ?? 0) - originNorthing) / cell);
    const idx = row * columns + col;
    const z = ground.elevation[i] ?? 0;
    counts[idx] = (counts[idx] ?? 0) + 1;
    sums[idx] = (sums[idx] ?? 0) + z;
    if (z < (mins[idx] ?? Infinity)) mins[idx] = z;
    if (medianValues !== null) {
      const list = medianValues.get(idx);
      if (list === undefined) medianValues.set(idx, [z]);
      else list.push(z);
    }
  }
  const cells: (number | null)[] = new Array<number | null>(cellCount);
  let emptyCellCount = 0;
  for (let idx = 0; idx < cellCount; idx += 1) {
    const n = counts[idx] ?? 0;
    if (n === 0) {
      cells[idx] = null;
      emptyCellCount += 1;
    } else if (params.cellRule === "min") {
      cells[idx] = mins[idx] ?? null;
    } else if (params.cellRule === "mean") {
      cells[idx] = (sums[idx] ?? 0) / n;
    } else {
      const list = (medianValues?.get(idx) ?? []).sort((a, b) => a - b);
      const mid = Math.floor(list.length / 2);
      cells[idx] = list.length % 2 === 1
        ? (list[mid] ?? null)
        : ((list[mid - 1] ?? 0) + (list[mid] ?? 0)) / 2;
    }
  }
  return {
    ok: true,
    value: {
      originEasting, originNorthing, cellSizeM: cell,
      columns, rows, cells, emptyCellCount,
      inputPointCount: points.count,
      groundPointCount: ground.count,
    },
  };
}

export interface SurfacePoint {
  easting: number;
  northing: number;
  elevation: number;
}

/**
 * DTM cell centres for PS-16/PS-17 (50k caps, D-272):
 * empty cells skipped, over-cap stride-decimated. A
 * geographic DTM cannot exist (derive/save refuse it).
 */
export function dtmToSurfacePoints(
  dtm: CloudDtmResult,
  max: number = CLOUD_MAX_DERIVE_POINTS,
): SurfacePoint[] {
  const limit = Number.isFinite(max) ? Math.max(1, Math.floor(max)) : 1;
  const filled: SurfacePoint[] = [];
  for (let row = 0; row < dtm.rows; row += 1) {
    for (let col = 0; col < dtm.columns; col += 1) {
      const z = dtm.cells[row * dtm.columns + col];
      if (z === null || z === undefined) continue;
      filled.push({
        easting: dtm.originEasting + (col + 0.5) * dtm.cellSizeM,
        northing: dtm.originNorthing + (row + 0.5) * dtm.cellSizeM,
        elevation: z,
      });
    }
  }
  if (filled.length <= limit) return filled;
  const stride = Math.ceil(filled.length / limit);
  const out: SurfacePoint[] = [];
  for (let i = 0; i < filled.length; i += stride) {
    const p = filled[i];
    if (p !== undefined) out.push(p);
  }
  return out;
}

// Cross-section (D-283)

export function deriveSection(
  points: CloudPointArrays,
  params: CloudSectionParams,
  crs?: string,
): CloudResult<CloudSectionResult> {
  if (isGeographicCloudCrs(crs)) {
    return geographicCrsRefusal("cross-section");
  }
  if (!Number.isFinite(params.stripWidthM) || params.stripWidthM <= 0) {
    return cloudRefusal(
      "cloud-input-invalid",
      "Section strip width must be a positive number of metres.",
    );
  }
  if (params.line.length < 2) {
    return cloudRefusal(
      "cloud-input-invalid",
      "A section line needs at least two vertices.",
    );
  }
  interface Segment {
    ax: number; ay: number; dx: number; dy: number;
    length: number; startChainage: number;
  }
  const segments: Segment[] = [];
  let lengthM = 0;
  for (let v = 0; v + 1 < params.line.length; v += 1) {
    const a = params.line[v];
    const b = params.line[v + 1];
    if (a === undefined || b === undefined) continue;
    if (![...a, ...b].every((c) => Number.isFinite(c))) {
      return cloudRefusal(
        "cloud-input-invalid",
        "Section line vertices must be finite coordinates.",
      );
    }
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const length = Math.hypot(dx, dy);
    if (length === 0) continue;
    segments.push({ ax: a[0], ay: a[1], dx, dy, length, startChainage: lengthM });
    lengthM += length;
  }
  if (segments.length === 0) {
    return cloudRefusal(
      "cloud-input-invalid",
      "Section line has zero length.",
    );
  }
  const groundResult = groundOrRefusal(
    points, params.groundSelection, params.groundCellSizeM, crs,
  );
  if (!groundResult.ok) return groundResult;
  const ground = groundResult.value;
  const halfWidth = params.stripWidthM / 2;
  const section: CloudSectionPoint[] = [];
  for (let i = 0; i < ground.count; i += 1) {
    const px = ground.easting[i] ?? 0;
    const py = ground.northing[i] ?? 0;
    let bestDist = Infinity;
    let bestChainage = 0;
    let bestOffset = 0;
    for (const seg of segments) {
      const relX = px - seg.ax;
      const relY = py - seg.ay;
      const tRaw = (relX * seg.dx + relY * seg.dy) / (seg.length * seg.length);
      const t = Math.min(1, Math.max(0, tRaw));
      const projX = seg.ax + t * seg.dx;
      const projY = seg.ay + t * seg.dy;
      const dist = Math.hypot(px - projX, py - projY);
      if (dist < bestDist) {
        bestDist = dist;
        bestChainage = seg.startChainage + t * seg.length;
        // Signed offset: positive left of the line direction.
        bestOffset = (seg.dx * relY - seg.dy * relX) / seg.length;
      }
    }
    if (bestDist <= halfWidth) {
      section.push({
        chainageM: bestChainage,
        offsetM: bestOffset,
        elevation: ground.elevation[i] ?? 0,
        classification: ground.classification[i] ?? 0,
      });
      if (section.length > CLOUD_MAX_SECTION_POINTS) {
        return cloudRefusal(
          "cloud-cap-exceeded",
          `Section would hold more than ${CLOUD_MAX_SECTION_POINTS} points; use a narrower strip or a decimated cloud.`,
        );
      }
    }
  }
  section.sort(
    (a, b) =>
      a.chainageM - b.chainageM ||
      a.offsetM - b.offsetM ||
      a.elevation - b.elevation,
  );
  return {
    ok: true,
    value: { points: section, inputPointCount: points.count, lengthM },
  };
}

// Colour (D-276)

type Rgb = [number, number, number];

const HEIGHT_STOPS: Rgb[] = [
  [49, 54, 149], [69, 160, 200], [80, 190, 110], [240, 220, 90], [215, 60, 45],
];

// ASPRS palette: 0 never classified, 1 unclassified, 2 ground,
// 3/4/5 vegetation, 6 building, 7 low/noise, 9 water, 10 rail,
// 11 road, 17 bridge deck, 18 high noise.
const CLASS_COLORS: Record<number, Rgb> = {
  0: [150, 150, 150], 1: [190, 190, 190], 2: [170, 125, 75],
  3: [150, 215, 130], 4: [80, 180, 85], 5: [25, 120, 50],
  6: [220, 70, 55], 7: [230, 60, 200], 9: [45, 110, 220],
  10: [120, 90, 160], 11: [90, 90, 95], 17: [240, 150, 60],
  18: [255, 0, 128],
};

function ramp(t: number): Rgb {
  const clamped = Math.min(1, Math.max(0, t));
  const scaled = clamped * (HEIGHT_STOPS.length - 1);
  const idx = Math.min(HEIGHT_STOPS.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const a = HEIGHT_STOPS[idx] ?? [0, 0, 0];
  const b = HEIGHT_STOPS[idx + 1] ?? a;
  return [
    Math.round(a[0] + (b[0] - a[0]) * frac),
    Math.round(a[1] + (b[1] - a[1]) * frac),
    Math.round(a[2] + (b[2] - a[2]) * frac),
  ];
}

function rgbString([r, g, b]: Rgb): string {
  return `rgb(${r},${g},${b})`;
}

/**
 * Colour for one point: height over the stats range (flat
 * = mid-ramp); intensity grey (0-1 or 0-65535, NaN = mid);
 * classification ASPRS palette + deterministic fallback.
 */
export function cloudColor(
  points: CloudPointArrays,
  index: number,
  mode: CloudColorMode,
  stats?: Pick<CloudStats, "minElevation" | "maxElevation">,
): string {
  if (index < 0 || index >= points.count) return "rgb(0,0,0)";
  if (mode === "classification") {
    const cls = points.classification[index] ?? 0;
    const known = CLASS_COLORS[cls];
    if (known !== undefined) return rgbString(known);
    const hue = (cls * 137.508) % 360;
    return `hsl(${Math.round(hue)},65%,55%)`;
  }
  if (mode === "intensity") {
    const value = points.intensity[index] ?? NaN;
    if (!Number.isFinite(value)) return "rgb(128,128,128)";
    const t = value <= 1 ? value : value / 65535;
    const grey = Math.round(255 * Math.min(1, Math.max(0, t)));
    return `rgb(${grey},${grey},${grey})`;
  }
  const z = points.elevation[index] ?? 0;
  const min = stats?.minElevation ?? z;
  const max = stats?.maxElevation ?? z;
  const t = max > min ? (z - min) / (max - min) : 0.5;
  return rgbString(ramp(t));
}

// Exports (D-287)

export interface CloudXyzExportOptions {
  /** Extra header comment lines (prefixed with # if needed). */
  headerComment?: string;
  includeIntensity?: boolean;
  includeClassification?: boolean;
}

/** Decimated XYZ export, declared header, present columns. */
export function exportCloudXyz(
  points: CloudPointArrays,
  options?: string | CloudXyzExportOptions,
): string {
  const opts: CloudXyzExportOptions =
    typeof options === "string" ? { headerComment: options } : options ?? {};
  let hasIntensity = false;
  let hasClass = false;
  for (let i = 0; i < points.count; i += 1) {
    if (Number.isFinite(points.intensity[i])) hasIntensity = true;
    if ((points.classification[i] ?? 0) !== 0) hasClass = true;
  }
  const withIntensity = opts.includeIntensity ?? hasIntensity;
  const withClass = opts.includeClassification ?? hasClass;
  const columns = ["x", "y", "z"];
  if (withIntensity) columns.push("intensity");
  if (withClass) columns.push("classification");
  const lines: string[] = [
    `# SURVEM point cloud export: ${points.count} points`,
    `# columns: ${columns.join(" ")}`,
  ];
  if (opts.headerComment !== undefined && opts.headerComment !== "") {
    for (const line of opts.headerComment.split(/\r?\n/)) {
      lines.push(line.startsWith("#") ? line : `# ${line}`);
    }
  }
  for (let i = 0; i < points.count; i += 1) {
    const parts = [
      (points.easting[i] ?? 0).toFixed(3),
      (points.northing[i] ?? 0).toFixed(3),
      (points.elevation[i] ?? 0).toFixed(3),
    ];
    if (withIntensity) {
      const v = points.intensity[i] ?? NaN;
      parts.push(Number.isFinite(v) ? String(Math.round(v)) : "0");
    }
    if (withClass) parts.push(String(points.classification[i] ?? 0));
    lines.push(parts.join(" "));
  }
  return `${lines.join("\n")}\n`;
}

export function exportSectionCsv(result: CloudSectionResult): string {
  const lines = ["chainage_m,offset_m,elevation,classification"];
  for (const p of result.points) {
    lines.push(
      `${p.chainageM.toFixed(3)},${p.offsetM.toFixed(3)},` +
        `${p.elevation.toFixed(3)},${p.classification}`,
    );
  }
  return `${lines.join("\n")}\n`;
}
