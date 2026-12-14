/**
 * Leveling request builder — SURVEM-PS-12 P-04 (§6.1).
 *
 * The pure form-inputs → `LevelingDefinition` translation, the
 * same shape as `lib/traverse-request.ts` (PS-05 P-04): light
 * UI-level validation only (empty required codes, non-numeric
 * readings). Semantic validation stays in the P-03 data layer
 * (benchmark resolution, height-kind mixing, chaining, closure
 * rules) — this module only shapes what the user typed.
 *
 * Benchmarks (D-142): a code plus an optional typed elevation —
 * empty elevation means "resolve the existing point and take its
 * elevation/height kind"; a typed elevation carries the declared
 * run height kind (empty = undeclared, the data layer defaults
 * it to `unknown` with the declared warning, FR-06).
 */

import type { LevelingDefinition } from "./leveling-runs";
import type { LevelingType } from "./leveling-types";
import type { HeightKind } from "./types";
import type { ValidationResult } from "./validation";

/** One intermediate-sight row of a setup: strings as typed. */
export interface LevelingIntermediateDraft {
  code: string;
  /** Staff reading in metres (D-139). */
  reading: string;
}

/** One setup row of the panel form: strings as typed (§4.1). */
export interface LevelingSetupDraft {
  fromCode: string;
  toCode: string;
  /** Backsight staff reading in metres. */
  backsight: string;
  /** Foresight staff reading in metres. */
  foresight: string;
  /** Setup distance in metres; "" = absent (D-138/D-140). */
  distance: string;
  /** Linked `level` observation id, or "" for manual entry (D-141). */
  observationId: string;
  intermediates: LevelingIntermediateDraft[];
}

/** Raw form inputs: strings as typed; numbers parsed at run time. */
export interface LevelingFormInputs {
  type: LevelingType;
  /** Start benchmark station code (D-142). */
  startCode: string;
  /** Typed start elevation (m); "" = from the existing point. */
  startElevation: string;
  /** Closing benchmark station code (= start when closed). */
  closingCode: string;
  /** Typed closing elevation (m); "" = from the existing point. */
  closingElevation: string;
  /** Declared run height kind; "" = undeclared (FR-06). */
  heightKind: HeightKind | "";
  setups: LevelingSetupDraft[];
}

export function initialLevelingSetupDraft(
  fromCode = "",
): LevelingSetupDraft {
  return {
    fromCode,
    toCode: "",
    backsight: "",
    foresight: "",
    distance: "",
    observationId: "",
    intermediates: [],
  };
}

/** One empty setup: the minimum for a leveling run (§4.1). */
export function initialLevelingInputs(): LevelingFormInputs {
  return {
    type: "link",
    startCode: "",
    startElevation: "",
    closingCode: "",
    closingElevation: "",
    heightKind: "",
    setups: [initialLevelingSetupDraft()],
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

function requireCode(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Build the data-layer definition from the form. UI-level
 * failures only (empty codes, non-numeric numbers, no setup
 * rows); the named §5/FR-08 errors (un-chained setups, benchmark
 * not found, height-kind mixing) come from the data layer.
 */
export function buildLevelingDefinition(
  inputs: LevelingFormInputs,
): ValidationResult<LevelingDefinition> {
  const startCode = requireCode(inputs.startCode);
  if (startCode === null) {
    return { ok: false, errors: ["start benchmark code is required"] };
  }
  const closingCode = requireCode(inputs.closingCode);
  if (closingCode === null) {
    return { ok: false, errors: ["closing benchmark code is required"] };
  }
  const startElevation = parseOptionalNumberField(
    inputs.startElevation,
    "start benchmark elevation",
  );
  if (!startElevation.ok) return startElevation;
  const closingElevation = parseOptionalNumberField(
    inputs.closingElevation,
    "closing benchmark elevation",
  );
  if (!closingElevation.ok) return closingElevation;
  if (inputs.setups.length < 1) {
    return { ok: false, errors: ["leveling needs at least 1 setup"] };
  }
  const setups: LevelingDefinition["setups"] = [];
  for (let i = 0; i < inputs.setups.length; i++) {
    const draft = inputs.setups[i];
    const label = `setup ${i + 1}`;
    const fromCode = requireCode(draft.fromCode);
    if (fromCode === null) {
      return { ok: false, errors: [`${label} from station code is required`] };
    }
    const toCode = requireCode(draft.toCode);
    if (toCode === null) {
      return { ok: false, errors: [`${label} to station code is required`] };
    }
    const backsight = parseNumberField(draft.backsight, `${label} backsight`);
    if (!backsight.ok) return backsight;
    const foresight = parseNumberField(draft.foresight, `${label} foresight`);
    if (!foresight.ok) return foresight;
    const distance = parseOptionalNumberField(
      draft.distance,
      `${label} distance`,
    );
    if (!distance.ok) return distance;
    const intermediates: LevelingDefinition["setups"][number]["intermediates"] =
      [];
    for (let j = 0; j < draft.intermediates.length; j++) {
      const intermediate = draft.intermediates[j];
      const code = requireCode(intermediate.code);
      if (code === null) {
        return {
          ok: false,
          errors: [`${label} intermediate ${j + 1} code is required`],
        };
      }
      const reading = parseNumberField(
        intermediate.reading,
        `${label} intermediate ${j + 1} reading`,
      );
      if (!reading.ok) return reading;
      intermediates.push({ code, readingM: reading.value });
    }
    setups.push({
      fromCode,
      toCode,
      backsightM: backsight.value,
      foresightM: foresight.value,
      ...(distance.value !== undefined ? { distanceM: distance.value } : {}),
      intermediates,
      ...(draft.observationId.trim().length > 0
        ? { observationId: draft.observationId.trim() }
        : {}),
    });
  }
  return {
    ok: true,
    value: {
      type: inputs.type,
      start: {
        code: startCode,
        ...(startElevation.value !== undefined
          ? { elevationM: startElevation.value }
          : {}),
      },
      closing: {
        code: closingCode,
        ...(closingElevation.value !== undefined
          ? { elevationM: closingElevation.value }
          : {}),
      },
      ...(inputs.heightKind !== "" ? { heightKind: inputs.heightKind } : {}),
      setups,
    },
  };
}
