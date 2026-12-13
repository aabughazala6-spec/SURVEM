/**
 * Traverse pure functions — SURVEM-PS-05 P-02 (§5.2).
 *
 * Deterministic plane-traverse math, written by hand — no geodetic
 * library, no Dexie, no data layer (§6.3). These functions take
 * numbers and return numbers; scope, permissions and freezing are
 * checked by the application layer that calls them (P-03).
 *
 * The engine reuses COGO `forward` for every leg (§5.2 "الإحداثيات
 * غير المضبوطة") and never adds code to `lib/cogo.ts` (491/500
 * lines after PS-04 — import only, §6.2).
 *
 * Conventions (D-26, D-40, D-41, §5.4): azimuths are decimal degrees
 * clockwise from grid north, normalized to [0, 360); interior angles
 * are in (0, 360) with stations ordered clockwise (interior on the
 * right); distances are horizontal metres; all computation is full
 * IEEE-754 double precision — rounding is display-only. Degenerate
 * inputs throw a named `TraverseError` (D-49, §5.3).
 *
 * Step order is binding (§5.2): angle correction BEFORE the final
 * unadjusted coordinates — the linear misclosure is measured on
 * angle-corrected coordinates, never on uncorrected ones.
 */
import { forward } from "./cogo";
import { normalizeAzimuth } from "./cogo-angles";
import type { CogoPoint } from "./cogo-types";
import {
  MAX_TRAVERSE_LEGS,
  TRAVERSE_ANGULAR_TOLERANCE_ARCSEC_PER_SQRT_N,
  TRAVERSE_LINEAR_TOLERANCE_RATIO,
  TRAVERSE_ZERO_EPS_M,
  TraverseError,
  type TraverseComputeInput,
  type TraverseComputeOutput,
  type TraverseLegInput,
  type TraverseStationCoordinate,
  type TraverseStationCorrection,
} from "./traverse-types";

const DEG_TO_RAD = Math.PI / 180;

/**
 * Station identity (P-07 review M2): point codes are unique within
 * a dataset case-insensitively on trimmed names (D-07), so station
 * identity is the trimmed, case-folded code — `"s1"`, `" S1 "` and
 * `"S1"` are the same station everywhere (duplicate check,
 * chaining, the §4.3 start/closing tie, apply's control-station
 * rejection). The application layer additionally canonicalizes
 * entered codes to the resolved point's own code, so stored
 * records carry one identity; this normalization is the comparison
 * rule that makes every check agree.
 */
export function normalizeStationCode(code: string): string {
  return code.trim().toLowerCase();
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function assertTraverseFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new TraverseError("invalid-input", `${name} must be a finite number`);
  }
}

function assertPoint(p: CogoPoint, name: string): void {
  assertTraverseFinite(p.easting, `${name}.easting`);
  assertTraverseFinite(p.northing, `${name}.northing`);
}

/** Normalize to (−180, 180] (§5.2 link closure); −180 maps to 180, −0 to 0. */
function normalizeToMinus180To180(degrees: number): number {
  const n = ((((degrees + 180) % 360) + 360) % 360) - 180;
  if (n === -180) return 180;
  return n === 0 ? 0 : n;
}

/**
 * Propagate leg azimuths from the start azimuth and the angle at
 * each leg's start station (§5.2): `α_next = (α_prev + 180° − θ)
 * mod 360`. `angles[i]` is the angle carried by leg `i` (at station
 * `i`); the angle at the start station is never used here — in this
 * layer it only enters the closed angle sum. (When the start
 * direction comes from a backsight point, the application layer
 * has already folded leg 1's angle into `startAzimuthDeg`:
 * α₀ = β − θ₁, D-40 — P-07 review M1.) Returns one azimuth per leg.
 */
function propagateAzimuths(startAzimuthDeg: number, angles: number[]): number[] {
  const azimuths: number[] = [normalizeAzimuth(startAzimuthDeg)];
  for (let i = 1; i < angles.length; i++) {
    azimuths.push(normalizeAzimuth(azimuths[i - 1] + 180 - angles[i]));
  }
  return azimuths;
}

// ---------------------------------------------------------------------------
// Entry conversions (D-40, D-41) — pure, used when building a leg
// ---------------------------------------------------------------------------

