/**
 * Traverse types — SURVEM-PS-05 P-02 (§4).
 *
 * Pure types only: no Dexie, no data layer, no store. The pure
 * functions in `lib/traverse.ts` take plain coordinates and return
 * plain numbers — they never see a `projectId` or `datasetId` (§6.3).
 * The stored run record `TraverseRun` (§4.2) is defined here for the
 * application layer (`computeTraverse` / `saveTraverseRun`, P-03) to
 * fill in; the Dexie table itself lands in P-03 (schema v6).
 *
 * Conventions (D-26, D-29, §5.4): azimuths are decimal degrees
 * clockwise from grid north, normalized to [0, 360); distances are
 * horizontal metres; all computation is full IEEE-754 double
 * precision — rounding is display-only. Degenerate inputs throw a
 * named `TraverseError` (D-49, §5.3).
 */
import type { CogoPoint } from "./cogo-types";

/** Traverse kinds in scope (D-37): closed loop or link. Open is out. */
export const TRAVERSE_TYPES = ["closed", "link"] as const;
export type TraverseType = (typeof TRAVERSE_TYPES)[number];

/** Run lifecycle (D-47): computed on evaluation, applied once. */
export const TRAVERSE_RUN_STATUSES = ["computed", "applied"] as const;
export type TraverseRunStatus = (typeof TRAVERSE_RUN_STATUSES)[number];

/**
 * Adjustment method recorded on every run (D-38; batch7 adds the
 * weighted parametric least-squares method alongside compass).
 */
export const TRAVERSE_ADJUSTMENT_METHODS = [
  "compass",
  "least-squares",
] as const;
export type TraverseAdjustmentMethod =
  (typeof TRAVERSE_ADJUSTMENT_METHODS)[number];

/**
 * Observation sigmas for the least-squares adjustment (batch7).
 * Angles (interior angles and the start/closing azimuth
 * observations) share `angleArcsec`; a distance observation's
 * sigma is `sqrt(distanceMm² + (distancePpm·d)²)` in mm, the
 * usual total-station a + b·ppm form combined in quadrature.
 */
export interface TraverseLsqSigmas {
  /** 1σ of an angle/azimuth observation, arc-seconds, > 0. */
  angleArcsec: number;
  /** 1σ constant term of a distance observation, mm, ≥ 0. */
  distanceMm: number;
  /** 1σ distance-proportional term, ppm, ≥ 0. */
  distancePpm: number;
}

/** Defaults: a 5″ total station, 2 mm + 2 ppm distances. */
export const DEFAULT_TRAVERSE_LSQ_SIGMAS: TraverseLsqSigmas = {
  angleArcsec: 5,
  distanceMm: 2,
  distancePpm: 2,
};

/** One observation's least-squares residual (batch7). */
export interface TraverseLsqResidual {
  kind: "angle" | "distance" | "azimuth";
  /** Station the observation belongs to (angle vertex / leg start). */
  stationCode: string;
  /** Other end of the leg, for distance/azimuth observations. */
  toCode?: string;
  /** Observed value: degrees for angle/azimuth, metres for distance. */
  observed: number;
  /** Adjusted (computed from adjusted coordinates) value, same unit. */
  adjusted: number;
  /**
   * Residual `observed − adjusted`: arc-seconds for angle/azimuth,
   * metres for distance.
   */
  residual: number;
  /** Observation 1σ, same unit as `residual`. */
  sigma: number;
  /**
   * Standardized residual `|v| / σ_v` with `σ_v` from the residual
   * covariance `Qvv = P⁻¹ − A·N⁻¹·Aᵀ` (not just the observation
   * sigma), so leverage is accounted for.
   */
  standardizedResidual: number;
  /** True when `standardizedResidual` exceeds the flag threshold. */
  outlier: boolean;
}

