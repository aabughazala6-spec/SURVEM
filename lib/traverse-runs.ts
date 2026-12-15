/**
 * Traverse application layer — SURVEM-PS-05 P-03 (§6.3).
 *
 * `computeTraverse` resolves point codes to coordinates and runs the
 * pure P-02 functions — read-only: no writes, no version bump
 * (D-44/D-47). `saveTraverseRun` (re-exported below) persists a
 * computed run in the `traverses` table (Dexie v6); it lives in
 * `lib/traverse-save.ts` (split by the 500-line rule, P-07 fix
 * round). The apply half lives in `lib/traverse-apply.ts`: it
 * creates the adjusted points as NEW points with
 * `origin: "adjusted"` in ONE Dexie transaction that also bumps the
 * dataset version by exactly 1 and flips the run to `applied`
 * (D-47).
 *
 * Gates (§6.5, D-48 — the named traverse rows, added in P-05):
 * compute is any assigned member (`computeTraverse`); save and
 * apply are admin/engineer (`saveTraverseRun` / `applyTraverse`).
 * A non-member gets exactly the dataset not-found error (AC-07).
 * An archived dataset/project freezes saves and applies (F-03/F-08)
 * but NOT evaluation — the freeze gates writes, not reads (§5.1
 * invariant 4).
 *
 * CRS (D-30, §5.3): the dataset must declare a projected CRS; a
 * geographic CRS (EPSG:4326) or no CRS is rejected with the spec's
 * `traverse requires a projected CRS` error before any computation.
 * No conversion ever happens.
 *
 * Station identity (P-07 review M2): codes match trimmed and
 * case-folded (D-07 uniqueness identity), the §4.3 start/closing
 * tie is enforced, and entered codes are canonicalized to the
 * resolved point's own code in the stored record. Backsight
 * orientation (P-07 review M1): α₀ = β − θ₁, never β alone.
 */

import { inverse } from "./cogo";
import { normalizeAzimuth } from "./cogo-angles";
import { CogoError } from "./cogo-types";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import { resolveActingUserId } from "./permissions";
import { withStorageErrors } from "./storage-errors";
import { now } from "./time";
import { computeTraverse as computeTraversePure, normalizeStationCode } from "./traverse";
import { computeTraverseLeastSquares } from "./traverse-lsq";
import {
  DEFAULT_TRAVERSE_LSQ_SIGMAS,
  TraverseError,
  type TraverseAdjustmentMethod,
  type TraverseComputeInput,
  type TraverseLeg,
  type TraverseLsqSigmas,
  type TraverseRun,
  type TraverseType,
} from "./traverse-types";
import {
  matchLegObservation,
  requireTraverseProjectedCrs,
  resolveStationPoints,
} from "./traverse-guards";
import type { SurveyPoint } from "./types";
import type { ValidationResult } from "./validation";

export { TRAVERSE_PROJECTED_CRS_ERROR } from "./traverse-guards";

// Input types
// ---------------------------------------------------------------------------

/**
 * The user-facing traverse definition (P-03): what `computeTraverse`
 * takes. Station codes name existing active points (§4.3); legs
 * carry the interior angle at their start station and the horizontal
 * distance (D-40/D-41), optionally linked to a `total-station`
 * observation whose reduced values they must match (D-39).
 */
export interface TraverseDefinition {
  type: TraverseType;
  startPointCode: string;
  backsightPointCode?: string;
  startAzimuth?: number;
  closingPointCode: string;
  closingAzimuth?: number;
  closingStationAngleDeg?: number;
  legs: TraverseLeg[];
  /**
   * Adjustment method (batch7); absent = `"compass"` (the PS-05
   * behaviour, so existing callers are unchanged).
   */
  adjustmentMethod?: TraverseAdjustmentMethod;
  /**
   * Least-squares observation sigmas (batch7); absent fields take
   * `DEFAULT_TRAVERSE_LSQ_SIGMAS`. Ignored by the compass method.
   */
  lsqSigmas?: Partial<TraverseLsqSigmas>;
}

/**
 * A computed run that has not been saved yet (P-03): everything a
 * `TraverseRun` carries except identity and persistence fields —
 * those are assigned by `saveTraverseRun` (the id, and the name the
 * user picks, the actor and the stamps). `status` is always
 * `"computed"` here; `applyTraverse` flips the stored record to
 * `"applied"`.
 */
export type ComputedTraverseRun = Omit<
  TraverseRun,
  "id" | "name" | "createdBy" | "createdAt" | "updatedAt" | "status"
> & { status: "computed" };

/** Input to `saveTraverseRun` (§4.2, §6.3). */
export interface SaveTraverseRunInput {
  /** The `computeTraverse` output to save — must belong to this dataset. */
  run: ComputedTraverseRun;
  /** Run name, 1–64 chars, unique within the dataset (D-04 pattern). */
  name: string;
}

