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
  rawCircleReadingToInteriorAngle,
  reduceSlopeDistance,
} from "./traverse";
import type { Dataset, SurveyPoint } from "./types";
import type { ValidationResult } from "./validation";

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
 * Resolve a point code to its active point in this dataset (same
 * bounded index query as COGO's `resolvePointCode`). Archived
 * points do not resolve: a code that matches only an archived point
 * is "not found" for a traverse, the same as a missing code.
 */
export async function resolveActivePoint(
  dbInstance: SurvemDb,
  datasetId: string,
  code: string,
): Promise<
  { ok: true; value: SurveyPoint } | { ok: false; errors: string[] }
> {
  const trimmed = code.trim();
  if (trimmed.length === 0) {
    return {
      ok: false,
      errors: [`point code "${trimmed}" not found in dataset ${datasetId}`],
    };
  }
  const matches = await dbInstance.points
    .where("code")
    .equalsIgnoreCase(trimmed)
    .filter(
      (point) => point.datasetId === datasetId && point.status === "active",
    )
    .toArray();
  if (matches.length === 0) {
    return {
      ok: false,
      errors: [`point code "${trimmed}" not found in dataset ${datasetId}`],
    };
  }
  return { ok: true, value: matches[0] };
}

/**
 * Resolve a control point (start / backsight / closing): the spec's
 * exact `control point not found` error (§5.3), with no code in the
 * message — the code names nothing the caller did not supply.
 */
export async function resolveControlPoint(
  dbInstance: SurvemDb,
  datasetId: string,
  code: string,
): Promise<
  { ok: true; value: SurveyPoint } | { ok: false; errors: string[] }
> {
  const resolved = await resolveActivePoint(dbInstance, datasetId, code);
  if (!resolved.ok) {
    return { ok: false, errors: ["control point not found"] };
  }
  return resolved;
}

/**
 * A leg linked to a `total-station` observation (D-39, §5.3): the
 * observation must exist, belong to this dataset, be a
 * `total-station` observation, and its reduced values must match
 * the leg — the interior angle from the raw circle reading (D-40)
 * and the horizontal distance from the slope distance (D-41).
 * Anything else is the spec's `leg does not match its observation`.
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
