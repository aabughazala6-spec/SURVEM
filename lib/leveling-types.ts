/**
 * Leveling types — SURVEM-PS-12 P-02 (§4, decisions D-137–D-150,
 * approved 2026-12-14).
 *
 * Pure types only: no Dexie, no data layer, no store. The pure
 * functions in `lib/leveling.ts` take plain elevations and staff
 * readings and return plain numbers — they never see a `projectId`
 * or `datasetId`. The stored run record `LevelingRun` (§4.2) is
 * defined here for the application layer (`computeLeveling` /
 * `saveLevelingRun`, P-03) to fill in; the Dexie table itself
 * lands in P-03 (schema v10).
 *
 * Conventions (§5.4): elevations and staff readings are metres,
 * full IEEE-754 double precision — rounding is display-only.
 * Degenerate inputs throw a named `LevelingError` (FR-08).
 */

import type { HeightKind } from "./types";

/** Run kinds in scope (D-137): link or closed loop. Open/spur is out. */
export const LEVELING_TYPES = ["link", "closed"] as const;
export type LevelingType = (typeof LEVELING_TYPES)[number];

/** Run lifecycle (D-144): computed on evaluation, applied once. */
export const LEVELING_RUN_STATUSES = ["computed", "applied"] as const;
export type LevelingRunStatus = (typeof LEVELING_RUN_STATUSES)[number];

/**
 * Misclosure distribution rule recorded on every run (D-138):
 * proportional to setup distance when every setup carries one,
 * otherwise equal per setup.
 */
export const LEVELING_DISTRIBUTION_METHODS = ["distance", "equal"] as const;
export type LevelingDistributionMethod =
  (typeof LEVELING_DISTRIBUTION_METHODS)[number];

// ---------------------------------------------------------------------------
// Setup — §4.1
// ---------------------------------------------------------------------------

/** One intermediate sight (D-139): observed from a setup's HI, no closure role. */
export interface LevelingIntermediate {
  code: string;
  /** Staff reading in metres, finite. */
  readingM: number;
}

/**
 * One instrument setup (§4.1): backsight on `fromCode`, foresight
 * on `toCode`, optional intermediate sights and optional setup
 * distance. Consecutive setups must chain (`toCode` of one =
 * `fromCode` of the next — the turning point).
 */
export interface LevelingSetup {
  fromCode: string;
  toCode: string;
  /** Backsight staff reading in metres, finite. */
  backsightM: number;
  /** Foresight staff reading in metres, finite. */
  foresightM: number;
  /** Setup distance in metres, > 0 when present (D-138/D-140). */
  distanceM?: number;
  intermediates: LevelingIntermediate[];
  /**
   * Linked `level` observation (D-141). The pure layer ignores it:
   * matching setup values against the observation is the
   * application layer's job (P-03). Absent = manual entry.
   */
  observationId?: string;
}

/** The numeric setup input to the pure computation (no source link). */
export type LevelingSetupInput = Omit<LevelingSetup, "observationId">;

// ---------------------------------------------------------------------------
// Per-station results — §4.2
// ---------------------------------------------------------------------------

/**
 * One station's cumulative correction (§5.2), full precision:
 * `adjusted = unadjusted + correctionM`. The start station's
 * correction is 0; the closing station's is exactly `-misclosure`.
 * Intermediates carry their setup's correction — the correction
 * of the station the setup's HI hangs from (see `lib/leveling.ts`).
 */
export interface LevelingStationCorrection {
  code: string;
  correctionM: number;
  /** True for turning points (start, setup targets, closing). */
  isTurningPoint: boolean;
}

/** One station's elevation (§4.2), full precision. */
export interface LevelingStationElevation {
  code: string;
  elevationM: number;
  isTurningPoint: boolean;
}

// ---------------------------------------------------------------------------
// Stored run record — §4.2 (Dexie table `levelingRuns`, P-03)
// ---------------------------------------------------------------------------

/**
 * A stored leveling run (§4.2). Creating the record does not bump
 * the dataset version (D-144); applying it does, by exactly 1.
 * `warnings` is a P-02 addition to the §4.2 field list: FR-06
 * requires the `unknown` height-kind warning to be declared, and
 * the record is where a declared warning must survive (the
 * traverse `closingStationAngleDeg` precedent).
 */