/** Input to `applyTraverse` (§4.4, §6.3). */
export interface ApplyTraverseInput {
  /** Id of the saved run to apply — must be in status `computed`. */
  runId: string;
  /**
   * New point code per intermediate station code. Every intermediate
   * station needs one; a code for the start/closing (control)
   * station is rejected — control points are never applied (D-46).
   */
  codes: Record<string, string>;
  /** Optional description applied to every created point (§4.4). */
  description?: string;
}

export interface ApplyTraverseResult {
  points: SurveyPoint[];
  datasetVersion: number;
}

// ---------------------------------------------------------------------------

// computeTraverse — evaluation only, no writes (D-44/D-47)
// ---------------------------------------------------------------------------

async function computeTraverseImpl(
  projectId: string,
  datasetId: string,
  definition: TraverseDefinition,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ComputedTraverseRun>> {
  const actor = resolveActingUserId(actingUserId);
  // Evaluation is a read: any assigned member (D-48 —
  // `computeTraverse` row, P-05). Archived datasets stay
  // computable — the freeze gates writes, not reads.
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "computeTraverse",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const crs = requireTraverseProjectedCrs(scope.value);
  if (!crs.ok) return crs;
  // Exactly one of backsight / start azimuth (D-42, §5.3).
  const hasBacksight = definition.backsightPointCode !== undefined;
  const hasAzimuth = definition.startAzimuth !== undefined;
  if (hasBacksight === hasAzimuth) {
    return {
      ok: false,
      errors: ["exactly one of backsight or start azimuth is required"],
    };
  }
  // A traverse with fewer than 2 legs can never reach 3 stations
  // (§5.3, pure-layer rule): fail before touching `legs[0]`.
  if (definition.legs.length <= 1) {
    return {
      ok: false,
      errors: ["traverse needs at least 3 stations"],
    };
  }
  // Batch-resolve every station code in one query (P-07 review
  // m1): control points and leg stations alike, matched under
  // station identity (trim + case-fold, M2). Error precedence is
  // unchanged: start, backsight, closing (control), then leg
  // stations in walk order.
  const stationPoints = await resolveStationPoints(dbInstance, datasetId, [
    definition.startPointCode,
    ...(definition.backsightPointCode !== undefined
      ? [definition.backsightPointCode]
      : []),
    definition.closingPointCode,
    ...definition.legs.flatMap((leg) => [leg.fromCode, leg.toCode]),
  ]);
  const start = stationPoints.get(
    normalizeStationCode(definition.startPointCode),
  );
  if (start === undefined) {
    return { ok: false, errors: ["control point not found"] };
  }
  let backsight: SurveyPoint | undefined;
  if (hasBacksight) {
    backsight = stationPoints.get(
      normalizeStationCode(definition.backsightPointCode as string),
    );
    if (backsight === undefined) {
      return { ok: false, errors: ["control point not found"] };
    }
  }
  const closing = stationPoints.get(
    normalizeStationCode(definition.closingPointCode),
  );
  if (closing === undefined) {
    return { ok: false, errors: ["control point not found"] };
  }
  // In a closed traverse the closing point IS the start point (§4.2).
  if (
    definition.type === "closed" &&
    normalizeStationCode(definition.closingPointCode) !==
      normalizeStationCode(definition.startPointCode)
  ) {
    return {
      ok: false,
      errors: ["closing point must be the start point in a closed traverse"],
    };
  }
  // §4.3 tie (P-07 review M2): the walk starts at the start point
  // and ends at the closing point, under station identity. Without
  // this, a record could label the start point's coordinates with
  // another station, or carry a control point as an intermediate
  // station that apply would then write (D-46).
  const firstLeg = definition.legs[0];
  const lastLeg = definition.legs[definition.legs.length - 1];
  if (
    normalizeStationCode(firstLeg.fromCode) !==
    normalizeStationCode(definition.startPointCode)
  ) {
    return {
      ok: false,
      errors: ["first leg must start at the start point"],
    };
  }
  if (
    normalizeStationCode(lastLeg.toCode) !==
    normalizeStationCode(definition.closingPointCode)
  ) {
    return {
      ok: false,
      errors: ["last leg must end at the closing point"],
    };
  }
  // One observation backs at most one leg (P-07 review m8): the
  // same measurement cannot be the source of two legs.
  const linkedObservationIds = definition.legs
    .map((leg) => leg.observationId)
    .filter((id): id is string => id !== undefined);
  if (new Set(linkedObservationIds).size !== linkedObservationIds.length) {
    return {
      ok: false,
      errors: ["observation is linked to more than one leg"],
    };
  }
  // Start azimuth (D-42). Typed: α₀ directly. Backsight (P-07
  // review M1): the backsight is the previous control point the
  // first angle was observed from, so α₀ = β − θ₁ (D-40 defines
  // θ₁ = β − α₀), where β is the azimuth from the start point TO
  // the backsight point and θ₁ is leg 1's interior angle. The
  // backsight direction itself is not the leg-1 azimuth — taking
  // it as α₀ silently rotated the whole traverse.
  let startAzimuthDeg: number;
  if (backsight !== undefined) {
    let beta: number;
    try {
      beta = inverse(
        { easting: start.easting, northing: start.northing },
        { easting: backsight.easting, northing: backsight.northing },
      ).azimuth;
    } catch (caught) {
      // Coincident start/backsight: the azimuth is undefined.
      if (caught instanceof CogoError) {
        return { ok: false, errors: [caught.message] };
      }
      throw caught;
    }
    startAzimuthDeg = normalizeAzimuth(beta - firstLeg.angleDeg);
  } else {
    startAzimuthDeg = normalizeAzimuth(definition.startAzimuth as number);
  }
  // Every station code resolves to an active point (§4.3), and
  // every linked leg is matched against its observation (D-39).
  // Entered codes are canonicalized to the resolved point's own
  // code (M2), so the stored record, the results and `derivedFrom`
  // all carry one station identity.
  const canonicalLegs: TraverseLeg[] = [];
  const legInputs: TraverseComputeInput["legs"] = [];
  for (const leg of definition.legs) {
    const from = stationPoints.get(normalizeStationCode(leg.fromCode));
    if (from === undefined) {
      return {
        ok: false,
        errors: [
          `point code "${leg.fromCode.trim()}" not found in dataset ${datasetId}`,
        ],
      };
    }
    const to = stationPoints.get(normalizeStationCode(leg.toCode));
    if (to === undefined) {
      return {
        ok: false,
        errors: [
          `point code "${leg.toCode.trim()}" not found in dataset ${datasetId}`,
        ],
      };
    }
    if (leg.observationId !== undefined) {
      const matched = await matchLegObservation(dbInstance, datasetId, leg);
      if (!matched.ok) return matched;
    }
    canonicalLegs.push({ ...leg, fromCode: from.code, toCode: to.code });
    legInputs.push({
      fromCode: from.code,
      toCode: to.code,
      angleDeg: leg.angleDeg,
      horizontalDistance: leg.horizontalDistance,
    });
  }
  const pureInput: TraverseComputeInput = {
    type: definition.type,
    start: { easting: start.easting, northing: start.northing },
    startAzimuthDeg,
    closingPoint: {
      easting: closing.easting,
      northing: closing.northing,
    },
    ...(definition.closingAzimuth !== undefined
      ? { closingAzimuthDeg: definition.closingAzimuth }
      : {}),
    ...(definition.closingStationAngleDeg !== undefined
      ? { closingStationAngleDeg: definition.closingStationAngleDeg }
      : {}),
    legs: legInputs,
  };
  const adjustmentMethod = definition.adjustmentMethod ?? "compass";
  let output;
  try {
    output =
      adjustmentMethod === "least-squares"
        ? computeTraverseLeastSquares(pureInput, {
            ...DEFAULT_TRAVERSE_LSQ_SIGMAS,
            ...definition.lsqSigmas,
          })
        : computeTraversePure(pureInput);
  } catch (caught) {
    // Degenerate inputs are named errors (D-49), not storage
    // failures: convert to a Result error. Anything else is
    // re-thrown for `withStorageErrors`.
    if (caught instanceof TraverseError) {
      return { ok: false, errors: [caught.message] };
    }
    throw caught;
  }
  return {
    ok: true,
    value: {
      type: definition.type,
      datasetId,
      datasetVersion: scope.value.version,
      crs: crs.value,
      units: { distance: "metres", angle: "degrees" },
      adjustmentMethod,
      ...(output.leastSquares !== undefined
        ? { leastSquares: output.leastSquares }
        : {}),
      computedAt: now(),
      // Canonical station codes (M2): the resolved points' own
      // codes, not the entered case/whitespace variants.
      startPointCode: start.code,
      ...(backsight !== undefined
        ? { backsightPointCode: backsight.code }
        : {}),
      // The run records the TYPED start azimuth only (§4.2): a
      // backsight-derived azimuth is re-derived from the backsight
      // point and leg 1's angle on recompute (AC-02).
      ...(definition.startAzimuth !== undefined
        ? { startAzimuth: definition.startAzimuth }
        : {}),
      closingPointCode: closing.code,
      ...(definition.closingAzimuth !== undefined
        ? { closingAzimuth: definition.closingAzimuth }
        : {}),
      ...(definition.closingStationAngleDeg !== undefined
        ? { closingStationAngleDeg: definition.closingStationAngleDeg }
        : {}),
      legs: canonicalLegs,
      angularMisclosure: output.angularMisclosure,
      linearMisclosureE: output.linearMisclosureE,
      linearMisclosureN: output.linearMisclosureN,
      linearMisclosure: output.linearMisclosure,
      relativePrecision: output.relativePrecision,
      exceedsTolerance: output.exceedsTolerance,
      corrections: output.corrections,
      adjustedCoordinates: output.adjustedCoordinates,
      unadjustedCoordinates: output.unadjustedCoordinates,
      status: "computed",
    },
  };
}

export const computeTraverse = withStorageErrors(
  "computeTraverse",
  computeTraverseImpl,
);

export { saveTraverseRun } from "./traverse-save";
