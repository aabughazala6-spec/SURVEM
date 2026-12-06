/**
 * COGO application layer — SURVEM-PS-04 P-03 (§6.3).
 *
 * `runCogo` resolves point codes to coordinates and runs one of the
 * pure P-02 functions — read-only: no writes, no version bump
 * (D-27/D-35). The save half lives in `lib/cogo-save.ts` (split by
 * the 500-line rule): `saveCogoPoint` stores a computed coordinate
 * as a new point with `origin: "derived"` and a `derivedFrom`
 * lineage string (§4.4), in ONE Dexie transaction that also bumps
 * the dataset version by exactly 1 (D-35).
 *
 * Gates (§6.5, D-31): run is any assigned member (the named
 * `runCogo` matrix row, added in P-05). A non-member gets exactly
 * the dataset not-found error (AC-07). An archived dataset/project
 * does NOT block runs — the freeze gates writes, not reads (FR-12,
 * §5.1 invariant 4).
 *
 * CRS (D-30): the dataset must declare a projected CRS; a
 * geographic CRS (EPSG:4326) or no CRS is rejected with the spec's
 * `COGO requires a projected CRS` error before any computation.
 * No conversion ever happens.
 */

import {
  angle,
  bearingBearing,
  distanceDistance,
  forward,
  inverse,
  offset,
  polygon,
} from "./cogo";
import { normalizeAzimuth, parseDms, assertFinite } from "./cogo-angles";
import { CogoError, type CogoPoint, type CogoResult } from "./cogo-types";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import { resolveActingUserId } from "./permissions";
import { withStorageErrors } from "./storage-errors";
import { now } from "./time";
import type { Dataset, SurveyPoint } from "./types";
import type { ValidationResult } from "./validation";

/** The exact error for a geographic or missing dataset CRS (§5.3, D-30). */
export const COGO_PROJECTED_CRS_ERROR = "COGO requires a projected CRS";

/**
 * A point input: a stored point's code, or a transient coordinate
 * (§4.2 — chaining: a computed coordinate feeds another function
 * without being saved). A transient coordinate is NOT a point: it
 * never appears in the table and is never stored.
 */
export type PointRef = string | CogoPoint;

/**
 * A COGO request: one function plus its inputs. Point inputs are
 * codes resolved against the dataset, or transient coordinates
 * (§4.2); azimuths are decimal degrees or a strict DMS string
 * (§4.3 — parsed by `parseDms`); distances and radii are metres.
 */
export type CogoRequest =
  | { function: "inverse"; from: PointRef; to: PointRef }
  | {
      function: "forward";
      from: PointRef;
      azimuth: number | string;
      distance: number;
    }
  | { function: "angle"; at: PointRef; from: PointRef; to: PointRef }
  | {
      function: "bearingBearing";
      from: PointRef;
      azimuth1: number | string;
      to: PointRef;
      azimuth2: number | string;
    }
  | {
      function: "distanceDistance";
      from: PointRef;
      radius1: number;
      to: PointRef;
      radius2: number;
    }
  | {
      function: "offset";
      from: PointRef;
      azimuth: number | string;
      distance: number;
    }
  | { function: "polygon"; vertices: PointRef[] };

// ---------------------------------------------------------------------------
// Shared guards (also used by lib/cogo-save.ts)
// ---------------------------------------------------------------------------

/**
 * The dataset must declare a projected CRS (D-30). Geographic
 * (`wgs84-geographic`) or missing CRS is rejected with the spec's
 * exact error — degrees are not metres.
 */
export function requireProjectedCrs(
  dataset: Dataset,
): { ok: true; value: string } | { ok: false; errors: string[] } {
  if (
    dataset.crs === undefined ||
    dataset.crs.family === "wgs84-geographic"
  ) {
    return { ok: false, errors: [COGO_PROJECTED_CRS_ERROR] };
  }
  return { ok: true, value: dataset.crs.id };
}

/**
 * Resolve a point code to its active point in this dataset. Archived
 * points do not resolve: a code that matches only an archived point
 * is "not found" for computation, the same as a missing code.
 * (Spec-silent judgment call — §4.2 names no rule; active-only
 * matches the point list's default view.)
 */
async function resolvePointCode(
  dbInstance: SurvemDb,
  datasetId: string,
  code: string,
): Promise<
  { ok: true; value: SurveyPoint } | { ok: false; errors: string[] }
