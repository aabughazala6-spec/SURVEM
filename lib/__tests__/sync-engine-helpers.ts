/**
 * In-memory mock cloud for the PS-10 sync tests (P-05).
 *
 * Implements the injected SyncCloudClient surface against Maps,
 * faithfully where the engine depends on it — including the
 * live behaviours the PS-10 review found the old mock hiding
 * (B4): PostgREST timestamptz spelling (`+00:00`, no `.000Z`),
 * NO update policy on qa_runs/exports/audit_log (an identical
 * re-push sent as an update/upsert is REFUSED, so AC-02 resume
 * only passes if the engine confirms identical rows without a
 * rewrite), archived-row trigger refusals, archived
 * project/dataset freeze on child writes, creator insert
 * policies on upsert (including the update path), conditional
 * `expected` updates, membership unique (project_id, user_id),
 * the create_project / adopt_project RPC shapes (same id,
 * caller admin membership with a SERVER-generated membership
 * id, collision + name/status-mismatch refusals), and failure
 * injection for the partial-failure / resume proofs (AC-02).
 * Full RLS remains the live P-08 proof.
 */
import type {
  CloudResult,
  CloudSelectFilter,
  SyncCloudClient,
} from "../sync-client";
import type { CloudRow } from "../sync-convert";
import { createDataset } from "../datasets";
import type { SurvemDb } from "../db";
import { createPoint } from "../points";
import { createProject } from "../projects";
import { TEST_CRS, TEST_CRS_ID, makeObservation } from "./db-helpers";

export class MockCloud implements SyncCloudClient {
  tables = new Map<string, Map<string, CloudRow>>();
  /** Actor the RPCs act as (auth.uid() stand-in). */
  actorId = "user-admin";
  /** Fail the Nth mutating call (1-based), once. */
  failOnMutation: number | null = null;
  /** Fail every mutation touching this table. */
  failTable: string | null = null;
  /** Race injection (M6): runs inside updateRow before the
   *  conditional check, simulating another device moving the
   *  cloud row between snapshot and write. */
  beforeUpdate: ((table: string, id: string) => void) | null = null;
  mutations = 0;
  /** Ordered log of mutating calls, for sequencing assertions. */
  log: string[] = [];

  table(name: string): Map<string, CloudRow> {
    let rows = this.tables.get(name);
    if (rows === undefined) {
      rows = new Map();
      this.tables.set(name, rows);
    }
    return rows;
  }

  rows(name: string): CloudRow[] {
    return [...this.table(name).values()];
  }

  seed(table: string, row: CloudRow): void {
    this.table(table).set(String(row.id), this.postgrestRow(row));
  }

  /** PostgREST timestamptz spelling: +00:00, trimmed fraction. */
  private postgrestRow(row: CloudRow): CloudRow {
    const out: CloudRow = {};
    for (const [key, value] of Object.entries(row)) {
      out[key] =
        typeof value === "string" &&
        (key.endsWith("_at") || key === "at") &&
        value.endsWith("Z")
          ? value.replace(/\.000Z$/, "+00:00").replace(/Z$/, "+00:00")
          : value;
    }
    return out;
  }

  private actorRole(projectId: unknown): string | null {
    const member = this.rows("memberships").find(
      (row) =>
        String(row.project_id) === String(projectId) &&
        String(row.user_id) === this.actorId,
    );
    return member === undefined ? null : String(member.role);
  }

  private frozen(table: string, row: CloudRow): boolean {
    const freezeExempt = ["exports", "audit_log", "projects", "memberships"];
    if (freezeExempt.includes(table)) return false;
    if (table === "datasets") {
      const project = this.table("projects").get(String(row.project_id));
      return project?.status === "archived";
    }
    const dataset = this.table("datasets").get(String(row.dataset_id));
    if (dataset === undefined) return false;
    if (dataset.status === "archived") return true;
    const project = this.table("projects").get(String(dataset.project_id));
    return project?.status === "archived";
  }

  private refusal<T>(message: string, code = "42501"): CloudResult<T> {
    return { ok: false, error: { message, code } };
  }

  private maybeFail<T>(table: string): CloudResult<T> | null {
    this.mutations += 1;
    if (this.failTable === table) {
      return {
        ok: false,
        error: { message: "injected failure", code: "42501" },
      };
    }
    if (this.failOnMutation === this.mutations) {
      return {
        ok: false,
        error: { message: "fetch failed: network down" },
      };
    }
    return null;
  }

