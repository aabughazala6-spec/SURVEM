/**
 * Shared converter mechanics — SURVEM-PS-10 P-02 (§4.1, §6.3).
 *
 * PURE: no Dexie, no network. The local<->cloud conversion is a
 * transport layer only — camelCase<->snake_case, epoch-ms<->
 * timestamptz (ISO 8601), absent-optional<->NULL — never a
 * reinterpretation of the data (no CRS conversion, no unit change,
 * §4.5). A record that cannot convert faithfully is refused with a
 * named SyncError (§5.8 corrupt-record rule): no silent repair, no
 * silent skip, no dropped field.
 */

import { SyncError, type SyncEntity } from "./sync-types";

/** A cloud row as PostgREST returns / accepts it (snake_case JSON). */
export type CloudRow = Record<string, unknown>;

function fail(
  direction: "local" | "cloud",
  entity: SyncEntity,
  recordId: string | undefined,
  problem: string,
): never {
  throw new SyncError(
    direction === "local" ? "invalid-local-record" : "invalid-cloud-record",
    `${entity} record${recordId !== undefined ? ` ${recordId}` : ""} cannot sync: ${problem}`,
    { entity, ...(recordId !== undefined ? { recordId } : {}) },
  );
}

/** Narrow an unknown cloud payload to a row object, or refuse it. */
export function asCloudRow(
  entity: SyncEntity,
  value: unknown,
): CloudRow {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    fail("cloud", entity, undefined, "cloud row is not an object");
  }
  return value as CloudRow;
}

export function reqString(
  direction: "local" | "cloud",
  entity: SyncEntity,
  recordId: string | undefined,
  field: string,
  value: unknown,
): string {
  if (typeof value !== "string" || value.length === 0) {
    fail(direction, entity, recordId, `${field} must be a non-empty string`);
  }
  return value as string;
}

export function optString(
  direction: "local" | "cloud",
  entity: SyncEntity,
  recordId: string | undefined,
  field: string,
  value: unknown,
): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    fail(direction, entity, recordId, `${field} must be a string or null`);
  }
  return value as string;
}

export function reqFiniteNumber(
  direction: "local" | "cloud",
  entity: SyncEntity,
  recordId: string | undefined,
  field: string,
  value: unknown,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    fail(direction, entity, recordId, `${field} must be a finite number`);
  }
  return value as number;
}

export function optFiniteNumber(
  direction: "local" | "cloud",
  entity: SyncEntity,
  recordId: string | undefined,
  field: string,
  value: unknown,
): number | undefined {
  if (value === undefined || value === null) return undefined;
  return reqFiniteNumber(direction, entity, recordId, field, value);
}

export function reqBoolean(
  direction: "local" | "cloud",
  entity: SyncEntity,
  recordId: string | undefined,
  field: string,
  value: unknown,
): boolean {
  if (typeof value !== "boolean") {
    fail(direction, entity, recordId, `${field} must be a boolean`);
  }
  return value as boolean;
}

/** Closed-enum check: a value outside the list is refused, never passed through. */
export function reqEnum<T extends string>(
  direction: "local" | "cloud",
  entity: SyncEntity,
  recordId: string | undefined,
  field: string,
  value: unknown,
  allowed: readonly T[],
): T {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    fail(
      direction,
      entity,
      recordId,
      `${field} "${String(value)}" is not one of ${allowed.join(" | ")}`,
    );
  }
  return value as T;
}

/** Epoch ms -> ISO 8601 (Postgres timestamptz wire form). */
export function epochToIso(
  entity: SyncEntity,
  recordId: string | undefined,
  field: string,
  value: unknown,
): string {
  const epoch = reqFiniteNumber("local", entity, recordId, field, value);
  if (epoch < 0) {
    fail("local", entity, recordId, `${field} must not be negative`);
  }
  return new Date(epoch).toISOString();
}

/** ISO 8601 (timestamptz) -> epoch ms. */
export function isoToEpoch(
  entity: SyncEntity,
  recordId: string | undefined,
  field: string,
  value: unknown,
): number {
  const iso = reqString("cloud", entity, recordId, field, value);
  const epoch = Date.parse(iso);
  if (!Number.isFinite(epoch)) {
    fail("cloud", entity, recordId, `${field} "${iso}" is not a valid timestamp`);
  }
  return epoch;
}

export function optIsoToEpoch(
  entity: SyncEntity,
  recordId: string | undefined,
  field: string,
  value: unknown,
): number | undefined {
  if (value === undefined || value === null) return undefined;
  return isoToEpoch(entity, recordId, field, value);
}

/**
 * Deep-copy a JSON-shaped field (source, crs, mapping, legs,
 * parameters, measured, ...). Refuses values JSON cannot carry
 * faithfully (functions, undefined leaves are dropped by JSON —
 * local records are JSON-safe by construction, so a failure here
 * means corruption, §5.8).
 */
export function cloneJson<T>(
  direction: "local" | "cloud",
  entity: SyncEntity,
  recordId: string | undefined,
  field: string,
  value: T,
): T {
  if (value === undefined) {
    fail(direction, entity, recordId, `${field} is missing`);
  }
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch {
    fail(direction, entity, recordId, `${field} is not JSON-serializable`);
  }
  if (text === undefined) {
    fail(direction, entity, recordId, `${field} is not JSON-serializable`);
  }
  return JSON.parse(text as string) as T;
}

export function optCloneJson<T>(
  direction: "local" | "cloud",
  entity: SyncEntity,
  recordId: string | undefined,
  field: string,
  value: T | undefined | null,
): T | undefined {
  if (value === undefined || value === null) return undefined;
  return cloneJson(direction, entity, recordId, field, value);
}
