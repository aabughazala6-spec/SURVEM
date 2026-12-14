/**
 * Leveling pure functions — SURVEM-PS-12 P-02 (§5.2, FR-01).
 *
 * Deterministic HI-method leveling math, written by hand — no
 * library, no Dexie, no data layer. These functions take numbers
 * and return numbers; scope, permissions, benchmark resolution
 * and freezing are checked by the application layer (P-03).
 *
 * Method (§5.2): per setup, `HI = elevation(from) + backsight`,
 * `elevation(to) = HI − foresight`, intermediates `HI − reading`
 * (no closure role). Misclosure `e = computed(closing) −
 * known(closing)`; the station correction after setup k is
 * cumulative, `c_k = −e × (cumulative weight / total weight)`,
 * weight = setup distance when every setup carries one, else 1
 * per setup (D-138, recorded on the run).
 *
 * Declared interpretation — intermediates: an intermediate hangs
 * from its setup's HI, and that HI hangs from the setup's
 * `fromCode` station, so the intermediate takes that station's
 * cumulative correction (`c_{k−1}` for setup k), i.e. adjusted
 * intermediate = adjusted HI − reading. That is the spec's
 * "تصحيح وقفتها" (its setup's correction) read through the HI
 * method; the alternative `c_k` would hang the sight from the
 * foresight station it was never observed from.
 *
 * Declared correction invariant: corrections are CUMULATIVE per
 * station (§5.2 formula), so the sum of all station corrections
 * is not `−e` — the properties that hold exactly are the closing
 * station's correction (`= −e`, ratio exactly 1) and the sum of
 * the per-setup correction increments (`= −e` telescopically).
 * Same resolution as the traverse compass corrections
 * (`lib/traverse.ts` AC-06 note); §5.1's "sum of corrections"
 * is read as the sum of the distributed increments. The closing
 * adjusted elevation is forced to the known value exactly (the
 * unadjusted-plus-correction sum can differ by one ulp).
 */

import { normalizeStationCode } from "./traverse";
import {
  LEVELING_TOLERANCE_MM_PER_SQRT_KM,
  LEVELING_TOLERANCE_MM_PER_SQRT_SETUP,
  LEVELING_TYPES,
  LevelingError,
  MAX_LEVELING_CODE_LENGTH,
  MAX_LEVELING_DISTANCE_M,
  MAX_LEVELING_ELEVATION_M,
  MAX_LEVELING_READING_M,
  MAX_LEVELING_SETUPS,
  MAX_LEVELING_STATIONS,
  MAX_LEVELING_TOLERANCE_MM,
  type LevelingComputeInput,
  type LevelingComputeOutput,
  type LevelingStationCorrection,
  type LevelingStationElevation,
} from "./leveling-types";

export { normalizeStationCode };

function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new LevelingError(
      "invalid-input",
      `${name} must be a finite number`,
    );
  }
}

/**
 * Finite + within the declared supported bound (P-07 M3): an
 * out-of-bound input is a named `invalid-input` refusal up
 * front, never an overflowed Infinity/NaN result downstream.
 */
function assertBounded(value: number, name: string, maxAbs: number): void {
  assertFinite(value, name);
  if (Math.abs(value) > maxAbs) {
    throw new LevelingError(
      "invalid-input",
      `${name} is outside the supported range`,
    );
  }
}

function requireCode(
  code: string,
  errorCode: "benchmark-code-required" | "setup-code-required" | "intermediate-code-required",
  message: string,
): void {
  if (typeof code !== "string" || code.trim().length === 0) {
    throw new LevelingError(errorCode, message);
  }
  if (code.trim().length > MAX_LEVELING_CODE_LENGTH) {
    throw new LevelingError(
      "station-code-too-long",
      `station code must be at most ${MAX_LEVELING_CODE_LENGTH} characters`,
    );
  }
}

/** Normalize −0 to 0 so stored results never carry a signed zero. */
function cleanZero(value: number): number {
  return value === 0 ? 0 : value;
}

