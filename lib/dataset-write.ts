/**
 * Shared write-side helpers for the dataset-scoped data layers
 * (lib/points.ts, lib/observations.ts) — SURVEM-PS-02 P-04.
 *
 * Extracted so neither data-layer file exceeds the 500-line Baseline
 * rule: the freeze guard, the pagination slice, the in-transaction
 * dataset re-read (with the CRS check), and the version bump are the
 * same mechanics in both modules. The version bump especially must
 * not drift between files — it is the one place the D-03 +1 happens
 * for point/observation writes (AC-08), so it lives here once.
 */

import Dexie, { type Table } from "dexie";
import type { SurvemDb } from "./db";
import { getMembershipRole, type AccessCheck } from "./memberships";
import {
  PERMISSION_MATRIX,
  canPerform,
  datasetNotFoundError,
  permissionDeniedError,
  type PermissionOperation,
} from "./permissions";
import { requireProjectNotArchived } from "./projects";
import type { Dataset } from "./types";
import type { ValidationResult } from "./validation";
import { nextVersion } from "./versioning";

/**
 * Write guard shared by all point/observation writes (F-03 + F-08):
 * an archived project freezes all writes, and an archived dataset
 * freezes record writes inside it. Reads are unaffected (AC-06).
 * Runs after the scope check, so a non-member still gets the
 * not-found error. `recordNoun` names the records in the
 * archived-dataset message ("points" / "observations").
 */
export async function requireDatasetWritable(
  projectId: string,
  dataset: Dataset,
  dbInstance: SurvemDb,
  actor: string,
  recordNoun: "points" | "observations",
): Promise<{ ok: true } | { ok: false; errors: string[] }> {
  const frozen = await requireProjectNotArchived(projectId, dbInstance, actor);
  if (!frozen.ok) return frozen;
  if (dataset.status === "archived") {
    return {
      ok: false,
      errors: [
        `dataset is archived — unarchive it before changing its ${recordNoun} (F-08)`,
      ],
    };
  }
  return { ok: true };
}

export interface ListOptions {
  includeArchived?: boolean;
  limit?: number;
  offset?: number;
}

/**
 * Validate `limit`/`offset` the same way for every list function
 * (FR-02: 100/page by default). Returns the resolved numbers, or the
 * exact errors `paginate` used to return — one source of truth, so a
 * query that pages in the index (see below) cannot drift from the
 * in-memory slice on invalid input.
 */
export function validateListOptions(options: ListOptions): {
  ok: true;
  limit: number;
  offset: number;
} | { ok: false; errors: string[] } {
  const limit = options.limit ?? 100;
  const offset = options.offset ?? 0;
  if (!Number.isInteger(limit) || limit < 0) {
    return { ok: false, errors: ["limit must be a non-negative integer"] };
  }
  if (!Number.isInteger(offset) || offset < 0) {
    return { ok: false, errors: ["offset must be a non-negative integer"] };
  }
  return { ok: true, limit, offset };
}

/**
 * Pagination slice shared by the list functions (FR-02: 100/page by
 * default). Validates limit/offset, then slices. Callers filter by
 * status first.
 */
export function paginate<T>(
  items: readonly T[],
  options: ListOptions,
): { ok: true; value: T[] } | { ok: false; errors: string[] } {
  const validated = validateListOptions(options);
  if (!validated.ok) {
    return validated;
  }
  return {
    ok: true,
    value: items.slice(validated.offset, validated.offset + validated.limit),
  };
}

/**
 * A record that lives in a dataset and carries a creation stamp —
 * the shape the dataset-scoped list query needs. Both SurveyPoint
 * and Observation satisfy it.
 */
export interface DatasetScopedRecord {
  datasetId: string;
  status: "active" | "archived";
  createdAt: number;
}

