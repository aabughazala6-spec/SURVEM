/**
 * Computed-run consistency validation — SURVEM-PS-12 P-07 fix
 * round (M1/M2).
 *
 * A stored/computed leveling run is a claim: these setups and
 * benchmarks produced these results. Before this module,
 * `saveLevelingRun` trusted that claim and the sync converter
 * transported it after field-shape checks only — a fabricated
 * run (invented adjusted elevations, a misclosure that never
 * happened) saved, synced and applied as if measured.
 *
 * `validateComputedLevelingRun` re-derives the claim: it
 * recomputes from the run's own type/benchmarks/setups with
 * the pure engine and requires every recorded result —
 * misclosure, total distance, distribution method, tolerance,
 * exceeds flag, corrections and both elevation lists, codes
 * and turning-point flags included — to match the
 * recomputation within transport precision (see sameNumber:
 * Postgres prints double columns at 15 significant digits, so
 * a cloud round-trip legitimately differs by nanometres;
 * PS-12 live P-08 found bit-identity refusing its own run). The declared warnings
 * must equal exactly what the height kind and adjusted
 * elevations imply (FR-06 unknown-kind + apply-range, P-07
 * m5), and `datasetVersion` must be a positive integer not
 * ahead of the dataset's current version when the caller
 * knows it (save path; sync has no current version to compare
 * and passes none).
 *
 * Shared by save (M1) and both sync directions (M2) so the
 * three gates can never drift. Returns named refusal strings;
 * an empty list means the run is exactly what its inputs
 * compute.
 */

import { computeLevelingRun } from "./leveling";
import {
  HEIGHT_KINDS,
  type HeightKind,
} from "./types";
import {
  LEVELING_DISTRIBUTION_METHODS,
  LEVELING_TYPES,
  LevelingError,
  levelingWarningsFor,
  type LevelingRun,
  type LevelingSetup,
  type LevelingStationCorrection,
  type LevelingStationElevation,
} from "./leveling-types";

/**
 * The fields of a run the recomputation judges — everything a
 * `ComputedLevelingRun` carries except identity/context the
 * caller assigns (dataset, CRS, timestamps, status).
 */
export interface LevelingRunClaim {
  type: LevelingRun["type"];
  startCode: string;
  startElevationM: number;
  closingCode: string;
  closingElevationM: number;
  heightKind: HeightKind;
  setups: LevelingSetup[];
  misclosureM: number;
  totalDistanceM: number | null;
  distributionMethod: LevelingRun["distributionMethod"];
  toleranceM: number;
  exceedsTolerance: boolean;
  corrections: LevelingStationCorrection[];
  adjustedElevations: LevelingStationElevation[];
  unadjustedElevations: LevelingStationElevation[];
  warnings: string[];
  datasetVersion: number;
}

export interface ValidateComputedLevelingRunOptions {
  /**
   * The dataset's current version (save path): a run computed
   * against a FUTURE version is fabricated — versions only
   * move forward. Older is legitimate (compute, then other
   * writes, then save).
   */
  currentDatasetVersion?: number;
}

/**
 * Transport-precision equality: |a-b| <= 1e-12 * max(1,|a|,|b|)
 * — sub-micron even at the ±1,000,000 m input bound, so a
 * fabricated result at any surveying significance (0.1 mm+)
 * still refuses, while Postgres' 15-significant-digit double
 * output on the cloud round-trip passes.
 */
function sameNumber(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(a), Math.abs(b));
}

function sameStations(
  recorded: readonly LevelingStationElevation[],
  recomputed: readonly LevelingStationElevation[],
): boolean {
  return (
    recorded.length === recomputed.length &&
    recorded.every(
      (station, i) =>
        station.code === recomputed[i].code &&
        sameNumber(station.elevationM, recomputed[i].elevationM) &&
        station.isTurningPoint === recomputed[i].isTurningPoint,
    )
  );
}

function sameCorrections(
  recorded: readonly LevelingStationCorrection[],
  recomputed: readonly LevelingStationCorrection[],
): boolean {
  return (
    recorded.length === recomputed.length &&
    recorded.every(
      (entry, i) =>
        entry.code === recomputed[i].code &&
        sameNumber(entry.correctionM, recomputed[i].correctionM) &&
        entry.isTurningPoint === recomputed[i].isTurningPoint,
    )
  );
}

