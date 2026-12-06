/**
 * COGO request builder — SURVEM-PS-04 P-04 (§6.4).
 *
 * Split out of `lib/cogo-store.ts` by the 500-line rule: the pure
 * form-inputs → `CogoRequest` translation, with the light UI-level
 * validation (empty azimuths, non-numeric distances). Semantic
 * validation stays in the P-03 data layer (degenerate inputs,
 * missing codes, CRS) — this module only shapes what the user typed
 * into the shape `runCogo` takes.
 */

import type { CogoRequest, PointRef } from "./cogo-points";
import type { CogoFunction, CogoPoint } from "./cogo-types";

/** One input field of the COGO form (vertices are a list, not a field). */
export type CogoInputField =
  | "from"
  | "to"
  | "at"
  | "azimuth"
  | "azimuth1"
  | "azimuth2"
  | "distance"
  | "radius1"
  | "radius2";

/** Raw form inputs: strings as typed; numbers are parsed at run time. */
export interface CogoInputs {
  from: string;
  to: string;
  at: string;
  azimuth: string;
  azimuth1: string;
  azimuth2: string;
  distance: string;
  radius1: string;
  radius2: string;
  vertices: string[];
}

export function initialCogoInputs(): CogoInputs {
  return {
    from: "",
    to: "",
    at: "",
    azimuth: "",
    azimuth1: "",
    azimuth2: "",
    distance: "",
    radius1: "",
    radius2: "",
    vertices: ["", "", ""],
  };
}

/** Parse a numeric field, or fail with a clear message. */
function parseNumberField(
  raw: string,
  label: string,
): { ok: true; value: number } | { ok: false; errors: string[] } {
  const value = Number(raw);
  if (raw.trim().length === 0 || !Number.isFinite(value)) {
    return { ok: false, errors: [`${label} must be a number`] };
  }
  return { ok: true, value };
}

/**
 * An azimuth as typed: a plain decimal ("45") is a number; anything
 * else is passed through as a DMS string for the data layer's
 * strict `parseDms` (§4.3). The P-03 data layer treats every
 * string azimuth as DMS, so the store must pre-parse decimals —
 * a plain "45" would otherwise fail as an invalid DMS angle.
 */
function parseAzimuthField(raw: string): number | string {
  const trimmed = raw.trim();
  const numeric = Number(trimmed);
  return Number.isFinite(numeric) ? numeric : trimmed;
}

/**
 * Build the data-layer request from the form, or fail early.
 * `transientFrom` (§4.2 chaining) replaces the `from` code for
 * every function that has a `from` slot — all except `polygon`,
 * whose vertices are codes only. The transient is a coordinate, not
 * a code: the data layer uses it directly, with no lookup.
 */
export function buildCogoRequest(
  fn: CogoFunction,
  inputs: CogoInputs,
  transientFrom?: CogoPoint | null,
): { ok: true; value: CogoRequest } | { ok: false; errors: string[] } {
  const from: PointRef = transientFrom ?? inputs.from;
  switch (fn) {
    case "inverse":
      return {
        ok: true,
        value: { function: "inverse", from, to: inputs.to },
      };
    case "forward": {
      if (inputs.azimuth.trim().length === 0) {
        return { ok: false, errors: ["enter an azimuth"] };
      }
      const distance = parseNumberField(inputs.distance, "distance");
      if (!distance.ok) return distance;
      return {
        ok: true,
        value: {
          function: "forward",
          from,
          azimuth: parseAzimuthField(inputs.azimuth),
          distance: distance.value,
        },
      };
    }
    case "angle":
      return {
        ok: true,
        value: {
          function: "angle",
          at: inputs.at,
          from,
          to: inputs.to,
        },
      };
    case "bearingBearing": {
      if (
        inputs.azimuth1.trim().length === 0 ||
        inputs.azimuth2.trim().length === 0
      ) {
        return { ok: false, errors: ["enter both azimuths"] };
      }
      return {
        ok: true,
        value: {
          function: "bearingBearing",
          from,
          azimuth1: parseAzimuthField(inputs.azimuth1),
          to: inputs.to,
          azimuth2: parseAzimuthField(inputs.azimuth2),
        },
      };
    }
    case "distanceDistance": {
      const radius1 = parseNumberField(inputs.radius1, "radius 1");
      if (!radius1.ok) return radius1;
      const radius2 = parseNumberField(inputs.radius2, "radius 2");
      if (!radius2.ok) return radius2;
      return {
        ok: true,
        value: {
          function: "distanceDistance",
          from,
          radius1: radius1.value,
          to: inputs.to,
          radius2: radius2.value,
        },
      };
    }
    case "offset": {
      if (inputs.azimuth.trim().length === 0) {
        return { ok: false, errors: ["enter an azimuth"] };
      }
      const distance = parseNumberField(inputs.distance, "distance");
      if (!distance.ok) return distance;
      return {
        ok: true,
        value: {
          function: "offset",
          from,
          azimuth: parseAzimuthField(inputs.azimuth),
          distance: distance.value,
        },
      };
    }
    case "polygon": {
      // Empty vertex fields are ignored; the data layer owns the
      // "at least 3 distinct vertices" rule (D-33).
      const vertices = inputs.vertices
        .map((code) => code.trim())
        .filter((code) => code.length > 0);
      if (vertices.length < 3) {
        return {
          ok: false,
          errors: ["polygon needs at least 3 vertices"],
        };
      }
      return { ok: true, value: { function: "polygon", vertices } };
    }
  }
}
