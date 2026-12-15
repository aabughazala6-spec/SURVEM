/**
 * Converter dispatch — SURVEM-PS-10 P-02 (§6.3).
 *
 * PURE. One entry point per direction for the push/pull engine
 * (P-05): `toCloudRecord(entity, record)` and
 * `fromCloudRecord(entity, row)`. The per-entity converters live in
 * lib/sync-convert-core.ts (migration-0001 entities) and
 * lib/sync-convert-records.ts (migration-0004 entities); this module
 * only routes, so a converter can never drift from its entity name.
 */

import type { ExportRecord } from "./export-types";
import type { ReportRecord } from "./report-types";
import type { ReviewRecord } from "./review-types";
import type { StakeoutRun } from "./stakeout-types";
import type { SurfaceRecord } from "./surface-types";
import type { VolumeRecord } from "./volume-types";
import type {
  CloudProductRecord,
  PointCloudRecord,
} from "./cloud-types";
import {
  cloudProductRecordFromCloud,
  cloudProductRecordToCloud,
  pointCloudRecordFromCloud,
  pointCloudRecordToCloud,
} from "./sync-convert-cloud";
import type { FieldCheckRecord, FieldNoteRecord } from "./field-types";
import type { TaskEventRecord, TaskRecord } from "./task-types";
import {
  fieldCheckFromCloud,
  fieldCheckToCloud,
  fieldNoteFromCloud,
  fieldNoteToCloud,
  taskEventFromCloud,
  taskEventToCloud,
  taskRecordFromCloud,
  taskRecordToCloud,
} from "./sync-convert-field";
import {
  volumeRecordFromCloud,
  volumeRecordToCloud,
} from "./sync-convert-volume";
import {
  surfaceRecordFromCloud,
  surfaceRecordToCloud,
} from "./sync-convert-surface";
import {
  stakeoutRunFromCloud,
  stakeoutRunToCloud,
} from "./sync-convert-stakeout";
import {
  reviewRecordFromCloud,
  reviewRecordToCloud,
} from "./sync-convert-review";
import {
  reportRecordFromCloud,
  reportRecordToCloud,
} from "./sync-convert-reports";
import type { ImportSession } from "./import-types";
import type { QaIssue, QaRun } from "./qa-types";
import {
  auditEntryFromCloud,
  auditEntryToCloud,
  datasetFromCloud,
  datasetToCloud,
  membershipFromCloud,
  membershipToCloud,
  observationFromCloud,
  observationToCloud,
  pointFromCloud,
  pointToCloud,
  projectFromCloud,
  projectToCloud,
} from "./sync-convert-core";
import {
  exportRecordFromCloud,
  exportRecordToCloud,
  importSessionFromCloud,
  importSessionToCloud,
  qaIssueFromCloud,
  qaIssueToCloud,
  qaRunFromCloud,
  qaRunToCloud,
  traverseRunFromCloud,
  traverseRunToCloud,
} from "./sync-convert-records";
import type { CloudRow } from "./sync-convert-shared";
import type { LevelingRun } from "./leveling-types";
import {
  levelingRunFromCloud,
  levelingRunToCloud,
} from "./sync-convert-leveling";
import type { TraverseRun } from "./traverse-types";
import {
  SyncError,
  type AuditEntry,
  type LocalSyncRecord,
  type SyncEntity,
} from "./sync-types";
import type {
  Dataset,
  Observation,
  Project,
  ProjectMembership,
  SurveyPoint,
} from "./types";

export type { CloudRow } from "./sync-convert-shared";
export {
  auditEntryFromCloud,
  auditEntryToCloud,
  datasetFromCloud,
  datasetToCloud,
  membershipFromCloud,
  membershipToCloud,
  observationFromCloud,
  observationToCloud,
  pointFromCloud,
  pointToCloud,
  projectFromCloud,
  projectToCloud,
} from "./sync-convert-core";
export {
  levelingRunFromCloud,
  levelingRunToCloud,
} from "./sync-convert-leveling";
export {
  reportRecordFromCloud,
  reportRecordToCloud,
} from "./sync-convert-reports";
export {
  reviewRecordFromCloud,
  reviewRecordToCloud,
} from "./sync-convert-review";
export {
  stakeoutRunFromCloud,
  stakeoutRunToCloud,
} from "./sync-convert-stakeout";
export {
  surfaceRecordFromCloud,
  surfaceRecordToCloud,
} from "./sync-convert-surface";
export {
  volumeRecordFromCloud,
  volumeRecordToCloud,
} from "./sync-convert-volume";
export {
  cloudProductRecordFromCloud,
  cloudProductRecordToCloud,
  pointCloudRecordFromCloud,
  pointCloudRecordToCloud,
} from "./sync-convert-cloud";
export {
  fieldCheckFromCloud,
  fieldCheckToCloud,
  fieldNoteFromCloud,
  fieldNoteToCloud,
  taskEventFromCloud,
  taskEventToCloud,
  taskRecordFromCloud,
  taskRecordToCloud,
} from "./sync-convert-field";
export {
  exportRecordFromCloud,
  exportRecordToCloud,
  importSessionFromCloud,
  importSessionToCloud,
  qaIssueFromCloud,
  qaIssueToCloud,
  qaRunFromCloud,
  qaRunToCloud,
  traverseRunFromCloud,
  traverseRunToCloud,
} from "./sync-convert-records";

