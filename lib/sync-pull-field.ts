/**
 * PS-18 project-scoped pull union + field-check quarantine —
 * tasks/events/notes are immutable and id-keyed, so pull is
 * a union regardless of dataset decisions. Split from
 * lib/sync-pull.ts by the 500-line rule.
 *
 * Review M10 (cloud-poison DoS): conversion is PER RECORD.
 * A poisoned cloud row (bad shape, duplicate checked ids,
 * tolerance over cap, forged snapshot, insane timestamp) is
 * quarantined by name in the sync report and skipped — it
 * never fails the whole sync and never reaches a panel.
 * Field checks additionally cross-validate their snapshots
 * against the actual point rows (review B4 app half).
 */
import type { SurvemDb } from "./db";
import type { FieldCheckRecord } from "./field-types";
import { validateFieldCheckAgainstPoints } from "./field-validate";
import { fromCloudRecord, type CloudRow } from "./sync-convert";
import type { CloudProjectSnapshot } from "./sync-fetch";
import {
  PROJECT_SCOPED_ENTITIES,
  applyPulledProjectScoped,
  type LocalProjectData,
} from "./sync-local";
import type { SyncReport } from "./sync-report";
import type { LocalSyncRecord, SyncEntity } from "./sync-types";
import type { SurveyPoint } from "./types";

function quarantineNote(
  report: SyncReport,
  entity: SyncEntity,
  row: CloudRow,
  reason: string,
): void {
  report.notes.push(
    `${entity} record ${String(row.id ?? "(no id)")} quarantined on pull: ${reason} — skipped by name, the rest of the sync proceeds (cloud-poison guard)`,
  );
}

/**
 * Convert field-check cloud rows with per-record quarantine
 * + snapshot-vs-point cross-validation (B4/M10). Points are
 * judged from the cloud snapshot first, then local rows.
 */
export function convertFieldChecksQuarantined(
  rows: readonly CloudRow[],
  report: SyncReport,
  cloud: CloudProjectSnapshot,
  local: LocalProjectData,
): FieldCheckRecord[] {
  const pointsById = new Map<string, SurveyPoint>();
  for (const record of local.scoped.points as SurveyPoint[]) {
    pointsById.set(record.id, record);
  }
  for (const row of cloud.scoped.points) {
    try {
      const point = fromCloudRecord("points", row) as SurveyPoint;
      pointsById.set(point.id, point);
    } catch {
      // A poisoned point row is judged by its own pull path;
      // here it simply cannot vouch for a check snapshot.
    }
  }
  const datasetCrs = new Map<string, string>();
  for (const dataset of local.datasets) {
    if (dataset.crs !== undefined) datasetCrs.set(dataset.id, dataset.crs.id);
  }
  for (const row of cloud.datasets) {
    const crs = row.crs as { id?: unknown } | null;
    if (crs !== null && typeof crs?.id === "string") {
      datasetCrs.set(String(row.id), crs.id);
    }
  }
  const converted: FieldCheckRecord[] = [];
  for (const row of rows) {
    let check: FieldCheckRecord;
    try {
      check = fromCloudRecord("fieldChecks", row) as FieldCheckRecord;
    } catch (caught) {
      quarantineNote(
        report,
        "fieldChecks",
        row,
        caught instanceof Error ? caught.message : "invalid cloud record",
      );
      continue;
    }
    const problems = validateFieldCheckAgainstPoints(
      check,
      pointsById.get(check.design.pointId),
      pointsById.get(check.asBuilt.pointId),
      datasetCrs.get(check.designDatasetId),
      datasetCrs.get(check.datasetId),
    );
    if (problems.length > 0) {
      quarantineNote(report, "fieldChecks", row, problems.join("; "));
      continue;
    }
    converted.push(check);
  }
  return converted;
}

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
// overwritten or merged (D-240). Poisoned rows quarantine
// per record (M10).
  const records: Partial<
    Record<(typeof PROJECT_SCOPED_ENTITIES)[number], LocalSyncRecord[]>
  > = {};
  for (const entity of PROJECT_SCOPED_ENTITIES) {
    const rows = cloud.projectScoped?.[entity] ?? [];
    const converted: LocalSyncRecord[] = [];
    for (const row of rows) {
      try {
        converted.push(fromCloudRecord(entity, row));
      } catch (caught) {
        quarantineNote(
          report,
          entity,
          row,
          caught instanceof Error ? caught.message : "invalid cloud record",
        );
      }
    }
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