  async selectRows(
    table: string,
    filters: readonly CloudSelectFilter[],
    range: { from: number; to: number },
  ): Promise<CloudResult<CloudRow[]>> {
    const matched = this.rows(table)
      .filter((row) =>
        filters.every((filter) =>
          filter.values !== undefined
            ? filter.values.includes(String(row[filter.column]))
            : String(row[filter.column]) === filter.value,
        ),
      )
      .sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1));
    return {
      ok: true,
      value: matched
        .slice(range.from, range.to + 1)
        .map((row) => ({ ...row })),
    };
  }

  async upsertRows(
    table: string,
    rows: readonly CloudRow[],
    options?: { ignoreDuplicates?: boolean },
  ): Promise<CloudResult<null>> {
    const failure = this.maybeFail<null>(table);
    if (failure !== null) return failure;
    this.log.push(`upsert ${table} x${rows.length}`);
    // Live P-08 (2026-12-14): ON CONFLICT arbitration needs the
    // SELECT policy; audit read is admin-only, so a non-admin
    // audit upsert is refused 42501 even ignore-duplicates.
    if (
      table === "audit_log" &&
      rows.some((row) => this.actorRole(row.project_id) !== "admin")
    ) {
      return this.refusal(
        "new row violates row-level security policy for table \"audit_log\"",
      );
    }
    const noUpdatePolicy = ["qa_runs", "exports", "audit_log"];
    const creatorGated = [
      "points", "observations", "imports", "traverses",
      "qa_runs", "exports",
    ];
    for (const rawRow of rows) {
      const row = this.postgrestRow(rawRow);
      const id = String(row.id);
      const existing = this.table(table).get(id);
      if (table === "memberships") {
        const clash = this.rows(table).find(
          (candidate) =>
            candidate.project_id === row.project_id &&
            candidate.user_id === row.user_id &&
            String(candidate.id) !== id,
        );
        if (clash !== undefined) {
          return this.refusal("unique violation", "23505");
        }
        if (this.actorRole(row.project_id) !== "admin") {
          return this.refusal("membership write requires admin");
        }
      }
      if (existing !== undefined && options?.ignoreDuplicates === true) {
        continue;
      }
      if (existing !== undefined && noUpdatePolicy.includes(table)) {
        return this.refusal(
          `${table} has no UPDATE policy — identical re-push must not be sent as a rewrite`,
        );
      }
      // INSERT policy WITH CHECK applies to the proposed row
      // even on the ON CONFLICT DO UPDATE path (live Postgres).
      if (
        creatorGated.includes(table) &&
        row.created_by !== undefined &&
        String(row.created_by) !== this.actorId
      ) {
        return this.refusal("created_by must equal auth.uid()");
      }
      if (table === "audit_log" && String(row.actor) !== this.actorId) {
        return this.refusal("actor must equal auth.uid()");
      }
      if (this.frozen(table, row)) {
        return this.refusal("archived freeze (FR-11)");
      }
      if (existing !== undefined) {
        const triggerRefusal = this.updateTriggerRefusal(table, existing, row);
        if (triggerRefusal !== null) return this.refusal(triggerRefusal, "P0001");
      }
      this.table(table).set(id, { ...existing, ...row });
    }
    return { ok: true, value: null };
  }

  /** Plain INSERT (audit path): duplicate id -> 23505; audit
   * insert policy = admin/engineer member, actor = caller. */
  async insertRows(
    table: string,
    rows: readonly CloudRow[],
  ): Promise<CloudResult<null>> {
    const failure = this.maybeFail<null>(table);
    if (failure !== null) return failure;
    this.log.push(`insert ${table} x${rows.length}`);
    for (const rawRow of rows) {
      const row = this.postgrestRow(rawRow);
      const id = String(row.id);
      if (this.table(table).has(id)) {
        return this.refusal("duplicate key value violates unique constraint", "23505");
      }
      if (table === "audit_log") {
        if (String(row.actor) !== this.actorId) {
          return this.refusal("actor must equal auth.uid()");
        }
        const role = this.actorRole(row.project_id);
        if (role !== "admin" && role !== "engineer") {
          return this.refusal(
            "new row violates row-level security policy for table \"audit_log\"",
          );
        }
      }
      this.table(table).set(id, { ...row });
    }
    return { ok: true, value: null };
  }

  /** Archived/immutable trigger rules (0001/0004), mock form. */
  private updateTriggerRefusal(
    table: string,
    existing: CloudRow,
    row: CloudRow,
  ): string | null {
    const changed = (keys: string[]) =>
      keys.some(
        (key) =>
          JSON.stringify(existing[key] ?? null) !==
          JSON.stringify(row[key] ?? null),
      );
    if (table === "projects" && existing.status === "archived" && row.status !== "active") {
      return "project is archived — unarchive it before editing";
    }
    if (
      table === "datasets" &&
      existing.status === "archived" &&
      row.status !== "active" &&
      row.status !== "draft"
    ) {
      return "dataset is archived — unarchive it before editing";
    }
    if (table === "points" && existing.status === "archived") {
      if (row.status !== "active") return "point is archived";
      if (changed(["code", "easting", "northing", "elevation", "height_kind", "description", "accuracy"])) {
        return "point is archived — unarchive only";
      }
    }
    if (table === "observations") {
      const keys = Object.keys({ ...existing, ...row }).filter(
        (key) => key !== "status" && key !== "updated_at",
      );
      if (changed(keys)) return "observations are immutable (D-05)";
    }
    if (table === "imports") {
      const keys = Object.keys({ ...existing, ...row }).filter(
        (key) => key !== "status" && key !== "updated_at",
      );
      if (changed(keys)) return "import session: only status may change";
      if (existing.status !== "preview" && row.status !== existing.status) {
        return "import session is final";
      }
    }
    if (table === "traverses") {
      const keys = Object.keys({ ...existing, ...row }).filter(
        (key) => key !== "status" && key !== "updated_at",
      );
      if (changed(keys)) return "traverse computed content is immutable";
      if (existing.status === "applied" && row.status !== "applied") {
        return "traverse run is already applied";
      }
    }
    if (table === "qa_issues") {
      const movable = ["status", "resolution_note", "resolved_by", "resolved_at"];
      const keys = Object.keys({ ...existing, ...row }).filter(
        (key) => !movable.includes(key),
      );
      if (changed(keys)) return "qa issue content is immutable (D-59)";
      if (
        row.resolved_by !== null &&
        row.resolved_by !== undefined &&
        String(row.resolved_by) !== String(existing.resolved_by ?? "") &&
        String(row.resolved_by) !== this.actorId
      ) {
        return "resolved_by must equal auth.uid() on resolve";
      }
    }
    return null;
  }

  async updateRow(
    table: string,
    id: string,
    rawRow: CloudRow,
    options?: { expected?: Record<string, unknown> },
  ): Promise<CloudResult<number>> {
    const failure = this.maybeFail<number>(table);
    if (failure !== null) return failure;
    this.beforeUpdate?.(table, id);
    const existing = this.table(table).get(id);
    if (existing === undefined) return { ok: true, value: 0 };
    const row = this.postgrestRow(rawRow);
    // No UPDATE policy: RLS makes the row invisible to UPDATE.
    if (["qa_runs", "exports", "audit_log"].includes(table)) {
      return { ok: true, value: 0 };
    }
    for (const [column, value] of Object.entries(options?.expected ?? {})) {
      const current = existing[column] ?? null;
      const wanted =
        typeof value === "string" && value.endsWith("Z")
          ? value.replace(/\.000Z$/, "+00:00").replace(/Z$/, "+00:00")
          : value;
      if (JSON.stringify(current) !== JSON.stringify(wanted ?? null)) {
        return { ok: true, value: 0 };
      }
    }
    if (table === "projects" && this.actorRole(id) !== "admin") {
      return { ok: true, value: 0 };
    }
    if (
      table === "memberships" &&
      this.actorRole(existing.project_id) !== "admin"
    ) {
      return { ok: true, value: 0 };
    }
    const merged = { ...existing, ...row };
    if (this.frozen(table, merged)) return { ok: true, value: 0 };
    const triggerRefusal = this.updateTriggerRefusal(table, existing, merged);
    if (triggerRefusal !== null) {
      return this.refusal(triggerRefusal, "P0001");
    }
    this.log.push(`update ${table} ${id} status=${String(row.status ?? "-")}`);
    this.table(table).set(id, merged);
    return { ok: true, value: 1 };
  }

  async deleteRow(
    table: string,
    id: string,
  ): Promise<CloudResult<number>> {
    const failure = this.maybeFail<number>(table);
    if (failure !== null) return failure;
    this.beforeUpdate?.(table, id);
    const existing = this.table(table).get(id);
    if (
      table === "memberships" &&
      existing !== undefined &&
      this.actorRole(existing.project_id) !== "admin"
    ) {
      return { ok: true, value: 0 };
    }
    if (table !== "memberships") return { ok: true, value: 0 };
    this.log.push(`delete ${table} ${id}`);
    return { ok: true, value: this.table(table).delete(id) ? 1 : 0 };
  }

  async rpc(
    fn: string,
    args: Record<string, unknown>,
  ): Promise<CloudResult<CloudRow | null>> {
    const failure = this.maybeFail<CloudRow | null>("projects");
    if (failure !== null) return failure;
    this.log.push(`rpc ${fn}`);
    if (fn === "create_project" || fn === "adopt_project") {
      const id = String(args.p_id);
      const existing = this.table("projects").get(id);
      if (existing !== undefined) {
        const ownAdmin = this.rows("memberships").some(
          (member) =>
            member.project_id === id &&
            member.user_id === this.actorId &&
            member.role === "admin",
        );
        if (fn === "adopt_project" && ownAdmin) {
          if (
            String(existing.name) !== String(args.p_name) ||
            String(existing.status) !== String(args.p_status ?? "active")
          ) {
            return {
              ok: false,
              error: {
                message:
                  "project already adopted with different name/status — mismatch declared, resolve explicitly",
                code: "P0001",
              },
            };
          }
          return { ok: true, value: { ...existing } };
        }
        return {
          ok: false,
          error: {
            message: "project already exists under another owner",
            code: "P0001",
          },
        };
      }
      const project: CloudRow = {
        id,
        name: args.p_name,
        description: args.p_description ?? null,
        status: fn === "adopt_project" ? (args.p_status ?? "active") : "active",
        created_by: this.actorId,
        created_at: "2023-11-14T22:13:20+00:00",
        updated_at: "2023-11-14T22:13:20+00:00",
      };
      this.table("projects").set(id, project);
      const membershipId = crypto.randomUUID();
      this.table("memberships").set(membershipId, {
        id: membershipId,
        project_id: id,
        user_id: this.actorId,
        role: "admin",
        created_at: project.created_at,
        updated_at: project.updated_at,
      });
      return { ok: true, value: { ...project } };
    }
    return {
      ok: false,
      error: { message: `unknown rpc ${fn}`, code: "PGRST202" },
    };
  }
}

