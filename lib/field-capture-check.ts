/**
 * Field note + light stakeout check capture — SURVEM-PS-18
 * (D-237/D-245). Split from lib/field-capture.ts by the
 * 500-line rule; guards are shared from there.
 */
import {
  bumpDatasetVersion,
  findCodeClashes,
  openDatasetForWrite,
} from "./dataset-write";
import { db, type SurvemDb } from "./db";
import { computeFieldDeviation } from "./field-check";
import {
  checkCaptureDataset,
  fieldFail as fail,
  gateCapture,
  recheckCapture,
  type CapturePointInput,
} from "./field-capture";
import type {
  FieldCheckRecord,
  FieldNoteRecord,
} from "./field-types";
import {
  validateFieldCheckShape,
  validateFieldNoteShape,
} from "./field-validate";
import { getMembershipRole, requireProjectRole } from "./memberships";
import {
  projectNotFoundError,
  resolveActingUserId,
} from "./permissions";
import { STAKEOUT_DEFAULT_TOLERANCES } from "./stakeout-types";
import type { StakeoutTolerances } from "./stakeout-types";
import { withStorageErrors } from "./storage-errors";
import { writeSyncHook } from "./sync-hooks";
import { now } from "./time";
import type { SurveyPoint } from "./types";
import type { ValidationResult } from "./validation";
import { validatePoint } from "./validation-points";

export interface AddFieldNoteInput {
  taskId?: string;
  datasetId?: string;
  pointId?: string;
  text: string;
}