/** Least-squares statistics stored on a run (batch7). */
export interface TraverseLeastSquaresStats {
  sigmas: TraverseLsqSigmas;
  /** Observation count (angles + distances + azimuth observations). */
  observationCount: number;
  /** Unknown coordinate count (2 per intermediate station). */
  unknownCount: number;
  /** Redundancy `r = observations − unknowns`. */
  degreesOfFreedom: number;
  /** Weighted sum of squared residuals `vᵀPv`. */
  chiSquare: number;
  /** χ² critical value at α = 0.05 for `degreesOfFreedom`. */
  chiSquareCritical95: number;
  /** Upper-tail p-value of `chiSquare`. */
  pValue: number;
  /** Global test verdict at α = 0.05: `chiSquare ≤ critical`. */
  chiSquarePass: boolean;
  /** A-posteriori variance factor estimate `sqrt(vᵀPv / r)`. */
  sigma0Hat: number;
  /** Gauss–Newton iterations taken to converge. */
  iterations: number;
  residuals: TraverseLsqResidual[];
}

// ---------------------------------------------------------------------------
// Leg — §4.3
// ---------------------------------------------------------------------------

/**
 * One traverse leg (§4.3): from one station to the next. The leg
 * carries the interior angle at its start station and the horizontal
 * distance to the next station; consecutive legs must chain
 * (`toCode` of one = `fromCode` of the next, §5.3).
 */
export interface TraverseLeg {
  /** Station code the leg starts from; the first leg's = startPointCode. */
  fromCode: string;
  /** Station code the leg ends at; the last leg's = closingPointCode. */
  toCode: string;
  /** Interior angle at `fromCode`, decimal degrees, in (0, 360) (D-40). */
  angleDeg: number;
  /** Horizontal distance in metres, > 0 (D-41). */
  horizontalDistance: number;
  /**
   * Linked `total-station` observation (D-39). The pure layer ignores
   * it: matching leg values against the observation is the application
   * layer's job (P-03, §5.3 "leg does not match its observation").
   * Absent = manual entry.
   */
  observationId?: string;
}

/**
 * The numeric leg input to the pure computation: a `TraverseLeg`
 * without its source link. The application layer strips
 * `observationId` after validating the match (P-03).
 */
export type TraverseLegInput = Omit<TraverseLeg, "observationId">;

// ---------------------------------------------------------------------------
// Per-station results — §4.2
// ---------------------------------------------------------------------------

/** One station's compass correction (§4.2, §5.2), full precision. */
export interface TraverseStationCorrection {
  stationCode: string;
  /** Easting correction in metres (cumulative from the start). */
  dE: number;
  /** Northing correction in metres (cumulative from the start). */
  dN: number;
}

/** One station's coordinate (§4.2), full precision. */
export interface TraverseStationCoordinate {
  stationCode: string;
  easting: number;
  northing: number;
}

// ---------------------------------------------------------------------------
// Stored run record — §4.1 + §4.2 (Dexie table `traverses`, P-03)
// ---------------------------------------------------------------------------

/**
 * A stored traverse run (§4.1 context + §4.2 fields). Creating the
 * record does not bump the dataset version (D-47); applying it does,
 * by exactly 1. `closingStationAngleDeg` is a P-02 addition to the
 * §4.2 table: without it a link run cannot be recomputed from its
 * record (AC-02), because the angle observed at the closing station
 * is carried by no leg (§4.3) — see the `TraverseComputeInput`
 * note below.
 */
