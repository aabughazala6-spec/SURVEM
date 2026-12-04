/**
 * Data-layer scope gate — SURVEM-PS-01 FR-09 / AC-05, PS-02 P-03.
 *
 * Moved verbatim from `lib/datasets.ts` in PS-02 P-03 (the datasets.ts
 * split: that file was at 497/500 lines and no line could be added to
 * it). Behavior is identical — this is a pure move, not a rewrite.
 * `lib/points.ts` and `lib/observations.ts` (P-04) call this gate
 * before any point/observation work, and the existing tests import it
 * from here.
 *
 * A record is accepted only when it carries a `datasetId` AND that
 * dataset exists AND the acting user is a member of the dataset's
 * project. A record without a `datasetId`, one pointing at a missing
 * dataset, or one pointing at a dataset in a project the acting user
 * cannot see is rejected here — never silently attached to a default
 * or current dataset, and never with an error that reveals the
 * dataset's existence to a non-member (AC-07).
 */

import { db, type SurvemDb } from "./db";
import { withStorageErrors } from "./storage-errors";
import { requireProjectAccess } from "./memberships";
import { resolveActingUserId } from "./permissions";
import {
  validateDatasetScopedRecord,
  type ValidationResult,
} from "./validation";

async function resolveDatasetScopeImpl(
  input: unknown,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<{ datasetId: string }>> {
  const scoped = validateDatasetScopedRecord(input);
  if (!scoped.ok) {
    return scoped;
  }
  const dataset = await dbInstance.datasets.get(scoped.value.datasetId);
  if (dataset === undefined) {
    return {
      ok: false,
      errors: [
        `dataset ${scoped.value.datasetId} not found — cannot attach a record to a missing Dataset (AC-05)`,
      ],
    };
  }
  const actor = resolveActingUserId(actingUserId);
  const access = await requireProjectAccess(
    dataset.projectId,
    actor,
    dbInstance,
  );
  if (!access.ok) {
    // Identical string to the missing-dataset case above: a
    // non-member learns nothing about the dataset's existence.
    return {
      ok: false,
      errors: [
        `dataset ${scoped.value.datasetId} not found — cannot attach a record to a missing Dataset (AC-05)`,
      ],
    };
  }
  return { ok: true, value: { datasetId: scoped.value.datasetId } };
}

export const resolveDatasetScope = withStorageErrors("resolveDatasetScope", resolveDatasetScopeImpl);
