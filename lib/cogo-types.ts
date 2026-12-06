/**
 * COGO types — SURVEM-PS-04 P-02 (§4).
 *
 * Pure types only: no Dexie, no data layer, no store. The seven pure
 * functions in `lib/cogo.ts` take plain coordinates and return plain
 * numbers — they never see a `projectId` or `datasetId` (§6.3). The
 * context envelope `CogoResult` (§4.1) is defined here for the
 * application layer (`runCogo`, P-03) to fill in.
 */

/** The seven COGO functions (D-25, §4.2). */
export const COGO_FUNCTIONS = [
  "inverse",
  "forward",
  "angle",
  "bearingBearing",
  "distanceDistance",
  "offset",
  "polygon",
] as const;
export type CogoFunction = (typeof COGO_FUNCTIONS)[number];

/** A plain plane coordinate in the Dataset's projected CRS (metres). */
export interface CogoPoint {
  easting: number;
  northing: number;
}

/**
 * A coordinate that may carry an elevation. `SurveyPoint` satisfies
 * this shape, so a stored point can be passed straight to the pure
 * functions; `elevation: null` means "2D only".
 */
export interface CogoPointInput extends CogoPoint {
  elevation?: number | null;
}

/**
 * Named degenerate-input errors (D-33, §5.3). Every pure function
 * throws `CogoError` with one of these codes — never a silent value.
 * The application layer converts them to `Result` errors (P-03).
 */
export const COGO_ERROR_CODES = [
  "coincident-points",
  "distance-not-positive",
  "parallel-bearings",
  "intersection-behind-station",
  "circles-do-not-intersect",
  "polygon-too-few-vertices",
  "degenerate-polygon",
  "self-intersecting-polygon",
  "polygon-too-many-vertices",
  "invalid-angle",
  "invalid-input",
] as const;
export type CogoErrorCode = (typeof COGO_ERROR_CODES)[number];

export class CogoError extends Error {
  readonly code: CogoErrorCode;

  constructor(code: CogoErrorCode, message: string) {
    super(message);
    this.name = "CogoError";
    this.code = code;
  }
}

// ---------------------------------------------------------------------------
// Function inputs / outputs (§4.2)
// ---------------------------------------------------------------------------

/** `inverse(from, to)` — horizontal distance + azimuth (§5.2). */
export interface InverseOutput {
  /** Horizontal distance in metres. */
  distance: number;
  /** Azimuth in decimal degrees, normalized to [0, 360) (D-26). */
  azimuth: number;
  /** Vertical difference in metres — only when both points have elevations (D-32). */
  deltaH?: number;
  /** 3D distance in metres — only when both points have elevations (D-32). */
  distance3d?: number;
}

/** `forward(from, azimuth, distance)` — a new coordinate (§5.2). */
export type ForwardOutput = CogoPoint;

/** `angle(at, from, to)` — clockwise angle at the vertex, 0–360° (§5.2). */
export interface AngleOutput {
  angle: number;
}

/** `bearingBearing(p1, az1, p2, az2)` — the intersection coordinate (§5.2). */
export type BearingBearingOutput = CogoPoint;

/**
 * `distanceDistance(p1, r1, p2, r2)` — one solution (tangent) or two
 * (D-25). The caller (user) picks which one to save.
 */
export interface DistanceDistanceOutput {
  solutions: CogoPoint[];
}

/** `offset(from, azimuth, signedDistance)` — a new coordinate (§5.2). */
export type OffsetOutput = CogoPoint;

/** `polygon(vertices)` — area, perimeter, centroid (§5.2, D-34). */
export interface PolygonOutput {
  /** Reported area in m², always positive (absolute shoelace). */
  area: number;
  /** Perimeter in metres (closed ring). */
  perimeter: number;
  /** Centroid (E, N) — identical for CW and CCW input. */
  centroid: CogoPoint;
}

// ---------------------------------------------------------------------------
// Result context envelope (§4.1) — filled in by the application layer
// ---------------------------------------------------------------------------

/**
 * A COGO result carries its full context (§4.1): function, inputs as
 * entered, dataset + version at compute time, CRS id, units, and the
 * full-precision outputs. Results are computed on demand and never
 * stored (D-27); this type is the shape `runCogo` returns in P-03.
 */
export interface CogoResult<Out = unknown> {
  function: CogoFunction;
  datasetId: string;
  /** Dataset version at compute time. */
  datasetVersion: number;
  /** CRS id of the Dataset at compute time (projected only, D-30). */
  crs: string;
  /** Units are part of the result, not an implicit assumption. */
  units: { distance: "metres"; angle: "degrees" };
  /** Inputs as entered: source point codes + values. */
  inputs: Record<string, unknown>;
  /** Full-precision outputs (§5.4). */
  outputs: Out;
  /** Epoch ms of the computation — display only; the result is not stored. */
  computedAt: number;
}

// ---------------------------------------------------------------------------
// Precision, tolerances, limits (§5.4, D-29, D-36)
// ---------------------------------------------------------------------------

/** Test tolerance for distances and coordinates: 1 mm (§5.4). */
export const COGO_DISTANCE_TOLERANCE_M = 0.001;
/** Test tolerance for angles: 0.0003° ≈ 1 arc-second (§5.4). */
export const COGO_ANGLE_TOLERANCE_DEG = 0.0003;
/** Polygon vertex cap (D-36). */
export const MAX_POLYGON_VERTICES = 50000;

/** Display decimals (§5.4) — display only; stored values stay full precision. */
export const COGO_DISPLAY_DECIMALS = {
  distance: 3,
  azimuth: 4,
  area: 3,
  coordinate: 3,
} as const;
