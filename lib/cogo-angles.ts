/**
 * COGO angle + display helpers — SURVEM-PS-04 P-02 (§4.3, §4.4, §5.4).
 *
 * Split out of `lib/cogo.ts` by the 500-line rule (§6.2): azimuth
 * normalization, DMS conversion, display rounding, and the
 * `derivedFrom` encoding. Pure functions only — no Dexie, no data layer.
 */
import {
  COGO_DISPLAY_DECIMALS,
  CogoError,
  type CogoFunction,
} from "./cogo-types";

/** Throw unless `value` is finite — shared by the helpers here and `cogo.ts`. */
export function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new CogoError("invalid-input", `${name} must be a finite number`);
  }
}

// ---------------------------------------------------------------------------
// Angle helpers (D-26, §4.3)
// ---------------------------------------------------------------------------

/**
 * Normalize any finite azimuth to [0, 360). `360` becomes `0`,
 * negatives wrap around. This is a change of representation, not of
 * meaning (§4.3).
 */
export function normalizeAzimuth(degrees: number): number {
  assertFinite(degrees, "azimuth");
  // Fast path: already in range — return untouched so no floating-point
  // noise creeps in (e.g. 45.1235 must stay exactly 45.1235).
  if (degrees >= 0 && degrees < 360) {
    return degrees === 0 ? 0 : degrees;
  }
  const n = ((degrees % 360) + 360) % 360;
  // Avoid returning -0 for an input of -0.
  return n === 0 ? 0 : n;
}

/**
 * Parse a DMS angle in the strict explicit form `DDD°MM'SS.s"`
 * (§4.3). All three symbols must be present; anything else is
 * rejected, never guessed. Degrees 0–360, minutes 0–59, seconds
 * 0–<60 (360° is only valid as exactly `360°00'00"`).
 */
export function parseDms(text: string): number {
  const match = /^(\d{1,3})°(\d{1,2})'(\d+(?:\.\d+)?)"$/.exec(text.trim());
  if (match === null) {
    throw new CogoError(
      "invalid-angle",
      `invalid DMS angle: ${text} (expected DDD°MM'SS.s")`,
    );
  }
  const degrees = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (
    degrees > 360 ||
    minutes > 59 ||
    seconds >= 60 ||
    (degrees === 360 && (minutes !== 0 || seconds !== 0))
  ) {
    throw new CogoError("invalid-angle", `invalid DMS angle: ${text}`);
  }
  return normalizeAzimuth(degrees + minutes / 60 + seconds / 3600);
}

/**
 * Format decimal degrees as DMS `DDD°MM'SS.s"` (one decimal on the
 * seconds), the inverse of `parseDms` within rounding. Display only.
 */
export function degreesToDms(degrees: number): string {
  const normalized = normalizeAzimuth(degrees);
  const totalSeconds = normalized * 3600;
  let d = Math.floor(totalSeconds / 3600);
  let m = Math.floor((totalSeconds - d * 3600) / 60);
  let s = totalSeconds - d * 3600 - m * 60;
  // Round seconds to one decimal; carry over if rounding hits 60.
  s = Math.round(s * 10) / 10;
  if (s >= 60) {
    s = 0;
    m += 1;
  }
  if (m >= 60) {
    m = 0;
    d += 1;
  }
  if (d >= 360) {
    d = 0;
  }
  return `${d}°${String(m).padStart(2, "0")}'${s.toFixed(1).padStart(4, "0")}"`;
}

// ---------------------------------------------------------------------------
// Display rounding (§5.4) — display only; stored values stay full precision
// ---------------------------------------------------------------------------

/** Round a value to the given number of decimals (display only). */
export function roundForDisplay(value: number, decimals: number): number {
  assertFinite(value, "value");
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function formatDistance(metres: number): number {
  return roundForDisplay(metres, COGO_DISPLAY_DECIMALS.distance);
}

export function formatAzimuth(degrees: number): number {
  // Round, then normalize again: 359.99999° rounds to 360.0000, which
  // must display as 0.0000, not 360.0000.
  return normalizeAzimuth(
    roundForDisplay(normalizeAzimuth(degrees), COGO_DISPLAY_DECIMALS.azimuth),
  );
}

export function formatArea(squareMetres: number): number {
  return roundForDisplay(squareMetres, COGO_DISPLAY_DECIMALS.area);
}

export function formatCoordinate(value: number): number {
  return roundForDisplay(value, COGO_DISPLAY_DECIMALS.coordinate);
}

// ---------------------------------------------------------------------------
// derivedFrom encoding (§4.4)
// ---------------------------------------------------------------------------

/**
 * Encode the lineage string for a derived point:
 * `cogo:<function>:<sourceCodes>:<inputs>` — e.g.
 * `cogo:forward:P1:az=45.0000:dist=100.000`. The caller formats each
 * `key=value` field (azimuths to 4 decimals, distances to 3, per §5.4);
 * this function only assembles the string. A later spec may replace
 * the string with a run-table id; the format is a PS-04 interpretation.
 */
export function encodeDerivedFrom(
  fn: CogoFunction,
  sourceCodes: string[],
  fields: string[],
): string {
  return `cogo:${fn}:${sourceCodes.join(",")}:${fields.join(":")}`;
}

// ---------------------------------------------------------------------------
