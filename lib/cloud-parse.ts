/**
 * Point-cloud parser — SURVEM-PS-20 (D-271/D-275, approved
 * 2026-12-15). Hand-written, zero dependencies. Formats v1:
 * LAS 1.2-1.4 (point formats 0-10), XYZ and CSV text. LAZ is
 * NOT supported (D-275 option a): a `.laz` extension, a
 * LASzip VLR, or compression bits refuse by name
 * (`cloud-laz-unsupported`) asking for a LAS/XYZ export.
 *
 * Text heuristic (declared, deterministic): delimiter is any
 * run of whitespace, commas or semicolons; `#` lines are
 * comments, blank lines skipped. The first data line is a
 * header when any token is non-numeric, and it MUST resolve
 * x/y/z from known names (x/easting, y/northing,
 * z/elevation/height, optional intensity,
 * classification/class) — an unrecognised/partial header is
 * a named failure, never silently skipped over positional
 * columns. No header: positional x y z [intensity]
 * [classification], further columns ignored. A non-numeric/
 * non-finite token, fewer columns than declared, or a
 * classification outside integer 0-255 is a named failure
 * with the 1-based line number — never a silent skip (FR-01).
 *
 * Caps (D-272) refuse by name, never truncate: file bytes
 * over CLOUD_MAX_FILE_BYTES (checked from `file.size` before
 * reading bytes, see checkCloudFileSize), raw points over
 * CLOUD_MAX_RAW_POINTS (LAS: header count, before
 * allocating; text: as rows are counted).
 *
 * LAS integrity: scale in (0, 10]; coordinates plausible
 * (|easting|, |northing| <= 1e7, elevation -500..9000, the
 * section 5.3 pattern; text rows too). Declared count must
 * match the file: extra full records past it refuse unless
 * a valid EVLR chain (1.4) or waveform pointer (1.3)
 * explains the trailing bytes; a positive 1.4 legacy count
 * or non-zero points-by-return sum disagreeing with the
 * count refuses. Sub-record trailing padding is tolerated.
 */
import {
  CLOUD_MAX_FILE_BYTES, CLOUD_MAX_RAW_POINTS, cloudRefusal,
  type CloudFormat, type CloudPointArrays, type CloudRefusal,
  type CloudResult, type CloudStats,
} from "./cloud-types";

export interface ParsedCloud {
  format: CloudFormat;
  /** LAS version "1.2".."1.4"; null for xyz/csv. */
  formatVersion: string | null;
  points: CloudPointArrays;
  stats: Omit<CloudStats, "storedCount">;
}
export type CloudDryRun = Omit<ParsedCloud, "points">;

const LAZ_MESSAGE =
  "LAZ (compressed LAS) is not supported in this version. " +
  "Export the cloud as uncompressed LAS or XYZ from your " +
  "processing software and import that file instead.";

function fail<T>(message: string): CloudResult<T> {
  return cloudRefusal("cloud-parse-failed", message);
}

/**
 * Size-cap check on `file.size` alone (M2): the import form
 * runs this BEFORE `file.arrayBuffer()` so an oversize file
 * is refused by name without being read into memory.
 * Returns the refusal, or null when within the cap.
 */
export function checkCloudFileSize(sizeBytes: number): CloudRefusal | null {
  if (sizeBytes > CLOUD_MAX_FILE_BYTES) {
    return {
      code: "cloud-file-too-large",
      message: `File is ${sizeBytes} bytes, over the ${CLOUD_MAX_FILE_BYTES}-byte cap.`,
    };
  }
  return null;
}

/** Coordinate plausibility bounds (metres, §5.3 pattern). */
const MAX_ABS_EN = 10_000_000;
const MIN_ELEVATION = -500;
const MAX_ELEVATION = 9000;

function plausible(e: number, n: number, z: number): boolean {
  return Number.isFinite(e) && Number.isFinite(n) && Number.isFinite(z) &&
    Math.abs(e) <= MAX_ABS_EN && Math.abs(n) <= MAX_ABS_EN &&
    z >= MIN_ELEVATION && z <= MAX_ELEVATION;
}
function implausible(where: string, e: number, n: number, z: number): string {
  return `${where} coordinate (${e}, ${n}, ${z}) is outside the plausible ` +
    `range (|easting|, |northing| <= ${MAX_ABS_EN}, elevation ` +
    `${MIN_ELEVATION}..${MAX_ELEVATION}).`;
}

