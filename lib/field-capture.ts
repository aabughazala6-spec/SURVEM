/**
 * Field capture data layer — SURVEM-PS-18 (D-235–D-238,
 * D-247).
 *
 * Offline-first capture under an assigned task: point /
 * observation / note / light stakeout check, each written
 * locally in ONE Dexie transaction with its outbox intent +
 * audit row (D-109), so the offline outbox is complete the
 * moment the capture saves. Points/observations bump the
 * dataset version (material change, D-03) — Field pushes
 * that version-only bump under D-230.
 *
 * Scope guards (mirrored in migration 0011 RLS):
 * - capture dataset type field/as-built only, never design;
 * - dataset linked to the task with role as-built/other;
 * - Field actor must be the task's current assignee;
 *   admin/engineer may capture on any task (office);
 * - archived project/dataset/task-terminal freeze (D-247);
 * - phone-GPS points carry the gps mark (D-238) and origin
 *   `field`; Egypt 1907 GPS conversion is blocked upstream
 *   in lib/field-gps.ts (D-99).
 */
import {
  bumpDatasetVersion,
  findCodeClashes,
  openDatasetForWrite,
} from "./dataset-write";
import { db, type SurvemDb } from "./db";
import { getMembershipRole, requireProjectRole } from "./memberships";
import {
  canPerform,
  permissionDeniedError,
  projectNotFoundError,
  resolveActingUserId,
  PERMISSION_MATRIX,
} from "./permissions";
import { withStorageErrors } from "./storage-errors";
import { writeSyncHook } from "./sync-hooks";
import { deriveTaskView } from "./task-state";
import type { TaskView } from "./task-types";
import { now } from "./time";
import type {
  Dataset,
  HeightKind,
  Observation,
  ObservationMethod,
  PointGpsMark,
  ProjectRole,
  SurveyPoint,
} from "./types";
import type { ValidationResult } from "./validation";
import {
  validateObservation,
  validatePoint,
} from "./validation-points";

export function fieldFail<T>(errors: string[]): ValidationResult<T> {
  return { ok: false, errors };
}

interface CaptureContext {
  actor: string;
  role: ProjectRole;
  view: TaskView;
}

/** Pre-transaction gate: membership, captureField, task. */
export async function gateCapture(
  dbInstance: SurvemDb,
  projectId: string,
  taskId: string,
  actor: string,
): Promise<ValidationResult<CaptureContext>> {
  const role = await requireProjectRole(
    projectId, actor, "captureField", dbInstance,
  );
  if (!role.ok) return role;
  const task = await dbInstance.tasks.get(taskId);
  if (task === undefined || task.projectId !== projectId) {
    return fieldFail([`task-not-found: task ${taskId} not found in project ${projectId}`]);
  }
  const events = await dbInstance.taskEvents
    .where("taskId")
    .equals(taskId)
    .toArray();
  const view = deriveTaskView(task, events);
  const checked = checkTaskCapture(view, role.role, actor);
  if (!checked.ok) return checked;
  return { ok: true, value: { actor, role: role.role, view } };
}

function checkTaskCapture(
  view: TaskView,
  role: ProjectRole,
  actor: string,
): { ok: true } | { ok: false; errors: string[] } {
  if (view.status === "done" || view.status === "cancelled") {
    return {
      ok: false,
      errors: [
        `task-terminal: task ${view.task.id} is ${view.status} — no field capture is allowed (D-247)`,
      ],
    };
  }
  if (role === "field" && view.assigneeId !== actor) {
    return {
      ok: false,
      errors: [
        `field-not-assigned: task ${view.task.id} is not assigned to ${actor} — Field captures only under its assigned tasks (D-230)`,
      ],
    };
  }
  return { ok: true };
}

