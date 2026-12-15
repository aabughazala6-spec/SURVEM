/**
 * Field capture types — SURVEM-PS-18 (D-235–D-239/D-245,
 * approved 2026-12-15).
 *
 * Pure types only. Field capture writes ordinary points /
 * observations (origin `field`, D-235) plus three record kinds:
 * - `FieldNoteRecord`: immutable text note linked to a task
 *   and/or dataset and/or point; synced (Dexie `fieldNotes`).
 * - `FieldCheckRecord`: light stakeout check (D-237) — design
 *   target vs captured as-built point, deviation + tolerance
 *   verdict computed locally at capture and stored as evidence
 *   with coordinate snapshots, so the record stays verifiable
 *   after either point is archived. Dataset-scoped: `datasetId`
 *   is the as-built/field dataset (primary scope, stakeout
 *   pattern). No field StakeoutRun, no live guidance.
 * - `FieldPhotoRecord`: LOCAL ONLY in v1 (D-239) — blob in
 *   Dexie, `syncState: "local-only"` declared in every surface,
 *   never a sync entity, never an outbox intent. Losing the
 *   phone loses the photos; the UI says so.
 *
 * Phone GPS (D-238): a captured point may carry a `gps` mark
 * (lib/types.ts `PointGpsMark`) with the device accuracy and
 * reading time. It is a declared assistant, never a silent
 * substitute for a survey coordinate.
 */
import type { HeightKind } from "./types";
import type {
  StakeoutDeltaHUnavailableReason,
  StakeoutPointVerdict,
  StakeoutTolerances,
} from "./stakeout-types";

/** Declared caps (D-245): excess is a named refusal. */
export const FIELD_NOTE_MAX = 2000;
export const FIELD_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const FIELD_PHOTOS_PER_TASK_MAX = 200;
export const FIELD_PHOTO_NAME_MAX = 200;

/** Immutable field note (Dexie `fieldNotes`, v16; synced). */
export interface FieldNoteRecord {
  id: string;
  projectId: string;
  /** At least one of taskId / datasetId / pointId is set. */
  taskId?: string;
  datasetId?: string;
  pointId?: string;
  text: string;
  createdBy: string;
  createdAt: number;
}

/** Coordinate snapshot carried by a field check (evidence). */
export interface FieldCheckPointSnapshot {
  pointId: string;
  code: string;
  easting: number;
  northing: number;
  elevation: number | null;
  heightKind: HeightKind;
}

/**
 * Light stakeout check (D-237). Deviation is as-built minus
 * design, PS-15 D-182 semantics; `deltaH` is null exactly when
 * `deltaHUnavailableReason` is set and the verdict is then
 * horizontal-only, marked.
 */
export interface FieldCheckRecord {
  id: string;
  projectId: string;
  taskId: string;
  /** As-built/field dataset — primary scope. */
  datasetId: string;
  designDatasetId: string;
  crs: string;
  design: FieldCheckPointSnapshot;
  asBuilt: FieldCheckPointSnapshot;
  deltaE: number;
  deltaN: number;
  horizontalM: number;
  deltaH: number | null;
  deltaHUnavailableReason: StakeoutDeltaHUnavailableReason | null;
  heightKind: HeightKind | null;
  tolerances: StakeoutTolerances;
  verdict: StakeoutPointVerdict;
  horizontalOnly: boolean;
  /** Optional comment; QA flags outside-without-comment. */
  comment?: string;
  createdBy: string;
  createdAt: number;
}

/**
 * Local-only photo (D-239). `blob` is the image bytes as
 * captured (optional declared local compression happens before
 * save in the UI layer; the cap judges the stored bytes).
 */
export interface FieldPhotoRecord {
  id: string;
  projectId: string;
  taskId: string;
  pointId?: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  blob: Blob;
  /** Declared, never upgraded silently (D-239). */
  syncState: "local-only";
  createdBy: string;
  createdAt: number;
}

/** Photo metadata without bytes (lists, reports, counts). */
export type FieldPhotoMeta = Omit<FieldPhotoRecord, "blob">;

export const FIELD_ERROR_CODES = [
  "field-capture-dataset-type",
  "field-capture-archived",
  "field-not-assigned",
  "field-task-link-missing",
  "field-note-too-long",
  "field-note-unlinked",
  "field-photo-too-large",
  "field-photo-cap-exceeded",
  "field-photo-type-invalid",
  "field-photo-quota-exceeded",
  "field-gps-unavailable",
  "field-gps-egypt1907-blocked",
  "field-gps-invalid",
  "field-check-target-invalid",
  "field-check-crs-mismatch",
] as const;
export type FieldErrorCode = (typeof FIELD_ERROR_CODES)[number];