export interface LevelingRun {
  /** Record id — referenced from adjusted points' `derivedFrom`. */
  id: string;
  datasetId: string;
  /** Run name, 1–64 chars, unique within the dataset (D-04 pattern). */
  name: string;
  type: LevelingType;
  /** Start benchmark station code. */
  startCode: string;
  /** Known start elevation in metres. */
  startElevationM: number;
  /** Closing benchmark code — same as the start in a closed run. */
  closingCode: string;
  /** Known closing elevation in metres (= start in a closed run). */
  closingElevationM: number;
  /** One height kind for the whole run (D-142); never converted (D-09). */
  heightKind: HeightKind;
  /** Ordered setups (1–1000, D-150) — the walk order is the setup order. */
  setups: LevelingSetup[];
  /** Misclosure `e = computed(closing) − known(closing)` in metres. */
  misclosureM: number;
  /** Sum of setup distances; null when any setup lacks one (D-138). */
  totalDistanceM: number | null;
  distributionMethod: LevelingDistributionMethod;
  /** Declared tolerance limit in metres (D-140) — a flag, not a block. */
  toleranceM: number;
  exceedsTolerance: boolean;
  /** Cumulative corrections, one per station in walk order (§5.2). */
  corrections: LevelingStationCorrection[];
  /** Adjusted elevations, one per station in walk order (§5.2). */
  adjustedElevations: LevelingStationElevation[];
  /** Pre-adjustment elevations, one per station in walk order (§5.2). */
  unadjustedElevations: LevelingStationElevation[];
  /** Declared warnings (FR-06 `unknown` height kind), never silent. */
  warnings: string[];
  status: LevelingRunStatus;
  createdBy: string;
  createdAt: number;
  /** Moves only on the transition to `applied`. */
  updatedAt: number;
  /** Dataset version at compute time (§4.2). */
  datasetVersion: number;
  /** Dataset CRS id at compute time; null when undeclared (FR-07). */
  crs: string | null;
  /** Units are part of the result, not an implicit assumption. */
  units: { distance: "metres" };
  /** Epoch ms of the computation. */
  computedAt: number;
}

// ---------------------------------------------------------------------------
// Pure computation input / output — §5.2
// ---------------------------------------------------------------------------

/**
 * Input to the pure computation (`computeLevelingRun`, P-02).
 * Numbers only: no ids, no point lookups, no Dexie. The
 * application layer (P-03) resolves benchmarks (existing point or
 * typed value, D-142) and enforces the single height kind.
 */
export interface LevelingComputeInput {
  type: LevelingType;
  startCode: string;
  startElevationM: number;
  closingCode: string;
  closingElevationM: number;
  setups: LevelingSetupInput[];
  /**
   * Tolerance coefficient with distances: mm × √K, K in km
   * (D-140 default 12). QA-adjustable in P-05 (D-147).
   */
  toleranceMmPerSqrtKm?: number;
  /** Tolerance coefficient without distances: mm × √n (default 6). */
  toleranceMmPerSqrtSetup?: number;
}

/** Output of the pure computation. All values full precision (§5.4). */
export interface LevelingComputeOutput {
  misclosureM: number;
  totalDistanceM: number | null;
  distributionMethod: LevelingDistributionMethod;
  toleranceM: number;
  exceedsTolerance: boolean;
  corrections: LevelingStationCorrection[];
  adjustedElevations: LevelingStationElevation[];
  unadjustedElevations: LevelingStationElevation[];
}

// ---------------------------------------------------------------------------
// Named errors (FR-08) — pure-layer subset
// ---------------------------------------------------------------------------

/**
 * Named degenerate-input errors for the pure layer. Every pure
 * function throws `LevelingError` with one of these codes — never
 * a silent value. The application layer converts them to `Result`
 * errors (P-03). Errors needing a database (benchmark point not
 * found, height-kind mixing, observation mismatch, already
 * applied, name clash) are raised by P-03, not here.
 */