/** In-transaction re-check of task + role (race guard). */
export async function recheckCapture(
  dbInstance: SurvemDb,
  projectId: string,
  taskId: string,
  actor: string,
): Promise<ValidationResult<CaptureContext>> {
  const project = await dbInstance.projects.get(projectId);
  if (project === undefined) return fieldFail([projectNotFoundError(projectId)]);
  if (project.status === "archived") {
    return fieldFail([
      "field-capture-archived: project is archived — no field capture is allowed, the history stays readable (D-247)",
    ]);
  }
  const role = await getMembershipRole(projectId, actor, dbInstance);
  if (role === null) return fieldFail([projectNotFoundError(projectId)]);
  if (!canPerform("captureField", role)) {
    return fieldFail([
      permissionDeniedError("captureField", PERMISSION_MATRIX.captureField),
    ]);
  }
  const task = await dbInstance.tasks.get(taskId);
  if (task === undefined || task.projectId !== projectId) {
    return fieldFail([`task-not-found: task ${taskId} not found in project ${projectId}`]);
  }
  const events = await dbInstance.taskEvents
    .where("taskId")
    .equals(taskId)
    .toArray();
  const view = deriveTaskView(task, events);
  const checked = checkTaskCapture(view, role, actor);
  if (!checked.ok) return checked;
  return { ok: true, value: { actor, role, view } };
}

export function checkCaptureDataset(
  view: TaskView,
  dataset: Dataset,
): { ok: true } | { ok: false; errors: string[] } {
  if (dataset.type !== "field" && dataset.type !== "as-built") {
    return {
      ok: false,
      errors: [
        `field-capture-dataset-type: dataset ${dataset.id} is type "${dataset.type}" — field capture goes to field/as-built datasets only, never design (D-235)`,
      ],
    };
  }
  const link = view.task.linkedDatasets.find(
    (entry) => entry.datasetId === dataset.id,
  );
  if (link === undefined || link.role === "design") {
    return {
      ok: false,
      errors: [
        `field-task-link-missing: dataset ${dataset.id} is not linked to task ${view.task.id} for capture (role as-built/other) (D-235)`,
      ],
    };
  }
  return { ok: true };
}

export interface CapturePointInput {
  taskId: string;
  datasetId: string;
  code: string;
  easting: number;
  northing: number;
  elevation: number | null;
  heightKind: HeightKind;
  description?: string;
  /** Phone-GPS mark when the coordinate came from GPS. */
  gps?: PointGpsMark;
}

