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

import type { SurvemDb } from "./db";
import { datasetNotFoundError } from "./permissions";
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
 * Pagination slice shared by the list functions (FR-02: 100/page by
 * default). Validates limit/offset, then slices. Callers filter by
 * status first.
 */
export function paginate<T>(
  items: readonly T[],
  options: ListOptions,
): { ok: true; value: T[] } | { ok: false; errors: string[] } {
  const limit = options.limit ?? 100;
  const offset = options.offset ?? 0;
  if (!Number.isInteger(limit) || limit < 0) {
    return { ok: false, errors: ["limit must be a non-negative integer"] };
  }
  if (!Number.isInteger(offset) || offset < 0) {
    return { ok: false, errors: ["offset must be a non-negative integer"] };
  }
  return { ok: true, value: items.slice(offset, offset + limit) };
}

/**
 * In-transaction dataset re-read with the CRS checks (FR-09 / D-06).
 * Call at the START of a point-write transaction: the returned
 * dataset is the authoritative record, and the CRS equality is
 * checked against it — a CRS change concurrent with the write cannot
 * slip past the pre-transaction check. `expectedCrs` is the CRS id
 * the write requires.
 */
export async function openDatasetForWrite(
  dbInstance: SurvemDb,
  projectId: string,
  datasetId: string,
  expectedCrs: string,
): Promise<ValidationResult<Dataset>> {
  const dataset = await dbInstance.datasets.get(datasetId);
  if (dataset === undefined) {
    return {
      ok: false,
      errors: [datasetNotFoundError(projectId, datasetId)],
    };
  }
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