async function addFieldNoteImpl(
  projectId: string,
  input: AddFieldNoteInput,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<FieldNoteRecord>> {
  const actor = resolveActingUserId(actingUserId);
  const role = await requireProjectRole(
    projectId, actor, "captureField", dbInstance,
  );
  if (!role.ok) return role;
  const stamp = now();
  const note: FieldNoteRecord = {
    id: crypto.randomUUID(),
    projectId,
    ...(input.taskId !== undefined ? { taskId: input.taskId } : {}),
    ...(input.datasetId !== undefined ? { datasetId: input.datasetId } : {}),
    ...(input.pointId !== undefined ? { pointId: input.pointId } : {}),
    text: input.text,
    createdBy: actor,
    createdAt: stamp,
  };
  const problems = validateFieldNoteShape(note);
  if (problems.length > 0) return fail(problems);
  return dbInstance.transaction(
    "rw",
    [
      dbInstance.fieldNotes, dbInstance.tasks, dbInstance.taskEvents,
      dbInstance.datasets, dbInstance.points, dbInstance.memberships,
      dbInstance.projects, dbInstance.syncOutbox, dbInstance.auditLog,
    ],
    async () => {
      const project = await dbInstance.projects.get(projectId);
      if (project === undefined) return fail([projectNotFoundError(projectId)]);
      if (project.status === "archived") {
        return fail([
          "field-capture-archived: project is archived — no field note is allowed (D-247)",
        ]);
      }
      const memberRole = await getMembershipRole(projectId, actor, dbInstance);
      if (memberRole === null) return fail([projectNotFoundError(projectId)]);
      let taskView;
      if (input.taskId !== undefined) {
        const ctx = await recheckCapture(dbInstance, projectId, input.taskId, actor);
        if (!ctx.ok) return ctx;
        taskView = ctx.value.view;
      } else if (memberRole === "field") {
        return fail([
          "field-not-assigned: Field notes must link an assigned task (D-230)",
        ]);
      }
      if (input.datasetId !== undefined) {
        const dataset = await dbInstance.datasets.get(input.datasetId);
        if (dataset === undefined || dataset.projectId !== projectId) {
          return fail([`dataset ${input.datasetId} not found in project ${projectId}`]);
        }
        if (dataset.status === "archived") {
          return fail([
            "field-capture-archived: dataset is archived — no field note is allowed (D-247)",
          ]);
        }
        // Review M11: a Field note's dataset must be in the
        // capture scope of its task (linked, field/as-built).
        if (memberRole === "field" && taskView !== undefined) {
          const scope = checkCaptureDataset(taskView, dataset);
          if (!scope.ok) return scope;
        }
      }
      if (input.pointId !== undefined) {
        const point = await dbInstance.points.get(input.pointId);
        if (point === undefined) {
          return fail([`point ${input.pointId} not found`]);
        }
        const dataset = await dbInstance.datasets.get(point.datasetId);
        if (dataset === undefined || dataset.projectId !== projectId) {
          return fail([`point ${input.pointId} not found in project ${projectId}`]);
        }
        // Review M11: point must sit in the note's dataset
        // (when named) and, for Field, in capture scope.
        if (
          input.datasetId !== undefined &&
          point.datasetId !== input.datasetId
        ) {
          return fail([
            `field-note-point-scope: point ${input.pointId} is not in dataset ${input.datasetId} (D-230)`,
          ]);
        }
        if (dataset.status === "archived") {
          return fail([
            "field-capture-archived: point dataset is archived — no field note is allowed (D-247)",
          ]);
        }
        if (memberRole === "field" && taskView !== undefined) {
          const scope = checkCaptureDataset(taskView, dataset);
          if (!scope.ok) return scope;
        }
      }
      await dbInstance.fieldNotes.add(note);
      await writeSyncHook(dbInstance, {
        projectId,
        ...(input.datasetId !== undefined
          ? { datasetId: input.datasetId }
          : {}),
        actorId: actor,
        action: "field.note",
        entity: "fieldNotes",
        recordId: note.id,
        intents: [
          {
            entity: "fieldNotes",
            recordId: note.id,
            ...(input.datasetId !== undefined
              ? { datasetId: input.datasetId }
              : {}),
          },
        ],
        details: {
          ...(input.taskId !== undefined ? { taskId: input.taskId } : {}),
        },
        at: stamp,
      });
      return { ok: true, value: note };
    },
  );
}
export const addFieldNote = withStorageErrors("addFieldNote", addFieldNoteImpl);

export interface CaptureFieldCheckInput {
  taskId: string;
  /** As-built/field dataset the captured point belongs to. */
  datasetId: string;
  /** Design dataset linked to the task with role design. */
  designDatasetId: string;
  designPointId: string;
  /** Existing as-built point, or new capture coordinates. */
  asBuiltPointId?: string;
  capture?: Omit<CapturePointInput, "taskId" | "datasetId">;
  tolerances?: StakeoutTolerances;
  comment?: string;
}

export interface FieldCheckOutcome {
  check: FieldCheckRecord;
  asBuiltPoint: SurveyPoint;
}

/**
 * Light stakeout check (D-237): design target -> as-built
 * point (existing or captured in the same transaction) ->
 * deviation/tolerance verdict immediately + immutable check
 * record. No StakeoutRun, no live guidance.
 */
async function captureFieldCheckImpl(
  projectId: string,
  input: CaptureFieldCheckInput,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<FieldCheckOutcome>> {
  const actor = resolveActingUserId(actingUserId);
  const gated = await gateCapture(dbInstance, projectId, input.taskId, actor);
  if (!gated.ok) return gated;
  if (input.asBuiltPointId === undefined && input.capture === undefined) {
    return fail([
      "field-check-target-invalid: a field check needs an as-built point or capture coordinates",
    ]);
  }
  const stamp = now();
  const tolerances = input.tolerances ?? { ...STAKEOUT_DEFAULT_TOLERANCES };
  return dbInstance.transaction(
    "rw",
    [
      dbInstance.points, dbInstance.datasets, dbInstance.tasks,
      dbInstance.taskEvents, dbInstance.fieldChecks, dbInstance.memberships,
      dbInstance.projects, dbInstance.syncOutbox, dbInstance.auditLog,
    ],
    async () => {
      const ctx = await recheckCapture(dbInstance, projectId, input.taskId, actor);
      if (!ctx.ok) return ctx;
      const view = ctx.value.view;
      const designLink = view.task.linkedDatasets.find(
        (entry) => entry.datasetId === input.designDatasetId,
      );
      if (designLink === undefined || designLink.role !== "design") {
        return fail([
          `field-task-link-missing: design dataset ${input.designDatasetId} is not linked to task ${input.taskId} with role design (D-237)`,
        ]);
      }
      const designDataset = await dbInstance.datasets.get(input.designDatasetId);
      const asBuiltDataset = await dbInstance.datasets.get(input.datasetId);
      if (
        designDataset === undefined || designDataset.projectId !== projectId ||
        asBuiltDataset === undefined || asBuiltDataset.projectId !== projectId
      ) {
        return fail([`dataset not found in project ${projectId}`]);
      }
      if (
        designDataset.status === "archived" ||
        asBuiltDataset.status === "archived"
      ) {
        return fail([
          `field-capture-archived: ${designDataset.status === "archived" ? "design" : "as-built"} dataset is archived — no field check is allowed (D-247)`,
        ]);
      }
      if (designDataset.type !== "design") {
        return fail([
          `field-check-target-invalid: design dataset ${input.designDatasetId} is type "${designDataset.type}", not design (D-237)`,
        ]);
      }
      const scope = checkCaptureDataset(view, asBuiltDataset);
      if (!scope.ok) return scope;
      if (
        designDataset.crs === undefined ||
        asBuiltDataset.crs === undefined ||
        designDataset.crs.id !== asBuiltDataset.crs.id
      ) {
        return fail([
          `field-check-crs-mismatch: design CRS ${designDataset.crs?.id ?? "undeclared"} and as-built CRS ${asBuiltDataset.crs?.id ?? "undeclared"} must match — no conversion is performed (D-181/D-237)`,
        ]);
      }
      const designPoint = await dbInstance.points.get(input.designPointId);
      if (
        designPoint === undefined ||
        designPoint.datasetId !== input.designDatasetId ||
        designPoint.status !== "active"
      ) {
        return fail([
          `field-check-target-invalid: design point ${input.designPointId} not found active in design dataset ${input.designDatasetId}`,
        ]);
      }
      // As-built point: existing, or captured now (same tx).
      let asBuiltPoint: SurveyPoint;
      const intents: Array<{
        entity: "points" | "datasets" | "fieldChecks";
        recordId: string;
        datasetId: string;
        datasetVersion?: number;
      }> = [];
      if (input.asBuiltPointId !== undefined) {
        const existing = await dbInstance.points.get(input.asBuiltPointId);
        if (
          existing === undefined ||
          existing.datasetId !== input.datasetId ||
          existing.status !== "active"
        ) {
          return fail([
            `field-check-target-invalid: as-built point ${input.asBuiltPointId} not found active in dataset ${input.datasetId}`,
          ]);
        }
        asBuiltPoint = existing;
      } else {
        const capture = input.capture as NonNullable<typeof input.capture>;
        const opened = await openDatasetForWrite(
          dbInstance, projectId, input.datasetId, asBuiltDataset.crs.id,
        );
        if (!opened.ok) return opened;
        const candidate: SurveyPoint = {
          id: crypto.randomUUID(),
          datasetId: input.datasetId,
          code: capture.code.trim(),
          easting: capture.easting,
          northing: capture.northing,
          elevation: capture.elevation,
          heightKind: capture.heightKind,
          crs: asBuiltDataset.crs.id,
          origin: "field",
          ...(capture.gps !== undefined ? { gps: capture.gps } : {}),
          ...(capture.description !== undefined
            ? { description: capture.description }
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
          crsFamily: asBuiltDataset.crs.family,
          siblingCodes: clashCodes,
        });
        if (!validated.ok) return validated;
        await dbInstance.points.add(validated.value);
        const bumped = await bumpDatasetVersion(
          dbInstance, projectId, input.datasetId,
          `field check capture point ${candidate.code}`, stamp,
        );
        if (!bumped.ok) throw new Error(bumped.errors.join("; "));
        asBuiltPoint = validated.value;
        intents.push(
          { entity: "points", recordId: asBuiltPoint.id, datasetId: input.datasetId, datasetVersion: bumped.value.version },
          { entity: "datasets", recordId: input.datasetId, datasetId: input.datasetId, datasetVersion: bumped.value.version },
        );
      }
      const designSnap = {
        pointId: designPoint.id,
        code: designPoint.code,
        easting: designPoint.easting,
        northing: designPoint.northing,
        elevation: designPoint.elevation,
        heightKind: designPoint.heightKind,
      };
      const asBuiltSnap = {
        pointId: asBuiltPoint.id,
        code: asBuiltPoint.code,
        easting: asBuiltPoint.easting,
        northing: asBuiltPoint.northing,
        elevation: asBuiltPoint.elevation,
        heightKind: asBuiltPoint.heightKind,
      };
      const deviation = computeFieldDeviation(designSnap, asBuiltSnap, tolerances);
      const check: FieldCheckRecord = {
        id: crypto.randomUUID(),
        projectId,
        taskId: input.taskId,
        datasetId: input.datasetId,
        designDatasetId: input.designDatasetId,
        crs: asBuiltDataset.crs.id,
        design: designSnap,
        asBuilt: asBuiltSnap,
        ...deviation,
        tolerances,
        ...(input.comment !== undefined && input.comment.trim().length > 0
          ? { comment: input.comment }
          : {}),
        createdBy: actor,
        createdAt: stamp,
      };
      const problems = validateFieldCheckShape(check);
      if (problems.length > 0) {
        // Roll back the captured point with the check.
        throw new Error(problems.join("; "));
      }
      await dbInstance.fieldChecks.add(check);
      intents.push({
        entity: "fieldChecks",
        recordId: check.id,
        datasetId: input.datasetId,
      });
      await writeSyncHook(dbInstance, {
        projectId,
        datasetId: input.datasetId,
        actorId: actor,
        action: "field.capture",
        entity: "fieldChecks",
        recordId: check.id,
        intents,
        details: {
          taskId: input.taskId,
          designCode: designSnap.code,
          asBuiltCode: asBuiltSnap.code,
          verdict: check.verdict,
          horizontalM: check.horizontalM,
        },
        at: stamp,
      });
      return { ok: true, value: { check, asBuiltPoint } };
    },
  );
}
export const captureFieldCheck = withStorageErrors(
  "captureFieldCheck", captureFieldCheckImpl,
);

/** Field notes of a project (member read), newest first. */
async function listFieldNotesImpl(
  projectId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<FieldNoteRecord[]>> {
  const actor = resolveActingUserId(actingUserId);
  const role = await requireProjectRole(
    projectId, actor, "viewProject", dbInstance,
  );
  if (!role.ok) return role;
  const notes = await dbInstance.fieldNotes
    .where("projectId")
    .equals(projectId)
    .toArray();
  notes.sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1));
  return { ok: true, value: notes };
}
export const listFieldNotes = withStorageErrors(
  "listFieldNotes", listFieldNotesImpl,
);

/** Field checks of a dataset (member read), newest first. */
async function listFieldChecksImpl(
  projectId: string,
  datasetId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<FieldCheckRecord[]>> {
  const actor = resolveActingUserId(actingUserId);
  const role = await requireProjectRole(
    projectId, actor, "viewProject", dbInstance,
  );
  if (!role.ok) return role;
  const checks = await dbInstance.fieldChecks
    .where("datasetId")
    .equals(datasetId)
    .toArray();
  return {
    ok: true,
    value: checks
      .filter((check) => check.projectId === projectId)
      .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1)),
  };
}
export const listFieldChecks = withStorageErrors(
  "listFieldChecks", listFieldChecksImpl,
);
