/**
 * SurveyPoint data-layer functions — SURVEM-PS-02 P-04 (§7).
 *
 * Every function returns the P-02 discriminated Result, wrapped with
 * `withStorageErrors`; scope and role are enforced at the data layer
 * through `requireDatasetRole` — a non-member gets exactly the
 * dataset not-found error (AC-07). An archived project (F-03) or an
 * archived dataset (F-08) freezes all point writes while reads stay
 * allowed (AC-06). Shared write mechanics live in lib/dataset-write.ts.
 * Every accepted point mutation is a material change to its dataset
 * (D-03 / D-12): the dataset version bumps by exactly 1 in the SAME
 * Dexie transaction as the write, via `nextVersion()` (AC-08).
 * Code uniqueness (D-07) is enforced ATOMICALLY in that transaction
 * (F-01 pattern): the duplicate-code check (`findCodeClashes`,
 * index-backed), the `add`/`put`, and the version bump — so concurrent
 * creates/renames with case-differing codes leave exactly one point.
 * Uniqueness is exact code only (D-11). Permissions (§6.5 matrix,
 * P-06): every function gates on its matrix row through
 * `requireDatasetRole` — writes admin/engineer only, reads any
 * assigned member. `updatedAt` is refreshed on every accepted write
 * and always equals `createdAt` for a point never edited (5.2, AC-03).
 */

import {
  bumpDatasetVersion,
  findCodeClashes,
  openDatasetForWrite,
  requireDatasetWritable,
  validateListOptions,
  type ListOptions,
} from "./dataset-write";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import { resolveActingUserId } from "./permissions";
import { withStorageErrors } from "./storage-errors";
import { now } from "./time";
import type { PointOrigin, SurveyPoint } from "./types";
import type { ValidationResult } from "./validation";
import { isUuid } from "./validation";
import { validatePoint } from "./validation-points";
import { validateDatasetEdit } from "./versioning";

export interface CreatePointInput {
  code: string;
  easting: number;
  northing: number;
  /** Elevation in metres — null for a 2D point (§4.1). */
  elevation: number | null;
  heightKind: SurveyPoint["heightKind"];
  /** CRS id the coordinates are recorded in — must equal the dataset's `crs.id` at write time (FR-09). */
  crs: string;
  /** How the point entered the dataset — defaults to `manual`; Import passes `imported` (§4.1). */
  origin?: PointOrigin;
  accuracy?: SurveyPoint["accuracy"];
  description?: string;
  sourceRecordId?: string;
  derivedFrom?: string;
  /**
   * Optional explicit changeNote for the dataset version bump (§5.2).
   * Auto-generated (`added point P-001`) when omitted.
   */
  changeNote?: string;
}

/**
 * Fields an edit may change (FR-03). `code` may change but must stay
 * unique in the dataset; `status` is NOT editable — archive /
 * unarchive only (§4.5). No `crs` and no `origin`: a point's CRS is
 * fixed at creation and its origin never changes.
 */
export interface PointUpdate {
  code?: string;
  easting?: number;
  northing?: number;
  elevation?: number | null;
  heightKind?: SurveyPoint["heightKind"];
  accuracy?: SurveyPoint["accuracy"];
  description?: string;
  changeNote?: string;
}

export interface ListPointsOptions extends ListOptions {}

function pointNotFoundError(
  datasetId: string,
  pointId: string,
): { ok: false; errors: string[] } {
  return {
    ok: false,
    errors: [`point ${pointId} not found in dataset ${datasetId}`],
  };
}

/** Create a point (FR-01): the dataset must declare a `crs` (FR-09)
 * and the point's `crs` id must equal it (D-06 — re-checked inside
 * the transaction). */
