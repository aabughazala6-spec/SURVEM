/**
 * Dataset archive / unarchive — SURVEM-PS-01 P-03 (§7), split out
 * of lib/datasets.ts in PS-10 P-03 (500-line rule: the outbox/audit
 * hooks pushed datasets.ts past it). Pure move — behaviour is
 * unchanged; both functions delegate the write to updateDataset,
 * which is where the PS-10 sync hook fires (dataset.archive /
 * dataset.unarchive). Their idempotent no-ops return before any
 * write, so a no-op writes no audit row.
 */

import { db, type SurvemDb } from "./db";
import { getDatasetById, updateDataset } from "./datasets";
import { requireProjectAccess } from "./memberships";
import {
  PERMISSION_MATRIX,
  canPerform,
  datasetNotFoundError,
  permissionDeniedError,
  resolveActingUserId,
} from "./permissions";
import { requireProjectNotArchived } from "./projects";
import { withStorageErrors } from "./storage-errors";
import type { Dataset } from "./types";
import type { ValidationResult } from "./validation";

function scopedNotFoundError(
  projectId: string,
  datasetId: string,
): { ok: false; errors: string[] } {
  return {
    ok: false,
    errors: [datasetNotFoundError(projectId, datasetId)],
  };
}

/**
 * Archive a dataset (FR-08, AC-06). Admin or engineer of the project.
 * Status-only change: the version does not move and the data stays
 * readable. Idempotent — but the role check runs first, so a non-admin
 * cannot "archive" even an already-archived dataset.
 */
async function archiveDatasetImpl(
  projectId: string,
  datasetId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<Dataset>> {
  const actor = resolveActingUserId(actingUserId);
  // Non-member: dataset-scoped not-found error (see updateDataset).
  // Wrong role: explicit denial.
  const access = await requireProjectAccess(projectId, actor, dbInstance);
  if (!access.ok) {
    return scopedNotFoundError(projectId, datasetId);
  }
  if (!canPerform("archiveDataset", access.role)) {
    return {
      ok: false,
      errors: [
        permissionDeniedError(
          "archiveDataset",
          PERMISSION_MATRIX.archiveDataset,
        ),
      ],
    };
  }
  // F-03: freeze check runs before the idempotent early return,
  // so archiving an already-archived dataset still fails.
  const frozen = await requireProjectNotArchived(projectId, dbInstance, actor);
  if (!frozen.ok) return frozen;
  const current = await getDatasetById(projectId, datasetId, dbInstance, actor);
  if (!current.ok) {
    return current;
  }
  if (current.value.status === "archived") {
    return current;
  }
  return updateDataset(
    projectId,
    datasetId,
    { status: "archived" },
    dbInstance,
    actor,
  );
}

export const archiveDataset = withStorageErrors("archiveDataset", archiveDatasetImpl);

/**
 * Unarchive a dataset (status back to `active`). Admin or engineer of
 * the project. Idempotent.
 */
async function unarchiveDatasetImpl(
  projectId: string,
  datasetId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<Dataset>> {
  const actor = resolveActingUserId(actingUserId);
  // Non-member: dataset-scoped not-found error (see updateDataset).
  // Wrong role: explicit denial.
  const access = await requireProjectAccess(projectId, actor, dbInstance);
  if (!access.ok) {
    return scopedNotFoundError(projectId, datasetId);
  }
  if (!canPerform("archiveDataset", access.role)) {
    return {
      ok: false,
      errors: [
        permissionDeniedError(
          "archiveDataset",
          PERMISSION_MATRIX.archiveDataset,
        ),
      ],
    };
  }
  // F-03: freeze check before the idempotent early return.
  const frozen = await requireProjectNotArchived(projectId, dbInstance, actor);
  if (!frozen.ok) return frozen;
  const current = await getDatasetById(projectId, datasetId, dbInstance, actor);
  if (!current.ok) {
    return current;
  }
  if (current.value.status !== "archived") {
    return current;
  }
  return updateDataset(projectId, datasetId, { status: "active" }, dbInstance, actor);
}

export const unarchiveDataset = withStorageErrors("unarchiveDataset", unarchiveDatasetImpl);
