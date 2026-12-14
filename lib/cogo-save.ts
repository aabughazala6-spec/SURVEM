/**
 * COGO save path — SURVEM-PS-04 P-03 (§6.3, §4.4).
 *
 * Split out of `lib/cogo-points.ts` by the 500-line rule.
 * `saveCogoPoint` saves a computed coordinate as a new point with
 * `origin: "derived"` and a `derivedFrom` lineage string (§4.4), in
 * ONE Dexie transaction that also bumps the dataset version by
 * exactly 1 (D-35).
 *
 * Gates (§6.5, D-31): save is admin/engineer (the named
 * `saveCogoPoint` matrix row, added in P-05). A non-member gets
 * exactly the dataset not-found error (AC-07). An archived
 * dataset/project freezes saves (F-03/F-08).
 *
 * M1 lesson (PS-03 P-08): the membership/role and freeze re-checks
 * run INSIDE the save transaction (`openDatasetForWrite` +
 * `getMembershipRole`), not only at the pre-transaction gates — an
 * archive or membership removal landing mid-save must not let the
 * write through. The write itself does NOT call `createPoint`:
 * that function's own transaction has no in-transaction membership
 * re-check, so delegating to it would reopen the M1 window. The
 * mechanics are the same as `createPoint`'s (clash check +
 * `validatePoint` + add + bump, bump failure throws per m1), just
 * in this transaction.
 */

import {
  encodeDerivedFrom,
  formatAzimuth,
  formatDistance,
  parseDms,
} from "./cogo-angles";
import {
  CogoError,
  type CogoFunction,
  type CogoPoint,
  type CogoResult,
  type DistanceDistanceOutput,
} from "./cogo-types";
import { requireProjectedCrs } from "./cogo-points";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import {
  bumpDatasetVersion,
  findCodeClashes,
  openDatasetForWrite,
  requireDatasetWritable,
} from "./dataset-write";
import { getMembershipRole } from "./memberships";
import {
  PERMISSION_MATRIX,
  canPerform,
  datasetNotFoundError,
  permissionDeniedError,
  resolveActingUserId,
} from "./permissions";
import { withStorageErrors } from "./storage-errors";
import { writeSyncHook } from "./sync-hooks";
import { now } from "./time";
import type { SurveyPoint } from "./types";
import type { ValidationResult } from "./validation";
import { validatePoint } from "./validation-points";

/** Input to `saveCogoPoint` (§4.4, §6.3). */
export interface SaveCogoPointInput {
  /** The `runCogo` result to save — must belong to this dataset. */
  result: CogoResult;
  /**
   * Required for `distanceDistance`: which of its solutions to save
   * (0-based). Ignored for the other savable functions.
   */
  solutionIndex?: number;
  /** Code for the new point (D-07, 1–64 chars after trimming). */
  code: string;
  /**
   * Optional description. No auto-generated description at this
   * layer — the UI suggests one in P-04 (§4.4).
   */
  description?: string;
}

export interface SaveCogoPointResult {
  point: SurveyPoint;
  datasetVersion: number;
}

function isCogoPoint(value: unknown): value is CogoPoint {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.easting === "number" &&
    Number.isFinite(record.easting) &&
    typeof record.northing === "number" &&
    Number.isFinite(record.northing)
  );
}

/** An input value that must be a number (or a DMS string) — for the encoding. */
function numericInput(value: unknown, name: string): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new CogoError("invalid-input", `${name} must be a finite number`);
    }
    return value;
  }
  if (typeof value === "string") {
    return parseDms(value);
  }
  throw new CogoError(
    "invalid-input",
    `${name} must be a number or DMS angle`,
  );
}

/**
 * The coordinate to save from a result (§4.4): `forward` /
 * `bearingBearing` / `offset` carry exactly one coordinate;
 * `distanceDistance` carries one or two solutions and the caller
 * picks one; `inverse` / `angle` / `polygon` produce no coordinate
 * and cannot be saved.
 */