async function createPointImpl(
  projectId: string,
  datasetId: string,
  input: CreatePointInput,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<SurveyPoint>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(projectId, datasetId, actor, "createPoint", dbInstance);
  if (!scope.ok) {
    return scope;
  }
  const writable = await requireDatasetWritable(
    projectId,
    scope.value,
    dbInstance,
    actor,
    "points",
  );
  if (!writable.ok) return writable;
  if (scope.value.crs === undefined) {
    return {
      ok: false,
      errors: [
        `dataset ${datasetId} has no declared CRS — declare it before adding points (FR-09)`,
      ],
    };
  }
  const changeNote = input.changeNote ?? `added point ${input.code.trim()}`;
  const noteCheck = validateDatasetEdit({
    dataChanged: true,
    changeNote,
  });
  if (!noteCheck.ok) return noteCheck;
  const stamp = now();
  const candidate: SurveyPoint = {
    id: crypto.randomUUID(),
    datasetId,
    code: input.code.trim(),
    easting: input.easting,
    northing: input.northing,
    elevation: input.elevation,
    heightKind: input.heightKind,
    crs: input.crs.trim(),
    origin: input.origin ?? "manual",
    ...(input.accuracy !== undefined ? { accuracy: input.accuracy } : {}),
    ...(input.description !== undefined
      ? { description: input.description }
      : {}),
    status: "active",
    ...(input.sourceRecordId !== undefined
      ? { sourceRecordId: input.sourceRecordId }
      : {}),
    ...(input.derivedFrom !== undefined
      ? { derivedFrom: input.derivedFrom }
      : {}),
    createdBy: actor,
    createdAt: stamp,
    updatedAt: stamp,
  };
  return dbInstance.transaction(
    "rw",
    dbInstance.points,
    dbInstance.datasets,
    async () => {
      const dataset = await openDatasetForWrite(
        dbInstance,
        projectId,
        datasetId,
        candidate.crs,
      );
      if (!dataset.ok) return dataset;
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
      if (!bumped.ok) return bumped;
      return validated;
    },
  );
}

export const createPoint = withStorageErrors(
  "createPoint",
  createPointImpl,
);

/**
 * List a dataset's points in creation order. Active only by default;
 * `includeArchived` lists everything. Paginated (100/page by
 * default). The query walks the `createdAt` index in order and stops
 * at the page boundary (`orderBy` + `filter` + `offset` + `limit`),
 * so one page does NOT fetch and sort the whole dataset — the P-07
 * lesson applied one step further (PS-02 P-07, AC-09: ~500 ms at 50k
 * points before, ~3 ms after). `createdAt` is monotonic (lib/time.ts),
 * so index order is creation order. Reads work on archived datasets
 * (AC-06).
 */
async function listPointsImpl(
  projectId: string,
  datasetId: string,
  options: ListPointsOptions = {},
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<SurveyPoint[]>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(projectId, datasetId, actor, "viewPoint", dbInstance);
  if (!scope.ok) {
    return scope;
  }
  const validated = validateListOptions(options);
  if (!validated.ok) {
    return validated;
  }
  const includeArchived = options.includeArchived === true;
  const rows = await dbInstance.points
    .orderBy("createdAt")
    .filter(
      (point) =>
        point.datasetId === datasetId &&
        (includeArchived || point.status === "active"),
    )
    .offset(validated.offset)
    .limit(validated.limit)
    .toArray();
  return { ok: true, value: rows };
}

export const listPoints = withStorageErrors("listPoints", listPointsImpl);

/**
 * Scoped read: the point is returned only when it belongs to the given
 * dataset of the given project. A point of another dataset fails exactly
 * like a missing one (AC-03); a non-member fails with the dataset
 * not-found error (AC-07).
 */
