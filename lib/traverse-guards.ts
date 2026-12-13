/**
 * Traverse shared guards — SURVEM-PS-05 P-03 (§6.3).
 *
 * Split out of `lib/traverse-runs.ts` by the 500-line rule. The
 * application layer (`computeTraverse` in lib/traverse-runs.ts)
 * calls these; the pure layer never sees them.
 *
 * Judgment calls (spec-silent — see the P-03 report):
 * - §4.3 says every leg station code "must be an `active` point in
 *   this Dataset", while the §5.3 error table names a not-found error
 *   only for control points. The guard enforces §4.3 literally: a
 *   missing/archived intermediate station fails with the COGO-style
 *   `point code "X" not found in dataset <id>` message, while a
 *   missing control point fails with the spec's `control point not
 *   found`.
 * - The leg/observation match tolerance is the §5.4 test tolerance
 *   (0.0003° / 1 mm): the leg values are derived from the
 *   observation by the same formulas, so anything beyond that is a
 *   different measurement, not rounding.
 */

import type { SurvemDb } from "./db";
import { TraverseError, type TraverseLeg } from "./traverse-types";
import {
  normalizeStationCode,
  rawCircleReadingToInteriorAngle,
  reduceSlopeDistance,
} from "./traverse";
import type { Dataset, SurveyPoint } from "./types";

/** The exact error for a geographic or missing dataset CRS (§5.3, D-30). */
export const TRAVERSE_PROJECTED_CRS_ERROR =
  "traverse requires a projected CRS";

/**
 * Leg/observation match tolerance (§5.4 test tolerance): the leg
 * values are derived from the observation by the same formulas, so
 * anything beyond 0.0003° / 1 mm is a different measurement.
 */
const LEG_OBSERVATION_ANGLE_TOLERANCE_DEG = 0.0003;
const LEG_OBSERVATION_DISTANCE_TOLERANCE_M = 0.001;

// ---------------------------------------------------------------------------

// Shared guards
// ---------------------------------------------------------------------------

/**
 * The dataset must declare a projected CRS (D-30). Geographic
 * (`wgs84-geographic`) or missing CRS is rejected with the spec's
 * exact traverse error — degrees are not metres. (Same rule as
 * COGO's `requireProjectedCrs`, with the traverse error string.)
 */
export function requireTraverseProjectedCrs(
  dataset: Dataset,
): { ok: true; value: string } | { ok: false; errors: string[] } {
  if (
    dataset.crs === undefined ||
    dataset.crs.family === "wgs84-geographic"
  ) {
    return { ok: false, errors: [TRAVERSE_PROJECTED_CRS_ERROR] };
  }
  return { ok: true, value: dataset.crs.id };
}

/**
 * Batch-resolve station codes to their active points in this
 * dataset (P-07 review m1): ONE indexed query for every unique
 * code instead of two Dexie round-trips per leg — station
 * resolution was ~99% of the 1,000-leg app-layer time (2,000
 * queries; see docs/PS-05-TRAVERSE-BENCHMARK.md). Codes are matched
 * under station identity (trim + case-fold, M2; point codes are
 * unique within a dataset under that identity, D-07), and the
 * returned map is keyed by that identity. A code with no active
 * point in this dataset is simply absent from the map — the caller
 * raises the role-appropriate not-found error (control vs
 * intermediate), preserving the existing error precedence.
 */
export async function resolveStationPoints(
  dbInstance: SurvemDb,
  datasetId: string,
  codes: string[],
): Promise<Map<string, SurveyPoint>> {
  const unique = new Map<string, string>();
  for (const code of codes) {
    const identity = normalizeStationCode(code);
    if (identity.length > 0 && !unique.has(identity)) {
      unique.set(identity, code.trim());
    }
  }
  const resolved = new Map<string, SurveyPoint>();
  if (unique.size === 0) return resolved;
  const matches = await dbInstance.points
    .where("code")
    .anyOfIgnoreCase(Array.from(unique.values()))
    .filter(
      (point) => point.datasetId === datasetId && point.status === "active",
    )
    .toArray();
  for (const point of matches) {
    resolved.set(normalizeStationCode(point.code), point);
  }
  return resolved;
}

/**
 * A leg linked to a `total-station` observation (D-39, §5.3): the
 * observation must exist, belong to this dataset, be a
 * `total-station` observation, be `active`, have been measured at
 * this leg's target station (`targetCode` ≡ the leg's `toCode`
 * under station identity — the instrument stood at `fromCode` and
 * targeted `toCode`, §4.3), and its reduced values must match the
 * leg — the interior angle from the raw circle reading (D-40) and
 * the horizontal distance from the slope distance (D-41). The
 * traceability checks (active, target) are P-07 review m8: without
 * them a run record could claim a source measured at a different
 * target, or an archived measurement. A missing / foreign /
 * wrong-method / value-mismatched observation is the spec's
 * `leg does not match its observation`; the archived and target
 * failures are their own named errors. (One observation backing
 * two legs is rejected by the caller, which sees all legs.)
 */
export async function matchLegObservation(
  dbInstance: SurvemDb,
  datasetId: string,
  leg: TraverseLeg,
): Promise<{ ok: true } | { ok: false; errors: string[] }> {
  const mismatch = {
    ok: false as const,
    errors: ["leg does not match its observation"],
  };
  const observation = await dbInstance.observations.get(
    leg.observationId as string,
  );
  if (
    observation === undefined ||
    observation.datasetId !== datasetId ||
    observation.method !== "total-station"
  ) {
    return mismatch;
  }
  if (observation.status !== "active") {
    return {
      ok: false,
      errors: ["leg observation is archived"],
    };
  }
  if (
    normalizeStationCode(observation.targetCode) !==
    normalizeStationCode(leg.toCode)
  ) {
    return {
      ok: false,
      errors: ["leg observation target does not match the leg target station"],
    };
  }
  const hzAngle = observation.values.hzAngle;
  const vAngle = observation.values.vAngle;
  const slopeDist = observation.values.slopeDist;
  if (
    typeof hzAngle !== "number" ||
    typeof vAngle !== "number" ||
    typeof slopeDist !== "number"
  ) {
    return mismatch;
  }
  // Non-finite leg values are the pure layer's `invalid-input`, not
  // a mismatch: skip the match and let the pure validation speak.
  if (
    !Number.isFinite(leg.angleDeg) ||
    !Number.isFinite(leg.horizontalDistance)
  ) {
    return { ok: true };
  }
  let expectedAngle: number;
  let expectedDistance: number;
  try {
    expectedAngle = rawCircleReadingToInteriorAngle(hzAngle);
    expectedDistance = reduceSlopeDistance(slopeDist, vAngle);
  } catch (caught) {
    if (caught instanceof TraverseError) return mismatch;
    throw caught;
  }
  if (
    Math.abs(leg.angleDeg - expectedAngle) >
      LEG_OBSERVATION_ANGLE_TOLERANCE_DEG ||
    Math.abs(leg.horizontalDistance - expectedDistance) >
      LEG_OBSERVATION_DISTANCE_TOLERANCE_M
  ) {
    return mismatch;
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