/** SHA-256 of the original file bytes, lowercase hex (D-273a). */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function computeStats(
  points: CloudPointArrays,
): Omit<CloudStats, "storedCount"> {
  const classCounts: Record<string, number> = {};
  let minE = Infinity, maxE = -Infinity;
  let minN = Infinity, maxN = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  let hasIntensity = false;
  let anyClass = false;
  for (let i = 0; i < points.count; i += 1) {
    const e = points.easting[i] ?? 0;
    const n = points.northing[i] ?? 0;
    const z = points.elevation[i] ?? 0;
    if (e < minE) minE = e; if (e > maxE) maxE = e;
    if (n < minN) minN = n; if (n > maxN) maxN = n;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    const cls = points.classification[i] ?? 0;
    classCounts[String(cls)] = (classCounts[String(cls)] ?? 0) + 1;
    if (cls > 1) anyClass = true; // ASPRS 0/1 = unclassified (M6)
    if (Number.isFinite(points.intensity[i])) hasIntensity = true;
  }
  return {
    rawCount: points.count, minEasting: minE, maxEasting: maxE,
    minNorthing: minN, maxNorthing: maxN, minElevation: minZ,
    maxElevation: maxZ, classCounts, unclassified: !anyClass, hasIntensity,
  };
}

function finish(
  format: CloudFormat,
  formatVersion: string | null,
  points: CloudPointArrays,
): CloudResult<ParsedCloud> {
  if (points.count === 0) {
    return cloudRefusal("cloud-empty", "The file contains no points.");
  }
  return { ok: true, value: { format, formatVersion, points, stats: computeStats(points) } };
}

// ---------------------------------------------------------------------------
// Text (XYZ / CSV)
// ---------------------------------------------------------------------------

const HEADER_NAMES: Record<string, number> = {
  x: 0, easting: 0, east: 0, y: 1, northing: 1, north: 1,
  z: 2, elevation: 2, height: 2, elev: 2, intensity: 3,
  classification: 4, class: 4,
};

function parseText(
  bytes: Uint8Array,
  format: CloudFormat,
): CloudResult<ParsedCloud> {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return fail("The file is not valid UTF-8 text.");
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const lines = text.split(/\r\n|\r|\n/);
  // Column index in the row for [x, y, z, intensity, class];
  // -1 = absent. Positional until a named header says else.
  let columns = [0, 1, 2, 3, 4];
  let headerSeen = false;
  const xs: number[] = [], ys: number[] = [], zs: number[] = [];
  const classes: number[] = [], intensities: number[] = [];

  for (let li = 0; li < lines.length; li += 1) {
    const raw = (lines[li] ?? "").trim();
    if (raw === "" || raw.startsWith("#")) continue;
    const tokens = raw.split(/[\s,;]+/).filter((t) => t !== "");
    const numeric = tokens.map((t) => Number(t));
    const allNumeric = numeric.every((v) => Number.isFinite(v));
    if (!allNumeric && xs.length === 0 && !headerSeen) {
      // Header line (M4, strict): x/y/z must all resolve from
      // known names, with no column named twice. Anything
      // else — garbage, a partial header, a corrupt first
      // data row — refuses by name instead of being silently
      // skipped over positional columns.
      headerSeen = true;
      const mapped = [-1, -1, -1, -1, -1];
      const slotNames = ["x", "y", "z", "intensity", "classification"];
      for (let idx = 0; idx < tokens.length; idx += 1) {
        const slot = HEADER_NAMES[(tokens[idx] ?? "").toLowerCase()];
        if (slot === undefined) continue;
        if (mapped[slot] !== -1) {
          return fail(
            `Line ${li + 1}: duplicate header column for ${slotNames[slot]}.`,
          );
        }
        mapped[slot] = idx;
      }
      if (mapped[0] === -1 || mapped[1] === -1 || mapped[2] === -1) {
        return fail(
          `Line ${li + 1}: unrecognised header; the first non-numeric ` +
          "line must name x/easting, y/northing and z/elevation columns.",
        );
      }
      columns = mapped;
      continue;
    }
    if (!allNumeric) {
      return fail(`Line ${li + 1}: non-numeric or non-finite value.`);
    }
    // A named header declares its columns: a row missing a
    // declared intensity/classification column is malformed,
    // not silently defaulted. Positional rows need only x/y/z.
    const need = headerSeen
      ? Math.max(...columns)
      : Math.max(columns[0] ?? 0, columns[1] ?? 0, columns[2] ?? 0);
    if (tokens.length <= need) {
      return fail(`Line ${li + 1}: expected at least ${need + 1} columns.`);
    }
    if (xs.length >= CLOUD_MAX_RAW_POINTS) {
      return cloudRefusal(
        "cloud-too-many-points",
        `More than ${CLOUD_MAX_RAW_POINTS} raw points; decimate in your processing software first.`,
      );
    }
    const at = (slot: number): number | null => {
      const idx = columns[slot] ?? -1;
      if (idx < 0 || idx >= numeric.length) return null;
      return numeric[idx] ?? null;
    };
    const x = at(0) ?? 0, y = at(1) ?? 0, z = at(2) ?? 0;
    if (!plausible(x, y, z)) return fail(implausible(`Line ${li + 1}:`, x, y, z));
    xs.push(x);
    ys.push(y);
    zs.push(z);
    intensities.push(at(3) ?? NaN);
    const cls = at(4);
    if (cls === null) {
      classes.push(0);
    } else if (!Number.isInteger(cls) || cls < 0 || cls > 255) {
      return fail(`Line ${li + 1}: classification must be an integer 0-255.`);
    } else {
      classes.push(cls);
    }
  }
  const points: CloudPointArrays = {
    count: xs.length,
    easting: Float64Array.from(xs),
    northing: Float64Array.from(ys),
    elevation: Float64Array.from(zs),
    classification: Uint8Array.from(classes),
    intensity: Float32Array.from(intensities),
  };
  return finish(format, null, points);
}

