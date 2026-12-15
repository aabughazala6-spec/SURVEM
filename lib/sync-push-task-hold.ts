/**
 * Absent-0011 dependent-record hold — SURVEM-PS-18 D-241
 * (volume P-07 m4 pattern).
 *
 * With migration 0011 absent, the widened cloud CHECKs and
 * the points.gps column do not exist yet: a QA
 * `field-handoff` issue, a `tasks` export, a `field-day`
 * report, or a field-origin / phone-GPS point would hit the
 * old CHECK / unknown column and fail its whole push batch.
 * This helper names exactly those records so the push loop
 * holds them pending by name while the rest pushes.
 */
import type { SyncEntity } from "./sync-types";

export function taskDependentLabel(
  entity: SyncEntity,
  record: unknown,
): string | null {
  if (record === null || typeof record !== "object") return null;
  const fields = record as {
    checkId?: string;
    kind?: string;
    reportType?: string;
    origin?: string;
    gps?: unknown;
  };
  if (entity === "qaIssues" && fields.checkId === "field-handoff") {
    return "QA field-handoff issue";
  }
  if (entity === "exports" && fields.kind === "tasks") {
    return "tasks export";
  }
  if (entity === "reports" && fields.reportType === "field-day") {
    return "field-day report";
  }
  if (entity === "points" && fields.origin === "field") {
    return "field-captured point";
  }
  if (entity === "points" && fields.gps !== undefined) {
    return "phone-GPS point";
  }
  return null;
}

export function taskHoldReason(what: string): string {
  return (
    `cloud tasks table does not exist yet (migration 0011 ` +
    `has not been applied — owner step); this ${what} stays pending ` +
    `locally until 0011 widens the cloud CHECKs`
  );
}
