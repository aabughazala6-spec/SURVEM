/**
 * SurveyPoint data-layer functions — SURVEM-PS-02 P-04 (§7).
 *
 * Every function returns the P-02 discriminated Result, wrapped with
 * `withStorageErrors`; scope and role are enforced at the data layer
 * through `requireDatasetRole` — a non-member gets exactly the
 * dataset not-found error (AC-07). An archived project (F-03) or an
 * archived dataset (F-08) freezes all point writes while reads stay
 * allowed (AC-06). Shared write mechanics live in lib/dataset-write.ts.
 * Archive / unarchive live in lib/points-status.ts (split out in the
 * P-08 fixes — points.ts was exactly 500 lines).
 * Every accepted point mutation is a material change to its dataset
 * (D-03 / D-12): the dataset version bumps by exactly 1 in the SAME
 * Dexie transaction as the write, via `nextVersion()` (AC-08).
 * EXCEPTION (P-08 F-02, owner decision 2026-12-04): an update that
 * changes no stored field — an empty update, or a note-only update,
 * since the changeNote is not a stored field — is a DOCUMENTED
 * NO-OP: it returns the current point with no write and no bump.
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
  listDatasetRecords,
  openDatasetForWrite,
  requireDatasetWritable,
  requireMembershipInTransaction,
  type ListOptions,
} from "./dataset-write";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import { resolveActingUserId } from "./permissions";
import { withStorageErrors } from "./storage-errors";
import { now } from "./time";
import type { PointAccuracy, PointOrigin, SurveyPoint } from "./types";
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
    // `projects` is in scope because `openDatasetForWrite` re-reads
    // it for the in-transaction freeze check (PS-03 §5.1.6, P-08 M1),
    // and `memberships` for the in-transaction membership re-check
    // (PS-04 P-07 M2): a table read inside a Dexie transaction must
    // be in scope.
    dbInstance.memberships,
    dbInstance.projects,
    async () => {
      const dataset = await openDatasetForWrite(
        dbInstance,
        projectId,
        datasetId,
        candidate.crs,
      );
      if (!dataset.ok) return dataset;
      // Membership + role re-check inside the transaction (PS-04
      // P-07 M2): the actor may have been removed or demoted after
      // the pre-transaction gate. Same wording as the gate.
      const membership = await requireMembershipInTransaction(
        dbInstance,
        projectId,
        datasetId,
        actor,
        "createPoint",
      );
      if (!membership.ok) return membership;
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
      // Structural atomicity (P-08 m1): a returned error value would
      // COMMIT the transaction with the point already added — throw
      // so the write rolls back with the bump failure. Unreachable
      // in practice (the dataset was just re-read in this same
      // transaction), but the guarantee must not rest on that.
      if (!bumped.ok) throw new Error(bumped.errors.join("; "));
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
 * default). Dataset-scoped query (PS-02 §6.3, P-08 F-01, v4):
 * `listDatasetRecords` — a bounded range on the
 * `[datasetId+status+createdAt]` compound index (active-only) or
 * `[datasetId+createdAt]` (includeArchived), no JS filter, +
 * offset/limit on the index cursor — so one page is O(page) in
 * both the single-dataset and multi-dataset cases. `createdAt` is
 * monotonic (lib/time.ts), so index order is creation order. Reads
 * work on archived datasets (AC-06).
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
  return listDatasetRecords(dbInstance.points, datasetId, options);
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

/** Deep-equality for the optional accuracy record (all fields optional). */
function isSameAccuracy(
  a: PointAccuracy | undefined,
  b: PointAccuracy | undefined,
): boolean {
  if (a === undefined || b === undefined) {
    return a === b;
  }
  return (
    a.sigmaE === b.sigmaE &&
    a.sigmaN === b.sigmaN &&
    a.sigmaH === b.sigmaH &&
    a.fix === b.fix
  );
}

/**
 * True when a merged edit changes no stored field of the point
 * (P-08 F-02). Only the editable stored fields are compared — `id`,
 * `datasetId`, `crs`, `origin`, `status`, `createdBy`, `createdAt`
 * cannot change through an edit. `description` normalizes undefined
 * and "" to the same "no description": the edit form cannot express
 * the difference, and no UI displays it.
 */
function isSamePointEdit(
  current: SurveyPoint,
  merged: Omit<SurveyPoint, "updatedAt">,
): boolean {
  return (
    merged.code === current.code &&
    merged.easting === current.easting &&
    merged.northing === current.northing &&
    merged.elevation === current.elevation &&
    merged.heightKind === current.heightKind &&
    isSameAccuracy(merged.accuracy, current.accuracy) &&
    (merged.description ?? "") === (current.description ?? "")
  );
}

/** Edit a point's geometry / accuracy / description (FR-03). A rename
 * re-checks uniqueness inside the transaction; an archived point
 * cannot be edited. An update that changes no stored field (empty
 * update, or note-only — the changeNote is not a stored field) is a
 * documented no-op (P-08 F-02, owner decision 2026-12-04): it
 * returns the current point with no write and no version bump. */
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
  const merged: Omit<SurveyPoint, "updatedAt"> = {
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
  };
  // P-08 F-02 (owner decision 2026-12-04): a no-op update is a
  // DOCUMENTED no-op, not a material change (D-03) — return the
  // current point with no write and no version bump. The changeNote
  // is not a stored field, so a note-only update is a no-op too, and
  // no note validation is needed for it. A case-only rename
  // ("P-001" -> "p-001") IS a change: the stored code differs.
  if (isSamePointEdit(current.value, merged)) {
    return { ok: true, value: current.value };
  }
  const changeNote =
    update.changeNote ?? `edited point ${current.value.code}`;
  const noteCheck = validateDatasetEdit({
    dataChanged: true,
    changeNote,
  });
  if (!noteCheck.ok) return noteCheck;
  const stamp = now();
  const candidate: SurveyPoint = {
    ...merged,
    updatedAt: stamp,
  };
  return dbInstance.transaction(
    "rw",
    dbInstance.points,
    dbInstance.datasets,
    // `projects` is in scope because `openDatasetForWrite` re-reads
    // it for the in-transaction freeze check (PS-03 §5.1.6, P-08 M1),
    // and `memberships` for the in-transaction membership re-check
    // (PS-04 P-07 M2): a table read inside a Dexie transaction must
    // be in scope.
    dbInstance.memberships,
    dbInstance.projects,
    async () => {
      const dataset = await openDatasetForWrite(
        dbInstance,
        projectId,
        datasetId,
        candidate.crs,
      );
      if (!dataset.ok) return dataset;
      // Membership + role re-check inside the transaction (PS-04
      // P-07 M2): the actor may have been removed or demoted after
      // the pre-transaction gate. Same wording as the gate.
      const membership = await requireMembershipInTransaction(
        dbInstance,
        projectId,
        datasetId,
        actor,
        "updatePoint",
      );
      if (!membership.ok) return membership;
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
      // Structural atomicity (P-08 m1): throw, don't return — a
      // returned error value would commit the transaction with the
      // point already written. Unreachable in practice (the dataset
      // was just re-read in this same transaction).
      if (!bumped.ok) throw new Error(bumped.errors.join("; "));
      return validated;
    },
  );
}

export const updatePoint = withStorageErrors(
  "updatePoint",
  updatePointImpl,
);

