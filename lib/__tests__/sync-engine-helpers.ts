/**
 * In-memory mock cloud for the PS-10 sync tests (P-05).
 *
 * Implements the injected SyncCloudClient surface against Maps,
 * faithfully where the engine depends on it: upsert on primary
 * key, ignore-duplicates for audit, update/delete affected-row
 * counts, membership unique (project_id, user_id), the
 * create_project / adopt_project RPC shapes (same id, caller
 * admin membership with a SERVER-generated membership id, the
 * adoption collision refusal), and failure injection for the
 * partial-failure / resume proofs (AC-02). It does not pretend
 * to be RLS — policy enforcement is the live P-08 proof; the
 * engine's own holds are what these tests judge.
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
    this.table(table).set(String(row.id), { ...row });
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
    for (const row of rows) {
      const id = String(row.id);
      if (table === "memberships") {
        const clash = this.rows(table).find(
          (existing) =>
            existing.project_id === row.project_id &&
            existing.user_id === row.user_id &&
            String(existing.id) !== id,
        );
        if (clash !== undefined) {
          return {
            ok: false,
            error: { message: "unique violation", code: "23505" },
          };
        }
      }
      if (options?.ignoreDuplicates === true && this.table(table).has(id)) {
        continue;
      }
      this.table(table).set(id, { ...row });
    }
    return { ok: true, value: null };
  }

  async updateRow(
    table: string,
    id: string,
    row: CloudRow,
  ): Promise<CloudResult<number>> {
    const failure = this.maybeFail<number>(table);
    if (failure !== null) return failure;
    const existing = this.table(table).get(id);
    if (existing === undefined) return { ok: true, value: 0 };
    this.log.push(`update ${table} ${id} status=${String(row.status ?? "-")}`);
    this.table(table).set(id, { ...existing, ...row });
    return { ok: true, value: 1 };
  }

  async deleteRow(
    table: string,
    id: string,
  ): Promise<CloudResult<number>> {
    const failure = this.maybeFail<number>(table);
    if (failure !== null) return failure;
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
        created_at: new Date(1_700_000_000_000).toISOString(),
        updated_at: new Date(1_700_000_000_000).toISOString(),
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