/**
 * `derivedFrom` encoding for an adjusted point: `lvl:<runId>:
 * <stationCode>:v=<datasetVersion>` — the traverse `trav:` pattern,
 * version at compute time.
 */
export function encodeLevelingDerivedFrom(
  runId: string,
  stationCode: string,
  datasetVersion: number,
): string {
  return `lvl:${runId}:${stationCode}:v=${datasetVersion}`;
}

// ---------------------------------------------------------------------------
// Input validation (FR-08 — pure-layer subset)
// ---------------------------------------------------------------------------

function validateLevelingInput(input: LevelingComputeInput): void {
  if (!(LEVELING_TYPES as readonly string[]).includes(input.type)) {
    throw new LevelingError(
      "invalid-input",
      "leveling type must be link or closed",
    );
  }
  requireCode(
    input.startCode,
    "benchmark-code-required",
    "benchmark station code is required",
  );
  requireCode(
    input.closingCode,
    "benchmark-code-required",
    "benchmark station code is required",
  );
  assertBounded(
    input.startElevationM,
    "start elevation",
    MAX_LEVELING_ELEVATION_M,
  );
  assertBounded(
    input.closingElevationM,
    "closing elevation",
    MAX_LEVELING_ELEVATION_M,
  );
  for (const coefficient of [
    input.toleranceMmPerSqrtKm,
    input.toleranceMmPerSqrtSetup,
  ]) {
    if (coefficient !== undefined) {
      assertBounded(
        coefficient,
        "leveling tolerance",
        MAX_LEVELING_TOLERANCE_MM,
      );
      if (coefficient <= 0) {
        throw new LevelingError(
          "invalid-input",
          "leveling tolerance must be positive",
        );
      }
    }
  }
  const { setups } = input;
  if (setups.length < 1) {
    throw new LevelingError(
      "leveling-too-few-setups",
      "leveling needs at least 1 setup",
    );
  }
  if (setups.length > MAX_LEVELING_SETUPS) {
    throw new LevelingError(
      "leveling-too-many-setups",
      `leveling has more than ${MAX_LEVELING_SETUPS} setups`,
    );
  }
  // Total-station cap (P-07 m4): turning stations (setups + 1)
  // plus every intermediate, bounded as one list.
  const stationCount =
    setups.length +
    1 +
    setups.reduce((sum, setup) => sum + setup.intermediates.length, 0);
  if (stationCount > MAX_LEVELING_STATIONS) {
    throw new LevelingError(
      "leveling-too-many-stations",
      `leveling has more than ${MAX_LEVELING_STATIONS} stations`,
    );
  }
  // Closed loop returns to the start benchmark with its elevation
  // (§5.2: known = start); a different closing code or elevation
  // is a named refusal, never silently replaced.
  if (input.type === "closed") {
    if (
      normalizeStationCode(input.closingCode) !==
      normalizeStationCode(input.startCode)
    ) {
      throw new LevelingError(
        "closing-station-not-start",
        "closing station must be the start station in a closed leveling run",
      );
    }
    if (input.closingElevationM !== input.startElevationM) {
      throw new LevelingError(
        "closing-elevation-mismatch",
        "closing elevation must equal the start elevation in a closed leveling run",
      );
    }
  }
  for (const setup of setups) {
    requireCode(
      setup.fromCode,
      "setup-code-required",
      "setup station code is required",
    );
    requireCode(
      setup.toCode,
      "setup-code-required",
      "setup station code is required",
    );
    assertBounded(setup.backsightM, "backsight reading", MAX_LEVELING_READING_M);
    assertBounded(setup.foresightM, "foresight reading", MAX_LEVELING_READING_M);
    if (setup.distanceM !== undefined) {
      assertBounded(setup.distanceM, "setup distance", MAX_LEVELING_DISTANCE_M);
      if (setup.distanceM <= 0) {
        throw new LevelingError(
          "setup-distance-not-positive",
          "setup distance must be positive",
        );
      }
    }
    for (const intermediate of setup.intermediates) {
      requireCode(
        intermediate.code,
        "intermediate-code-required",
        "intermediate station code is required",
      );
      assertBounded(
        intermediate.readingM,
        "intermediate reading",
        MAX_LEVELING_READING_M,
      );
    }
  }
  // The walk starts at the start benchmark and ends at the
  // closing benchmark, under station identity (trim + case-fold,
  // the traverse M2 rule): without this tie a record could label
  // one station's elevation with another station's code.
  if (
    normalizeStationCode(setups[0].fromCode) !==
    normalizeStationCode(input.startCode)
  ) {
    throw new LevelingError(
      "first-setup-not-start",
      "first setup must start at the start station",
    );
  }
  if (
    normalizeStationCode(setups[setups.length - 1].toCode) !==
    normalizeStationCode(input.closingCode)
  ) {
    throw new LevelingError(
      "last-setup-not-closing",
      "last setup must end at the closing station",
    );
  }
  // Chaining: each setup's toCode is the next setup's fromCode
  // (the turning point legitimately repeats there, FR-08).
  for (let i = 0; i < setups.length - 1; i++) {
    if (
      normalizeStationCode(setups[i].toCode) !==
      normalizeStationCode(setups[i + 1].fromCode)
    ) {
      throw new LevelingError(
        "setups-not-chained",
        "setups are not chained",
      );
    }
  }
  // Station identity uniqueness: turning stations are distinct
  // except the closed loop's final repeat of the start; an
  // intermediate code colliding with any station (or another
  // intermediate) is the FR-08 duplicate. A link run whose
  // closing station repeats an earlier turning station is a
  // duplicate too — one code, one adjusted elevation.
  const turningCodes = [
    setups[0].fromCode,
    ...setups.map((setup) => setup.toCode),
  ];
  const distinctTurning =
    input.type === "closed" ? turningCodes.slice(0, -1) : turningCodes;
  const identities = new Set<string>();
  for (const code of distinctTurning) {
    const identity = normalizeStationCode(code);
    if (identities.has(identity)) {
      throw new LevelingError(
        "duplicate-station-code",
        "duplicate station code",
      );
    }
    identities.add(identity);
  }
  for (const setup of setups) {
    for (const intermediate of setup.intermediates) {
      const identity = normalizeStationCode(intermediate.code);
      if (identities.has(identity)) {
        throw new LevelingError(
          "duplicate-station-code",
          "duplicate station code",
        );
      }
      identities.add(identity);
    }
  }
}

