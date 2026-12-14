/**
 * Leveling run persistence — SURVEM-PS-12 P-03 (D-144).
 *
 * `saveLevelingRun` persists a computed run in `levelingRuns`
 * (Dexie v10) — no dataset version bump. Membership/role and
 * freeze re-checks run INSIDE the write transaction (traverse
 * pattern), and the sync outbox intent + `leveling.save` audit
 * row land in the same transaction (D-145).
 */

import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import {
  openDatasetForWrite,
  requireDatasetWritable,
  requireMembershipInTransaction,
} from "./dataset-write";
import type { SaveLevelingRunInput } from "./leveling-runs";
import type { LevelingRun } from "./leveling-types";
import { resolveActingUserId } from "./permissions";
import { withStorageErrors } from "./storage-errors";
import { writeSyncHook } from "./sync-hooks";
import { now } from "./time";
import type { ValidationResult } from "./validation";

async function saveLevelingRunImpl(
  projectId: string,
  datasetId: string,
  input: SaveLevelingRunInput,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<LevelingRun>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "saveLevelingRun",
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
  if (input.run.datasetId !== datasetId) {
    return {
      ok: false,
      errors: [
        `leveling run belongs to dataset ${input.run.datasetId}, not ${datasetId}`,
      ],
    };
  }
  const name = input.name.trim();
  if (name.length < 1 || name.length > 64) {
    return { ok: false, errors: ["run name must be 1–64 characters"] };
  }
  const stamp = now();
  const run: LevelingRun = {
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
      dbInstance.levelingRuns,
      dbInstance.datasets,
      dbInstance.memberships,
      dbInstance.projects,
      dbInstance.syncOutbox,
      dbInstance.auditLog,
    ],
    async () => {
      const dataset = await openDatasetForWrite(
        dbInstance,
        projectId,
        datasetId,
        undefined,
        "points",
      );
      if (!dataset.ok) return dataset;
      const membership = await requireMembershipInTransaction(
        dbInstance,
        projectId,
        datasetId,
        actor,
        "saveLevelingRun",
      );
      if (!membership.ok) return membership;
      const siblings = await dbInstance.levelingRuns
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
          errors: [
            `leveling run name "${name}" already exists in this Dataset`,
          ],
        };
      }
      await dbInstance.levelingRuns.add(run);
      await writeSyncHook(dbInstance, {
        projectId,
        datasetId,
        actorId: actor,
        action: "leveling.save",
        entity: "levelingRuns",
        recordId: run.id,
        intents: [
          {
            entity: "levelingRuns",
            recordId: run.id,
            datasetId,
            datasetVersion: run.datasetVersion,
          },
        ],
        details: { name: run.name, datasetVersion: run.datasetVersion },
        at: stamp,
      });
      return { ok: true, value: run };
    },
  );
}

export const saveLevelingRun = withStorageErrors(
  "saveLevelingRun",
  saveLevelingRunImpl,
);