/**
 * Dataset-scoped list query (PS-02 §6.3, P-08 F-01 fix, v4 compound
 * indexes): a bounded range on a compound index + `offset`/`limit`
 * on the index cursor — NO JS `.filter()`. This is O(page) in BOTH
 * cases: the cursor walks only this dataset's createdAt-ordered
 * range and stops at the page boundary. The P-08 shape
 * (`where("datasetId")` + `sortBy("createdAt")`) sorted the
 * dataset's rows in memory per page — O(dataset size) — so the
 * single-dataset 50k page measured ~512 ms under fake-indexeddb.
 * And unlike the pre-F-01 shape it never walks the GLOBAL
 * `createdAt` index, so the cost does not grow with total points
 * in the database (review probe RT-11: first vs last dataset page
 * ~1:1). The status lives in the key, not in a filter: the
 * active-only list runs on `[datasetId+status+createdAt]`, the
 * includeArchived list on `[datasetId+createdAt]` — so a page holds
 * exactly `limit` visible rows even when archived records
 * interleave, proved by the v4 regression test with interleaved
 * archived points. The filter was removed deliberately: a Dexie
 * filtered collection falls back to slow row-by-row cursor
 * iteration (probe 2026-12-04: the same 5k-row range took ~14 s
 * with `.filter()`, ~0.06 s without it, under fake-indexeddb).
 * `Dexie.startsWith` is not a substitute: on a compound index it
 * returns zero rows, and it only accepts a string prefix (probe
 * 2026-12-04). Dexie serves offset on a plain key range via native
 * `cursor.advance()`; fake-indexeddb implements advance() by
 * stepping record-by-record, so deep pages are slow under the test
 * harness but native-fast in a real browser.
 *
 * Same rows, same order, same pagination as the P-08 shape:
 * creation order within the dataset (`createdAt` is monotonic,
 * lib/time.ts), status filter first, then the offset/limit slice.
 */
export async function listDatasetRecords<T extends DatasetScopedRecord>(
  table: Table<T, string>,
  datasetId: string,
  options: ListOptions,
): Promise<{ ok: true; value: T[] } | { ok: false; errors: string[] }> {
  const validated = validateListOptions(options);
  if (!validated.ok) {
    return validated;
  }
  const range =
    options.includeArchived === true
      ? table
          .where("[datasetId+createdAt]")
          .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
      : table
          .where("[datasetId+status+createdAt]")
          .between(
            [datasetId, "active", Dexie.minKey],
            [datasetId, "active", Dexie.maxKey],
          );
  const rows = await range
    .offset(validated.offset)
    .limit(validated.limit)
    .toArray();
  return { ok: true, value: rows };
}

/**
 * Membership + role re-check INSIDE a write transaction (PS-04 P-07
 * M2): the actor may have been removed from the project, or demoted
 * to a role the matrix does not allow for the operation, after the
 * pre-transaction gate (`requireDatasetRole`) passed — and the write
 * must not land. Call it at the START of the transaction, before any
 * `add`/`put`, so returning the error value is safe (nothing has
 * been written yet; the transaction commits with no changes). The
 * error wording is identical to the pre-transaction gate, so a
 * non-member still gets exactly the dataset not-found error (AC-07)
 * and a wrong-role member the permission-denied error naming the
 * operation. Uses the RAW `getMembershipRole` + `canPerform` — NOT
 * the `withStorageErrors`-wrapped `requireProjectRole`: a storage
 * throw inside the transaction must propagate and abort it, not be
 * converted into a returned error value that would commit. The
 * caller must put `dbInstance.memberships` in the transaction
 * scope — a table read inside a Dexie transaction must be in scope.
 * Same technique as saveCogoPoint / commitImport (PS-03 P-08 M1).
 */
export async function requireMembershipInTransaction(
  dbInstance: SurvemDb,
  projectId: string,
  datasetId: string,
  actor: string,
  operation: PermissionOperation,
): Promise<AccessCheck> {
  const role = await getMembershipRole(projectId, actor, dbInstance);
  if (role === null) {
    return {
      ok: false,
      errors: [datasetNotFoundError(projectId, datasetId)],
    };
  }
  if (!canPerform(operation, role)) {
    return {
      ok: false,
      errors: [
        permissionDeniedError(operation, PERMISSION_MATRIX[operation]),
      ],
    };
  }
  return { ok: true, role };
}

/**
 * In-transaction dataset re-read with the CRS and freeze checks
 * (FR-09 / D-06, F-03 / F-08). Call at the START of a point-write
 * transaction: the returned dataset is the authoritative record,
 * and the CRS equality is checked against it — a CRS change
 * concurrent with the write cannot slip past the pre-transaction
 * check. `expectedCrs` is the CRS id the write requires; when it is
 * omitted, no CRS check runs — observation writes pass none,
 * because observations carry no CRS and their pre-transaction path
 * has no CRS gate either (a CRS-less dataset must keep accepting
 * observations).
 *
 * The archived checks live HERE, not only in the pre-transaction
 * `requireDatasetWritable` gate (PS-03 §5.1.6, P-08 M1): the dataset
 * or project may have been archived after that gate passed, and the
 * write must not land in an archived dataset. `recordNoun` names
 * the records in the archived-dataset message ("points" /
 * "observations") — the same wording the pre-transaction gate uses,
 * so the two checks are indistinguishable to the caller.
 */