function extractSaveCoordinate(
  result: CogoResult,
  solutionIndex: number | undefined,
): { ok: true; value: CogoPoint } | { ok: false; errors: string[] } {
  switch (result.function) {
    case "forward":
    case "bearingBearing":
    case "offset": {
      if (!isCogoPoint(result.outputs)) {
        return {
          ok: false,
          errors: [`${result.function} result has no coordinate to save`],
        };
      }
      return {
        ok: true,
        value: {
          easting: result.outputs.easting,
          northing: result.outputs.northing,
        },
      };
    }
    case "distanceDistance": {
      const outputs = result.outputs as DistanceDistanceOutput;
      if (
        typeof outputs !== "object" ||
        outputs === null ||
        !Array.isArray(outputs.solutions) ||
        outputs.solutions.length === 0 ||
        !outputs.solutions.every(isCogoPoint)
      ) {
        return {
          ok: false,
          errors: ["distanceDistance result has no solutions to save"],
        };
      }
      if (solutionIndex === undefined) {
        return {
          ok: false,
          errors: [
            `distanceDistance has ${outputs.solutions.length} solution${outputs.solutions.length === 1 ? "" : "s"} — choose one to save (solutionIndex)`,
          ],
        };
      }
      if (
        !Number.isInteger(solutionIndex) ||
        solutionIndex < 0 ||
        solutionIndex >= outputs.solutions.length
      ) {
        return {
          ok: false,
          errors: [
            `solutionIndex ${solutionIndex} is out of range for ${outputs.solutions.length} solution${outputs.solutions.length === 1 ? "" : "s"}`,
          ],
        };
      }
      return { ok: true, value: outputs.solutions[solutionIndex] };
    }
    default: {
      const fn: CogoFunction = result.function;
      return {
        ok: false,
        errors: [
          `${fn} produces no coordinate to save — only forward, bearingBearing, distanceDistance and offset results can be saved as points (§4.4)`,
        ],
      };
    }
  }
}

/**
 * A point reference as encoded in `derivedFrom` (§4.4): a stored
 * code as-is; a transient source (§4.2) as
 * `transient:<easting>;<northing>` with 3 decimals — the semicolon
 * separates the coordinates because the comma separates codes.
 * The transient is recorded at display precision on purpose: the
 * lineage names the source, the full-precision coordinate lives on
 * the saved point itself.
 */
function formatPointRef(ref: unknown): string {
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
    return `transient:${easting.toFixed(3)};${northing.toFixed(3)}`;
  }
  return String(ref);
}

/**
 * The `derivedFrom` lineage string (§4.4): `cogo:<function>:
 * <sourceCodes>:<inputs>:v=<datasetVersion>`, azimuths to 4 decimals
 * and distances to 3 (§5.4). `distanceDistance` adds `sol=<index>`
 * — the spec's examples cover only forward/bearingBearing/offset,
 * so the `sol` field is a PS-04 interpretation that makes the saved
 * solution reproducible from the string alone. `v=` (P-07 m4) is
 * the dataset version AT COMPUTE TIME (the result's
 * `datasetVersion`): recompute-from-lineage must run against the
 * dataset state the result was computed on, so the version travels
 * with the lineage.
 */
function buildDerivedFrom(
  result: CogoResult,
  solutionIndex: number | undefined,
): string {
  const inputs = result.inputs;
  const az = (name: string): string =>
    formatAzimuth(numericInput(inputs[name], name)).toFixed(4);
  const dist = (name: string): string =>
    formatDistance(numericInput(inputs[name], name)).toFixed(3);
  const version = `v=${result.datasetVersion}`;
  switch (result.function) {
    case "forward":
      return encodeDerivedFrom(
        "forward",
        [formatPointRef(inputs.from)],
        [`az=${az("azimuth")}`, `dist=${dist("distance")}`, version],
      );
    case "bearingBearing":
      return encodeDerivedFrom(
        "bearingBearing",
        [formatPointRef(inputs.from), formatPointRef(inputs.to)],
        [`az1=${az("azimuth1")}`, `az2=${az("azimuth2")}`, version],
      );
    case "distanceDistance":
      return encodeDerivedFrom(
        "distanceDistance",
        [formatPointRef(inputs.from), formatPointRef(inputs.to)],
        [
          `r1=${dist("radius1")}`,
          `r2=${dist("radius2")}`,
          `sol=${solutionIndex ?? 0}`,
          version,
        ],
      );
    case "offset":
      return encodeDerivedFrom(
        "offset",
        [formatPointRef(inputs.from)],
        [`az=${az("azimuth")}`, `dist=${dist("distance")}`, version],
      );
    default:
      // Unreachable: extractSaveCoordinate rejects the other
      // functions first. Kept total so a future function cannot
      // silently produce a lineage string.
      throw new CogoError(
        "invalid-input",
        `${result.function} produces no coordinate to save`,
      );
  }
}

