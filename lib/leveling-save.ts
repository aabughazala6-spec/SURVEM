/**
 * Leveling run persistence — SURVEM-PS-12 P-03 (D-144).
 *
 * `saveLevelingRun` persists a computed run in `levelingRuns`
 * (Dexie v10) — no dataset version bump. Membership/role and
 * freeze re-checks run INSIDE the write transaction (traverse
 * pattern), and the sync outbox intent + `leveling.save` audit
 * row land in the same transaction (D-145).
 *
 * The computed object is NOT trusted (P-07 M1): inside the
 * transaction, against the dataset's current version,
 * `validateComputedLevelingRun` recomputes from the run's
 * setups/benchmarks and requires bit-identical results,
 * exact declared warnings and a datasetVersion not ahead of
 * the dataset; linked observations are re-matched exactly.
 * A fabricated run is refused by name and nothing is written.
 */

import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import {
  openDatasetForWrite,
  requireDatasetWritable,
  requireMembershipInTransaction,
} from "./dataset-write";
import { matchSetupObservation } from "./leveling-guards";
import type { SaveLevelingRunInput } from "./leveling-runs";
import type { LevelingRun } from "./leveling-types";
import { validateComputedLevelingRun } from "./leveling-validate";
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
  if (input.run.status !== "computed") {
    return {
      ok: false,
      errors: ["leveling run results do not match recomputation from its setups and benchmarks"],
    };
  }
  if (
    input.run.units?.distance !== "metres" ||
    (input.run.crs !== null &&
      (typeof input.run.crs !== "string" ||
        input.run.crs.trim().length === 0)) ||
    !Number.isFinite(input.run.computedAt) ||
    input.run.computedAt < 0
  ) {
    return {
      ok: false,
      errors: ["leveling run results do not match recomputation from its setups and benchmarks"],
    };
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
      dbInstance.observations,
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
      // M1: recompute-and-compare against the CURRENT dataset
      // version, inside the transaction so the version judged
      // is the version written beside.
      const claimErrors = validateComputedLevelingRun(input.run, {
        currentDatasetVersion: dataset.value.version,
      });
      if (claimErrors.length > 0) {
        return { ok: false, errors: claimErrors };
      }
      const linkedIds = input.run.setups
        .map((setup) => setup.observationId)
        .filter((id): id is string => id !== undefined);
      if (new Set(linkedIds).size !== linkedIds.length) {
        return {
          ok: false,
          errors: ["observation is linked to more than one setup"],
        };
      }
      for (const setup of input.run.setups) {
        if (setup.observationId !== undefined) {
          const matched = await matchSetupObservation(
            dbInstance,
            datasetId,
            setup,
          );
          if (!matched.ok) return matched;
        }
      }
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
