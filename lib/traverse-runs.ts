/**
 * Traverse application layer — SURVEM-PS-05 P-03 (§6.3).
 *
 * `computeTraverse` resolves point codes to coordinates and runs the
 * pure P-02 functions — read-only: no writes, no version bump
 * (D-44/D-47). `saveTraverseRun` persists a computed run in the new
 * `traverses` table (Dexie v6). The apply half lives in
 * `lib/traverse-apply.ts` (split by the 500-line rule): it creates
 * the adjusted points as NEW points with `origin: "adjusted"` in ONE
 * Dexie transaction that also bumps the dataset version by exactly 1
 * and flips the run to `applied` (D-47).
 *
 * Gates (§6.5, D-48 — P-05 will add named rows; P-03 REUSES the
 * existing rows, exactly as PS-04 P-03 did): compute is any assigned
 * member (`viewPoint`); save and apply are admin/engineer
 * (`createPoint`). A non-member gets exactly the dataset not-found
 * error (AC-07). An archived dataset/project freezes saves and
 * applies (F-03/F-08) but NOT evaluation — the freeze gates writes,
 * not reads (§5.1 invariant 4).
 *
 * CRS (D-30, §5.3): the dataset must declare a projected CRS; a
 * geographic CRS (EPSG:4326) or no CRS is rejected with the spec's
 * `traverse requires a projected CRS` error before any computation.
 * No conversion ever happens.
 *
 * M1/M2 lesson (PS-03 P-08, PS-04 P-07): the membership/role and
 * freeze re-checks run INSIDE the write transactions
 * (`openDatasetForWrite` + `requireMembershipInTransaction`), not
 * only at the pre-transaction gates. The writes do NOT call
 * `createPoint`: that function's own transaction has no
 * in-transaction membership re-check, so delegating to it would
 * reopen the M2 window. The mechanics are the same as
 * `createPoint`'s (clash check + `validatePoint` + add + bump,
 * bump failure throws), just in this transaction.
 *
 * Judgment calls (spec-silent — see the P-03 report):
 * - `saveTraverseRun` re-checks freeze + membership in-transaction
 *   but does NOT re-check the dataset version (a run computed on an
 *   older version stays saveable — the version travels in the record,
 *   same as PS-04's saveCogoPoint staleness rule) and does not
 *   re-run the pure computation.
 * - The freeze message for a run save names "points" (the only
 *   nouns `requireDatasetWritable` offers): the run is a
 *   point-producing record, and apply literally writes points.
 */