async function saveCogoPointImpl(
  projectId: string,
  datasetId: string,
  input: SaveCogoPointInput,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<SaveCogoPointResult>> {
  const actor = resolveActingUserId(actingUserId);
  // Save is a write: admin/engineer only (D-31).
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "saveCogoPoint",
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
  const crs = requireProjectedCrs(scope.value);
  if (!crs.ok) return crs;
  // The result must belong to this dataset and CRS — a stale or
  // foreign result is rejected before any write.
  if (input.result.datasetId !== datasetId) {
    return {
      ok: false,
      errors: [
        `COGO result belongs to dataset ${input.result.datasetId}, not ${datasetId}`,
      ],
    };
  }
  if (input.result.crs !== crs.value) {
    return {
      ok: false,
      errors: [
        `COGO result CRS ${input.result.crs} does not match the Dataset CRS ${crs.value}`,
      ],
    };
  }
  let coordinate: CogoPoint;
  let derivedFrom: string;
  try {
    const extracted = extractSaveCoordinate(
      input.result,
      input.solutionIndex,
    );
    if (!extracted.ok) return extracted;
    coordinate = extracted.value;
    derivedFrom = buildDerivedFrom(input.result, input.solutionIndex);
  } catch (caught) {
    if (caught instanceof CogoError) {
      return { ok: false, errors: [caught.message] };
    }
    throw caught;
  }
  const stamp = now();
  const changeNote = `added derived point ${input.code.trim()} (cogo ${input.result.function})`;
  const candidate: SurveyPoint = {
    id: crypto.randomUUID(),
    datasetId,
    code: input.code.trim(),
    easting: coordinate.easting,
    northing: coordinate.northing,
    elevation: null,
    heightKind: "unknown",
    crs: crs.value,
    origin: "derived",
    ...(input.description !== undefined
      ? { description: input.description }
      : {}),
    status: "active",
    derivedFrom,
    createdBy: actor,
    createdAt: stamp,
    updatedAt: stamp,
  };
  return dbInstance.transaction(
    "rw",
    [
      dbInstance.points,
      dbInstance.datasets,
    // `memberships` + `projects` are in scope for the
    // in-transaction membership re-check (M1) and the freeze
    // re-check inside `openDatasetForWrite` (M1): a table read
    // inside a Dexie transaction must be in scope.
      dbInstance.memberships,
      dbInstance.projects,
      dbInstance.syncOutbox,
      dbInstance.auditLog,
    ],
    async () => {
      // Re-read inside the transaction (§5.1 invariant 6, PS-03
      // §5.1.6): the dataset or project may have been archived, or
      // its CRS changed, since the pre-transaction gates.
      const dataset = await openDatasetForWrite(
        dbInstance,
        projectId,
        datasetId,
        crs.value,
        "points",
      );
      if (!dataset.ok) return dataset;
      // Membership + role re-check inside the transaction (M1):
      // the actor may have been removed, or demoted, after the
      // pre-transaction gate. Same error wording as the gate, so a
      // non-member still gets the dataset not-found error.
      const role = await getMembershipRole(projectId, actor, dbInstance);
      if (role === null) {
        return {
          ok: false,
          errors: [datasetNotFoundError(projectId, datasetId)],
        };
      }
      if (!canPerform("saveCogoPoint", role)) {
        return {
          ok: false,
          errors: [
            permissionDeniedError(
              "saveCogoPoint",
              PERMISSION_MATRIX.saveCogoPoint,
            ),
          ],
        };
      }
      const clashCodes = await findCodeClashes(
        dbInstance,
        datasetId,
        candidate.code,
      );
      const validated = validatePoint(candidate, {
        crsFamily: dataset.value.crs?.family,
        siblingCodes: clashCodes,
      });
      if (!validated.ok) return validated;
      await dbInstance.points.add(validated.value);
      const bumped = await bumpDatasetVersion(
        dbInstance,
        projectId,
        datasetId,
        changeNote,
        stamp,
      );
      // Structural atomicity (P-08 m1): throw, don't return — a
      // returned error value would commit the transaction with the
      // point already added.
      if (!bumped.ok) throw new Error(bumped.errors.join("; "));
      // COGO save is a point creation (origin derived, D-31):
      // point.create, with the COGO function in details. Running
      // COGO itself writes nothing and is not audited (§5.5).
      await writeSyncHook(dbInstance, {
        projectId,
        datasetId,
        actorId: actor,
        action: "point.create",
        entity: "points",
        recordId: validated.value.id,
        intents: [
          { entity: "points", recordId: validated.value.id, datasetId, datasetVersion: bumped.value.version },
          { entity: "datasets", recordId: datasetId, datasetId, datasetVersion: bumped.value.version },
        ],
        details: {
          code: validated.value.code,
          origin: "derived",
          cogoFunction: input.result.function,
          changeNote,
          datasetVersionBefore: bumped.value.version - 1,
          datasetVersionAfter: bumped.value.version,
        },
        at: stamp,
      });
      return {
        ok: true,
        value: {
          point: validated.value,
          datasetVersion: bumped.value.version,
        },
      };
    },
  );
}

export const saveCogoPoint = withStorageErrors(
  "saveCogoPoint",
  saveCogoPointImpl,
);
