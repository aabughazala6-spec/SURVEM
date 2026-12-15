/**
 * Field record shape validation — SURVEM-PS-18
 * (D-237/D-239/D-245).
 *
 * PURE. Shared by the data layer and the sync converters: a
 * poisoned local/cloud note or check is refused by name in
 * both directions. The check validator re-derives the
 * deviation arithmetic from the stored coordinate snapshots —
 * a check whose deltas/verdict do not match its own evidence
 * is inconsistent and never displayed as a verdict.
 */
import {
  FIELD_NOTE_MAX,
  type FieldCheckRecord,
  type FieldNoteRecord,
} from "./field-types";
import { computeFieldDeviation } from "./field-check";
import { isSaneTaskTimestamp } from "./task-types";
import { HEIGHT_KINDS, type SurveyPoint } from "./types";
import {
  STAKEOUT_DELTA_H_UNAVAILABLE_REASONS,
  STAKEOUT_TOLERANCE_MAX_M,
} from "./stakeout-types";

const ID_MAX = 256;

function isBoundedId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= ID_MAX &&
    value.trim() === value &&
    !/[\u0000-\u001f\u007f]/.test(value)
  );
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function extraKeyProblems(
  label: string,
  value: unknown,
  allowed: readonly string[],
): string[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return [`${label} must be an object`];
  }
  return Object.keys(value as Record<string, unknown>)
    .filter((key) => !allowed.includes(key))
    .map((key) => `${label} has unknown key "${key}"`);
}

export function validateFieldNoteShape(note: FieldNoteRecord): string[] {
  const problems: string[] = extraKeyProblems("field note", note, [
    "id", "projectId", "taskId", "datasetId", "pointId", "text",
    "createdBy", "createdAt",
  ]);
  if (!isBoundedId(note.id)) problems.push("field note id is invalid");
  if (!isBoundedId(note.projectId)) {
    problems.push("field note projectId is invalid");
  }
  for (const field of ["taskId", "datasetId", "pointId"] as const) {
    if (note[field] !== undefined && !isBoundedId(note[field])) {
      problems.push(`field note ${field} is invalid`);
    }
  }
  if (
    note.taskId === undefined &&
    note.datasetId === undefined &&
    note.pointId === undefined
  ) {
    problems.push(
      "field-note-unlinked: a field note must link a task, dataset or point",
    );
  }
  if (
    typeof note.text !== "string" ||
    note.text.trim().length === 0 ||
    note.text.length > FIELD_NOTE_MAX
  ) {
    problems.push(
      `field-note-too-long: note text must be 1..${FIELD_NOTE_MAX} chars (D-245)`,
    );
  }
  if (!isBoundedId(note.createdBy)) {
    problems.push("field note createdBy is invalid");
  }
  if (!Number.isFinite(note.createdAt)) {
    problems.push("field note createdAt is invalid");
  }
  return problems;
}

function snapshotProblems(
  label: string,
  snap: FieldCheckRecord["design"],
): string[] {
  const problems: string[] = [];
  if (snap === null || typeof snap !== "object") {
    return [`field check ${label} snapshot is missing`];
  }
  problems.push(
    ...extraKeyProblems(`field check ${label} snapshot`, snap, [
      "pointId", "code", "easting", "northing", "elevation",
      "heightKind",
    ]),
  );
  if (!isBoundedId(snap.pointId)) {
    problems.push(`field check ${label} pointId is invalid`);
  }
  if (
    typeof snap.code !== "string" ||
    snap.code.trim().length === 0 ||
    snap.code.length > 64
  ) {
    problems.push(`field check ${label} code is invalid`);
  }
  if (!isFiniteNumber(snap.easting) || !isFiniteNumber(snap.northing)) {
    problems.push(`field check ${label} coordinates must be finite`);
  }
  if (snap.elevation !== null && !isFiniteNumber(snap.elevation)) {
    problems.push(`field check ${label} elevation must be finite or null`);
  } else if (
    snap.elevation !== null &&
    (snap.elevation < -500 || snap.elevation > 9000)
  ) {
    problems.push(
      `field check ${label} elevation is outside -500..9000 m`,
    );
  }
  if (!HEIGHT_KINDS.includes(snap.heightKind)) {
    problems.push(`field check ${label} heightKind is invalid`);
  }
  return problems;
}

const EPS = 1e-9;

function close(a: number, b: number): boolean {
  return Math.abs(a - b) <= EPS * Math.max(1, Math.abs(a), Math.abs(b));
}

