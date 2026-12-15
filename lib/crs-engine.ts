/**
 * Pure CRS conversion engine — SURVEM-PS-09 P-02 (§5.2, D-93/D-96,
 * approved 2026-12-14).
 *
 * proj4 (pinned exact version, D-96) is wrapped in THIS module
 * only: the rest of the system never imports it directly, so the
 * deterministic engine — our versioned definitions
 * (`lib/crs-definitions.ts`), validity ranges, named errors, and
 * binding test vectors — stays the numerical truth, and a proj4
 * upgrade that moved results would fail the vector tests before
 * it could ship (§10.2). No Dexie, no DOM, no network: the same
 * input under the same parameter-set version is the same output
 * on any device (D-105, invariant 5).
 *
 * Route (D-93): every conversion passes through the WGS84
 * geographic pivot — projected → geographic on the source datum
 * (with the Egypt 1907 datum shift when applicable) → projected
 * target. There is no direct projected↔projected shortcut with
 * invented composite parameters. Identity (same CRS) returns
 * the values exactly as given, declared as no conversion (§5.3).
 *
 * Refusals are named `CrsError`s (D-103): non-finite input,
 * unknown CRS, axis-kind mismatch, outside the declared
 * validity range (§5.5), non-convergence. Nothing is wrapped,
 * clamped, extended, or defaulted in silence (invariant 6).
 */
import proj4 from "proj4";
import {
  CRS_DEFINITIONS,
  CRS_PARAMETER_SET_VERSION,
  crsValidationStatus,
} from "./crs-definitions";
import {
  CrsError,
  isCrsId,
  type CrsBatchResult,
  type CrsConversionContext,
  type CrsConversionResult,
  type CrsCoordinate,
  type CrsId,
} from "./crs-types";
import { now } from "./time";

/**
 * Validity-boundary tolerance in degrees (~0.1 mm): a point
 * converted onto a range boundary must convert back without
 * refusing itself over floating-point dust, while a point a
 * millimetre outside the boundary is still refused (§8).
 */
const BOUNDARY_EPSILON_DEG = 1e-9;

interface Converter {
  forward: (coordinates: [number, number]) => [number, number];
  inverse: (coordinates: [number, number]) => [number, number];
}

/**
 * Converter cache (§6.3): a proj4 definition pair is built once
 * per (source, target) under the current parameter set and
 * reused — never rebuilt per point. Conversion is linear in
 * the number of points (AC-09).
 */
const converterCache = new Map<string, Converter>();

function converterFor(source: CrsId, target: CrsId): Converter {
  const key = `${CRS_PARAMETER_SET_VERSION}:${source}->${target}`;
  const cached = converterCache.get(key);
  if (cached !== undefined) return cached;
  const converter = proj4(
    CRS_DEFINITIONS[source].proj4,
    CRS_DEFINITIONS[target].proj4,
  ) as Converter;
  converterCache.set(key, converter);
  return converter;
}

/**
 * The three converters one (source, target) route needs,
 * resolved once per route — a 50,000-point batch must not pay
 * per-point cache-key construction (§6.3, AC-09). The math is
 * unchanged: same definitions, same legs, same refinement.
 */
interface LegConverters {
  toPivot: Converter;
  refineForward: Converter;
  fromPivot: Converter;
}

const legCache = new Map<string, LegConverters>();

function legsFor(source: CrsId, target: CrsId): LegConverters {
  const key = `${source}->${target}`;
  const cached = legCache.get(key);
  if (cached !== undefined) return cached;
  const legs: LegConverters = {
    toPivot: converterFor(source, "EPSG:4326"),
    refineForward: converterFor("EPSG:4326", source),
    fromPivot: converterFor("EPSG:4326", target),
  };
  legCache.set(key, legs);
  return legs;
}

/**
 * Stored point axes in their dataset CRS, named (D-100):
 * geographic datasets store longitude in `easting` and
 * latitude in `northing` (PS-02 model); this is the one place
 * that mapping is named, so no call site re-derives it.
 */
export function pointCoordinate(
  point: { easting: number; northing: number },
  crs: CrsId,
): CrsCoordinate {
  requireCrsId(crs);
  return crs === "EPSG:4326"
    ? { kind: "geographic", longitude: point.easting, latitude: point.northing }
    : { kind: "projected", easting: point.easting, northing: point.northing };
}

/**
 * Resolve a CRS id or refuse by name (FR-09, §5.6). Accepts
 * `unknown` because corrupt stored descriptors reach here at
 * runtime despite the types: an unknown/corrupt CRS is a
 * named `CrsError`, never a TypeError that the application
 * layer would misreport as a storage failure (P-08 m3).
 */
