/**
 * COGO result helpers — SURVEM-PS-04 P-07 fixes (§4.4, §6.4).
 *
 * Split out of `lib/cogo-store.ts` by the 500-line rule: the pure
 * functions that read a `CogoResult` — whether it is savable,
 * the UI-suggested description for a derived point, and the
 * coordinate that can feed another function (§4.2 chaining).
 * Pure: no Dexie, no store, no data layer. The store slice and
 * the panel import from here; the save data layer
 * (`lib/cogo-save.ts`) has its own copies of the narrowing
 * because it needs them before the result exists.
 */

import type { CogoPoint, CogoResult } from "./cogo-types";

/** True when the function's result carries a coordinate to save (§4.4). */
export function cogoResultSavable(result: CogoResult): boolean {
  return (
    result.function === "forward" ||
    result.function === "bearingBearing" ||
    result.function === "distanceDistance" ||
    result.function === "offset"
  );
}

/**
 * A point reference as written in the UI-suggested description
 * (§4.4): a stored code as-is; a transient source (§4.2) as
 * `transient (E, N)` — never "[object Object]".
 */
function formatPointRefForDescription(ref: unknown): string {
  if (typeof ref === "string") return ref;
  if (
    typeof ref === "object" &&
    ref !== null &&
    (ref as Record<string, unknown>).transient === true &&
    typeof (ref as Record<string, unknown>).easting === "number" &&
    typeof (ref as Record<string, unknown>).northing === "number"
  ) {
    const easting = (ref as Record<string, unknown>).easting as number;
    const northing = (ref as Record<string, unknown>).northing as number;
    return `transient (${easting.toFixed(3)}, ${northing.toFixed(3)})`;
  }
  return String(ref);
}

/**
 * The UI-suggested description for a derived point (§4.4): the
 * function and its source codes, in the UI's language. The user can
 * edit it; the data layer passes it through only when supplied.
 */
export function suggestCogoDescription(result: CogoResult): string {
  const inputs = result.inputs;
  switch (result.function) {
    case "forward":
      return `Derived from forward from ${formatPointRefForDescription(inputs.from)}`;
    case "bearingBearing":
      return `Derived from bearingBearing from ${formatPointRefForDescription(inputs.from)} and ${formatPointRefForDescription(inputs.to)}`;
    case "distanceDistance":
      return `Derived from distanceDistance from ${formatPointRefForDescription(inputs.from)} and ${formatPointRefForDescription(inputs.to)}`;
    case "offset":
      return `Derived from offset from ${formatPointRefForDescription(inputs.from)}`;
    default:
      return "";
  }
}

function isCogoPoint(value: unknown): value is CogoPoint {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Record<string, unknown>).easting === "number" &&
    typeof (value as Record<string, unknown>).northing === "number"
  );
}

/**
 * The coordinate of a result that can feed another function (§4.2
 * chaining): `forward` / `bearingBearing` / `offset` carry exactly
 * one; `distanceDistance` carries the SELECTED solution;
 * `polygon` carries its centroid; `inverse` / `angle` carry no
 * coordinate and return null. The coordinate is returned at FULL
 * precision — chaining must not inherit the rounded display value.
 */
export function extractChainableCoordinate(
  result: CogoResult,
  solutionIndex: number,
): CogoPoint | null {
  switch (result.function) {
    case "forward":
    case "bearingBearing":
    case "offset": {
      if (!isCogoPoint(result.outputs)) return null;
      return {
        easting: result.outputs.easting,
        northing: result.outputs.northing,
      };
    }
    case "distanceDistance": {
      const outputs = result.outputs as { solutions?: unknown };
      if (
        typeof outputs !== "object" ||
        outputs === null ||
        !Array.isArray(outputs.solutions)
      ) {
        return null;
      }
      const solution = outputs.solutions[solutionIndex];
      if (!isCogoPoint(solution)) return null;
      return { easting: solution.easting, northing: solution.northing };
    }
    case "polygon": {
      const outputs = result.outputs as { centroid?: unknown };
      if (
        typeof outputs !== "object" ||
        outputs === null ||
        !isCogoPoint(outputs.centroid)
      ) {
        return null;
      }
      return {
        easting: outputs.centroid.easting,
        northing: outputs.centroid.northing,
      };
    }
    default:
      return null;
  }
}