/**
 * Local record -> cloud row. Throws a named SyncError for a corrupt
 * record or a local-only audit row (D-114) — the caller declares the
 * rejection, never skips the record silently (§5.8).
 */
export function toCloudRecord(
  entity: SyncEntity,
  record: LocalSyncRecord,
): CloudRow {
  switch (entity) {
    case "projects":
      return projectToCloud(record as Project);
    case "datasets":
      return datasetToCloud(record as Dataset);
    case "memberships":
      return membershipToCloud(record as ProjectMembership);
    case "points":
      return pointToCloud(record as SurveyPoint);
    case "observations":
      return observationToCloud(record as Observation);
    case "imports":
      return importSessionToCloud(record as ImportSession);
    case "traverses":
      return traverseRunToCloud(record as TraverseRun);
    case "levelingRuns":
      return levelingRunToCloud(record as LevelingRun);
    case "qaRuns":
      return qaRunToCloud(record as QaRun);
    case "qaIssues":
      return qaIssueToCloud(record as QaIssue);
    case "exports":
      return exportRecordToCloud(record as ExportRecord);
    case "reports":
      return reportRecordToCloud(record as ReportRecord);
    case "reviewRecords":
      return reviewRecordToCloud(record as ReviewRecord);
    case "stakeoutRuns":
      return stakeoutRunToCloud(record as StakeoutRun);
    case "surfaces":
      return surfaceRecordToCloud(record as SurfaceRecord);
    case "volumes":
      return volumeRecordToCloud(record as VolumeRecord);
    case "pointClouds":
      return pointCloudRecordToCloud(record as PointCloudRecord);
    case "cloudProducts":
      return cloudProductRecordToCloud(record as CloudProductRecord);
    case "tasks":
      return taskRecordToCloud(record as TaskRecord);
    case "taskEvents":
      return taskEventToCloud(record as TaskEventRecord);
    case "fieldNotes":
      return fieldNoteToCloud(record as FieldNoteRecord);
    case "fieldChecks":
      return fieldCheckToCloud(record as FieldCheckRecord);
    case "auditLog":
      return auditEntryToCloud(record as AuditEntry);
    default:
      throw new SyncError(
        "unsupported-entity",
        `unknown sync entity "${String(entity)}"`,
      );
  }
}

/** Cloud row -> local record. Throws a named SyncError on a corrupt row. */
export function fromCloudRecord(
  entity: SyncEntity,
  row: unknown,
): LocalSyncRecord {
  switch (entity) {
    case "projects":
      return projectFromCloud(row);
    case "datasets":
      return datasetFromCloud(row);
    case "memberships":
      return membershipFromCloud(row);
    case "points":
      return pointFromCloud(row);
    case "observations":
      return observationFromCloud(row);
    case "imports":
      return importSessionFromCloud(row);
    case "traverses":
      return traverseRunFromCloud(row);
    case "levelingRuns":
      return levelingRunFromCloud(row);
    case "qaRuns":
      return qaRunFromCloud(row);
    case "qaIssues":
      return qaIssueFromCloud(row);
    case "exports":
      return exportRecordFromCloud(row);
    case "reports":
      return reportRecordFromCloud(row);
    case "reviewRecords":
      return reviewRecordFromCloud(row);
    case "stakeoutRuns":
      return stakeoutRunFromCloud(row);
    case "surfaces":
      return surfaceRecordFromCloud(row);
    case "volumes":
      return volumeRecordFromCloud(row);
    case "pointClouds":
      return pointCloudRecordFromCloud(row);
    case "cloudProducts":
      return cloudProductRecordFromCloud(row);
    case "tasks":
      return taskRecordFromCloud(row);
    case "taskEvents":
      return taskEventFromCloud(row);
    case "fieldNotes":
      return fieldNoteFromCloud(row);
    case "fieldChecks":
      return fieldCheckFromCloud(row);
    case "auditLog":
      return auditEntryFromCloud(row);
    default:
      throw new SyncError(
        "unsupported-entity",
        `unknown sync entity "${String(entity)}"`,
      );
  }
}
