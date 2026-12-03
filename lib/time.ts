/**
 * Monotonic wall-clock for record timestamps — SURVEM-PS-01 P-03 fix.
 *
 * `Date.now()` has millisecond resolution: two records created in the
 * same millisecond got EQUAL `createdAt` stamps, and Dexie's
 * `sortBy("createdAt")` then ordered them by primary key (random UUID),
 * so list order was unstable and the AC-02 creation-order test failed
 * intermittently (about 1 run in 6). `now()` never returns a value less
 * than or equal to the previous one in this process — it advances by
 * 1ms when the wall clock has not moved — so creation order is
 * deterministic while stamps stay plain epoch milliseconds. The
 * 1ms-per-call advance is bounded by burst size and never accumulates
 * across restarts (module state, not persisted). `updatedAt` uses the
 * same clock, so an edit's stamp is always >= the record's `createdAt`.
 */

let last = 0;

/** Epoch milliseconds, strictly increasing within this process. */
export function now(): number {
  const t = Date.now();
  last = t > last ? t : last + 1;
  return last;
}
