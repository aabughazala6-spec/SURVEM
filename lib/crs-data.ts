/**
 * Converted-readout application layer — SURVEM-PS-09 P-04
 * (§6.3, decisions D-93–D-106 approved 2026-12-14).
 *
 * Read-only by construction (D-94, invariant 1): converting a
 * point, a dataset batch, or a manual coordinate writes
 * NOTHING — no point, no dataset, no version bump, no stored
 * result. The stored coordinates in their source CRS stay the
 * record of record; a converted value is a computed picture
 * carrying its §4.1 context, and the original is always
 * returned beside it (invariant 8).
 *
 * Gates (§6.5, D-102): dataset readout is any assigned member
 * (`viewConverted`, Field included — a read surface, nothing
 * leaves the system); a non-member gets exactly the dataset
 * not-found error (AC-07). Archived dataset/project still
 * reads (freeze gates writes, not reads). One consistent
 * readonly snapshot per call (FR-08, PS-06 P-07 M5 pattern):
 * gate, dataset version/CRS, and points from a single Dexie
 * transaction, so the context describes exactly the data
 * converted. Dataset isolation (AC-03): points are read by
 * `datasetId` index only — a sibling dataset's points cannot
 * leak into a readout.
 *
 * Egypt 1907 (D-99): readout touching EPSG:22992 is allowed
 * with the permanent unvalidated warning attached to every
 * result; the export block lives in the export path (FR-05).
 * A dataset without a declared CRS converts nothing — no CRS
 * is ever guessed from coordinate magnitude (§5.6).
 */
import Dexie from "dexie";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import {
  EGYPT_1907_UNVALIDATED_WARNING,
  touchesEgypt1907,
} from "./crs-definitions";
import {
  convertBatch,
  convertCoordinate,
  pointCoordinate,
  requireCrsId,
} from "./crs-engine";

export { pointCoordinate } from "./crs-engine";
import {
  CrsError,
  type CrsBatchFailure,
  type CrsConversionContext,
  type CrsCoordinate,
  type CrsId,
} from "./crs-types";
import { resolveActingUserId } from "./permissions";
import { withStorageErrors } from "./storage-errors";
import type { Dataset, SurveyPoint } from "./types";
import type { ValidationResult } from "./validation";

/** Permanent warning when the conversion is unvalidated (§5.4). */
function warningFor(
  context: CrsConversionContext,
): string | null {
  return context.validationStatus === "unvalidated" && !context.identity
    ? EGYPT_1907_UNVALIDATED_WARNING
    : null;
}

/** One point's converted readout: original beside converted. */
export interface ConvertedPointReadout {
  pointId: string;
  code: string;
  status: SurveyPoint["status"];
  /** Elevation exactly as recorded, metres (D-101 — never converted). */
  elevation: number | null;
  heightKind: SurveyPoint["heightKind"];
  /** Stored coordinate in the dataset CRS (the record of record). */
  original: CrsCoordinate;
  /** Converted coordinate in the target CRS (computed, not stored). */
  converted: CrsCoordinate;
  context: CrsConversionContext;
  /** Permanent unvalidated warning, or null (§5.4). */
  warning: string | null;
}

/** Batch readout outcome (§5.6): successes + declared failures. */
export interface ConvertedDatasetReadout {
  readouts: ConvertedPointReadout[];
  /** Failed points, declared by code — never silently dropped. */
  failures: CrsBatchFailure[];
  context: CrsConversionContext;
  warning: string | null;
}

/** Manual (free) coordinate conversion outcome. */
export interface ConvertedManualReadout {
  original: CrsCoordinate;
  converted: CrsCoordinate;
  context: CrsConversionContext;
  warning: string | null;
}

function datasetCrsOrError(
  dataset: Dataset,
): ValidationResult<CrsId> {
  if (dataset.crs === undefined) {
    return {
      ok: false,
      errors: [
        "this dataset has no declared CRS, so its coordinates cannot be converted — declare the dataset CRS first; no CRS is guessed from coordinate magnitude",
      ],
    };
  }
  // Corrupt stored descriptor (P-08 m3): `crs` present but not
  // a catalog descriptor object is a named refusal, never a
  // TypeError misreported as a storage failure.
  const descriptor: unknown = dataset.crs;
  const id =
    descriptor !== null && typeof descriptor === "object"
      ? (descriptor as { id?: unknown }).id
      : undefined;
  try {
    return { ok: true, value: requireCrsId(id) };
  } catch (caught) {
    if (caught instanceof CrsError) {
      return { ok: false, errors: [caught.message] };
    }
    throw caught;
  }
}

