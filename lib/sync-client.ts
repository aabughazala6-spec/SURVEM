/**
 * Injected cloud client for the sync engine — SURVEM-PS-10 P-05
 * (§5.2, §6.3, decisions D-109/D-122).
 *
 * The engine never talks to Supabase directly: it takes a
 * `SyncCloudClient` as a dependency, so every push/pull path is
 * testable against an in-memory mock with failure injection
 * (lib/__tests__/sync-engine-helpers.ts) and the live adapter is
 * the only place supabase-js is touched. The adapter uses the
 * anon key + the signed-in user's JWT only (lib/supabase.ts);
 * service_role is forbidden everywhere (FR-12).
 *
 * Every call returns a Result instead of throwing: a cloud
 * refusal (RLS, trigger, CHECK, network) is a declared sync
 * state, never an exception escaping into the UI and never a
 * silent skip (§5.8). `describeCloudError` turns the raw error
 * into a named, safe message — entity + record + classification
 * + Postgres code — without leaking raw Postgres text to the
 * user (§6.3).
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { CloudRow } from "./sync-convert";
import type { SyncEntity } from "./sync-types";

export interface CloudErrorInfo {
  message: string;
  /** Postgres / PostgREST error code when the cloud sent one. */
  code?: string;
}

export type CloudResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: CloudErrorInfo };

/** One equality / IN filter on a cloud column. */
export interface CloudSelectFilter {
  column: string;
  value?: string;
  values?: readonly string[];
}

/**
 * The cloud surface the engine needs — deliberately narrow:
 * paged reads, idempotent upserts on the primary key, single-row
 * updates/deletes that report how many rows they touched (an RLS
 * refusal on UPDATE/DELETE is 0 rows, not an error, and the
 * engine must see that to name it), and RPC for project
 * creation/adoption (§5.2: RPC exclusively, never a direct
 * project insert — the F-R1/F-R3 bootstrap lesson).
 */
export interface SyncCloudClient {
  selectRows(
    table: string,
    filters: readonly CloudSelectFilter[],
    range: { from: number; to: number },
  ): Promise<CloudResult<CloudRow[]>>;
  upsertRows(
    table: string,
    rows: readonly CloudRow[],
    options?: { ignoreDuplicates?: boolean },
  ): Promise<CloudResult<null>>;
  /**
   * Plain INSERT (no ON CONFLICT). Required for audit_log: live
   * P-08 proof (2026-12-14) showed an upsert — even
   * ignore-duplicates — is refused 42501 for a non-admin, because
   * ON CONFLICT arbitration needs the SELECT policy and audit
   * read is admin-only (D-115). A plain insert by an
   * admin/engineer member succeeds; an already-present id
   * answers 23505, which the caller treats as confirmed.
   */
  insertRows(
    table: string,
    rows: readonly CloudRow[],
  ): Promise<CloudResult<null>>;
  /**
   * Returns the number of rows actually updated (0 = RLS
   * refusal OR a failed `expected` condition — M6 conditional
   * write: the row must still carry the snapshot values the
   * plan was judged against, e.g. dataset `version`).
   */
  updateRow(
    table: string,
    id: string,
    row: CloudRow,
    options?: { expected?: Record<string, unknown> },
  ): Promise<CloudResult<number>>;
  /** Returns the number of rows actually deleted (0 = RLS refusal). */
  deleteRow(table: string, id: string): Promise<CloudResult<number>>;
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): Promise<CloudResult<CloudRow | null>>;
}

function failure<T>(message: string, code?: string): CloudResult<T> {
  return {
    ok: false,
    error: { message, ...(code !== undefined ? { code } : {}) },
  };
}

interface PostgrestErrorLike {
  message: string;
  code?: string;
}

function fromPostgrest<T>(
  data: T,
  error: PostgrestErrorLike | null,
): CloudResult<T> {
  if (error !== null) return failure(error.message, error.code);
  return { ok: true, value: data };
}

/** Wrap a thrown network/runtime failure as a named cloud error. */
async function guard<T>(
  run: () => Promise<CloudResult<T>>,
): Promise<CloudResult<T>> {
  try {
    return await run();
  } catch (caught) {
    return failure(
      caught instanceof Error ? caught.message : String(caught),
    );
  }
}

/**
 * The live adapter over supabase-js. Reads order by id so paging
 * is stable; upserts conflict on the primary key (D-111: local
 * id = cloud id), which is what makes a resumed push idempotent
 * (FR-03). `ignoreDuplicates` is for the append-only audit log:
 * re-pushing an already-present audit row is a no-op, never an
 * update (there is no audit UPDATE policy, by design).
 */
