/**
 * Traverse request builder — SURVEM-PS-05 P-04 (§6.4).
 *
 * Split out of `lib/traverse-store.ts` by the 500-line rule, the same
 * shape as `lib/cogo-request.ts` (PS-04 P-04): the pure form-inputs
 * → `TraverseDefinition` translation, with the light UI-level
 * validation (empty required codes, non-numeric angles/distances).
 * Semantic validation stays in the P-03 data layer (degenerate
 * inputs, missing control points, CRS) — this module only shapes
 * what the user typed into the shape `computeTraverse` takes.
 */

import type { TraverseDefinition } from "./traverse-runs";
import type { TraverseType } from "./traverse-types";
import type { ValidationResult } from "./validation";

/** How the start direction is given (D-42): exactly one of the two. */
export type TraverseStartMode = "backsight" | "azimuth";

/** One leg row of the panel form: strings as typed. */
export interface TraverseLegDraft {
  fromCode: string;
  toCode: string;
  /** Interior angle at `fromCode`, decimal degrees (D-40). */
  angleDeg: string;
  /** Horizontal distance in metres (D-41). */
  horizontalDistance: string;
  /** Linked `total-station` observation id, or "" for manual entry (D-39). */
  observationId: string;
  /**
   * Raw circle reading φ, decimal degrees (D-40) — transient: on
   * blur the store converts it to the interior angle
   * (`θ = (360° − φ) mod 360`) and clears this field. Never part of
   * the definition.
   */
  rawReading: string;
}

/** Raw form inputs: strings as typed; numbers are parsed at run time. */
export interface TraverseFormInputs {
  type: TraverseType;
  startPointCode: string;
  startMode: TraverseStartMode;
  backsightPointCode: string;
  startAzimuth: string;
  closingPointCode: string;
  /** Link only; "" means absent (angular misclosure not measurable). */
  closingAzimuth: string;
  /** Link only; "" means absent. */
  closingStationAngle: string;
  legs: TraverseLegDraft[];
}

export function initialTraverseLegDraft(fromCode = ""): TraverseLegDraft {
  return {
    fromCode,
    toCode: "",
    angleDeg: "",
    horizontalDistance: "",
    observationId: "",
    rawReading: "",
  };
}

/** Two empty legs: the minimum for a traverse (≥ 2 legs, §5.3). */
export function initialTraverseInputs(): TraverseFormInputs {
  return {
    type: "closed",
    startPointCode: "",
    startMode: "backsight",
    backsightPointCode: "",
    startAzimuth: "",
    closingPointCode: "",
    closingAzimuth: "",
    closingStationAngle: "",
    legs: [initialTraverseLegDraft(), initialTraverseLegDraft()],
  };
}

/** Parse a numeric field, or fail with a clear message. */
function parseNumberField(
  raw: string,
  label: string,
): { ok: true; value: number } | { ok: false; errors: string[] } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, errors: [`${label} is required`] };
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value)) {
    return { ok: false, errors: [`${label} must be a number`] };
  }
  return { ok: true, value };
}

/** Parse an optional numeric field: "" means absent. */
function parseOptionalNumberField(
  raw: string,
  label: string,
): { ok: true; value: number | undefined } | { ok: false; errors: string[] } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: true, value: undefined };
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value)) {
    return { ok: false, errors: [`${label} must be a number`] };
  }
  return { ok: true, value };
}

function requireCode(raw: string, label: string): string | null {
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Build the data-layer definition from the form. UI-level failures
 * only (empty codes, non-numeric numbers, fewer than 2 leg rows);
 * the named §5.3 errors (un-chained legs, out-of-range angles,
 * missing control points) come from the data layer.
 */
export function buildTraverseDefinition(
  inputs: TraverseFormInputs,
): ValidationResult<TraverseDefinition> {
  const startPointCode = requireCode(inputs.startPointCode, "start point");
  if (startPointCode === null) {
    return { ok: false, errors: ["start point code is required"] };
  }
  const closingPointCode = requireCode(
    inputs.closingPointCode,
    "closing point",
  );
  if (closingPointCode === null) {
    return { ok: false, errors: ["closing point code is required"] };
  }
  let backsightPointCode: string | undefined;
  let startAzimuth: number | undefined;
  if (inputs.startMode === "backsight") {
    const code = requireCode(inputs.backsightPointCode, "backsight point");
    if (code === null) {
      return { ok: false, errors: ["backsight point code is required"] };
    }
    backsightPointCode = code;
  } else {
    const parsed = parseNumberField(inputs.startAzimuth, "start azimuth");
    if (!parsed.ok) return parsed;
    startAzimuth = parsed.value;
  }
  const closingAzimuth = parseOptionalNumberField(
    inputs.closingAzimuth,
    "closing azimuth",
  );
  if (!closingAzimuth.ok) return closingAzimuth;
  const closingStationAngle = parseOptionalNumberField(
    inputs.closingStationAngle,
    "closing station angle",
  );
  if (!closingStationAngle.ok) return closingStationAngle;
  if (inputs.legs.length < 2) {
    return { ok: false, errors: ["traverse needs at least 3 stations"] };
  }
  const legs: TraverseDefinition["legs"] = [];
  for (let i = 0; i < inputs.legs.length; i++) {
    const draft = inputs.legs[i];
    const label = `leg ${i + 1}`;
    const fromCode = requireCode(draft.fromCode, `${label} from point`);
    if (fromCode === null) {
      return { ok: false, errors: [`${label} from point code is required`] };
    }
    const toCode = requireCode(draft.toCode, `${label} to point`);
    if (toCode === null) {
      return { ok: false, errors: [`${label} to point code is required`] };
    }
    const angle = parseNumberField(draft.angleDeg, `${label} angle`);
    if (!angle.ok) return angle;
    const distance = parseNumberField(
      draft.horizontalDistance,
      `${label} distance`,
    );
    if (!distance.ok) return distance;
    legs.push({
      fromCode,
      toCode,
      angleDeg: angle.value,
      horizontalDistance: distance.value,
      ...(draft.observationId.trim().length > 0
        ? { observationId: draft.observationId.trim() }
        : {}),
    });
  }
  return {
    ok: true,
    value: {
      type: inputs.type,
      startPointCode,
      ...(backsightPointCode !== undefined ? { backsightPointCode } : {}),
      ...(startAzimuth !== undefined ? { startAzimuth } : {}),
      closingPointCode,
      ...(closingAzimuth.value !== undefined
        ? { closingAzimuth: closingAzimuth.value }
        : {}),
      ...(closingStationAngle.value !== undefined
        ? { closingStationAngleDeg: closingStationAngle.value }
        : {}),
      legs,
    },
  };
}
