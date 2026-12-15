/**
 * Absent-0016 dependent-record hold — batch7 least-squares
 * traverse.
 *
 * Migration 0016 widens the cloud traverses adjustment_method
 * CHECK to admit 'least-squares', adds the lsq_stats column and
 * leaves a schema_markers row the fetch probes. While the marker
 * is absent, a least-squares traverse run would hit the old
 * CHECK (and the unknown column) and fail its whole push batch;
 * this helper names exactly those runs so the push loop holds
 * them pending by name while the rest syncs — the batch5
 * interchange pattern. Nothing is cleared or rewritten —
 * applying 0016 (owner step) lets them land on the next sync.
 * Compass runs are unaffected: their payload carries no
 * lsq_stats and the old CHECK already admits them.
 */
import type { SyncEntity } from "./sync-types";

/** Why this record depends on 0016, or null when it does not. */
export function traverseLsqDependentLabel(
  entity: SyncEntity,
  record: unknown,
): string | null {
  if (entity !== "traverses") return null;
  if (record === null || typeof record !== "object") return null;
  const method = (record as { adjustmentMethod?: string }).adjustmentMethod;
  if (method !== "least-squares") return null;
  return "least-squares traverse run";
}

export function traverseLsqHoldReason(what: string): string {
  return (
    `cloud adjustment_method CHECK does not know least-squares yet ` +
    `(migration 0016 has not been applied — owner step); this ${what} ` +
    `stays pending locally until 0016 widens the cloud CHECK`
  );
}