// ---------------------------------------------------------------------------
// computeLevelingRun — HI walk, misclosure, distribution (§5.2)
// ---------------------------------------------------------------------------

/**
 * Evaluate a leveling run: HI walk for unadjusted elevations,
 * misclosure against the known closing elevation, cumulative
 * distribution by distance (all setups) or equally per setup,
 * tolerance flag (12 mm√K / 6 mm√n, D-140 — information, never a
 * block). Station order in every result list: start, then per
 * setup its intermediates in listed order, then its turning
 * station; the closing station is last.
 */
export function computeLevelingRun(
  input: LevelingComputeInput,
): LevelingComputeOutput {
  validateLevelingInput(input);
  const { setups } = input;
  const n = setups.length;

  // --- Unadjusted HI walk (§5.2) ---
  const unadjustedElevations: LevelingStationElevation[] = [
    {
      code: setups[0].fromCode.trim(),
      elevationM: input.startElevationM,
      isTurningPoint: true,
    },
  ];
  // Turning-station unadjusted elevations, index 0 = start.
  const turningUnadjusted: number[] = [input.startElevationM];
  let current = input.startElevationM;
  for (const setup of setups) {
    const hi = current + setup.backsightM;
    for (const intermediate of setup.intermediates) {
      unadjustedElevations.push({
        code: intermediate.code.trim(),
        elevationM: hi - intermediate.readingM,
        isTurningPoint: false,
      });
    }
    current = hi - setup.foresightM;
    turningUnadjusted.push(current);
    unadjustedElevations.push({
      code: setup.toCode.trim(),
      elevationM: current,
      isTurningPoint: true,
    });
  }

  // --- Misclosure and distribution rule (D-138) ---
  const misclosureM = cleanZero(current - input.closingElevationM);
  const allDistances = setups.every(
    (setup) => setup.distanceM !== undefined,
  );
  const distributionMethod = allDistances ? "distance" : "equal";
  const weights = setups.map((setup) =>
    allDistances ? (setup.distanceM as number) : 1,
  );
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const totalDistanceM = allDistances ? totalWeight : null;

  // Cumulative correction per turning station; index 0 = start (0),
  // index n = closing (exactly −e: cumulative/total is exactly 1).
  const turningCorrections: number[] = [0];
  let cumulativeWeight = 0;
  for (let k = 0; k < n; k++) {
    cumulativeWeight += weights[k];
    turningCorrections.push(
      cleanZero(-misclosureM * (cumulativeWeight / totalWeight)),
    );
  }

  // --- Tolerance flag (D-140): 12 mm√K with distances, else 6 mm√n ---
  const toleranceM =
    totalDistanceM !== null
      ? ((input.toleranceMmPerSqrtKm ??
          LEVELING_TOLERANCE_MM_PER_SQRT_KM) /
          1000) *
        Math.sqrt(totalDistanceM / 1000)
      : ((input.toleranceMmPerSqrtSetup ??
          LEVELING_TOLERANCE_MM_PER_SQRT_SETUP) /
          1000) *
        Math.sqrt(n);
  const exceedsTolerance = Math.abs(misclosureM) > toleranceM;

  // --- Corrections + adjusted elevations, walk order ---
  const corrections: LevelingStationCorrection[] = [
    {
      code: setups[0].fromCode.trim(),
      correctionM: 0,
      isTurningPoint: true,
    },
  ];
  const adjustedElevations: LevelingStationElevation[] = [
    {
      code: setups[0].fromCode.trim(),
      elevationM: input.startElevationM,
      isTurningPoint: true,
    },
  ];
  let cursor = 1; // index into unadjustedElevations
  for (let k = 0; k < n; k++) {
    const setup = setups[k];
    // Intermediates take their setup's correction: the cumulative
    // correction of the station the HI hangs from (declared above).
    for (const intermediate of setup.intermediates) {
      const correctionM = turningCorrections[k];
      corrections.push({
        code: intermediate.code.trim(),
        correctionM,
        isTurningPoint: false,
      });
      adjustedElevations.push({
        code: intermediate.code.trim(),
        elevationM: unadjustedElevations[cursor].elevationM + correctionM,
        isTurningPoint: false,
      });
      cursor += 1;
    }
    const correctionM = turningCorrections[k + 1];
    corrections.push({
      code: setup.toCode.trim(),
      correctionM,
      isTurningPoint: true,
    });
    adjustedElevations.push({
      code: setup.toCode.trim(),
      // Closing adjusted = known exactly (§5.1); every other
      // station is unadjusted + its cumulative correction.
      elevationM:
        k === n - 1
          ? input.closingElevationM
          : turningUnadjusted[k + 1] + correctionM,
      isTurningPoint: true,
    });
    cursor += 1;
  }

  // Output assertion (P-07 M3): with the declared input bounds
  // every value is finite by construction; this belt-and-braces
  // check makes a silent Infinity/NaN result impossible even if
  // the bounds are ever loosened.
  const outputsFinite =
    Number.isFinite(misclosureM) &&
    (totalDistanceM === null || Number.isFinite(totalDistanceM)) &&
    Number.isFinite(toleranceM) &&
    corrections.every((entry) => Number.isFinite(entry.correctionM)) &&
    adjustedElevations.every((entry) => Number.isFinite(entry.elevationM)) &&
    unadjustedElevations.every((entry) =>
      Number.isFinite(entry.elevationM),
    );
  if (!outputsFinite) {
    throw new LevelingError(
      "invalid-input",
      "leveling result is not finite — inputs are outside the supported range",
    );
  }

  return {
    misclosureM,
    totalDistanceM,
    distributionMethod,
    toleranceM,
    exceedsTolerance,
    corrections,
    adjustedElevations,
    unadjustedElevations,
  };
}