export interface TraverseRun {
  /** Record id — referenced from adjusted points' `derivedFrom` (§4.4). */
  id: string;
  datasetId: string;
  /** Run name, 1–64 chars, unique within the dataset (D-04 pattern). */
  name: string;
  type: TraverseType;
  /** Start point code — must be an `active` point in the dataset. */
  startPointCode: string;
  /**
   * Backsight point code (D-42): the previous control point the
   * first angle was observed from. Exactly one of this and
   * `startAzimuth` must be present; both together is ambiguous
   * (§5.3). The leg-1 azimuth is derived as α₀ = β − θ₁, where β
   * is the azimuth from the start point to this backsight point and
   * θ₁ is leg 1's interior angle (D-40) — the backsight direction
   * itself is NOT the leg-1 azimuth (P-07 review M1).
   */
  backsightPointCode?: string;
  /** Typed start azimuth, decimal degrees (D-42). */
  startAzimuth?: number;
  /** Closing point code — same as the start in a closed traverse. */
  closingPointCode: string;
  /** Known end azimuth, link traverses only (D-43). */
  closingAzimuth?: number;
  /**
   * Observed interior angle at the closing station, link traverses
   * only — the angle the closing azimuth is compared against (§5.2).
   * Carried by no leg, so it lives here; absent means the angular
   * misclosure is not measurable (`angularMisclosure = null`).
   */
  closingStationAngleDeg?: number;
  /** Ordered legs (≥ 2) — the walk order is the leg order. */
  legs: TraverseLeg[];
  /** Angular misclosure in degrees; null when not measurable (§5.2). */
  angularMisclosure: number | null;
  /** Linear misclosure components in metres (§5.2). */
  linearMisclosureE: number;
  linearMisclosureN: number;
  /** Linear misclosure magnitude in metres. */
  linearMisclosure: number;
  /**
   * Relative precision as a plain number (e.g. `8500` means 1:8,500);
   * null when the linear misclosure is effectively zero ("perfect",
   * displayed as `1:∞`) or the total length is zero (§5.2).
   */
  relativePrecision: number | null;
  /** "Exceeds the default tolerances" flag (D-43) — information, not a block. */
  exceedsTolerance: boolean;
  /** Compass corrections, one per station in walk order (§5.2). */
  corrections: TraverseStationCorrection[];
  /** Adjusted coordinates, one per station in walk order (§5.2). */
  adjustedCoordinates: TraverseStationCoordinate[];
  /** Pre-adjustment coordinates, one per station in walk order (§5.2). */
  unadjustedCoordinates: TraverseStationCoordinate[];
  status: TraverseRunStatus;
  createdBy: string;
  createdAt: number;
  /** Moves only on the transition to `applied`. */
  updatedAt: number;
  /** Dataset version at compute time (§4.1). */
  datasetVersion: number;
  /** CRS id of the dataset at compute time (projected only, D-30). */
  crs: string;
  /** Units are part of the result, not an implicit assumption. */
  units: { distance: "metres"; angle: "degrees" };
  adjustmentMethod: TraverseAdjustmentMethod;
  /**
   * Least-squares statistics (batch7) — present exactly when
   * `adjustmentMethod` is `"least-squares"`; absent on compass
   * runs, so pre-batch7 records stay valid unchanged.
   */
  leastSquares?: TraverseLeastSquaresStats;
  /** Epoch ms of the computation. */
  computedAt: number;
}

// ---------------------------------------------------------------------------
// Pure computation input / output — §5.2, §6.3
// ---------------------------------------------------------------------------

/**
 * Input to the pure computation (`computeTraverse`, P-02). Numbers
 * only: no `projectId`/`datasetId`, no point lookups, no Dexie
 * (§6.3). The application layer (P-03) resolves point codes to
 * coordinates, derives `startAzimuthDeg` from the backsight point
 * and leg 1's interior angle (α₀ = β − θ₁, D-40/D-42 — P-07
 * review M1) or takes the typed `startAzimuth`, and sources
 * `closingStationAngleDeg` from the traverse definition.
 *
 * The closing-station angle needs a note. §5.2 defines the link
 * angular misclosure as `α_computed_end − α_known_end` with
 * "α_computed_end from azimuth propagation" — but no leg carries the
 * angle observed at the closing station (§4.3: each leg carries the
 * angle at its *start* station), so the propagation cannot reach the
 * end azimuth without it. The pure layer therefore takes it as a
 * separate input. When it (or `closingAzimuthDeg`) is absent, the
 * angular misclosure is not measurable and no angle correction is
 * applied — exactly the §5.2 rule for a missing `closingAzimuth`.
 */
export interface TraverseComputeInput {
  type: TraverseType;
  /** Start station coordinates (projected CRS, metres). */
  start: CogoPoint;
  /**
   * Azimuth of the first leg, decimal degrees — resolved by the
   * caller (D-42). Normalized to [0, 360) on entry.
   */
  startAzimuthDeg: number;
  /** Known closing coordinates (the start point, for a closed traverse). */
  closingPoint: CogoPoint;
  /** Known end azimuth, link traverses only. */
  closingAzimuthDeg?: number;
  /** Observed interior angle at the closing station, link only. */
  closingStationAngleDeg?: number;
  /** Ordered legs (≥ 2); the walk order is the leg order. */
  legs: TraverseLegInput[];
}

