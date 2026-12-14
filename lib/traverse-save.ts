/**
 * Traverse run persistence — SURVEM-PS-05 P-03 (§6.3, D-44/D-47).
 *
 * Split out of `lib/traverse-runs.ts` by the 500-line rule (P-07
 * fix round). `saveTraverseRun` persists a computed run in the
 * `traverses` table (Dexie v6) — no dataset version bump (D-47).
 * The membership/role and freeze re-checks run INSIDE the write
 * transaction (PS-03 P-08 M1 / PS-04 P-07 M2 lesson), not only at
 * the pre-transaction gates.
 *
 * Judgment calls (spec-silent — see the P-03 report):
 * - It does NOT re-check the dataset version (a run computed on an
 *   older version stays saveable — the version travels in the
 *   record, same as PS-04's saveCogoPoint staleness rule) and does
 *   not re-run the pure computation.
 * - The freeze message names "points" (the only nouns
 *   `requireDatasetWritable` offers): the run is a point-producing
 *   record, and apply literally writes points.
 */

import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import {
  openDatasetForWrite,
  requireDatasetWritable,
  requireMembershipInTransaction,
} from "./dataset-write";
import { resolveActingUserId } from "./permissions";
import { withStorageErrors } from "./storage-errors";
import { writeSyncHook } from "./sync-hooks";
import { now } from "./time";
import type { TraverseRun } from "./traverse-types";
import type { SaveTraverseRunInput } from "./traverse-runs";
import type { ValidationResult } from "./validation";

// saveTraverseRun — persist a computed run (D-44/D-47: no version bump)
// ---------------------------------------------------------------------------

async function saveTraverseRunImpl(
  projectId: string,
  datasetId: string,
  input: SaveTraverseRunInput,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<TraverseRun>> {
  const actor = resolveActingUserId(actingUserId);
  // Saving a run is a write: admin/engineer only (D-48 —
  // `saveTraverseRun` row, P-05).
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "saveTraverseRun",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const writable = await requireDatasetWritable(
    projectId,
    scope.value,
    dbInstance,
    actor,
    "points",
  );
  if (!writable.ok) return writable;
  // The run must belong to this dataset — a stale or foreign run is
  // rejected before any write.
  if (input.run.datasetId !== datasetId) {
    return {
      ok: false,
      errors: [
        `traverse run belongs to dataset ${input.run.datasetId}, not ${datasetId}`,
      ],
    };
  }
  const name = input.name.trim();
  if (name.length < 1 || name.length > 64) {
    return {
      ok: false,
      errors: ["run name must be 1–64 characters"],
    };
  }
  const stamp = now();
  const run: TraverseRun = {
    ...input.run,
    id: crypto.randomUUID(),
    name,
    status: "computed",
    createdBy: actor,
    createdAt: stamp,
    updatedAt: stamp,
  };
  return dbInstance.transaction(
    "rw",
    [
      dbInstance.traverses,
      dbInstance.datasets,
    // `memberships` + `projects` are in scope for the
    // in-transaction membership re-check (M2) and the freeze
    // re-check inside `openDatasetForWrite`: a table read inside a
    // Dexie transaction must be in scope.
      dbInstance.memberships,
      dbInstance.projects,
      dbInstance.syncOutbox,
      dbInstance.auditLog,
    ],
    async () => {
      // Freeze re-check inside the transaction (PS-03 §5.1.6): the
      // dataset or project may have been archived since the
      // pre-transaction gate. No CRS check here: the run already
      // carries its CRS, and the dataset CRS is frozen once points
      // exist (D-06), so it cannot have changed since compute.
      const dataset = await openDatasetForWrite(
        dbInstance,
        projectId,
        datasetId,
        undefined,
        "points",
      );
      if (!dataset.ok) return dataset;
      // Membership + role re-check inside the transaction (M2):
      // the actor may have been removed or demoted after the
      // pre-transaction gate. Same wording as the gate.
      const membership = await requireMembershipInTransaction(
        dbInstance,
        projectId,
        datasetId,
        actor,
        "saveTraverseRun",
      );
      if (!membership.ok) return membership;
      // Run-name uniqueness within the dataset (D-04 pattern,
      // case-insensitive on trimmed names). Runs per dataset are
      // few, so the dataset range + in-memory compare is enough.
      const siblings = await dbInstance.traverses
        .where("datasetId")
        .equals(datasetId)
        .toArray();
      if (
        siblings.some(
          (sibling) =>
            sibling.name.trim().toLowerCase() === name.toLowerCase(),
        )
      ) {
        return {
          ok: false,
          errors: [`traverse run name "${name}" already exists in this Dataset`],
        };
      }
      await dbInstance.traverses.add(run);
      await writeSyncHook(dbInstance, {
        projectId,
        datasetId,
        actorId: actor,
        action: "traverse.save",
        entity: "traverses",
        recordId: run.id,
        intents: [{ entity: "traverses", recordId: run.id, datasetId, datasetVersion: run.datasetVersion }],
        details: { name: run.name, datasetVersion: run.datasetVersion },
        at: stamp,
      });
      return { ok: true, value: run };
    },
  );
}

export const saveTraverseRun = withStorageErrors(
  "saveTraverseRun",
  saveTraverseRunImpl,
);

// ---------------------------------------------------------------------------
