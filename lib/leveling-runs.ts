/**
 * Leveling application layer — SURVEM-PS-12 P-03 (§6.3, D-141–D-146).
 *
 * `computeLeveling` resolves benchmarks and runs the pure P-02
 * engine — read-only: no writes, no version bump (D-144).
 * `saveLevelingRun` (re-exported below, `lib/leveling-save.ts`)
 * persists a computed run in `levelingRuns` (Dexie v10); the
 * apply half lives in `lib/leveling-apply.ts`.
 *
 * Gates (§6.3, D-146): compute/view any assigned member;
 * save/apply admin/engineer. A non-member gets exactly the
 * dataset not-found error (AC-07). An archived dataset/project
 * freezes saves and applies but NOT evaluation.
 *
 * Benchmarks (D-142): an existing active point (its elevation
 * and height kind) or a typed elevation with a declared height
 * kind. One height kind for the whole run: any two different
 * declared kinds — `unknown` against a known kind included —
 * are the named mixing refusal (FR-06/D-09); a run whose kind
 * is `unknown` carries the declared warning on the record.
 * Station codes are canonicalized to the resolved point's own
 * code where a point exists (traverse M2 identity); a station
 * without a point keeps its entered code and is declared
 * not-applied at apply time (D-143).
 *
 * CRS (FR-07): compute and save require no CRS; the record
 * carries the dataset CRS id or null. Only apply requires a
 * declared CRS, because it creates points.
 */

import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import {
  computeLevelingRun,
  normalizeStationCode,
} from "./leveling";
import { matchSetupObservation } from "./leveling-guards";
import {
  LEVELING_UNKNOWN_HEIGHT_KIND_WARNING,
  LevelingError,
  levelingWarningsFor,
  type LevelingRun,
  type LevelingSetup,
  type LevelingType,
} from "./leveling-types";
import { resolveActingUserId } from "./permissions";
import { withStorageErrors } from "./storage-errors";
import { now } from "./time";
import { resolveStationPoints } from "./traverse-guards";
import { HEIGHT_KINDS, type HeightKind, type SurveyPoint } from "./types";
import type { ValidationResult } from "./validation";

/** Declared warning stored on an `unknown` height-kind run (FR-06). */
export { LEVELING_UNKNOWN_HEIGHT_KIND_WARNING };

// Input types
// ---------------------------------------------------------------------------

/**
 * One benchmark (D-142): `elevationM` absent = resolve the active
 * point named by `code` and take its elevation/height kind;
 * present = typed elevation, kind from `heightKind` or the
 * definition's declared kind, else `unknown`.
 */
export interface LevelingBenchmarkInput {
  code: string;
  elevationM?: number;
  heightKind?: HeightKind;
}

/** The user-facing leveling definition `computeLeveling` takes. */
export interface LevelingDefinition {
  type: LevelingType;
  start: LevelingBenchmarkInput;
  closing: LevelingBenchmarkInput;
  /** Declared run height kind; must agree with point benchmarks. */
  heightKind?: HeightKind;
  setups: LevelingSetup[];
}

/**
 * A computed run not yet saved: everything a `LevelingRun`
 * carries except identity/persistence fields, assigned by
 * `saveLevelingRun`.
 */
export type ComputedLevelingRun = Omit<
  LevelingRun,
  "id" | "name" | "createdBy" | "createdAt" | "updatedAt" | "status"
> & { status: "computed" };

/** Input to `saveLevelingRun` (§4.2). */
export interface SaveLevelingRunInput {
  run: ComputedLevelingRun;
  /** Run name, 1–64 chars, unique within the dataset (D-04 pattern). */
  name: string;
}

/** Input to `applyLeveling` (D-143). */
export interface ApplyLevelingInput {
  runId: string;
  /**
   * New point code per station code. Every non-benchmark station
   * WITH an existing point needs one; a code for a benchmark
   * station is rejected; a code for a station without a point is
   * declared not-applied, never silently dropped (FR-05).
   */
  codes: Record<string, string>;
  description?: string;
}

export interface ApplyLevelingResult {
  points: SurveyPoint[];
  datasetVersion: number;
  /** Stations not applied because no existing point carries them. */
  notApplied: string[];
}

// Benchmark resolution (D-142) + single height kind (FR-06)
// ---------------------------------------------------------------------------

interface ResolvedBenchmark {
  code: string;
  elevationM: number;
  heightKind: HeightKind;
}

function resolveBenchmark(
  input: LevelingBenchmarkInput,
  declaredKind: HeightKind | undefined,
  points: Map<string, SurveyPoint>,
  datasetId: string,
): ValidationResult<ResolvedBenchmark> {
  const code = typeof input.code === "string" ? input.code.trim() : "";
  const point = points.get(normalizeStationCode(code));
  if (input.elevationM === undefined) {
    if (point === undefined) {
      return {
        ok: false,
        errors: [
          `benchmark point "${code}" not found in dataset ${datasetId}`,
        ],
      };
    }
    if (point.elevation === null) {
      return {
        ok: false,
        errors: [`benchmark point "${point.code}" has no elevation`],
      };
    }
    return {
      ok: true,
      value: {
        code: point.code,
        elevationM: point.elevation,
        heightKind: point.heightKind,
      },
    };
  }
  // Typed benchmark (P-07 m1): when a point already carries
  // this code, its height kind is part of the station's
  // identity — a typed/declared kind that disagrees with the
  // point's is the FR-06 mixing refusal, never a silent
  // override; with no kind declared, the point's kind is
  // adopted instead of defaulting to `unknown` beside a point
  // whose kind is known.
  const declared = input.heightKind ?? declaredKind;
  if (
    point !== undefined &&
    declared !== undefined &&
    declared !== point.heightKind
  ) {
    return {
      ok: false,
      errors: ["height kinds must not be mixed in a leveling run"],
    };
  }
  return {
    ok: true,
    value: {
      code: point?.code ?? code,
      elevationM: input.elevationM,
      heightKind: declared ?? point?.heightKind ?? "unknown",
    },
  };
}

