/**
 * Absent-0010 dependent-record hold — SURVEM-PS-17 P-03
 * (D-221, surface P-07 m4 pattern).
 *
 * With migration 0010 absent, the widened cloud CHECKs do
 * not exist yet: a QA `volume-consistency` issue, a
 * `volume-records` export or a `volume` report would hit
 * the old CHECK and fail its whole push batch. This
 * helper names exactly those records so the push loop can
 * hold them pending by name while the rest of the batch
 * pushes. Split from lib/sync-push.ts by the 500-line
 * rule.
 */
import type { SyncEntity } from "./sync-types";

/** Why this record depends on 0010, or null when it does not. */
export function volumeDependentLabel(
  entity: SyncEntity,
  record: unknown,
): string | null {
  if (record === null || typeof record !== "object") return null;
  const fields = record as {
    checkId?: string;
    kind?: string;
    reportType?: string;
  };
  if (entity === "qaIssues" && fields.checkId === "volume-consistency") {
    return "QA volume-consistency issue";
  }
  if (entity === "exports" && fields.kind === "volume-records") {
    return "volume-records export";
  }
  if (entity === "reports" && fields.reportType === "volume") {
    return "volume report";
  }
  return null;
}

export function volumeHoldReason(what: string): string {
  return (
    `cloud volumes table does not exist yet (migration 0010 ` +
    `has not been applied — owner step); this ${what} stays pending ` +
    `locally until 0010 widens the cloud CHECKs`
  );
}