/**
 * Raw circle reading `φ` (clockwise from the backsight direction)
 * to interior angle (D-40): `θ = (360° − φ) mod 360`. The conversion
 * happens at entry; the leg validation in `computeTraverse` still
 * rejects a resulting θ of 0 (a straight line is a degenerate
 * input, §5.3).
 */
export function rawCircleReadingToInteriorAngle(phiDeg: number): number {
  assertTraverseFinite(phiDeg, "circle reading");
  return normalizeAzimuth(360 - normalizeAzimuth(phiDeg));
}

/**
 * Slope distance to horizontal distance (D-41): `slopeDist ×
 * cos(vAngle)`, where `vAngle` is the elevation angle above the
 * horizontal, in (−90°, 90°). A slope distance must be positive;
 * a `vAngle` outside the elevation range is not an elevation angle.
 */
export function reduceSlopeDistance(slopeDist: number, vAngleDeg: number): number {
  assertTraverseFinite(slopeDist, "slopeDist");
  assertTraverseFinite(vAngleDeg, "vAngle");
  if (slopeDist <= 0) {
    throw new TraverseError("leg-distance-not-positive", "leg distance must be positive");
  }
  if (vAngleDeg <= -90 || vAngleDeg >= 90) {
    throw new TraverseError(
      "invalid-input",
      "vAngle must be an elevation angle in (-90, 90)",
    );
  }
  return slopeDist * Math.cos(vAngleDeg * DEG_TO_RAD);
}

/**
 * `derivedFrom` encoding for an adjusted point (§4.4):
 * `trav:<runId>:<stationCode>:v=<datasetVersion>`. The `v=` is the
 * dataset version at compute time (same rule as PS-04 P-07 m4).
 */
export function encodeTraverseDerivedFrom(
  runId: string,
  stationCode: string,
  datasetVersion: number,
): string {
  return `trav:${runId}:${stationCode}:v=${datasetVersion}`;
}

// ---------------------------------------------------------------------------
// Input validation (§5.3 — pure-layer subset)
// ---------------------------------------------------------------------------

function validateTraverseInput(input: TraverseComputeInput): void {
  const { type, legs } = input;
  assertPoint(input.start, "start");
  assertPoint(input.closingPoint, "closingPoint");
  assertTraverseFinite(input.startAzimuthDeg, "startAzimuthDeg");
  if (input.closingAzimuthDeg !== undefined) {
    assertTraverseFinite(input.closingAzimuthDeg, "closingAzimuthDeg");
  }
  if (input.closingStationAngleDeg !== undefined) {
    assertTraverseFinite(input.closingStationAngleDeg, "closingStationAngleDeg");
    if (input.closingStationAngleDeg <= 0 || input.closingStationAngleDeg >= 360) {
      throw new TraverseError(
        "interior-angle-out-of-range",
        "interior angle out of range (0, 360)",
      );
    }
  }
  if (type === "closed" && input.closingAzimuthDeg !== undefined) {
    throw new TraverseError(
      "closing-azimuth-for-closed",
      "closing azimuth is for link traverses only",
    );
  }
  // Same rule for the closing-station angle (P-07 review m7): it is
  // a link-only input, so on a closed traverse it is a named error,
  // never silently ignored (D-49).
  if (type === "closed" && input.closingStationAngleDeg !== undefined) {
    throw new TraverseError(
      "closing-station-angle-for-closed",
      "closing station angle is for link traverses only",
    );
  }
  if (legs.length > MAX_TRAVERSE_LEGS) {
    throw new TraverseError(
      "invalid-input",
      `traverse has more than ${MAX_TRAVERSE_LEGS} legs`,
    );
  }
  // Station count: closed has as many stations as legs (closing =
  // start); link has one more. Fewer than 3 stations is degenerate.
  const stationCount = type === "closed" ? legs.length : legs.length + 1;
  if (stationCount < 3) {
    throw new TraverseError(
      "traverse-too-few-stations",
      "traverse needs at least 3 stations",
    );
  }
  // Chaining: each leg's toCode is the next leg's fromCode; in a
  // closed traverse the last leg must return to the start station.
  // Compared under station identity (trim + case-fold, M2): "s2"
  // chains to "S2", and "s1" closing a loop started at "S1" is the
  // closure repeat, not a new station.
  for (let i = 0; i < legs.length - 1; i++) {
    if (
      normalizeStationCode(legs[i].toCode) !==
      normalizeStationCode(legs[i + 1].fromCode)
    ) {
      throw new TraverseError("legs-not-chained", "legs are not chained");
    }
  }
  if (
    type === "closed" &&
    normalizeStationCode(legs[legs.length - 1].toCode) !==
      normalizeStationCode(legs[0].fromCode)
  ) {
    throw new TraverseError("legs-not-chained", "legs are not chained");
  }
  // Station codes, in walk order. In a closed traverse the final
  // entry repeats the start code — that repeat is the closure, not
  // a duplicate; every other code must be unique under station
  // identity, so a case/whitespace variant of the start code in an
  // intermediate position is a duplicate, never a new station (M2:
  // it must not let a control station be applied, D-46).
  const stationCodes = [legs[0].fromCode, ...legs.map((leg) => leg.toCode)];
  const uniqueCodes = type === "closed" ? stationCodes.slice(0, -1) : stationCodes;
  const identities = uniqueCodes.map(normalizeStationCode);
  if (new Set(identities).size !== identities.length) {
    throw new TraverseError("duplicate-station-code", "duplicate station code");
  }
  for (const leg of legs) {
    assertTraverseFinite(leg.angleDeg, "angleDeg");
    assertTraverseFinite(leg.horizontalDistance, "horizontalDistance");
    if (leg.angleDeg <= 0 || leg.angleDeg >= 360) {
      throw new TraverseError(
        "interior-angle-out-of-range",
        "interior angle out of range (0, 360)",
      );
    }
    if (leg.horizontalDistance <= 0) {
      throw new TraverseError(
        "leg-distance-not-positive",
        "leg distance must be positive",
      );
    }
  }
}