export function createSupabaseSyncClient(
  client: SupabaseClient,
): SyncCloudClient {
  return {
    selectRows: (table, filters, range) =>
      guard(async () => {
        let query = client.from(table).select("*");
        for (const filter of filters) {
          query =
            filter.values !== undefined
              ? query.in(filter.column, [...filter.values])
              : query.eq(filter.column, filter.value ?? "");
        }
        const { data, error } = await query
          .order("id", { ascending: true })
          .range(range.from, range.to);
        return fromPostgrest((data ?? []) as CloudRow[], error);
      }),
    upsertRows: (table, rows, options) =>
      guard(async () => {
        if (rows.length === 0) return { ok: true, value: null };
        const { error } = await client.from(table).upsert([...rows], {
          onConflict: "id",
          ignoreDuplicates: options?.ignoreDuplicates === true,
        });
        return fromPostgrest(null, error);
      }),
    insertRows: (table, rows) =>
      guard(async () => {
        if (rows.length === 0) return { ok: true, value: null };
        const { error } = await client.from(table).insert([...rows]);
        return fromPostgrest(null, error);
      }),
    updateRow: (table, id, row, options) =>
      guard(async () => {
        let query = client.from(table).update(row).eq("id", id);
        for (const [column, value] of Object.entries(
          options?.expected ?? {},
        )) {
          query =
            value === null
              ? query.is(column, null)
              : query.eq(column, value as string);
        }
        const { data, error } = await query.select("id");
        return fromPostgrest((data ?? []).length, error);
      }),
    deleteRow: (table, id) =>
      guard(async () => {
        const { data, error } = await client
          .from(table)
          .delete()
          .eq("id", id)
          .select("id");
        return fromPostgrest((data ?? []).length, error);
      }),
    rpc: (fn, args) =>
      guard(async () => {
        const { data, error } = await client.rpc(fn, args);
        const row =
          data !== null && typeof data === "object" && !Array.isArray(data)
            ? (data as CloudRow)
            : null;
        return fromPostgrest(row, error);
      }),
  };
}

/**
 * Test/e2e seam: when set, the store slice uses this client
 * instead of building one from the environment. Production code
 * never sets it. It exists so component/store tests can drive
 * the real panel against a mock cloud without a network.
 */
let clientOverride: SyncCloudClient | null = null;

export function setSyncCloudClientOverride(
  client: SyncCloudClient | null,
): void {
  clientOverride = client;
}

export function getSyncCloudClientOverride(): SyncCloudClient | null {
  return clientOverride;
}

/**
 * Named, safe rendering of a cloud refusal (§6.3): what was
 * being written, how the cloud refused it, and the code — never
 * the raw Postgres message, which can carry row values.
 */
export function describeCloudError(
  action: string,
  entity: SyncEntity | string,
  recordId: string | undefined,
  error: CloudErrorInfo,
): string {
  const where =
    recordId !== undefined ? `${entity} record ${recordId}` : entity;
  const code = error.code;
  let reason: string;
  if (code === "42501") {
    reason =
      "refused by cloud row-level security (membership, role, or archived freeze — FR-10/FR-11)";
  } else if (code === "23503") {
    reason = "refused by a cloud foreign key (a parent record is missing cloud-side)";
  } else if (code === "23505") {
    reason = "refused by a cloud uniqueness rule (same id or code already exists cloud-side)";
  } else if (code === "23514") {
    reason = "refused by a cloud CHECK constraint (a value the cloud schema does not accept yet — migration 0004 may not be applied)";
  } else if (code === "42P01" || code === "PGRST205") {
    reason = "cloud table does not exist yet (migration 0004 has not been applied — D-113 owner step)";
  } else if (code === "P0001") {
    reason =
      "refused by a named cloud rule (same-id collision, adoption mismatch, or a lifecycle guard — resolve it explicitly)";
  } else if (code === "PGRST301" || code === "401") {
    reason = "cloud session is not authenticated (sign in again)";
  } else if (
    /fetch|network|failed to fetch|load failed/i.test(error.message)
  ) {
    reason = "cloud unreachable (network) — pending changes are kept locally";
  } else {
    reason = "refused by the cloud";
  }
  const codePart = code !== undefined ? ` [${code}]` : "";
  return `sync ${action} ${where}: ${reason}${codePart}`;
}
