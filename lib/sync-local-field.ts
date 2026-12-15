/**
 * Project-scoped sync records — SURVEM-PS-18 (D-233/D-241).
 *
 * Tasks, task events and field notes live at project scope
 * (a task links several datasets; a note may link a task
 * and/or dataset and/or point), append-only and immutable.
 * Split from lib/sync-local.ts by the 500-line rule.
 */
import type { SurvemDb } from "./db";
import type { LocalSyncRecord } from "./sync-types";

/** PS-18 project-scoped append-only entities (D-233/D-241). */
export const PROJECT_SCOPED_ENTITIES = [
  "tasks",
  "taskEvents",
  "fieldNotes",
] as const;
export type ProjectScopedEntity =
  (typeof PROJECT_SCOPED_ENTITIES)[number];

export function emptyProjectScoped(): Record<
  ProjectScopedEntity,
  LocalSyncRecord[]
> {
  return { tasks: [], taskEvents: [], fieldNotes: [] };
}

/**
 * Apply pulled project-scoped append-only records (PS-18):
 * union by id — a record present locally is never overwritten
 * (immutable; a same-id different-content row is declared by
 * the caller, never merged). Returns inserted count.
 */
export async function applyPulledProjectScoped(
  dbInstance: SurvemDb,
  records: Partial<Record<ProjectScopedEntity, LocalSyncRecord[]>>,
): Promise<number> {
  let inserted = 0;
  const tables = {
    tasks: dbInstance.tasks,
    taskEvents: dbInstance.taskEvents,
    fieldNotes: dbInstance.fieldNotes,
  } as const;
  for (const entity of PROJECT_SCOPED_ENTITIES) {
    const rows = records[entity] ?? [];
    if (rows.length === 0) continue;
    const table = tables[entity];
    const existing = await table.bulkGet(rows.map((row) => row.id));
    const fresh = rows.filter(
      (_row, index) => existing[index] === undefined,
    );
    if (fresh.length > 0) {
      await (table as { bulkAdd: (rows: never[]) => Promise<unknown> }).bulkAdd(fresh as never[]);
      inserted += fresh.length;
    }
  }
  return inserted;
}


/**
 * Canonical equality of two cloud rows (B4). PostgREST returns
 * timestamptz as `2026-12-14T10:00:00+00:00` while the local
 * converter emits `...T10:00:00.000Z` for the same instant, so
 * timestamp-shaped strings compare by parsed instant, never by
 * spelling. `updated_at` is ignored (the cloud trigger rewrites
 * it on every update). A missing key and an explicit NULL are
 * the same absence. Used to confirm an identical re-push
 * WITHOUT a rewrite — tables with no UPDATE policy (qa_runs,
 * exports, audit_log) and archived rows refuse even a no-op
 * update live, so the rewrite must never be attempted (AC-02).
 */
export function cloudRowsEqual(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): boolean {
  return canonicalRow(a) === canonicalRow(b);
}

const TIMESTAMP_SHAPE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/;

function canonicalValue(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "string" && TIMESTAMP_SHAPE.test(value)) {
    const epoch = Date.parse(value);
    if (Number.isFinite(epoch)) return `ts:${epoch}`;
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalValue).join(",")}]`;
  }
  if (typeof value === "object") return canonicalRow(value as Record<string, unknown>);
  return JSON.stringify(value) ?? "null";
}

function canonicalRow(row: Record<string, unknown>): string {
  const keys = Object.keys(row)
    .filter((key) => key !== "updated_at" && row[key] !== undefined && row[key] !== null)
    .sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${canonicalValue(row[key])}`)
    .join(",")}}`;
}

