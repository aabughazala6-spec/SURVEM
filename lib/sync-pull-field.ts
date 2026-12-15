/**
 * PS-18 project-scoped pull union — tasks/events/notes are
 * immutable and id-keyed, so pull is a union regardless of
 * dataset decisions. Split from lib/sync-pull.ts by the
 * 500-line rule.
 */
import type { SurvemDb } from "./db";
import { fromCloudRecord } from "./sync-convert";
import type { CloudProjectSnapshot } from "./sync-fetch";
import {
  PROJECT_SCOPED_ENTITIES,
  applyPulledProjectScoped,
  type LocalProjectData,
} from "./sync-local";
import type { SyncReport } from "./sync-report";
import type { LocalSyncRecord } from "./sync-types";

export async function applyPulledProjectScopedUnion(
  dbInstance: SurvemDb,
  local: LocalProjectData,
  cloud: CloudProjectSnapshot,
  report: SyncReport,
): Promise<void> {
// --- PS-18 project-scoped append-only union ----------------------
// Tasks/events/notes apply regardless of dataset decisions:
// they are immutable, id-keyed, and a task must be visible
// to Field before its datasets judge anything. A same-id
// different-content local row is kept and declared, never
// overwritten or merged (D-240).
  const records: Partial<
    Record<(typeof PROJECT_SCOPED_ENTITIES)[number], LocalSyncRecord[]>
  > = {};
  for (const entity of PROJECT_SCOPED_ENTITIES) {
    const rows = cloud.projectScoped?.[entity] ?? [];
    const converted = rows.map((row) => fromCloudRecord(entity, row));
    const localById = new Map(
      (local.projectScoped?.[entity] ?? []).map((r) => [r.id, r]),
    );
    for (const record of converted) {
      const existing = localById.get(record.id);
      if (
        existing !== undefined &&
        JSON.stringify(existing) !== JSON.stringify(record)
      ) {
        report.notes.push(
          `${entity} record ${record.id} exists locally with different content — local copy kept, cloud copy not merged (immutable same-id collision, D-240)`,
        );
      }
    }
    records[entity] = converted;
    report.pulled[entity] += converted.filter(
      (record) => !localById.has(record.id),
    ).length;
  }
  await applyPulledProjectScoped(dbInstance, records);
}