// ---------------------------------------------------------------------------
// computeTraverse — azimuth propagation, closure, compass adjustment (§5.2)
// ---------------------------------------------------------------------------

/**
 * Evaluate a traverse: propagate azimuths, measure angular and
 * linear misclosure, apply the compass (Bowditch) adjustment.
 *
 * SIGN NOTE (per-type correction, §5.2 as amended in P-02). The
 * correction sign differs by type. Closed: `e_a = Σθ − (n−2)·180°`,
 * angles too big ⇒ `e_a > 0` ⇒ `c = −e_a / m` shrinks them. Link:
 * `e_a = α_computed_end − α_known_end`, and angles too big make the
 * computed end azimuth too SMALL (`α_end = α_0 + m·180° − Σθ`), so
 * `e_a < 0` and the correction is `c = +e_a / m` — a single
 * `−e_a / m` formula for both types would enlarge link angles
 * further and double the residual instead of closing it (verified
 * numerically in P-02: with `e_a = −0.02°`, `c = −e_a/2` leaves a
 * −0.04° residual, while `c = +e_a/2` closes exactly; the spec
 * §5.2 was amended to the per-type formula and agrees with this
 * code). Here `m` is the number of legs — the count of effective
 * angles. The start station's angle is not corrected in a link
 * traverse: the start azimuth is held fixed as an input (typed, or
 * derived from the backsight as α₀ = β − θ₁ by the application
 * layer), so θ₁ moves no coordinate from inside this layer.
 *
 * The correction is applied to the effective angles, then the
 * coordinates are (re)computed with COGO `forward`, and only then
 * is the linear misclosure measured — the binding step order (§5.2).
 * The compass corrections are cumulative per station
 * (`C_Ei = −e_E · (L_i / L)`), so the closing station's correction
 * is exactly `−e` and its adjusted coordinate is the known point.
 * Note for AC-06: the *sum* of all per-station corrections is not
 * `−e` (each station's correction is cumulative, not incremental) —
 * the property that holds is the closing station's correction.
 */