async function captureFieldPointImpl(
  projectId: string,
  input: CapturePointInput,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<SurveyPoint>> {
  const actor = resolveActingUserId(actingUserId);
  const gated = await gateCapture(dbInstance, projectId, input.taskId, actor);
  if (!gated.ok) return gated;
  const stamp = now();
  return dbInstance.transaction(
    "rw",
    [
      dbInstance.points, dbInstance.datasets, dbInstance.tasks,
      dbInstance.taskEvents, dbInstance.memberships, dbInstance.projects,
      dbInstance.syncOutbox, dbInstance.auditLog,
    ],
    async () => {
      const ctx = await recheckCapture(dbInstance, projectId, input.taskId, actor);
      if (!ctx.ok) return ctx;
      const datasetRow = await dbInstance.datasets.get(input.datasetId);
      if (datasetRow === undefined || datasetRow.projectId !== projectId) {
        return fieldFail([`dataset ${input.datasetId} not found in project ${projectId}`]);
      }
      const scope = checkCaptureDataset(ctx.value.view, datasetRow);
      if (!scope.ok) return scope;
      if (datasetRow.crs === undefined) {
        return fieldFail([
          `dataset ${input.datasetId} has no declared CRS — declare it before adding points (FR-09)`,
        ]);
      }
      const opened = await openDatasetForWrite(
        dbInstance, projectId, input.datasetId, datasetRow.crs.id,
      );
      if (!opened.ok) return opened;
      const candidate: SurveyPoint = {
        id: crypto.randomUUID(),
        datasetId: input.datasetId,
        code: input.code.trim(),
        easting: input.easting,
        northing: input.northing,
        elevation: input.elevation,
        heightKind: input.heightKind,
        crs: datasetRow.crs.id,
        origin: "field",
        ...(input.gps !== undefined ? { gps: input.gps } : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        status: "active",
        sourceRecordId: input.taskId,
        createdBy: actor,
        createdAt: stamp,
        updatedAt: stamp,
      };
      const clashCodes = await findCodeClashes(
        dbInstance, input.datasetId, candidate.code,
      );
      const validated = validatePoint(candidate, {
        crsFamily: datasetRow.crs.family,
        siblingCodes: clashCodes,
      });
      if (!validated.ok) return validated;
      await dbInstance.points.add(validated.value);
      const bumped = await bumpDatasetVersion(
        dbInstance, projectId, input.datasetId,
        `field capture point ${candidate.code}`, stamp,
      );
      if (!bumped.ok) throw new Error(bumped.errors.join("; "));
      await writeSyncHook(dbInstance, {
        projectId,
        datasetId: input.datasetId,
        actorId: actor,
        action: "field.capture",
        entity: "points",
        recordId: validated.value.id,
        intents: [
          { entity: "points", recordId: validated.value.id, datasetId: input.datasetId, datasetVersion: bumped.value.version },
          { entity: "datasets", recordId: input.datasetId, datasetId: input.datasetId, datasetVersion: bumped.value.version },
        ],
        details: {
          taskId: input.taskId,
          code: candidate.code,
          origin: "field",
          ...(input.gps !== undefined
            ? { gpsAccuracyM: input.gps.accuracyM }
            : {}),
          datasetVersionAfter: bumped.value.version,
        },
        at: stamp,
      });
      return validated;
    },
  );
}
export const captureFieldPoint = withStorageErrors(
  "captureFieldPoint", captureFieldPointImpl,
);

export interface CaptureObservationInput {
  taskId: string;
  datasetId: string;
  targetCode: string;
  instrument: string;
  method: ObservationMethod;
  values: Record<string, number>;
  measuredAt: number;
  notes?: string;
  pointId?: string;
}

async function captureFieldObservationImpl(
  projectId: string,
  input: CaptureObservationInput,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<Observation>> {
  const actor = resolveActingUserId(actingUserId);
  const gated = await gateCapture(dbInstance, projectId, input.taskId, actor);
  if (!gated.ok) return gated;
  const stamp = now();
  return dbInstance.transaction(
    "rw",
    [
      dbInstance.observations, dbInstance.points, dbInstance.datasets,
      dbInstance.tasks, dbInstance.taskEvents, dbInstance.memberships,
      dbInstance.projects, dbInstance.syncOutbox, dbInstance.auditLog,
    ],
    async () => {
      const ctx = await recheckCapture(dbInstance, projectId, input.taskId, actor);
      if (!ctx.ok) return ctx;
      const datasetRow = await dbInstance.datasets.get(input.datasetId);
      if (datasetRow === undefined || datasetRow.projectId !== projectId) {
        return fieldFail([`dataset ${input.datasetId} not found in project ${projectId}`]);
      }
      const scope = checkCaptureDataset(ctx.value.view, datasetRow);
      if (!scope.ok) return scope;
      const opened = await openDatasetForWrite(
        dbInstance, projectId, input.datasetId, undefined, "observations",
      );
      if (!opened.ok) return opened;
      if (input.pointId !== undefined) {
        const point = await dbInstance.points.get(input.pointId);
        if (point === undefined || point.datasetId !== input.datasetId) {
          return fieldFail([
            `point ${input.pointId} not found in dataset ${input.datasetId}`,
          ]);
        }
      }
      const candidate: Observation = {
        id: crypto.randomUUID(),
        datasetId: input.datasetId,
        ...(input.pointId !== undefined ? { pointId: input.pointId } : {}),
        targetCode: input.targetCode.trim(),
        instrument: input.instrument.trim(),
        method: input.method,
        values: input.values,
        measuredAt: input.measuredAt,
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        status: "active",
        sourceRecordId: input.taskId,
        createdBy: actor,
        createdAt: stamp,
        updatedAt: stamp,
      };
      const validated = validateObservation(candidate);
      if (!validated.ok) return validated;
      await dbInstance.observations.add(validated.value);
      const bumped = await bumpDatasetVersion(
        dbInstance, projectId, input.datasetId,
        `field capture observation for ${candidate.targetCode}`, stamp,
      );
      if (!bumped.ok) throw new Error(bumped.errors.join("; "));
      await writeSyncHook(dbInstance, {
        projectId,
        datasetId: input.datasetId,
        actorId: actor,
        action: "field.capture",
        entity: "observations",
        recordId: validated.value.id,
        intents: [
          { entity: "observations", recordId: validated.value.id, datasetId: input.datasetId, datasetVersion: bumped.value.version },
          { entity: "datasets", recordId: input.datasetId, datasetId: input.datasetId, datasetVersion: bumped.value.version },
        ],
        details: {
          taskId: input.taskId,
          targetCode: candidate.targetCode,
          method: candidate.method,
          datasetVersionAfter: bumped.value.version,
        },
        at: stamp,
      });
      return validated;
    },
  );
}
export const captureFieldObservation = withStorageErrors(
  "captureFieldObservation", captureFieldObservationImpl,
);