export function validateFieldCheckShape(check: FieldCheckRecord): string[] {
  const problems: string[] = extraKeyProblems("field check", check, [
    "id", "projectId", "taskId", "datasetId", "designDatasetId",
    "crs", "design", "asBuilt", "deltaE", "deltaN", "horizontalM",
    "deltaH", "deltaHUnavailableReason", "heightKind", "tolerances",
    "verdict", "horizontalOnly", "comment", "createdBy", "createdAt",
  ]);
  if (!isBoundedId(check.id)) problems.push("field check id is invalid");
  if (!isBoundedId(check.projectId)) {
    problems.push("field check projectId is invalid");
  }
  if (!isBoundedId(check.taskId)) problems.push("field check taskId is invalid");
  if (!isBoundedId(check.datasetId)) {
    problems.push("field check datasetId is invalid");
  }
  if (!isBoundedId(check.designDatasetId)) {
    problems.push("field check designDatasetId is invalid");
  }
  if (check.datasetId === check.designDatasetId) {
    problems.push("field check design and as-built datasets must differ");
  }
  if (
    typeof check.crs !== "string" ||
    check.crs.length === 0 ||
    check.crs.length > 128
  ) {
    problems.push("field check crs is invalid");
  }
  problems.push(...snapshotProblems("design", check.design));
  problems.push(...snapshotProblems("asBuilt", check.asBuilt));
  if (problems.length > 0) return problems;
  const tol = check.tolerances;
  problems.push(
    ...extraKeyProblems("field check tolerances", tol, [
      "horizontalM", "verticalM",
    ]),
  );
  if (
    tol === null ||
    typeof tol !== "object" ||
    !isFiniteNumber(tol.horizontalM) ||
    !isFiniteNumber(tol.verticalM) ||
    tol.horizontalM <= 0 ||
    tol.verticalM <= 0 ||
    tol.horizontalM > STAKEOUT_TOLERANCE_MAX_M ||
    tol.verticalM > STAKEOUT_TOLERANCE_MAX_M
  ) {
    problems.push("field check tolerances are invalid");
    return problems;
  }
  // Re-derive from the evidence snapshots (deterministic
  // engine): stored deltas/verdict must match exactly.
  const derived = computeFieldDeviation(check.design, check.asBuilt, tol);
  if (!close(check.deltaE, derived.deltaE)) {
    problems.push("field check deltaE does not match its snapshots");
  }
  if (!close(check.deltaN, derived.deltaN)) {
    problems.push("field check deltaN does not match its snapshots");
  }
  if (!close(check.horizontalM, derived.horizontalM)) {
    problems.push("field check horizontalM does not match its snapshots");
  }
  if (
    (check.deltaH === null) !== (derived.deltaH === null) ||
    (check.deltaH !== null &&
      derived.deltaH !== null &&
      !close(check.deltaH, derived.deltaH))
  ) {
    problems.push("field check deltaH does not match its snapshots");
  }
  if (
    check.deltaHUnavailableReason !== null &&
    !STAKEOUT_DELTA_H_UNAVAILABLE_REASONS.includes(
      check.deltaHUnavailableReason,
    )
  ) {
    problems.push("field check deltaHUnavailableReason is invalid");
  }
  if (check.deltaHUnavailableReason !== derived.deltaHUnavailableReason) {
    problems.push("field check deltaH reason does not match its snapshots");
  }
  if (check.heightKind !== derived.heightKind) {
    problems.push("field check heightKind does not match its snapshots");
  }
  if (check.verdict !== derived.verdict) {
    problems.push("field check verdict does not match its snapshots");
  }
  if (check.horizontalOnly !== derived.horizontalOnly) {
    problems.push("field check horizontalOnly does not match its snapshots");
  }
  if (
    check.comment !== undefined &&
    (typeof check.comment !== "string" || check.comment.length > 2000)
  ) {
    problems.push("field check comment exceeds 2000 chars");
  }
  if (!isBoundedId(check.createdBy)) {
    problems.push("field check createdBy is invalid");
  }
  if (!Number.isFinite(check.createdAt)) {
    problems.push("field check createdAt is invalid");
  }
  return problems;
}

export function isSaneFieldTimestamp(
  createdAt: number,
  nowMs: number,
): boolean {
  return isSaneTaskTimestamp(createdAt, nowMs);
}