> {
  const trimmed = code.trim();
  if (trimmed.length === 0) {
    return { ok: false, errors: ["point code must not be empty"] };
  }
  // Bounded range on the `code` index (same shape as
  // `findCodeClashes`), so this is not a dataset scan.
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
 * Resolve a point reference to a coordinate: a code resolves
 * against the dataset's active points; a transient coordinate
 * (§4.2) is used directly after a finiteness check — it names no
 * stored point, so there is nothing to look up. A transient
 * coordinate is 2D: any elevation on the object is ignored (the
 * pure functions treat a missing elevation as "2D only", D-32).
 */
async function resolvePointRef(
  dbInstance: SurvemDb,
  datasetId: string,
  ref: PointRef,
): Promise<{ ok: true; value: CogoPoint } | { ok: false; errors: string[] }> {
  if (typeof ref === "string") {
    return resolvePointCode(dbInstance, datasetId, ref);
  }
  try {
    assertFinite(ref.easting, "transient easting");
    assertFinite(ref.northing, "transient northing");
  } catch (caught) {
    if (caught instanceof CogoError) {
      return { ok: false, errors: [caught.message] };
    }
    throw caught;
  }
  return {
    ok: true,
    value: { easting: ref.easting, northing: ref.northing },
  };
}

/** A point reference as recorded in the result context (§4.1). */
function formatPointRef(
  ref: PointRef,
): string | { easting: number; northing: number; transient: true } {
  if (typeof ref === "string") return ref;
  return { easting: ref.easting, northing: ref.northing, transient: true };
}

/** An azimuth input as entered: a number, or a DMS string (§4.3). */
function resolveAzimuth(value: number | string): number {
  if (typeof value === "string") {
    return parseDms(value);
  }
  return normalizeAzimuth(value);
}

// ---------------------------------------------------------------------------
// runCogo
// ---------------------------------------------------------------------------

/** The request's inputs as entered, for the result context (§4.1). */
function requestInputs(request: CogoRequest): Record<string, unknown> {
  switch (request.function) {
    case "inverse":
      return {
        from: formatPointRef(request.from),
        to: formatPointRef(request.to),
      };
    case "forward":
      return {
        from: formatPointRef(request.from),
        azimuth: request.azimuth,
        distance: request.distance,
      };
    case "angle":
      return {
        at: formatPointRef(request.at),
        from: formatPointRef(request.from),
        to: formatPointRef(request.to),
      };
    case "bearingBearing":
      return {
        from: formatPointRef(request.from),
        azimuth1: request.azimuth1,
        to: formatPointRef(request.to),
        azimuth2: request.azimuth2,
      };
    case "distanceDistance":
      return {
        from: formatPointRef(request.from),
        radius1: request.radius1,
        to: formatPointRef(request.to),
        radius2: request.radius2,
      };
    case "offset":
      return {
        from: formatPointRef(request.from),
        azimuth: request.azimuth,
        distance: request.distance,
      };
    case "polygon":
      return { vertices: request.vertices.map(formatPointRef) };
  }
}

/**
 * Resolve the request's codes and call the pure function. Throws
 * `CogoError` for degenerate inputs (D-33) — the caller converts it
 * to a `Result` error.
 */
async function computeRequest(
  dbInstance: SurvemDb,
  datasetId: string,
  request: CogoRequest,
): Promise<unknown> {
  const resolve = async (ref: PointRef): Promise<CogoPoint> => {
    const resolved = await resolvePointRef(dbInstance, datasetId, ref);
    if (!resolved.ok) throw new CogoError("invalid-input", resolved.errors[0]);
    return resolved.value;
  };
  switch (request.function) {
    case "inverse": {
      const from = await resolve(request.from);
      const to = await resolve(request.to);
      return inverse(from, to);
    }
    case "forward": {
      const from = await resolve(request.from);
      return forward(from, resolveAzimuth(request.azimuth), request.distance);
    }
    case "angle": {
      const at = await resolve(request.at);
      const from = await resolve(request.from);
      const to = await resolve(request.to);
      return angle(at, from, to);
    }
    case "bearingBearing": {
      const from = await resolve(request.from);
      const to = await resolve(request.to);
      return bearingBearing(
        from,
        resolveAzimuth(request.azimuth1),
        to,
        resolveAzimuth(request.azimuth2),
      );
    }
    case "distanceDistance": {
      const from = await resolve(request.from);
      const to = await resolve(request.to);
      return distanceDistance(from, request.radius1, to, request.radius2);
    }
    case "offset": {
      const from = await resolve(request.from);
      return offset(from, resolveAzimuth(request.azimuth), request.distance);
    }
    case "polygon": {
      const vertices: CogoPoint[] = [];
      for (const ref of request.vertices) {
        vertices.push(await resolve(ref));
      }
      return polygon(vertices);
    }
  }
}

async function runCogoImpl(
  projectId: string,
  datasetId: string,
  request: CogoRequest,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<CogoResult>> {
  const actor = resolveActingUserId(actingUserId);
  // Run is a read: any assigned member (D-31). Archived datasets
  // stay runnable — the freeze gates writes, not reads (FR-12).
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "runCogo",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const crs = requireProjectedCrs(scope.value);
  if (!crs.ok) return crs;
  try {
    const outputs = await computeRequest(dbInstance, datasetId, request);
    return {
      ok: true,
      value: {
        function: request.function,
        datasetId,
        datasetVersion: scope.value.version,
        crs: crs.value,
        units: { distance: "metres", angle: "degrees" },
        inputs: requestInputs(request),
        outputs,
        computedAt: now(),
      },
    };
  } catch (caught) {
    // Degenerate inputs are named errors (D-33), not storage
    // failures: convert to a Result error. Anything else is
    // re-thrown for `withStorageErrors`.
    if (caught instanceof CogoError) {
      return { ok: false, errors: [caught.message] };
    }
    throw caught;
  }
}

export const runCogo = withStorageErrors("runCogo", runCogoImpl);
