/**
 * Conflict copy — M3 (see saveConflictCopy). Split from
 * sync-local by the 500-line rule.
 */

import type { SurvemDb } from "./db";
import {
  DATASET_SCOPED_ENTITIES,
  ensureSyncState,
  withDatasetState,
  type DatasetScopedEntity,
} from "./sync-local";
import type { LocalSyncRecord } from "./sync-types";
import type { Dataset, Observation } from "./types";
import type { LevelingRun } from "./leveling-types";
import type { QaIssue } from "./qa-types";
import type { ReportRecord } from "./report-types";

/**
 * Save the declared conflict copy (§5.4, M3) before a
 * pull-over-local resolution overwrites the local dataset: a
 * new archived local dataset holding ALL local record kinds
 * (points, observations, imports, traverses, leveling runs,
 * QA runs/issues, exports — not only points), with fresh ids
 * and remapped references (observation -> copied point,
 * leveling setup -> copied observation, QA issue -> copied
 * run). A reference whose target is not in the copy set is
 * dropped, never left pointing at the original dataset's
 * record (P-07 m9). It is local-only by construction: a
 * syncState entry
 * marks it `localOnly`, so the first-sync scan never creates
 * intents for it and it never pushes. Returns the copy's id.
 */
export async function saveConflictCopy(
  dbInstance: SurvemDb,
  dataset: Dataset,
  records: Partial<Record<DatasetScopedEntity, LocalSyncRecord[]>>,
  stamp: number,
): Promise<string> {
  const copyId = crypto.randomUUID();
  const siblings = await dbInstance.datasets
    .where("projectId")
    .equals(dataset.projectId)
    .toArray();
  const taken = new Set(
    siblings.map((sibling) => sibling.name.trim().toLowerCase()),
  );
  const base = `${dataset.name} (conflict copy ${new Date(stamp).toISOString().slice(0, 10)})`;
  let name = base;
  let suffix = 2;
  while (taken.has(name.trim().toLowerCase())) {
    name = `${base} ${suffix}`;
    suffix += 1;
  }
  const copy: Dataset = {
    ...dataset,
    id: copyId,
    name,
    status: "archived",
    createdAt: stamp,
    updatedAt: stamp,
  };
  const idMap = new Map<string, string>();
  const copied: Partial<Record<DatasetScopedEntity, LocalSyncRecord[]>> = {};
  for (const entity of DATASET_SCOPED_ENTITIES) {
    copied[entity] = (records[entity] ?? []).map((record) => {
      const newId = crypto.randomUUID();
      idMap.set(record.id, newId);
      return { ...record, id: newId, datasetId: copyId } as LocalSyncRecord;
    });
  }
  // Remap intra-dataset references to the copied rows.
  copied.observations = (copied.observations ?? []).map((record) => {
    const observation = record as Observation;
    const mapped =
      observation.pointId !== undefined
        ? idMap.get(observation.pointId)
        : undefined;
    return mapped === undefined
      ? observation
      : { ...observation, pointId: mapped };
  });
  copied.levelingRuns = (copied.levelingRuns ?? []).map((record) => {
    const run = record as LevelingRun;
    return {
      ...run,
      setups: run.setups.map((setup) => {
        if (setup.observationId === undefined) return setup;
        const mapped = idMap.get(setup.observationId);
        if (mapped !== undefined) {
          return { ...setup, observationId: mapped };
        }
        // The linked observation is not in the copy set: drop
        // the link (the readings stay, as manual entry) rather
        // than point the copy at the original dataset's
        // observation (P-07 m9).
        const { observationId: _dropped, ...rest } = setup;
        return rest;
      }),
    };
  });
  // Reports (PS-13 P-07 minor): the proof fields (content hash,
  // parameters, version, archivedDataset) copy verbatim — they
  // prove the ORIGINAL generation in the original dataset, and
  // reprinting from the copy will declare a hash mismatch
  // because the header names the original dataset. The source
  // reference DOES remap to the copied run when it is in the
  // copy set, so the copy's register points at its own runs.
  // (The copy set is the whole dataset, so an unmapped source
  // means the run itself was already missing locally.)
  copied.reports = (copied.reports ?? []).map((record) => {
    const report = record as ReportRecord;
    if (report.sourceRecordId === null) return report;
    const mapped = idMap.get(report.sourceRecordId);
    if (mapped === undefined) return report;
    return {
      ...report,
      sourceRecordId: mapped,
      parameters: { ...report.parameters, sourceRecordId: mapped },
    };
  });
  copied.qaIssues = (copied.qaIssues ?? []).map((record) => {
    const issue = record as QaIssue;
    const mapped = idMap.get(issue.runId);
    return mapped === undefined ? issue : { ...issue, runId: mapped };
  });
  await dbInstance.transaction(
    "rw",
    [
      dbInstance.datasets,
      dbInstance.points,
      dbInstance.observations,
      dbInstance.imports,
      dbInstance.traverses,
      dbInstance.levelingRuns,
      dbInstance.qaRuns,
      dbInstance.qaIssues,
      dbInstance.exports,
      dbInstance.reports,
      dbInstance.syncState,
    ],
    async () => {
      await dbInstance.datasets.add(copy);
      const add = async (
        table: { bulkAdd: (rows: never[]) => Promise<unknown> },
        rows: LocalSyncRecord[] | undefined,
      ) => {
        if (rows !== undefined && rows.length > 0) {
          await table.bulkAdd(rows as never[]);
        }
      };
      await add(dbInstance.points, copied.points);
      await add(dbInstance.observations, copied.observations);
      await add(dbInstance.imports, copied.imports);
      await add(dbInstance.traverses, copied.traverses);
      await add(dbInstance.levelingRuns, copied.levelingRuns);
      await add(dbInstance.qaRuns, copied.qaRuns);
      await add(dbInstance.qaIssues, copied.qaIssues);
      await add(dbInstance.exports, copied.exports);
      await add(dbInstance.reports, copied.reports);
      const state = ensureSyncState(
        dataset.projectId,
        await dbInstance.syncState.get(dataset.projectId),
        stamp,
      );
      await dbInstance.syncState.put({
        ...withDatasetState(state, {
          datasetId: copyId,
          lastSyncedVersion: null,
          localOnly: true,
        }),
        updatedAt: stamp,
      });
    },
  );
  return copyId;
}

