/**
 * Audit-row push holds — PS-14 P-07 M4/M6 pattern,
 * extended by PS-15/16/17.
 *
 * An audit row naming a record the cloud cannot hold yet
 * (its migration pending) or has not received yet (the
 * record itself held) stays pending WITH the record —
 * landing alone would fail the audit-consistency trigger
 * and misstate history. Extracted from
 * lib/sync-push-batch.ts by the 500-line rule when PS-17
 * added the volume.save hold; messages byte-identical.
 */
import type { CloudProjectSnapshot } from "./sync-fetch";
import type { AuditEntry, SyncEntity } from "./sync-types";

/** Hold reason when the audit row's table migration is
 *  pending, or null when it may push. */
export function auditMissingTableReason(
  entry: AuditEntry,
  cloud: CloudProjectSnapshot,
): string | null {
  if (entry.action === "stakeout.save") {
    return cloud.stakeoutRunsTableMissing === true
      ? "cloud stakeout_runs table does not exist yet (migration 0008 has not been applied — owner step); stakeout audit rows stay pending with the stakeout run entries"
      : null;
  }
  if (entry.action === "surface.save") {
    return cloud.surfacesTableMissing === true
      ? "cloud surfaces table does not exist yet (migration 0009 has not been applied — owner step); surface audit rows stay pending with the surface entries"
      : null;
  }
  if (entry.action === "volume.save") {
    return cloud.volumesTableMissing === true
      ? "cloud volumes table does not exist yet (migration 0010 has not been applied — owner step); volume audit rows stay pending with the volume entries"
      : null;
  }
  if (entry.action === "cloud.import" || entry.action === "cloud.derive") {
    return cloud.pointCloudsTableMissing === true
      ? "cloud point_clouds table does not exist yet (migration 0012 has not been applied — owner step); cloud audit rows stay pending with the cloud entries"
      : null;
  }
  if (
    entry.action.startsWith("task.") ||
    entry.action.startsWith("field.")
  ) {
    return cloud.tasksTableMissing === true
      ? "cloud tasks table does not exist yet (migration 0011 has not been applied — owner step); task/field audit rows stay pending with the task/field entries"
      : null;
  }
  if (entry.action.startsWith("review.")) {
    return cloud.reviewRecordsTableMissing === true
      ? "cloud review_records table does not exist yet (migration 0007 has not been applied — owner step); review audit rows stay pending with the review decision entries"
      : null;
  }
  return null;
}

/** Entity whose record an audit row names, for the
 *  record-landed check; null for other actions. */
export function auditRecordEntity(
  entry: AuditEntry,
): SyncEntity | null {
  if (entry.action === "stakeout.save") return "stakeoutRuns";
  if (entry.action === "surface.save") return "surfaces";
  if (entry.action === "volume.save") return "volumes";
  if (entry.action === "cloud.import") return "pointClouds";
  if (entry.action === "cloud.derive") return "cloudProducts";
  if (entry.action.startsWith("review.")) return "reviewRecords";
  if (entry.action === "task.create") return "tasks";
  if (entry.action === "task.transition") return "taskEvents";
  if (entry.action === "field.note") return "fieldNotes";
  // Batch5: an export/import audit row holds with its record
  // while migration 0015 is pending (the audit trigger
  // requires the record cloud-side).
  if (entry.action === "export.generate") return "exports";
  // Batch7: a least-squares traverse run holds while migration
  // 0016 is pending; its save/apply audit rows hold with it.
  if (entry.action === "traverse.save" || entry.action === "traverse.apply") {
    return "traverses";
  }
  if (entry.action === "import.commit") return "imports";
  if (entry.action === "point.create") return "points";
  if (entry.action === "observation.create") return "observations";
  if (entry.action === "field.capture") {
    // The capture audit names its record entity directly.
    return entry.entity === "points" ||
      entry.entity === "observations" ||
      entry.entity === "fieldChecks"
      ? entry.entity
      : null;
  }
  return null;
}

/** Hold reason while the named record has not landed. */
export function auditRecordHeldReason(
  entity: SyncEntity,
  recordId: string,
): string {
  if (entity === "stakeoutRuns") {
    return `stakeout audit row held: run record ${recordId} has not landed in the cloud yet; the audit row stays pending with it`;
  }
  if (entity === "surfaces") {
    return `surface audit row held: surface record ${recordId} has not landed in the cloud yet; the audit row stays pending with it`;
  }
  if (entity === "volumes") {
    return `volume audit row held: volume record ${recordId} has not landed in the cloud yet; the audit row stays pending with it`;
  }
  if (entity === "pointClouds" || entity === "cloudProducts") {
    return `cloud audit row held: ${entity} record ${recordId} has not landed in the cloud yet; the audit row stays pending with it`;
  }
  if (entity === "tasks" || entity === "taskEvents" ||
      entity === "fieldNotes" || entity === "fieldChecks") {
    return `task/field audit row held: ${entity} record ${recordId} has not landed in the cloud yet; the audit row stays pending with it`;
  }
  if (entity === "exports" || entity === "imports" || entity === "traverses") {
    return `audit row held: ${entity} record ${recordId} has not landed in the cloud yet; the audit row stays pending with it`;
  }
  if (entity === "points" || entity === "observations") {
    return `audit row held: ${entity} record ${recordId} has not landed in the cloud yet; the audit row stays pending with it`;
  }
  return `review audit row held: decision record ${recordId} has not landed in the cloud yet; the audit row stays pending with it`;
}