// computeLeveling — evaluation only, no writes (D-144)
// ---------------------------------------------------------------------------

async function computeLevelingImpl(
  projectId: string,
  datasetId: string,
  definition: LevelingDefinition,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ComputedLevelingRun>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "computeLeveling",
    dbInstance,
  );
  if (!scope.ok) return scope;
  if (definition.setups.length < 1) {
    return { ok: false, errors: ["leveling needs at least 1 setup"] };
  }
  // Declared kinds must be real height kinds (runtime callers).
  for (const kind of [
    definition.heightKind,
    definition.start.heightKind,
    definition.closing.heightKind,
  ]) {
    if (
      kind !== undefined &&
      !(HEIGHT_KINDS as readonly string[]).includes(kind)
    ) {
      return {
        ok: false,
        errors: ["height kinds must not be mixed in a leveling run"],
      };
    }
  }
  // Batch-resolve every station code that has a point (canonical
  // identity + benchmark lookup in one query, traverse m1/M2).
  const stationPoints = await resolveStationPoints(dbInstance, datasetId, [
    definition.start.code,
    definition.closing.code,
    ...definition.setups.flatMap((setup) => [
      setup.fromCode,
      setup.toCode,
      ...setup.intermediates.map((intermediate) => intermediate.code),
    ]),
  ]);
  const start = resolveBenchmark(
    definition.start,
    definition.heightKind,
    stationPoints,
    datasetId,
  );
  if (!start.ok) return start;
  const closing = resolveBenchmark(
    definition.closing,
    definition.heightKind,
    stationPoints,
    datasetId,
  );
  if (!closing.ok) return closing;
  // One height kind for the whole run (FR-06): every declared
  // kind — definition, benchmarks — must agree exactly.
  const declaredKinds = new Set<HeightKind>([
    start.value.heightKind,
    closing.value.heightKind,
    ...(definition.heightKind !== undefined
      ? [definition.heightKind]
      : []),
  ]);
  if (declaredKinds.size > 1) {
    return {
      ok: false,
      errors: ["height kinds must not be mixed in a leveling run"],
    };
  }
  const heightKind = start.value.heightKind;
  // One observation backs at most one setup (D-141).
  const linkedIds = definition.setups
    .map((setup) => setup.observationId)
    .filter((id): id is string => id !== undefined);
  if (new Set(linkedIds).size !== linkedIds.length) {
    return {
      ok: false,
      errors: ["observation is linked to more than one setup"],
    };
  }
  const canonical = (code: string): string =>
    stationPoints.get(normalizeStationCode(code))?.code ?? code.trim();
  const canonicalSetups: LevelingSetup[] = [];
  for (const setup of definition.setups) {
    if (setup.observationId !== undefined) {
      const matched = await matchSetupObservation(
        dbInstance,
        datasetId,
        setup,
      );
      if (!matched.ok) return matched;
    }
    canonicalSetups.push({
      fromCode: canonical(setup.fromCode),
      toCode: canonical(setup.toCode),
      backsightM: setup.backsightM,
      foresightM: setup.foresightM,
      ...(setup.distanceM !== undefined
        ? { distanceM: setup.distanceM }
        : {}),
      intermediates: setup.intermediates.map((intermediate) => ({
        code: canonical(intermediate.code),
        readingM: intermediate.readingM,
      })),
      ...(setup.observationId !== undefined
        ? { observationId: setup.observationId }
        : {}),
    });
  }
  let output;
  try {
    output = computeLevelingRun({
      type: definition.type,
      startCode: start.value.code,
      startElevationM: start.value.elevationM,
      closingCode: closing.value.code,
      closingElevationM: closing.value.elevationM,
      setups: canonicalSetups.map((setup) => ({
        fromCode: setup.fromCode,
        toCode: setup.toCode,
        backsightM: setup.backsightM,
        foresightM: setup.foresightM,
        ...(setup.distanceM !== undefined
          ? { distanceM: setup.distanceM }
          : {}),
        intermediates: setup.intermediates,
      })),
    });
  } catch (caught) {
    if (caught instanceof LevelingError) {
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
      crs: scope.value.crs?.id ?? null,
      units: { distance: "metres" },
      computedAt: now(),
      startCode: start.value.code,
      startElevationM: start.value.elevationM,
      closingCode: closing.value.code,
      closingElevationM: closing.value.elevationM,
      heightKind,
      setups: canonicalSetups,
      misclosureM: output.misclosureM,
      totalDistanceM: output.totalDistanceM,
      distributionMethod: output.distributionMethod,
      toleranceM: output.toleranceM,
      exceedsTolerance: output.exceedsTolerance,
      corrections: output.corrections,
      adjustedElevations: output.adjustedElevations,
      unadjustedElevations: output.unadjustedElevations,
      // FR-06 unknown-kind + P-07 m5 apply-range warnings,
      // declared on the record at compute time.
      warnings: levelingWarningsFor(heightKind, output.adjustedElevations),
      status: "computed",
    },
  };
}

export const computeLeveling = withStorageErrors(
  "computeLeveling",
  computeLevelingImpl,
);

export { saveLevelingRun } from "./leveling-save";
