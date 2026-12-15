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
import type { ExportRecord } from "./export-types";
import type { ReportRecord } from "./report-types";
import { UNAPPROVED_APPROVAL_MARK } from "./review-state";
import type { ApprovalMark, ReviewRecord } from "./review-types";
import type { StakeoutRun } from "./stakeout-types";
import type { VolumeRecord } from "./volume-types";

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
  // P-07 M7 drop-don't-dangle: an approval mark whose review
  // record is not in the copy set is downgraded to the declared
  // unapproved mark (never naming the original dataset's
  // decision); a mapped one names the copy's own record.
  // A decision survives the copy only when its submission and
  // QA evidence are also copied (below); a mark naming a
  // dropped decision downgrades too.
  const survivingReviewIds = new Set<string>();
  for (const record of copied.reviewRecords ?? []) {
    const review = record as ReviewRecord;
    if (review.transition === "submitted") {
      survivingReviewIds.add(review.id);
      continue;
    }
    const submissionMapped =
      review.submissionId !== null &&
      (records.reviewRecords ?? []).some(
        (candidate) => candidate.id === review.submissionId,
      );
    const qaMapped =
      review.qaRunId === null ||
      (records.qaRuns ?? []).some(
        (candidate) => candidate.id === review.qaRunId,
      );
    if (submissionMapped && qaMapped) survivingReviewIds.add(review.id);
  }
  const remapMark = (mark: ApprovalMark | undefined): ApprovalMark | undefined => {
    if (mark === undefined || mark.status !== "approved") return mark;
    const mapped =
      mark.recordId === null ? undefined : idMap.get(mark.recordId);
    return mapped === undefined || !survivingReviewIds.has(mapped)
      ? { ...UNAPPROVED_APPROVAL_MARK }
      : { ...mark, recordId: mapped };
  };
  copied.reports = (copied.reports ?? []).map((record) => {
    const report = record as ReportRecord;
    const approval = remapMark(report.approval);
    const mapped =
      report.sourceRecordId === null
        ? null
        : (idMap.get(report.sourceRecordId) ?? null);
    return {
      ...report,
      sourceRecordId: mapped,
      parameters: { ...report.parameters, sourceRecordId: mapped },
      ...(approval !== undefined ? { approval } : {}),
    };
  });
  copied.exports = (copied.exports ?? []).map((record) => {
    const exported = record as ExportRecord;
    const approval = remapMark(exported.parameters.approval);
    if (approval === exported.parameters.approval) return exported;
    return {
      ...exported,
      parameters: {
        ...exported.parameters,
        ...(approval !== undefined ? { approval } : {}),
      },
    };
  });
  // Review records (PS-14): decision history copies with the
  // dataset; submission and QA references remap to the copied
  // rows when present, so the copy's derived state is its own.
  copied.reviewRecords = (copied.reviewRecords ?? []).flatMap((record) => {
    const review = record as ReviewRecord;
    if (review.transition === "submitted") return [review];
    const submissionId =
      review.submissionId === null
        ? null
        : idMap.get(review.submissionId);
    const qaRunId =
      review.qaRunId === null ? null : idMap.get(review.qaRunId);
    // P-07 M7 drop-don't-dangle: a decision whose submission
    // (or QA evidence) is not in the copy set is dropped from
    // the copy rather than left pointing at the original
    // dataset's records. The copy is a declared local snapshot;
    // the original history is untouched.
    if (submissionId === undefined || qaRunId === undefined) return [];
    return [{ ...review, submissionId, qaRunId }];
  });
  // Stakeout runs (PS-15): the snapshot copies verbatim with
  // the as-built copy; designDatasetId still names the
  // original design dataset (external reference, declared —
  // the report-proof pattern), and the design approval mark
  // downgrades via remapMark because the design decision
  // record is not in this copy set (drop-don't-dangle, M7).
  copied.stakeoutRuns = (copied.stakeoutRuns ?? []).map((record) => {
    const run = record as StakeoutRun;
    const designApproval = remapMark(run.designApproval);
    return designApproval === run.designApproval
      ? run
      : { ...run, designApproval: designApproval as ApprovalMark };
  });
  copied.qaIssues = (copied.qaIssues ?? []).map((record) => {
    const issue = record as QaIssue;
    const mapped = idMap.get(issue.runId);
    // P-07 m6: an asbuilt-deviation issue's affected
    // stakeoutRun reference remaps to the copied run, never
    // dangles at the original dataset's run.
    const affected = issue.affected.map((entry) => {
      if (
        (entry.kind !== "stakeoutRun" &&
          entry.kind !== "surface" &&
          entry.kind !== "volume") ||
        entry.id === undefined
      ) {
        return entry;
      }
      const mappedRun = idMap.get(entry.id);
      return mappedRun === undefined
        ? entry
        : { ...entry, id: mappedRun };
    });
    return {
      ...issue,
      ...(mapped === undefined ? {} : { runId: mapped }),
      affected,
    };
  });
  // Volumes (PS-17, review m3): the base surface copies
  // with this dataset, so base references remap to the
  // copied surface. A volume whose base OR comparison
  // surface is not in the copy set is DROPPED from the
  // copy (drop-don't-dangle, M7): keeping a cross-dataset
  // comparison reference leaked the local-only copy's
  // volume into the ORIGINAL comparison dataset's history
  // (listVolumes reads both sides) and pointed the copy
  // at another dataset's surface. The original volume is
  // untouched; the copy is a declared local snapshot.
  // Approval marks downgrade via remapMark when their
  // decision record is not copied.
  const droppedVolumeIds = new Set<string>();
  copied.volumes = (copied.volumes ?? []).flatMap((record) => {
    const volume = record as VolumeRecord;
    const baseSurfaceId = idMap.get(volume.baseSurfaceId);
    const comparisonSurfaceId =
      volume.comparisonSurfaceId === null
        ? null
        : idMap.get(volume.comparisonSurfaceId);
    if (
      baseSurfaceId === undefined ||
      comparisonSurfaceId === undefined
    ) {
      // record.id here is the COPY id; the original id is
      // the idMap key that produced it.
      for (const [originalId, copiedId] of idMap) {
        if (copiedId === record.id) droppedVolumeIds.add(originalId);
      }
      return [];
    }
    return [
      {
        ...volume,
        baseSurfaceId,
        baseDatasetId: copyId,
        comparisonSurfaceId,
        comparisonDatasetId:
          volume.comparisonDatasetId === null ? null : copyId,
        baseApproval: remapMark(volume.baseApproval) as ApprovalMark,
        comparisonApproval:
          volume.comparisonApproval === null
            ? null
            : (remapMark(volume.comparisonApproval) as ApprovalMark),
      },
    ];
  });
  if (droppedVolumeIds.size > 0) {
    // References to a dropped volume must not dangle at
    // the copy id of a record that does not exist in the
    // copy: report sources null out, QA affected entries
    // naming it are removed.
    copied.reports = (copied.reports ?? []).map((record) => {
      const report = record as ReportRecord;
      const originalSource = [...idMap.entries()].find(
        ([, copiedId]) => copiedId === report.sourceRecordId,
      )?.[0];
      if (
        originalSource === undefined ||
        !droppedVolumeIds.has(originalSource)
      ) {
        return report;
      }
      return {
        ...report,
        sourceRecordId: null,
        parameters: { ...report.parameters, sourceRecordId: null },
      };
    });
    copied.qaIssues = (copied.qaIssues ?? []).map((record) => {
      const issue = record as QaIssue;
      return {
        ...issue,
        affected: issue.affected.filter((entry) => {
          if (entry.kind !== "volume" || entry.id === undefined) {
            return true;
          }
          const originalId = [...idMap.entries()].find(
            ([, copiedId]) => copiedId === entry.id,
          )?.[0];
          return (
            originalId === undefined ||
            !droppedVolumeIds.has(originalId)
          );
        }),
      };
    });
  }
  // PS-20: products name their source cloud; remap to the
  // copied cloud, drop products whose cloud is not copied.
  copied.cloudProducts = (copied.cloudProducts ?? []).flatMap(
    (record) => {
      const product = record as { cloudId: string };
      const cloudId = idMap.get(product.cloudId);
      return cloudId === undefined
        ? []
        : [{ ...record, cloudId } as LocalSyncRecord];
    },
  );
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
      dbInstance.reviewRecords,
      dbInstance.stakeoutRuns,
      dbInstance.surfaces,
      dbInstance.volumes,
      dbInstance.pointClouds,
      dbInstance.cloudProducts,
      dbInstance.fieldChecks,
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
      await add(dbInstance.reviewRecords, copied.reviewRecords);
      await add(dbInstance.stakeoutRuns, copied.stakeoutRuns);
      // Surfaces (PS-16): snapshot copies verbatim with the
      // dataset copy; no external references to remap.
      await add(dbInstance.surfaces, copied.surfaces);
      await add(dbInstance.volumes, copied.volumes);
      // PS-20: cloud metadata/products copy with the dataset
      // (product cloudId remapped above); decimated points
      // are local-only and do not copy — the copy reads
      // points-not-local, declared (D-279).
      await add(dbInstance.pointClouds, copied.pointClouds);
      await add(dbInstance.cloudProducts, copied.cloudProducts);
      // Field checks (PS-18): snapshot copies with the
      // dataset; task/design references stay external
      // declared references (stakeout pattern), point
      // snapshots are embedded evidence.
      await add(dbInstance.fieldChecks, copied.fieldChecks);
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