// ---------------------------------------------------------------------------
// LAS 1.2–1.4 (hand parser, D-275)
// ---------------------------------------------------------------------------

function tooManyPoints<T>(declared: number | bigint): CloudResult<T> {
  return cloudRefusal("cloud-too-many-points",
    `LAS declares ${declared} raw points, over the ${CLOUD_MAX_RAW_POINTS} cap; decimate in your processing software first.`);
}

/** Minimum record length per point format 0-10 (ASPRS). */
const LAS_MIN_RECORD = [20, 28, 26, 34, 57, 63, 30, 36, 38, 59, 67];

/**
 * Points-by-return sums (M3): a non-zero sum must equal the
 * count; all-zero means the writer left the fields blank.
 * Legacy: 5 u32 at byte 111. LAS 1.4 wide: 15 u64 at 255.
 */
function byReturnMismatch(
  view: DataView, minor: number, legacyCount: number, count: number,
): string | null {
  let legacySum = 0;
  for (let r = 0; r < 5; r += 1) legacySum += view.getUint32(111 + r * 4, true);
  const mismatch = (label: string, sum: number | bigint): string =>
    `LAS header count mismatch: ${label}points-by-return sum ${sum} ` +
    `disagrees with the declared count ${count}.`;
  if (minor !== 4) {
    return legacySum > 0 && legacySum !== count ? mismatch("", legacySum) : null;
  }
  let wideSum = BigInt(0);
  for (let r = 0; r < 15; r += 1) wideSum += view.getBigUint64(255 + r * 8, true);
  if (wideSum > BigInt(0) && wideSum !== BigInt(count)) return mismatch("", wideSum);
  if (legacyCount > 0 && legacySum > 0 && legacySum !== count) {
    return mismatch("legacy ", legacySum);
  }
  return null;
}