export async function openDatasetForWrite(
  dbInstance: SurvemDb,
  projectId: string,
  datasetId: string,
  expectedCrs?: string,
  recordNoun: "points" | "observations" = "points",
): Promise<ValidationResult<Dataset>> {
  const dataset = await dbInstance.datasets.get(datasetId);
  if (dataset === undefined) {
    return {
      ok: false,
      errors: [datasetNotFoundError(projectId, datasetId)],
    };
  }
  // Freeze re-check, inside the transaction (PS-03 §5.1.6): the
  // project check first, then the dataset — the same order as the
  // pre-transaction gate in `requireDatasetWritable`.
  const project = await dbInstance.projects.get(projectId);
  if (project !== undefined && project.status === "archived") {
    return {
      ok: false,
      errors: [
        "project is archived — unarchive the project before changing its datasets (FR-03)",
      ],
    };
  }
  if (dataset.status === "archived") {
    return {
      ok: false,
      errors: [
        `dataset is archived — unarchive it before changing its ${recordNoun} (F-08)`,
      ],
    };
  }
  // CRS checks run only when the caller requires a CRS: point
  // writes always pass one; observation writes pass none.
  if (expectedCrs !== undefined) {
    if (dataset.crs === undefined) {
      return {
        ok: false,
        errors: [
          `dataset ${datasetId} has no declared CRS — declare it before adding points (FR-09)`,
        ],
      };
    }
    if (dataset.crs.id !== expectedCrs) {
      return {
        ok: false,
        errors: [
          `point crs ${expectedCrs} does not match the Dataset CRS ${dataset.crs.id} (FR-09)`,
        ],
      };
    }
  }
  return { ok: true, value: dataset };
}

/**
 * The dataset version bump (D-03 / D-12 / §5.2): exactly +1, in the
 * same transaction as the record write. The dataset is re-read here
 * (authoritative version inside the transaction), so concurrent
 * mutations serialize and each bumps by exactly 1. The changeNote
 * was validated at the boundary (F-04) and is not stored.
 */
export async function bumpDatasetVersion(
  dbInstance: SurvemDb,
  projectId: string,
  datasetId: string,
  changeNote: string,
  stamp: number,
): Promise<ValidationResult<Dataset>> {
  const dataset = await dbInstance.datasets.get(datasetId);
  if (dataset === undefined) {
    return {
      ok: false,
      errors: [datasetNotFoundError(projectId, datasetId)],
    };
  }
  const bumped: Dataset = {
    ...dataset,
    version: nextVersion(dataset.version, {
      dataChanged: true,
      changeNote,
    }),
    updatedAt: stamp,
  };
  await dbInstance.datasets.put(bumped);
  return { ok: true, value: bumped };
}

/**
 * Case-insensitive duplicate-code lookup (D-07) — the atomic
 * enforcement behind the sibling-code check. The old shape fetched
 * EVERY sibling point of the dataset (`where("datasetId").toArray()`)
 * just to compare codes, so a single create paid the full-dataset
 * scan (~450 ms at 50k points, PS-02 P-07 benchmark). This queries
 * the `code` index case-insensitively instead (`equalsIgnoreCase`
 * is a bounded range query on the index, not a scan) and keeps only
 * the rows of this dataset — usually 0 or 1. The returned codes go
 * to `validatePoint` as `siblingCodes`, so the comparison and the
 * error message stay the validator's own. Must be called inside the
 * write transaction (F-01): the transaction serializes concurrent
 * writers, so a clash cannot slip between the check and the add/put.
 */
export async function findCodeClashes(
  dbInstance: SurvemDb,
  datasetId: string,
  code: string,
  excludeId?: string,
): Promise<string[]> {
  const matches = await dbInstance.points
    .where("code")
    .equalsIgnoreCase(code)
    .filter(
      (point) => point.datasetId === datasetId && point.id !== excludeId,
    )
    .toArray();
  return matches.map((point) => point.code);
}