async function getPointImpl(
  projectId: string,
  datasetId: string,
  pointId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<SurveyPoint>> {
  if (!isUuid(projectId) || !isUuid(datasetId) || !isUuid(pointId)) {
    return {
      ok: false,
      errors: ["projectId, datasetId and pointId must be valid UUIDs"],
    };
  }
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(projectId, datasetId, actor, "viewPoint", dbInstance);
  if (!scope.ok) {
    return scope;
  }
  const point = await dbInstance.points.get(pointId);
  if (point === undefined || point.datasetId !== datasetId) {
    return pointNotFoundError(datasetId, pointId);
  }
  return { ok: true, value: point };
}

export const getPoint = withStorageErrors("getPoint", getPointImpl);

/** Edit a point's geometry / accuracy / description (FR-03). A rename
 * re-checks uniqueness inside the transaction; an archived point
 * cannot be edited. */
async function updatePointImpl(
  projectId: string,
  datasetId: string,
  pointId: string,
  update: PointUpdate,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<SurveyPoint>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(projectId, datasetId, actor, "updatePoint", dbInstance);
  if (!scope.ok) {
    return scope;
  }
  const writable = await requireDatasetWritable(
    projectId,
    scope.value,
    dbInstance,
    actor,
    "points",
  );
  if (!writable.ok) return writable;
  const current = await getPoint(
    projectId,
    datasetId,
    pointId,
    dbInstance,
    actor,
  );
  if (!current.ok) {
    return current;
  }
  if (current.value.status === "archived") {
    return {
      ok: false,
      errors: [
        `point ${pointId} is archived — unarchive it before editing (F-08)`,
      ],
    };
  }
  const code = update.code === undefined ? current.value.code : update.code;
  const changeNote =
    update.changeNote ?? `edited point ${current.value.code}`;
  const noteCheck = validateDatasetEdit({
    dataChanged: true,
    changeNote,
  });
  if (!noteCheck.ok) return noteCheck;
  const stamp = now();
  const candidate: SurveyPoint = {
    ...current.value,
    code: code.trim(),
    ...(update.easting !== undefined ? { easting: update.easting } : {}),
    ...(update.northing !== undefined ? { northing: update.northing } : {}),
    ...(update.elevation !== undefined
      ? { elevation: update.elevation }
      : {}),
    ...(update.heightKind !== undefined
      ? { heightKind: update.heightKind }
      : {}),
    ...(update.accuracy !== undefined
      ? { accuracy: update.accuracy }
      : {}),
    ...(update.description !== undefined
      ? { description: update.description }
      : {}),
    updatedAt: stamp,
  };
  return dbInstance.transaction(
    "rw",
    dbInstance.points,
    dbInstance.datasets,
    async () => {
      const dataset = await openDatasetForWrite(
        dbInstance,
        projectId,
        datasetId,
        candidate.crs,
      );
      if (!dataset.ok) return dataset;
      const clashCodes = await findCodeClashes(
        dbInstance,
        datasetId,
        candidate.code,
        pointId,
      );
      const validated = validatePoint(candidate, {
        crsFamily: dataset.value.crs?.family,
        siblingCodes: clashCodes,
      });
      if (!validated.ok) return validated;
      await dbInstance.points.put(validated.value);
      const bumped = await bumpDatasetVersion(
        dbInstance,
        projectId,
        datasetId,
        changeNote,
        stamp,
      );
      if (!bumped.ok) return bumped;
      return validated;
    },
  );
}

export const updatePoint = withStorageErrors(
  "updatePoint",
  updatePointImpl,
);

/** Archive / unarchive a point (FR-03, §4.5): `active` <-> `archived`
 * only, no delete. Both are material changes (version +1). Idempotent. */
async function setPointStatus(
  projectId: string,
  datasetId: string,
  pointId: string,
  status: SurveyPoint["status"],
  dbInstance: SurvemDb,
  actor: string,
  changeNote?: string,
): Promise<ValidationResult<SurveyPoint>> {
  const scope = await requireDatasetRole(projectId, datasetId, actor, "archivePoint", dbInstance);
  if (!scope.ok) {
    return scope;
  }
  const writable = await requireDatasetWritable(
    projectId,
    scope.value,
    dbInstance,
    actor,
    "points",
  );
  if (!writable.ok) return writable;
  const current = await getPoint(
    projectId,
    datasetId,
    pointId,
    dbInstance,
    actor,
  );
  if (!current.ok) {
    return current;
  }
  if (current.value.status === status) {
    return current;
  }
  const verb = status === "archived" ? "archived" : "unarchived";
  const note = changeNote ?? `${verb} point ${current.value.code}`;
  const noteCheck = validateDatasetEdit({
    dataChanged: true,
    changeNote: note,
  });
  if (!noteCheck.ok) return noteCheck;
  const stamp = now();
  const updated: SurveyPoint = {
    ...current.value,
    status,
    updatedAt: stamp,
  };
  return dbInstance.transaction(
    "rw",
    dbInstance.points,
    dbInstance.datasets,
    async () => {
      await dbInstance.points.put(updated);
      const bumped = await bumpDatasetVersion(
        dbInstance,
        projectId,
        datasetId,
        note,
        stamp,
      );
      if (!bumped.ok) return bumped;
      return { ok: true, value: updated };
    },
  );
}

async function archivePointImpl(
  projectId: string,
  datasetId: string,
  pointId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
  changeNote?: string,
): Promise<ValidationResult<SurveyPoint>> {
  return setPointStatus(
    projectId,
    datasetId,
    pointId,
    "archived",
    dbInstance,
    resolveActingUserId(actingUserId),
    changeNote,
  );
}

export const archivePoint = withStorageErrors(
  "archivePoint",
  archivePointImpl,
);

async function unarchivePointImpl(
  projectId: string,
  datasetId: string,
  pointId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
  changeNote?: string,
): Promise<ValidationResult<SurveyPoint>> {
  return setPointStatus(
    projectId,
    datasetId,
    pointId,
    "active",
    dbInstance,
    resolveActingUserId(actingUserId),
    changeNote,
  );
}

export const unarchivePoint = withStorageErrors(
  "unarchivePoint",
  unarchivePointImpl,
);