function parseLas(bytes: Uint8Array): CloudResult<ParsedCloud> {
  if (bytes.length < 227) return fail("LAS header is truncated (under 227 bytes).");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const major = view.getUint8(24);
  const minor = view.getUint8(25);
  if (major !== 1 || minor < 2 || minor > 4) {
    return cloudRefusal(
      "cloud-format-unsupported",
      `LAS version ${major}.${minor} is not supported; SURVEM reads LAS 1.2-1.4.`,
    );
  }
  const headerSize = view.getUint16(94, true);
  const offsetToPoints = view.getUint32(96, true);
  const vlrCount = view.getUint32(100, true);
  const rawFormat = view.getUint8(104);
  // Bits 6-7 of the format byte are the LASzip compression
  // flags (0x80 in pre-1.4 files); formats 0-10 use bits 0-5.
  if ((rawFormat & 0xc0) !== 0) {
    return cloudRefusal("cloud-laz-unsupported", LAZ_MESSAGE);
  }
  const pointFormat = rawFormat & 0x3f;
  // Formats 4-5 arrived in 1.3, 6-10 in 1.4; a newer format
  // in an older-version header is a corrupt/lying header.
  const maxFormat = minor === 2 ? 3 : minor === 3 ? 5 : 10;
  if (pointFormat > maxFormat) {
    return cloudRefusal(
      "cloud-format-unsupported",
      `LAS point format ${pointFormat} is not valid in LAS 1.${minor} (formats 0-${maxFormat}).`,
    );
  }
  const recordLength = view.getUint16(105, true);
  if (recordLength < (LAS_MIN_RECORD[pointFormat] ?? 20)) {
    return fail(
      `LAS point record length ${recordLength} is below the minimum for format ${pointFormat}.`,
    );
  }
  if (headerSize < 227 || (minor === 4 && headerSize < 375)) {
    return fail(`LAS header size ${headerSize} is invalid for version 1.${minor}.`);
  }
  if (offsetToPoints < headerSize || offsetToPoints > bytes.length) {
    return fail("LAS offset to point data is outside the file.");
  }
  // LASzip VLR scan: each VLR is a 54-byte header (reserved
  // u16, user id 16 bytes, record id u16, record length u16,
  // description 32 bytes) followed by its data.
  let vlrAt = headerSize;
  for (let v = 0; v < vlrCount; v += 1) {
    if (vlrAt + 54 > offsetToPoints || vlrAt + 54 > bytes.length) {
      return fail("LAS variable length records run past the point data.");
    }
    let userId = "";
    for (let i = 0; i < 16; i += 1) {
      const c = view.getUint8(vlrAt + 2 + i);
      if (c === 0) break;
      userId += String.fromCharCode(c);
    }
    if (userId.trim().toLowerCase() === "laszip encoded") {
      return cloudRefusal("cloud-laz-unsupported", LAZ_MESSAGE);
    }
    vlrAt += 54 + view.getUint16(vlrAt + 20, true);
  }
  if (vlrAt > offsetToPoints) {
    return fail("LAS variable length records run past the point data.");
  }
  const scaleX = view.getFloat64(131, true), scaleY = view.getFloat64(139, true);
  const scaleZ = view.getFloat64(147, true), offsetX = view.getFloat64(155, true);
  const offsetY = view.getFloat64(163, true), offsetZ = view.getFloat64(171, true);
  const offsets = [offsetX, offsetY, offsetZ];
  // Scale (M5): strictly positive and bounded. Real writers
  // use 0.001-0.01; a zero/negative/huge scale is a corrupt
  // header that would silently mirror or explode the cloud.
  const LAS_MAX_SCALE = 10;
  if (!offsets.every((s) => Number.isFinite(s)) ||
      ![scaleX, scaleY, scaleZ].every(
        (s) => Number.isFinite(s) && s > 0 && s <= LAS_MAX_SCALE,
      )) {
    return fail(
      `LAS scale factors must be > 0 and <= ${LAS_MAX_SCALE} ` +
      `(got x=${scaleX}, y=${scaleY}, z=${scaleZ}) and offsets finite.`,
    );
  }
  // Count: 1.4 carries a 64-bit count at byte 247; older
  // versions use the 32-bit legacy count at byte 107. In 1.4
  // the legacy field is either zero (no backward compat) or
  // in sync with the 64-bit count — a positive disagreement
  // is a lying header and refuses (M3). A zero 64-bit count
  // with a positive legacy count keeps the legacy fallback
  // some writers still emit.
  const legacyCount = view.getUint32(107, true);
  let count = legacyCount;
  if (minor === 4) {
    const wide = view.getBigUint64(247, true);
    if (wide > BigInt(0)) {
      if (legacyCount !== 0 && BigInt(legacyCount) !== wide) {
        return fail(
          `LAS header count mismatch: legacy count ${legacyCount} ` +
          `disagrees with the 64-bit count ${wide}.`,
        );
      }
      if (wide > BigInt(CLOUD_MAX_RAW_POINTS)) return tooManyPoints(wide);
      count = Number(wide);
    }
  }
  if (count > CLOUD_MAX_RAW_POINTS) return tooManyPoints(count);
  const pointsEnd = offsetToPoints + count * recordLength;
  if (pointsEnd > bytes.length) {
    return fail("LAS point data is truncated for the declared point count.");
  }
  // Count-lie (M3): full point records past the declared
  // count refuse unless declared trailing structure explains
  // them — a valid EVLR chain starting exactly at the end of
  // the points (1.4: 60-byte EVLR headers, u64 payload length
  // at +20, chain ending at EOF within sub-record padding),
  // or a waveform packet pointer at the end of the points
  // (1.3). Padding shorter than one record is tolerated.
  const trailing = bytes.length - pointsEnd;
  if (trailing >= recordLength) {
    let explained = false;
    if (minor === 4) {
      const evlrStart = view.getBigUint64(235, true);
      const evlrCount = view.getUint32(243, true);
      if (evlrCount > 0 && evlrStart === BigInt(pointsEnd)) {
        let at = pointsEnd;
        explained = true;
        for (let v = 0; v < evlrCount && explained; v += 1) {
          if (at + 60 > bytes.length) { explained = false; break; }
          const payload = view.getBigUint64(at + 20, true);
          if (payload > BigInt(bytes.length - at - 60)) {
            explained = false;
            break;
          }
          at += 60 + Number(payload);
        }
        if (bytes.length - at >= recordLength) explained = false;
      }
    } else if (minor === 3 && headerSize >= 235 && bytes.length >= 235) {
      explained = view.getBigUint64(227, true) === BigInt(pointsEnd);
    }
    if (!explained) {
      return fail(
        `LAS declares ${count} points but the file holds at least ` +
        `${Math.floor(trailing / recordLength)} extra point record(s) ` +
        "past the declared count, with no valid EVLR/waveform " +
        "structure explaining the trailing bytes; refusing the " +
        "count mismatch instead of silently dropping points.",
      );
    }
  }
  const byReturn = byReturnMismatch(view, minor, legacyCount, count);
  if (byReturn !== null) return fail(byReturn);
  if (count === 0) {
    return cloudRefusal("cloud-empty", "The LAS file declares no points.");
  }
  const points: CloudPointArrays = {
    count, easting: new Float64Array(count), northing: new Float64Array(count),
    elevation: new Float64Array(count), classification: new Uint8Array(count),
    intensity: new Float32Array(count),
  };
  for (let i = 0; i < count; i += 1) {
    const at = offsetToPoints + i * recordLength;
    const e = view.getInt32(at, true) * scaleX + offsetX;
    const n = view.getInt32(at + 4, true) * scaleY + offsetY;
    const z = view.getInt32(at + 8, true) * scaleZ + offsetZ;
    if (!plausible(e, n, z)) return fail(implausible(`LAS point ${i}`, e, n, z));
    points.easting[i] = e; points.northing[i] = n; points.elevation[i] = z;
    points.intensity[i] = view.getUint16(at + 12, true);
    // Formats 0-5: classification is byte 15, low 5 bits
    // (flags ride above). Formats 6-10: full byte at 16.
    points.classification[i] = pointFormat <= 5
      ? view.getUint8(at + 15) & 0x1f
      : view.getUint8(at + 16);
  }
  return finish("las", `1.${minor}`, points);
}