/** Phone-GPS mark shape (D-238); empty = valid. */
export function validateGpsMarkShape(
  gps: unknown,
  nowMs: number = Date.now(),
): string[] {
  if (gps === undefined || gps === null) return [];
  if (typeof gps !== "object" || Array.isArray(gps)) {
    return ["gps mark must be an object when present"];
  }
  const mark = gps as Record<string, unknown>;
  const problems: string[] = [];
  if (mark.source !== "phone") problems.push('gps.source must be "phone"');
  if (
    !isFiniteNumber(mark.accuracyM) ||
    mark.accuracyM <= 0 ||
    mark.accuracyM > 10000
  ) {
    problems.push("gps.accuracyM must be finite, > 0 and <= 10000 m");
  }
  if (
    !isFiniteNumber(mark.capturedAt) ||
    mark.capturedAt < Date.UTC(2020, 0, 1) ||
    mark.capturedAt > nowMs + 48 * 60 * 60 * 1000
  ) {
    problems.push(
      "gps.capturedAt must be epoch ms within 2020..now+48h sanity bounds",
    );
  }
  if (
    !isFiniteNumber(mark.latitude) ||
    mark.latitude < -90 ||
    mark.latitude > 90
  ) {
    problems.push("gps.latitude must be within -90..90");
  }
  if (
    !isFiniteNumber(mark.longitude) ||
    mark.longitude < -180 ||
    mark.longitude > 180
  ) {
    problems.push("gps.longitude must be within -180..180");
  }
  const extra = Object.keys(mark).filter(
    (key) =>
      !["source", "accuracyM", "capturedAt", "latitude", "longitude"].includes(key),
  );
  if (extra.length > 0) problems.push(`gps mark has unknown keys: ${extra.join(", ")}`);
  return problems;
}

/**
 * Review B4 (app half): a field check's snapshots must match
 * the ACTUAL point rows they name — coords, code, elevation,
 * height kind, active status, dataset, and CRS against both
 * points and (when known) both datasets. Shape validation
 * alone proves internal arithmetic; this proves the evidence
 * is the points it claims. Used on pull (quarantine) and
 * available to any surface displaying a verdict.
 */
export function validateFieldCheckAgainstPoints(
  check: FieldCheckRecord,
  designPoint: SurveyPoint | undefined,
  asBuiltPoint: SurveyPoint | undefined,
  designDatasetCrs?: string,
  asBuiltDatasetCrs?: string,
): string[] {
  const problems: string[] = [];
  const judge = (
    label: string,
    snap: FieldCheckRecord["design"],
    point: SurveyPoint | undefined,
    datasetId: string,
  ) => {
    if (point === undefined) {
      problems.push(
        `field check ${label} point ${snap.pointId} does not resolve`,
      );
      return;
    }
    if (point.id !== snap.pointId) {
      problems.push(`field check ${label} snapshot pointId mismatch`);
    }
    if (point.datasetId !== datasetId) {
      problems.push(
        `field check ${label} point is not in dataset ${datasetId}`,
      );
    }
    if (point.status !== "active") {
      problems.push(`field check ${label} point is not active`);
    }
    if (point.code !== snap.code) {
      problems.push(`field check ${label} snapshot code does not match the point`);
    }
    if (!close(point.easting, snap.easting) || !close(point.northing, snap.northing)) {
      problems.push(
        `field check ${label} snapshot coordinates do not match the point`,
      );
    }
    if (
      (point.elevation === null) !== (snap.elevation === null) ||
      (point.elevation !== null &&
        snap.elevation !== null &&
        !close(point.elevation, snap.elevation))
    ) {
      problems.push(
        `field check ${label} snapshot elevation does not match the point`,
      );
    }
    if (point.heightKind !== snap.heightKind) {
      problems.push(
        `field check ${label} snapshot heightKind does not match the point`,
      );
    }
    if (point.crs !== check.crs) {
      problems.push(
        `field check crs ${check.crs} does not match ${label} point crs ${point.crs}`,
      );
    }
  };
  judge("design", check.design, designPoint, check.designDatasetId);
  judge("asBuilt", check.asBuilt, asBuiltPoint, check.datasetId);
  if (designDatasetCrs !== undefined && designDatasetCrs !== check.crs) {
    problems.push("field check crs does not match the design dataset crs");
  }
  if (asBuiltDatasetCrs !== undefined && asBuiltDatasetCrs !== check.crs) {
    problems.push("field check crs does not match the as-built dataset crs");
  }
  return problems;
}