export const LEVELING_ERROR_CODES = [
  "leveling-too-few-setups",
  "leveling-too-many-setups",
  "duplicate-station-code",
  "setups-not-chained",
  "setup-distance-not-positive",
  "benchmark-code-required",
  "setup-code-required",
  "intermediate-code-required",
  "closing-station-not-start",
  "closing-elevation-mismatch",
  "first-setup-not-start",
  "last-setup-not-closing",
  "leveling-too-many-stations",
  "station-code-too-long",
  "invalid-input",
] as const;
export type LevelingErrorCode = (typeof LEVELING_ERROR_CODES)[number];

export class LevelingError extends Error {
  readonly code: LevelingErrorCode;

  constructor(code: LevelingErrorCode, message: string) {
    super(message);
    this.name = "LevelingError";
    this.code = code;
  }
}

// ---------------------------------------------------------------------------
// Limits and tolerances (D-140, D-150)
// ---------------------------------------------------------------------------

/** Setup cap (D-150). */
export const MAX_LEVELING_SETUPS = 1000;
/**
 * Total-station cap (P-07 m4): turning stations + intermediates.
 * The setup cap alone left intermediates unbounded, so one setup
 * could carry an arbitrarily large station list into storage,
 * sync and export. 10,000 is far above the 1,000-setup bench
 * shape (2,001 stations with one intermediate each).
 */
export const MAX_LEVELING_STATIONS = 10_000;
/** Station-code length bound (P-07 m4): the D-07 point-code rule. */
export const MAX_LEVELING_CODE_LENGTH = 64;
/**
 * Declared input bounds (P-07 M3): generous survey bounds that
 * keep every intermediate sum finite by construction; the pure
 * layer also asserts every output finite, so overflow can never
 * surface as a silent Infinity/NaN result.
 */
export const MAX_LEVELING_ELEVATION_M = 1_000_000;
export const MAX_LEVELING_READING_M = 1_000_000;
export const MAX_LEVELING_DISTANCE_M = 1_000_000;
export const MAX_LEVELING_TOLERANCE_MM = 1000;
/**
 * Apply elevation range (P-07 m5): the point elevation guard
 * (§5.3, -500..9000 m). Adjusted elevations outside it compute
 * and save, but cannot be applied as points — declared as a
 * warning on the run at compute time, never discovered only at
 * apply.
 */
export const LEVELING_APPLY_ELEVATION_RANGE: readonly [number, number] = [
  -500, 9000,
];

/** Declared warning stored on an `unknown` height-kind run (FR-06). */
export const LEVELING_UNKNOWN_HEIGHT_KIND_WARNING =
  "height kind is unknown — adjusted elevations carry an unknown height kind";

/**
 * The exact declared warnings a run with this height kind and
 * these adjusted elevations must carry (FR-06 + P-07 m5), in
 * order. Single definition shared by compute (which writes
 * them) and `validateComputedLevelingRun` (which requires them
 * bit-for-bit), so a fabricated or stripped warning is a named
 * refusal, never silent. Only non-benchmark stations (all but
 * the first/last adjusted entries) can be applied, so only
 * they raise the apply-range warning; the station list is
 * capped at 10 codes with the full count declared.
 */
export function levelingWarningsFor(
  heightKind: HeightKind,
  adjustedElevations: readonly LevelingStationElevation[],
): string[] {
  const warnings: string[] = [];
  if (heightKind === "unknown") {
    warnings.push(LEVELING_UNKNOWN_HEIGHT_KIND_WARNING);
  }
  const [min, max] = LEVELING_APPLY_ELEVATION_RANGE;
  const outside = adjustedElevations
    .slice(1, -1)
    .filter(
      (station) => station.elevationM < min || station.elevationM > max,
    )
    .map((station) => station.code);
  if (outside.length > 0) {
    const shown = outside.slice(0, 10).join(", ");
    const more =
      outside.length > 10 ? ` (+${outside.length - 10} more)` : "";
    warnings.push(
      `adjusted elevations outside the apply range ${min}..${max} m at ${outside.length} station(s): ${shown}${more} — those stations cannot be applied as points`,
    );
  }
  return warnings;
}
/** Default tolerance with distances: 12 mm × √K, K in km (D-140). */
export const LEVELING_TOLERANCE_MM_PER_SQRT_KM = 12;
/** Default tolerance without distances: 6 mm × √n setups (D-140). */
export const LEVELING_TOLERANCE_MM_PER_SQRT_SETUP = 6;
