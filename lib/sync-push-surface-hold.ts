/**
 * Absent-0009 dependent-record hold — SURVEM-PS-16 P-03
 * (D-204, stakeout P-07 m4 pattern).
 *
 * With migration 0009 absent, the widened cloud CHECKs do
 * not exist yet: a QA `surface-coverage` issue, a
 * `surface-triangles`/`surface-contours` export or a
 * `surface` report would hit the old CHECK and fail its
 * whole push batch. This helper names exactly those records
 * so the push loop can hold them pending by name while the
 * rest of the batch pushes. Split from lib/sync-push.ts by
 * the 500-line rule.
 */
import type { SyncEntity } from "./sync-types";

/** Why this record depends on 0009, or null when it does not. */
export function surfaceDependentLabel(
  entity: SyncEntity,
  record: unknown,
): string | null {
  if (record === null || typeof record !== "object") return null;
  const fields = record as {
    checkId?: string;
    kind?: string;
    reportType?: string;
  };
  if (entity === "qaIssues" && fields.checkId === "surface-coverage") {
    return "QA surface-coverage issue";
  }
  if (
    entity === "exports" &&
    (fields.kind === "surface-triangles" ||
      fields.kind === "surface-contours")
  ) {
    return `${fields.kind} export`;
  }
  if (entity === "reports" && fields.reportType === "surface") {
    return "surface report";
  }
  return null;
}

export function surfaceHoldReason(what: string): string {
  return (
    `cloud surfaces table does not exist yet (migration 0009 ` +
    `has not been applied — owner step); this ${what} stays pending ` +
    `locally until 0009 widens the cloud CHECKs`
  );
}