export function requireCrsId(id: unknown): CrsId {
  if (typeof id !== "string" || !isCrsId(id)) {
    const shown = typeof id === "string" ? `"${id}"` : `(${typeof id})`;
    throw new CrsError(
      "unknown-crs",
      `unknown or corrupt CRS ${shown} — the catalog is EPSG:4326, EPSG:32635, EPSG:32636, EPSG:22992; no CRS is ever guessed from coordinate magnitude`,
    );
  }
  return id;
}

function axisValues(coordinate: CrsCoordinate): [number, number] {
  return coordinate.kind === "geographic"
    ? [coordinate.longitude, coordinate.latitude]
    : [coordinate.easting, coordinate.northing];
}

function checkInput(
  coordinate: CrsCoordinate,
  source: CrsId,
): [number, number] {
  const definition = CRS_DEFINITIONS[source];
  const expectedKind = definition.geographic ? "geographic" : "projected";
  if (
    coordinate === null ||
    typeof coordinate !== "object" ||
    coordinate.kind !== expectedKind
  ) {
    throw new CrsError(
      "coordinate-kind-mismatch",
      `${source} takes ${expectedKind} coordinates (${definition.geographic ? "longitude/latitude" : "easting/northing"}), got ${String(coordinate?.kind)}`,
    );
  }
  const [first, second] = axisValues(coordinate);
  if (!Number.isFinite(first) || !Number.isFinite(second)) {
    throw new CrsError(
      "non-finite-coordinate",
      `coordinate values must be finite numbers, got (${String(first)}, ${String(second)})`,
    );
  }
  return [first, second];
}

/**
 * Judge the WGS84 pivot against one CRS's declared validity
 * range (§5.5). `role` names which side refused, so the message
 * tells the engineer exactly which range the point left.
 */
function checkValidity(
  longitude: number,
  latitude: number,
  crs: CrsId,
  role: "source" | "target",
): void {
  const range = CRS_DEFINITIONS[crs].validity;
  const eps = BOUNDARY_EPSILON_DEG;
  if (
    longitude < range.minLongitude - eps ||
    longitude > range.maxLongitude + eps ||
    latitude < range.minLatitude - eps ||
    latitude > range.maxLatitude + eps
  ) {
    throw new CrsError(
      "out-of-validity-range",
      `point (longitude ${longitude}, latitude ${latitude}) is outside the ${role} validity range of ${crs}: ${range.label} — conversion beyond the declared range is refused, never extended silently`,
    );
  }
}

function runConverter(
  converter: Converter,
  values: [number, number],
  source: CrsId,
  target: CrsId,
): [number, number] {
  let result: [number, number];
  try {
    result = converter.forward(values);
  } catch {
    throw new CrsError(
      "non-convergence",
      `conversion ${source} -> ${target} did not converge for (${values[0]}, ${values[1]})`,
    );
  }
  const [first, second] = result;
  if (!Number.isFinite(first) || !Number.isFinite(second)) {
    throw new CrsError(
      "non-convergence",
      `conversion ${source} -> ${target} did not converge for (${values[0]}, ${values[1]})`,
    );
  }
  return [first, second];
}


/**
 * Iterative refinement of a projected leg (§5.3): proj4's
 * Transverse Mercator series alone round-trips Egypt 1907 at
 * ~1.001e-8 degrees — just over the binding 1e-8 tolerance.
 * One or two Newton-style corrections against the forward leg
 * (approximate metres-per-degree Jacobian; the datum shift is
 * locally a translation, so this converges immediately) bring
 * the round-trip to floating-point dust without touching the
 * parameter set. Deterministic: fixed iteration cap, exact
 * break threshold.
 */
const REFINE_MAX_ITERATIONS = 3;
const REFINE_TOLERANCE_M = 1e-7;

function metresPerDegree(latitude: number): { lon: number; lat: number } {
  const rad = (latitude * Math.PI) / 180;
  return { lon: 111320 * Math.cos(rad), lat: 110540 };
}

/** Refine a WGS84 pivot so projecting it back hits the input. */
function refinePivot(
  pivot: [number, number],
  projectedInput: [number, number],
  source: CrsId,
  forward: Converter,
): [number, number] {
  let [longitude, latitude] = pivot;
  for (let i = 0; i < REFINE_MAX_ITERATIONS; i += 1) {
    const guess = runConverter(
      forward,
      [longitude, latitude],
      "EPSG:4326",
      source,
    );
    const dE = projectedInput[0] - guess[0];
    const dN = projectedInput[1] - guess[1];
    if (Math.abs(dE) < REFINE_TOLERANCE_M && Math.abs(dN) < REFINE_TOLERANCE_M) {
      break;
    }
    const scale = metresPerDegree(latitude);
    longitude += dE / scale.lon;
    latitude += dN / scale.lat;
  }
  return [longitude, latitude];
}