import { inverse } from "./cogo";
import { normalizeAzimuth } from "./cogo-angles";
import { CogoError } from "./cogo-types";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import {
  openDatasetForWrite,
  requireDatasetWritable,
  requireMembershipInTransaction,
} from "./dataset-write";
import { resolveActingUserId } from "./permissions";
import { withStorageErrors } from "./storage-errors";
import { now } from "./time";
import { computeTraverse as computeTraversePure } from "./traverse";
import {
  TraverseError,
  type TraverseComputeInput,
  type TraverseLeg,
  type TraverseRun,
  type TraverseType,
} from "./traverse-types";
import {
  matchLegObservation,
  requireTraverseProjectedCrs,
  resolveActivePoint,
  resolveControlPoint,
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
  // Evaluation is a read: any assigned member (D-48 — `viewPoint`
  // row reused until P-05 adds the named traverse rows). Archived
  // datasets stay computable — the freeze gates writes, not reads.
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "viewPoint",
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
  // Control points resolve first: start, backsight, closing.
  const start = await resolveControlPoint(
    dbInstance,
    datasetId,
    definition.startPointCode,
  );
  if (!start.ok) return start;
  let startAzimuthDeg: number;
  if (hasBacksight) {
    const backsight = await resolveControlPoint(
      dbInstance,
      datasetId,
      definition.backsightPointCode as string,
    );
    if (!backsight.ok) return backsight;
    try {
      startAzimuthDeg = inverse(
        { easting: start.value.easting, northing: start.value.northing },
        {
          easting: backsight.value.easting,
          northing: backsight.value.northing,
        },
      ).azimuth;
    } catch (caught) {
      // Coincident start/backsight: the azimuth is undefined.
      if (caught instanceof CogoError) {
        return { ok: false, errors: [caught.message] };
      }
      throw caught;
    }
  } else {
    startAzimuthDeg = normalizeAzimuth(definition.startAzimuth as number);
  }
  const closing = await resolveControlPoint(
    dbInstance,
    datasetId,
    definition.closingPointCode,
  );
  if (!closing.ok) return closing;
  // In a closed traverse the closing point IS the start point (§4.2).
  if (
    definition.type === "closed" &&
    definition.closingPointCode.trim().toLowerCase() !==
      definition.startPointCode.trim().toLowerCase()
  ) {
    return {
      ok: false,
      errors: ["closing point must be the start point in a closed traverse"],
    };
  }
  // Every station code resolves to an active point (§4.3), and every
  // linked leg is matched against its observation (D-39). The leg
  // values themselves go to the pure layer unchanged.
  const legInputs: TraverseComputeInput["legs"] = [];
  for (const leg of definition.legs) {
    const from = await resolveActivePoint(
      dbInstance,
      datasetId,
      leg.fromCode,
    );
    if (!from.ok) return from;
    const to = await resolveActivePoint(dbInstance, datasetId, leg.toCode);
    if (!to.ok) return to;
    if (leg.observationId !== undefined) {
      const matched = await matchLegObservation(dbInstance, datasetId, leg);
      if (!matched.ok) return matched;
    }
    legInputs.push({
      fromCode: leg.fromCode,
      toCode: leg.toCode,
      angleDeg: leg.angleDeg,
      horizontalDistance: leg.horizontalDistance,
    });
  }
  const pureInput: TraverseComputeInput = {
    type: definition.type,
    start: { easting: start.value.easting, northing: start.value.northing },
    startAzimuthDeg,
    closingPoint: {
      easting: closing.value.easting,
      northing: closing.value.northing,
    },
    ...(definition.closingAzimuth !== undefined
      ? { closingAzimuthDeg: definition.closingAzimuth }
      : {}),
    ...(definition.closingStationAngleDeg !== undefined
      ? { closingStationAngleDeg: definition.closingStationAngleDeg }
      : {}),
    legs: legInputs,
  };
  let output;
  try {
    output = computeTraversePure(pureInput);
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
      adjustmentMethod: "compass",
      computedAt: now(),
      startPointCode: definition.startPointCode,
      ...(definition.backsightPointCode !== undefined
        ? { backsightPointCode: definition.backsightPointCode }
        : {}),
      // The run records the TYPED start azimuth only (§4.2): a
      // backsight-derived azimuth is re-derived from the backsight
      // point on recompute (AC-02).
      ...(definition.startAzimuth !== undefined
        ? { startAzimuth: definition.startAzimuth }
        : {}),
      closingPointCode: definition.closingPointCode,
      ...(definition.closingAzimuth !== undefined
        ? { closingAzimuth: definition.closingAzimuth }
        : {}),
      ...(definition.closingStationAngleDeg !== undefined
        ? { closingStationAngleDeg: definition.closingStationAngleDeg }
        : {}),
      legs: definition.legs,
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

// ---------------------------------------------------------------------------

// saveTraverseRun — persist a computed run (D-44/D-47: no version bump)
// ---------------------------------------------------------------------------

async function saveTraverseRunImpl(
  projectId: string,
  datasetId: string,
  input: SaveTraverseRunInput,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<TraverseRun>> {
  const actor = resolveActingUserId(actingUserId);
  // Saving a run is a write: admin/engineer only (D-48 —
  // `createPoint` row reused until P-05 adds the named rows).
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "createPoint",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const writable = await requireDatasetWritable(
    projectId,
    scope.value,
    dbInstance,
    actor,
    "points",
  );
  if (!writable.ok) return writable;
  // The run must belong to this dataset — a stale or foreign run is
  // rejected before any write.
  if (input.run.datasetId !== datasetId) {
    return {
      ok: false,
      errors: [
        `traverse run belongs to dataset ${input.run.datasetId}, not ${datasetId}`,
      ],
    };
  }
  const name = input.name.trim();
  if (name.length < 1 || name.length > 64) {
    return {
      ok: false,
      errors: ["run name must be 1–64 characters"],
    };
  }
  const stamp = now();
  const run: TraverseRun = {
    ...input.run,
    id: crypto.randomUUID(),
    name,
    status: "computed",
    createdBy: actor,
    createdAt: stamp,
    updatedAt: stamp,
  };
  return dbInstance.transaction(
    "rw",
    dbInstance.traverses,
    dbInstance.datasets,
    // `memberships` + `projects` are in scope for the
    // in-transaction membership re-check (M2) and the freeze
    // re-check inside `openDatasetForWrite`: a table read inside a
    // Dexie transaction must be in scope.
    dbInstance.memberships,
    dbInstance.projects,
    async () => {
      // Freeze re-check inside the transaction (PS-03 §5.1.6): the
      // dataset or project may have been archived since the
      // pre-transaction gate. No CRS check here: the run already
      // carries its CRS, and the dataset CRS is frozen once points
      // exist (D-06), so it cannot have changed since compute.
      const dataset = await openDatasetForWrite(
        dbInstance,
        projectId,
        datasetId,
        undefined,
        "points",
      );
      if (!dataset.ok) return dataset;
      // Membership + role re-check inside the transaction (M2):
      // the actor may have been removed or demoted after the
      // pre-transaction gate. Same wording as the gate.
      const membership = await requireMembershipInTransaction(
        dbInstance,
        projectId,
        datasetId,
        actor,
        "createPoint",
      );
      if (!membership.ok) return membership;
      // Run-name uniqueness within the dataset (D-04 pattern,
      // case-insensitive on trimmed names). Runs per dataset are
      // few, so the dataset range + in-memory compare is enough.
      const siblings = await dbInstance.traverses
        .where("datasetId")
        .equals(datasetId)
        .toArray();
      if (
        siblings.some(
          (sibling) =>
            sibling.name.trim().toLowerCase() === name.toLowerCase(),
        )
      ) {
        return {
          ok: false,
          errors: [`traverse run name "${name}" already exists in this Dataset`],
        };
      }
      await dbInstance.traverses.add(run);
      return { ok: true, value: run };
    },
  );
}

export const saveTraverseRun = withStorageErrors(
  "saveTraverseRun",
  saveTraverseRunImpl,
);

// ---------------------------------------------------------------------------
