/**
 * Absent-0015 dependent-record hold — batch5 interchange.
 *
 * Migration 0015 widens the cloud imports/exports format
 * CHECKs (landxml/geojson/dxf import; landxml/geojson/xlsx
 * export) and leaves a schema_markers row the fetch probes.
 * While the marker is absent, a new-format import session or
 * export record would hit the old CHECK and fail its whole
 * push batch; this helper names exactly those records so the
 * push loop holds them pending by name while the rest syncs.
 * Nothing is cleared or rewritten — applying 0015 (owner
 * step) lets them land on the next sync.
 */
import type { SyncEntity } from "./sync-types";

const NEW_IMPORT_FORMATS: ReadonlySet<string> = new Set([
  "landxml",
  "geojson",
  "dxf",
]);
const NEW_EXPORT_FORMATS: ReadonlySet<string> = new Set([
  "landxml",
  "geojson",
  "xlsx",
]);

/** Why this record depends on 0015, or null when it does not. */
export function interchangeDependentLabel(
  entity: SyncEntity,
  record: unknown,
): string | null {
  if (record === null || typeof record !== "object") return null;
  const format = (record as { format?: string }).format;
  if (typeof format !== "string") return null;
  if (entity === "imports" && NEW_IMPORT_FORMATS.has(format)) {
    return `${format} import session`;
  }
  if (entity === "exports" && NEW_EXPORT_FORMATS.has(format)) {
    return `${format} export record`;
  }
  return null;
}

export function interchangeHoldReason(what: string): string {
  return (
    `cloud format CHECKs do not know the batch5 interchange formats yet ` +
    `(migration 0015 has not been applied — owner step); this ${what} ` +
    `stays pending locally until 0015 widens the cloud CHECKs`
  );
}