/** Build the §4.1 context every result carries. */
export function crsConversionContext(
  source: CrsId,
  target: CrsId,
  computedAt: number = now(),
): CrsConversionContext {
  requireCrsId(source);
  requireCrsId(target);
  return {
    sourceCrs: source,
    targetCrs: target,
    parameterSetVersion: CRS_PARAMETER_SET_VERSION,
    validationStatus: crsValidationStatus(source, target),
    sourceUnits: CRS_DEFINITIONS[source].units,
    targetUnits: CRS_DEFINITIONS[target].units,
    identity: source === target,
    computedAt,
  };
}

/**
 * Convert one coordinate value on pre-resolved legs. Throws a
 * named `CrsError` for every refusal in §5.6. Full double
 * precision out — rounding is display only (§5.3, D-100).
 */
function convertValue(
  coordinate: CrsCoordinate,
  source: CrsId,
  target: CrsId,
  legs: LegConverters,
): CrsCoordinate {
  const values = checkInput(coordinate, source);
  if (source === target) {
    // Identity (§5.3): values exactly as given, declared as no
    // conversion — never routed through the engine to pick up
    // imaginary rounding. Geographic identity still refuses
    // out-of-range values (no longitude wrapping, §5.5).
    if (coordinate.kind === "geographic") {
      checkValidity(values[0], values[1], source, "source");
    } else {
      // Validity is still judged (on the pivot) even though the
      // values themselves pass through untouched.
      const pivot = runConverter(legs.toPivot, values, source, "EPSG:4326");
      checkValidity(pivot[0], pivot[1], source, "source");
    }
    return { ...coordinate };
  }

  // Leg 1: source -> WGS84 geographic pivot (D-93). For a
  // geographic source the pivot is the input itself.
  const pivot: [number, number] =
    source === "EPSG:4326"
      ? values
      : refinePivot(
          runConverter(legs.toPivot, values, source, "EPSG:4326"),
          values,
          source,
          legs.refineForward,
        );
  checkValidity(pivot[0], pivot[1], "EPSG:4326", "source");
  checkValidity(pivot[0], pivot[1], source, "source");
  checkValidity(pivot[0], pivot[1], target, "target");

  // Leg 2: pivot -> target. For a geographic target the pivot
  // is the result.
  if (target === "EPSG:4326") {
    return {
      kind: "geographic",
      longitude: pivot[0],
      latitude: pivot[1],
    };
  }
  // No refinement on this leg: refining both directions makes
  // them fight (each undoes the other). Refining only the
  // projected -> pivot leg makes BOTH round-trips exact: this
  // leg is the exact function the pivot refinement inverts.
  const [easting, northing] = runConverter(
    legs.fromPivot,
    pivot,
    "EPSG:4326",
    target,
  );
  return { kind: "projected", easting, northing };
}

/**
 * Convert one coordinate (FR-01): value + §4.1 context. The
 * application layer converts a thrown `CrsError` to a `Result`.
 */
export function convertCoordinate(
  coordinate: CrsCoordinate,
  source: CrsId,
  target: CrsId,
): CrsConversionResult {
  requireCrsId(source);
  requireCrsId(target);
  return {
    coordinate: convertValue(coordinate, source, target, legsFor(source, target)),
    context: crsConversionContext(source, target),
  };
}

/**
 * Convert a batch (§5.6, FR-09): every item either converts or
 * fails by name with its code — the caller decides what a
 * failure means (readout declares the count; converted export
 * refuses whole, D-103). One context for the whole batch.
 */
export function convertBatch(
  items: readonly {
    code: string;
    coordinate: CrsCoordinate;
    id?: string;
  }[],
  source: CrsId,
  target: CrsId,
): CrsBatchResult {
  requireCrsId(source);
  requireCrsId(target);
  const context = crsConversionContext(source, target);
  const legs = legsFor(source, target);
  const successes: CrsBatchResult["successes"] = [];
  const failures: CrsBatchResult["failures"] = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    try {
      const coordinate = convertValue(item.coordinate, source, target, legs);
      successes.push({
        code: item.code,
        index,
        ...(item.id !== undefined ? { id: item.id } : {}),
        coordinate,
      });
    } catch (caught) {
      if (caught instanceof CrsError) {
        failures.push({
          code: item.code,
          index,
          ...(item.id !== undefined ? { id: item.id } : {}),
          errorCode: caught.code,
          message: caught.message,
        });
      } else {
        throw caught;
      }
    }
  }
  return { successes, failures, context };
}
