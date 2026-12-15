/**
 * Absent-0008 dependent-record hold — SURVEM-PS-15 P-07 m4.
 *
 * With migration 0008 absent, the widened cloud CHECKs do
 * not exist yet: a QA `asbuilt-deviation` issue, a
 * `stakeout-runs` export or a `stakeout` report would hit
 * the old CHECK and fail its whole push batch. This helper
 * names exactly those records so the push loop can hold
 * them pending by name while the rest of the batch pushes.
 * Split from lib/sync-push.ts by the 500-line rule.
 */
import type { SyncEntity } from "./sync-types";

/** Why this record depends on 0008, or null when it does not. */
export function stakeoutDependentLabel(
  entity: SyncEntity,
  record: unknown,
): string | null {
  if (record === null || typeof record !== "object") return null;
  const fields = record as {
    checkId?: string;
    kind?: string;
    reportType?: string;
  };
  if (entity === "qaIssues" && fields.checkId === "asbuilt-deviation") {
    return "QA asbuilt-deviation issue";
  }
  if (entity === "exports" && fields.kind === "stakeout-runs") {
    return "stakeout-runs export";
  }
  if (entity === "reports" && fields.reportType === "stakeout") {
    return "stakeout report";
  }
  return null;
}

export function stakeoutHoldReason(what: string): string {
  return (
    `cloud stakeout_runs table does not exist yet (migration 0008 ` +
    `has not been applied — owner step); this ${what} stays pending ` +
    `locally until 0008 widens the cloud CHECKs`
  );
}