export function computeTraverse(input: TraverseComputeInput): TraverseComputeOutput {
  validateTraverseInput(input);
  const { type, legs } = input;
  const m = legs.length;
  const stationCount = type === "closed" ? m : m + 1;
  const stationCodes = [legs[0].fromCode, ...legs.map((leg) => leg.toCode)];

  // --- Angular misclosure (§5.2) ---
  let angularMisclosure: number | null = null;
  if (type === "closed") {
    const angleSum = legs.reduce((sum, leg) => sum + leg.angleDeg, 0);
    angularMisclosure = angleSum - (m - 2) * 180;
  } else if (
    input.closingAzimuthDeg !== undefined &&
    input.closingStationAngleDeg !== undefined
  ) {
    const azimuths = propagateAzimuths(
      input.startAzimuthDeg,
      legs.map((leg) => leg.angleDeg),
    );
    const alphaEnd = normalizeAzimuth(
      azimuths[m - 1] + 180 - input.closingStationAngleDeg,
    );
    angularMisclosure = normalizeToMinus180To180(
      alphaEnd - normalizeAzimuth(input.closingAzimuthDeg),
    );
  }

  // --- Angle correction (see SIGN NOTE above) ---
  const angleCorrectionDeg =
    angularMisclosure === null
      ? 0
      : type === "closed"
        ? -angularMisclosure / m
        : angularMisclosure / m;
  const correctedAngles = legs.map((leg, i) =>
    type === "closed" || i >= 1 ? leg.angleDeg + angleCorrectionDeg : leg.angleDeg,
  );

  // --- Unadjusted coordinates with corrected angles (COGO forward) ---
  const legAzimuths = propagateAzimuths(input.startAzimuthDeg, correctedAngles);
  const unadjustedCoordinates: TraverseStationCoordinate[] = [
    {
      stationCode: stationCodes[0],
      easting: input.start.easting,
      northing: input.start.northing,
    },
  ];
  let current: CogoPoint = { easting: input.start.easting, northing: input.start.northing };
  for (let i = 0; i < m; i++) {
    current = forward(current, legAzimuths[i], legs[i].horizontalDistance);
    unadjustedCoordinates.push({
      stationCode: stationCodes[i + 1],
      easting: current.easting,
      northing: current.northing,
    });
  }

  // --- Linear misclosure, measured after angle correction (§5.2) ---
  const computedClose = unadjustedCoordinates[m];
  const linearMisclosureE = computedClose.easting - input.closingPoint.easting;
  const linearMisclosureN = computedClose.northing - input.closingPoint.northing;
  const linearMisclosure = Math.hypot(linearMisclosureE, linearMisclosureN);
  const totalLength = legs.reduce((sum, leg) => sum + leg.horizontalDistance, 0);
  const relativePrecision =
    linearMisclosure < TRAVERSE_ZERO_EPS_M ? null : totalLength / linearMisclosure;

  // --- Tolerance flag (D-43): angular 30″√n, linear 1:5,000 ---
  const angularExceeds =
    angularMisclosure !== null &&
    Math.abs(angularMisclosure) * 3600 >
      TRAVERSE_ANGULAR_TOLERANCE_ARCSEC_PER_SQRT_N * Math.sqrt(stationCount);
  const linearExceeds =
    relativePrecision !== null && relativePrecision < TRAVERSE_LINEAR_TOLERANCE_RATIO;
  const exceedsTolerance = angularExceeds || linearExceeds;

  // --- Compass corrections (cumulative) and adjusted coordinates (§5.2) ---
  const corrections: TraverseStationCorrection[] = [];
  const adjustedCoordinates: TraverseStationCoordinate[] = [];
  let cumulativeLength = 0;
  for (let i = 0; i <= m; i++) {
    if (i > 0) cumulativeLength += legs[i - 1].horizontalDistance;
    const ratio = totalLength === 0 ? 0 : cumulativeLength / totalLength;
    const dE = -linearMisclosureE * ratio;
    const dN = -linearMisclosureN * ratio;
    corrections.push({ stationCode: stationCodes[i], dE, dN });
    adjustedCoordinates.push({
      stationCode: stationCodes[i],
      easting: unadjustedCoordinates[i].easting + dE,
      northing: unadjustedCoordinates[i].northing + dN,
    });
  }

  return {
    angularMisclosure,
    angleCorrectionDeg,
    linearMisclosureE,
    linearMisclosureN,
    linearMisclosure,
    relativePrecision,
    exceedsTolerance,
    totalLength,
    legAzimuths,
    corrections,
    adjustedCoordinates,
    unadjustedCoordinates,
  };
}