/**
 * Output of the pure computation (`computeTraverse`, P-02). All
 * values full precision (§5.4). The application layer (P-03) maps
 * this onto a `TraverseRun` for storage.
 */
export interface TraverseComputeOutput {
  /** Angular misclosure in degrees; null when not measurable (§5.2). */
  angularMisclosure: number | null;
  /**
   * Angle correction applied to each effective angle, in degrees:
   * `−e_a / m` for a closed traverse, `+e_a / m` for a link traverse
   * (m = number of legs — see the `computeTraverse` sign note; the
   * spec §5.2 formula is per-type since the P-02 amendment and
   * agrees with this). 0 when no angular closure was measured.
   */
  angleCorrectionDeg: number;
  /** Linear misclosure components in metres (§5.2). */
  linearMisclosureE: number;
  linearMisclosureN: number;
  /** Linear misclosure magnitude in metres. */
  linearMisclosure: number;
  /**
   * Relative precision as a plain number (e.g. `8500` means 1:8,500);
   * null when the linear misclosure is effectively zero ("perfect").
   */
  relativePrecision: number | null;
  /** "Exceeds the default tolerances" flag (D-43). */
  exceedsTolerance: boolean;
  /** Total traverse length in metres (sum of leg distances). */
  totalLength: number;
  /** Corrected azimuth of each leg, in leg order, [0, 360). */
  legAzimuths: number[];
  /**
   * Per-station corrections in walk order (§5.2): compass
   * corrections for the compass method; for least squares,
   * adjusted − unadjusted per station (batch7).
   */
  corrections: TraverseStationCorrection[];
  /** Adjusted coordinates, one per station in walk order (§5.2). */
  adjustedCoordinates: TraverseStationCoordinate[];
  /** Pre-adjustment coordinates, one per station in walk order (§5.2). */
  unadjustedCoordinates: TraverseStationCoordinate[];
  /** Present only on the least-squares output (batch7). */
  leastSquares?: TraverseLeastSquaresStats;
}

// ---------------------------------------------------------------------------
// Named errors (D-49, §5.3) — pure-layer subset
// ---------------------------------------------------------------------------

/**
 * Named degenerate-input errors for the pure layer. Every pure
 * function throws `TraverseError` with one of these codes — never a
 * silent value. The application layer converts them to `Result`
 * errors (P-03). The remaining §5.3 errors need a database
 * (`control point not found`, `leg does not match its observation`,
 * `traverse requires a projected CRS`, `result outside CRS family
 * range`, `traverse run already applied`, `code already exists`)
 * and are raised by P-03, not here.
 */
export const TRAVERSE_ERROR_CODES = [
  "traverse-too-few-stations",
  "duplicate-station-code",
  "legs-not-chained",
  "leg-distance-not-positive",
  "interior-angle-out-of-range",
  "closing-azimuth-for-closed",
  "closing-station-angle-for-closed",
  "invalid-input",
] as const;
export type TraverseErrorCode = (typeof TRAVERSE_ERROR_CODES)[number];

export class TraverseError extends Error {
  readonly code: TraverseErrorCode;

  constructor(code: TraverseErrorCode, message: string) {
    super(message);
    this.name = "TraverseError";
    this.code = code;
  }
}

// ---------------------------------------------------------------------------
// Limits and tolerances (§5.2, §5.4, D-43, D-50)
// ---------------------------------------------------------------------------

/** Leg cap (D-50). */
export const MAX_TRAVERSE_LEGS = 1000;
/** Default angular tolerance: 30 arc-seconds per √n (D-43). */
export const TRAVERSE_ANGULAR_TOLERANCE_ARCSEC_PER_SQRT_N = 30;
/** Default linear tolerance: relative precision 1:5,000 (D-43). */
export const TRAVERSE_LINEAR_TOLERANCE_RATIO = 5000;
/**
 * "Effectively zero" for the linear misclosure: below this the
 * relative precision is reported as perfect (`null`) instead of an
 * absurd 1:10¹⁶ from floating-point noise. 1e-9 m — the same slack
 * COGO uses (`EPS` in `lib/cogo.ts`) — far below the 1 mm test
 * tolerance (§5.4), so it can never mask a real misclosure.
 */
export const TRAVERSE_ZERO_EPS_M = 1e-9;
