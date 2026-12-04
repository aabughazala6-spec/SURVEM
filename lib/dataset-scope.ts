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
 *
 * PS-02 P-06 adds `requireDatasetRole` here: the dataset-scoped
 * operations (points, observations) resolve scope AND role in one
 * call, so the two data-layer modules stay under the 500-line rule
 * (lib/points.ts was at 497/500). The order inside is load-bearing:
 * scope runs first, so a non-member gets exactly the dataset
 * not-found error — `requireProjectRole` alone would answer a
 * non-member with the project error, which would leak the project's
 * existence at dataset scope. The role check runs before any write
 * transaction, so the F-01 atomicity (sibling check + write +
 * version bump in one transaction) is untouched.
 */

import { db, type SurvemDb } from "./db";
import { getDatasetById } from "./datasets";
import { requireProjectAccess, requireProjectRole } from "./memberships";
import {
  resolveActingUserId,
  type PermissionOperation,
} from "./permissions";
import { withStorageErrors } from "./storage-errors";
import type { Dataset } from "./types";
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

/**
 * Scope + role gate for dataset-scoped operations (PS-02 §6.5,
 * P-06): the point/observation functions call this INSTEAD of
 * `getDatasetById`, at the same call sites, so each operation is
 * checked against its matrix row before any work — including before
 * the write transaction, so F-01 atomicity is untouched.
 *
 * Returns the dataset on success. A non-member (or a missing /
 * wrong-project dataset) gets exactly the dataset not-found error
 * (AC-07); a member with the wrong role gets the explicit
 * permission-denied error naming the operation and the roles that
 * may do it. Both callees are already `withStorageErrors`-wrapped,
 * and this helper does no storage access of its own, so it needs
 * no wrapper of its own.
 */
export async function requireDatasetRole(
  projectId: string,
  datasetId: string,
  actor: string,
  operation: PermissionOperation,
  dbInstance: SurvemDb,
): Promise<ValidationResult<Dataset>> {
  const scope = await getDatasetById(projectId, datasetId, dbInstance, actor);
  if (!scope.ok) {
    return scope;
  }
  // Scope proved membership, so the non-member branch of
  // requireProjectRole is unreachable here: this can only pass or
  // deny with the explicit permission error.
  const role = await requireProjectRole(
    projectId,
    actor,
    operation,
    dbInstance,
  );
  if (!role.ok) {
    return role;
  }
  return scope;
}