/**
 * Judge a computed run against its own inputs. Every problem
 * is a named refusal string; the caller decides the envelope
 * (save: `ValidationResult` errors; sync: `SyncError`).
 */
export function validateComputedLevelingRun(
  run: LevelingRunClaim,
  options: ValidateComputedLevelingRunOptions = {},
): string[] {
  const errors: string[] = [];
  const inconsistent =
    "leveling run results do not match recomputation from its setups and benchmarks";

  if (!(LEVELING_TYPES as readonly string[]).includes(run.type)) {
    errors.push("leveling type must be link or closed");
  }
  if (!(HEIGHT_KINDS as readonly string[]).includes(run.heightKind)) {
    errors.push("height kinds must not be mixed in a leveling run");
  }
  if (
    !(LEVELING_DISTRIBUTION_METHODS as readonly string[]).includes(
      run.distributionMethod,
    )
  ) {
    errors.push(inconsistent);
  }
  if (
    !Number.isInteger(run.datasetVersion) ||
    run.datasetVersion < 1
  ) {
    errors.push("datasetVersion must be a positive integer");
  } else if (
    options.currentDatasetVersion !== undefined &&
    run.datasetVersion > options.currentDatasetVersion
  ) {
    errors.push(
      "leveling run datasetVersion is ahead of the dataset version",
    );
  }
  if (errors.length > 0) return errors;

  let output;
  try {
    output = computeLevelingRun({
      type: run.type,
      startCode: run.startCode,
      startElevationM: run.startElevationM,
      closingCode: run.closingCode,
      closingElevationM: run.closingElevationM,
      setups: run.setups.map((setup) => ({
        fromCode: setup.fromCode,
        toCode: setup.toCode,
        backsightM: setup.backsightM,
        foresightM: setup.foresightM,
        ...(setup.distanceM !== undefined
          ? { distanceM: setup.distanceM }
          : {}),
        intermediates: setup.intermediates,
      })),
    });
  } catch (caught) {
    if (caught instanceof LevelingError) {
      // The inputs themselves are degenerate (unchained,
      // duplicate, blank/over-long code, out of bounds…):
      // the pure layer's named refusal is the verdict.
      return [caught.message];
    }
    throw caught;
  }

  // Matching results (M1/M2): lengths, codes, flags and every
  // number within transport precision — a fabricated elevation, a
  // distribution method that disagrees with the distances, a
  // misclosure/tolerance/exceeds trio that disagrees with
  // itself, all land here.
  const resultsMatch =
    sameNumber(run.misclosureM, output.misclosureM) &&
    ((run.totalDistanceM === null && output.totalDistanceM === null) ||
      (run.totalDistanceM !== null &&
        output.totalDistanceM !== null &&
        sameNumber(run.totalDistanceM, output.totalDistanceM))) &&
    run.distributionMethod === output.distributionMethod &&
    sameNumber(run.toleranceM, output.toleranceM) &&
    run.exceedsTolerance === output.exceedsTolerance &&
    sameCorrections(run.corrections, output.corrections) &&
    sameStations(run.adjustedElevations, output.adjustedElevations) &&
    sameStations(run.unadjustedElevations, output.unadjustedElevations);
  if (!resultsMatch) {
    errors.push(inconsistent);
  }

  // Declared warnings must be exactly the implied set (M1):
  // an unknown height kind without its warning, a known kind
  // carrying one, an out-of-apply-range station undeclared,
  // or an invented warning are all refusals.
  const expectedWarnings = levelingWarningsFor(
    run.heightKind,
    output.adjustedElevations,
  );
  const warningsMatch =
    Array.isArray(run.warnings) &&
    run.warnings.length === expectedWarnings.length &&
    run.warnings.every(
      (warning, i) => warning === expectedWarnings[i],
    );
  if (!warningsMatch) {
    errors.push(
      "leveling run warnings do not match its height kind and adjusted elevations",
    );
  }
  return errors;
}