export const ADMIN = "11111111-1111-4111-8111-111111111111";
export const ENGINEER = "22222222-2222-4222-8222-222222222222";
export const FIELD = "33333333-3333-4333-8333-333333333333";
export const OUTSIDER = "44444444-4444-4444-8444-444444444444";

/** Project + dataset + adjusted point + observation, with intents. */
export async function seedProject(
  dbInstance: SurvemDb,
  actor = ADMIN,
  name = "Sync Project",
) {
  const project = await createProject(
    { name, description: "sync test", createdBy: actor },
    dbInstance,
    actor,
  );
  if (!project.ok) throw new Error(project.errors.join("; "));
  const dataset = await createDataset(
    {
      projectId: project.value.id,
      name: "Field A",
      type: "field",
      ownerId: actor,
      source: { kind: "total-station" },
      crs: TEST_CRS,
    },
    dbInstance,
    actor,
  );
  if (!dataset.ok) throw new Error(dataset.errors.join("; "));
  const point = await createPoint(
    project.value.id,
    dataset.value.id,
    {
      code: "P-001",
      easting: 500_000,
      northing: 1_000_000,
      elevation: 100,
      heightKind: "orthometric",
      crs: TEST_CRS_ID,
      origin: "adjusted",
    },
    dbInstance,
    actor,
  );
  if (!point.ok) throw new Error(point.errors.join("; "));
  await makeObservation(
    dbInstance,
    project.value.id,
    dataset.value.id,
    "P-001",
    {},
    actor,
  );
  return { project: project.value, dataset: dataset.value, point: point.value };
}