function toReadout(
  point: SurveyPoint,
  source: CrsId,
  converted: CrsCoordinate,
  context: CrsConversionContext,
): ConvertedPointReadout {
  return {
    pointId: point.id,
    code: point.code,
    status: point.status,
    elevation: point.elevation,
    heightKind: point.heightKind,
    original: pointCoordinate(point, source),
    converted,
    context,
    warning: warningFor(context),
  };
}

async function convertDatasetPointImpl(
  projectId: string,
  datasetId: string,
  pointId: string,
  targetCrs: CrsId,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ConvertedPointReadout>> {
  const actor = resolveActingUserId(actingUserId);
  return dbInstance.transaction(
    "r",
    dbInstance.datasets,
    dbInstance.memberships,
    dbInstance.points,
    async (): Promise<ValidationResult<ConvertedPointReadout>> => {
      const scope = await requireDatasetRole(
        projectId,
        datasetId,
        actor,
        "viewConverted",
        dbInstance,
      );
      if (!scope.ok) return scope;
      const dataset = scope.value;
      const source = datasetCrsOrError(dataset);
      if (!source.ok) return source;
      const point = await dbInstance.points.get(pointId);
      if (point === undefined || point.datasetId !== datasetId) {
        // Dataset-scoped (AC-03): a point of another dataset is
        // indistinguishable from a missing one.
        return {
          ok: false,
          errors: [`point ${pointId} not found in dataset ${datasetId}`],
        };
      }
      try {
        const result = convertCoordinate(
          pointCoordinate(point, source.value),
          source.value,
          targetCrs,
        );
        const context: CrsConversionContext = {
          ...result.context,
          datasetId,
          datasetVersion: dataset.version,
        };
        return {
          ok: true,
          value: toReadout(point, source.value, result.coordinate, context),
        };
      } catch (caught) {
        if (caught instanceof CrsError) {
          return { ok: false, errors: [caught.message] };
        }
        throw caught;
      }
    },
  );
}

export const convertDatasetPoint = withStorageErrors(
  "convertDatasetPoint",
  convertDatasetPointImpl,
);

async function convertDatasetPointsImpl(
  projectId: string,
  datasetId: string,
  targetCrs: CrsId,
  includeArchived: boolean = false,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ConvertedDatasetReadout>> {
  const actor = resolveActingUserId(actingUserId);
  return dbInstance.transaction(
    "r",
    dbInstance.datasets,
    dbInstance.memberships,
    dbInstance.points,
    async (): Promise<ValidationResult<ConvertedDatasetReadout>> => {
      const scope = await requireDatasetRole(
        projectId,
        datasetId,
        actor,
        "viewConverted",
        dbInstance,
      );
      if (!scope.ok) return scope;
      const dataset = scope.value;
      const source = datasetCrsOrError(dataset);
      if (!source.ok) return source;
      const points = await dbInstance.points
        .where("[datasetId+createdAt]")
        .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
        .toArray();
      const selected = includeArchived
        ? points
        : points.filter((point) => point.status === "active");
      const batch = convertBatch(
        selected.map((point) => ({
          code: point.code,
          id: point.id,
          coordinate: pointCoordinate(point, source.value),
        })),
        source.value,
        targetCrs,
      );
      const context: CrsConversionContext = {
        ...batch.context,
        datasetId,
        datasetVersion: dataset.version,
      };
      // Join by input index, never by code (P-08 M2): corrupt
      // duplicate exact codes must each keep their own
      // converted coordinate and identity.
      const readouts = batch.successes.flatMap((success) => {
        const point = selected[success.index];
        return point === undefined
          ? []
          : [toReadout(point, source.value, success.coordinate, context)];
      });
      return {
        ok: true,
        value: {
          readouts,
          failures: batch.failures,
          context,
          warning: warningFor(context),
        },
      };
    },
  );
}

export const convertDatasetPoints = withStorageErrors(
  "convertDatasetPoints",
  convertDatasetPointsImpl,
);

/**
 * Manual coordinate conversion (§3.2): no dataset, no storage,
 * same named refusals and permanent Egypt 1907 warning. Pure
 * computation wrapped as a Result for the UI.
 */
export function convertManualCoordinate(
  coordinate: CrsCoordinate,
  sourceCrs: CrsId,
  targetCrs: CrsId,
): ValidationResult<ConvertedManualReadout> {
  try {
    const result = convertCoordinate(coordinate, sourceCrs, targetCrs);
    return {
      ok: true,
      value: {
        original: coordinate,
        converted: result.coordinate,
        context: result.context,
        warning: warningFor(result.context),
      },
    };
  } catch (caught) {
    if (caught instanceof CrsError) {
      return { ok: false, errors: [caught.message] };
    }
    throw caught;
  }
}

/** True when a readout must carry the permanent warning (§5.4). */
export function readoutNeedsWarning(
  source: CrsId,
  target: CrsId,
): boolean {
  return source !== target && touchesEgypt1907(source, target);
}