export function parseCloudFile(
  bytes: Uint8Array, fileName: string,
): CloudResult<ParsedCloud> {
  const tooLarge = checkCloudFileSize(bytes.byteLength);
  if (tooLarge !== null) return { ok: false, refusal: tooLarge };
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".laz")) {
    return cloudRefusal("cloud-laz-unsupported", LAZ_MESSAGE);
  }
  const isLasMagic = bytes.length >= 4 && bytes[0] === 0x4c &&
    bytes[1] === 0x41 && bytes[2] === 0x53 && bytes[3] === 0x46; // "LASF"
  if (isLasMagic || lower.endsWith(".las")) {
    if (!isLasMagic) return fail("File has a .las name but no LASF signature.");
    return parseLas(bytes);
  }
  if (lower.endsWith(".csv")) return parseText(bytes, "csv");
  if (lower.endsWith(".xyz") || lower.endsWith(".txt")) return parseText(bytes, "xyz");
  return cloudRefusal("cloud-format-unsupported",
    "Unsupported point-cloud file. SURVEM reads LAS 1.2-1.4, XYZ and CSV.");
}

/**
 * Dry-run (FR-01): the same parse, reporting format and
 * statistics only — nothing is saved by this call.
 */
export function dryRunCloudFile(
  bytes: Uint8Array, fileName: string,
): CloudResult<CloudDryRun> {
  const parsed = parseCloudFile(bytes, fileName);
  if (!parsed.ok) return parsed;
  const { format, formatVersion, stats } = parsed.value;
  return { ok: true, value: { format, formatVersion, stats } };
}
