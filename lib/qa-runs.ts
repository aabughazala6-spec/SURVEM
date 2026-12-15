/**
 * QA/QC application layer — SURVEM-PS-06 P-03 (§6.3).
 *
 * `runQaQc` builds the pure layer's snapshot from one dataset
 * (active points/observations, ALL traverse and leveling runs,
 * archived ids and
 * counts — D-64) and runs the P-02 checks — read-only: no writes,
 * no version bump (D-61). `saveQaRun` (re-exported below) persists
 * a computed run + its issues in the `qaRuns`/`qaIssues` tables
 * (Dexie v7) in ONE atomic transaction; it lives in
 * `lib/qa-save.ts` with the run-record reads. `resolveQaIssue`
 * moves one issue's resolution status (D-59); it lives in
 * `lib/qa-issues.ts` with the issue reads. The split follows the
 * traverse-runs/traverse-save/traverse-apply pattern (500-line
 * rule).
 *
 * Gates (§6.5, D-60, P-05): evaluation (`runQaQc`) and reads
 * (`viewQaRun`) are any assigned member; saving a run
 * (`saveQaRun`) and resolving an issue (`resolveQaIssue`) are
 * admin/engineer. A non-member gets exactly the dataset
 * not-found error (AC-07). An archived dataset/project freezes
 * saves and resolutions (F-03/F-08) but NOT evaluation — the
 * freeze gates writes, not reads (§5.1 invariant 4).
 *
 * QA/QC never edits data (FR-12): the only writes are run records,
 * issue records, and issue resolution fields — and none of them
 * bumps the dataset version (D-61). The run records the dataset
 * version it was computed on; staleness is displayed, not hidden.
 */

import Dexie, { type Table } from "dexie";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import { resolveActingUserId } from "./permissions";
import { runQaChecks } from "./qa-checks";
import {
  QaError,
  type QaDatasetSnapshot,
  type QaIssue,
  type QaIssueDraft,
  type QaIssueStatus,
  type QaParameters,
  type QaRun,
  type QaSeverity,
} from "./qa-types";
import { readFieldHandoffSnapshot } from "./qa-field-snapshot";
import { readLatestStakeoutRun } from "./stakeout-runs";
import { readLatestSurface } from "./surface-records";
import { readLatestVolumeForDataset } from "./volume-records";
import { withStorageErrors } from "./storage-errors";
import { now } from "./time";
import type { ValidationResult } from "./validation";

// Input / output types
// ---------------------------------------------------------------------------

/**
 * A computed QA run that has not been saved yet (P-03): everything
 * a `QaRun` carries except identity and persistence fields — those
 * are assigned by `saveQaRun` (the id, the name the user picks,
 * the actor and the save stamp) — plus ALL issue drafts, uncapped:
 * the FR-07 storage cap (500/check, exact counts) is applied when
 * saving, in this deterministic order.
 */
export type ComputedQaRun = Omit<
  QaRun,
  "id" | "name" | "createdBy" | "createdAt"
> & { issues: QaIssueDraft[] };

/** Input to `saveQaRun` (§4.2, §6.3). */
export interface SaveQaRunInput {
  /** The `runQaQc` output to save — must belong to this dataset. */
  run: ComputedQaRun;
  /** Run name, 1–64 chars, unique within the dataset (§4.2). */
  name: string;
}

/** What `saveQaRun` persisted: the run and its stored (capped) issues. */
export interface SaveQaRunResult {
  run: QaRun;
  issues: QaIssue[];
}

/** Input to `resolveQaIssue` (§4.3, §6.3, D-59). */
export interface ResolveQaIssueInput {
  /** Id of the stored issue to move. */
  issueId: string;
  /** New resolution status — must differ from the current one. */
  status: QaIssueStatus;
  /**
   * Resolution/acknowledgement note. Trimmed; an omitted or blank
   * note clears the previous move's note, so the recorded note
   * always belongs to the last move (with `resolvedBy`/`resolvedAt`).
   */
  note?: string;
}

/**
 * Issue-list options: pagination plus optional severity/status
 * filters (§6.2 — a run's issues browsable by severity/status).
 * Filtering happens over the run's stored issues (≤ 10 × 500 by the
 * FR-07 cap), ordered deterministically (§4.1), then paginated.
 */
export interface QaIssueListOptions {
  limit?: number;
  offset?: number;
  severity?: QaSeverity;
  status?: QaIssueStatus;
}

// ---------------------------------------------------------------------------

// runQaQc — evaluation only, no writes (D-60/D-61)
// ---------------------------------------------------------------------------

async function runQaQcImpl(
  projectId: string,
  datasetId: string,
  parameters: QaParameters,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<ComputedQaRun>> {
  const actor = resolveActingUserId(actingUserId);
  // ONE read transaction for the whole evaluation snapshot
  // (PS-06 P-07 review M5): the scope gate (dataset + membership),
  // the dataset version/CRS the verdict is attributed to, and
  // every record table are read inside a single Dexie readonly
  // transaction, so IndexedDB serves one consistent snapshot.
  // Before this, the version was read by the gate and the tables
  // in three separate reads afterwards — a material change (or a
  // membership revocation) landing between them produced a run
  // labelled with the old version judging newer or mixed data
  // that never coexisted at one version, breaking the §4.1
  // reproducibility claim. A readonly transaction is the cleaner
  // mechanism than version-recheck-and-retry: no retry loop, no
  // rejected evaluation under concurrent writes, and membership
  // is judged on the same snapshot as the data.
  return dbInstance.transaction(
    "r",
    [
      dbInstance.datasets,
      dbInstance.memberships,
      dbInstance.points,
      dbInstance.observations,
      dbInstance.traverses,
      dbInstance.levelingRuns,
      dbInstance.stakeoutRuns,
      dbInstance.surfaces,
      dbInstance.volumes,
      dbInstance.tasks,
      dbInstance.taskEvents,
      dbInstance.fieldNotes,
      dbInstance.fieldChecks,
    ],
    async (): Promise<ValidationResult<ComputedQaRun>> => {
      // Evaluation is a read: any assigned member (D-60, the named
      // `runQaQc` row, P-05). Archived datasets stay evaluable —
      // the freeze gates writes, not reads (§5.1 invariant 4).
      // QA/QC also judges datasets with no declared CRS or a
      // geographic CRS: those are findings and declared skips
      // (D-63), not refusals — unlike traverse, which computes
      // new coordinates and rejects them (PS-05 §4.5).
      const scope = await requireDatasetRole(
        projectId,
        datasetId,
        actor,
        "runQaQc",
        dbInstance,
      );
      if (!scope.ok) return scope;
      const dataset = scope.value;
      // Scope per D-64: active points and observations are judged;
      // archived records are counted in the examined context and
      // archived point ids ride along so observation-consistency
      // can tell "points at an archived point" from "points at
      // nothing" (§5.2). ALL traverse runs are judged (D-57),
      // and ALL leveling runs likewise (PS-12 D-147).
      //
      // Indexed reads only (P-07 m8): active records come off the
      // `[datasetId+status+createdAt]` compound index, archived
      // point ids off `[datasetId+status]` primary keys, and the
      // archived observation count off the index count — archived
      // records are never materialized in full just to be counted
      // or identified.
      const activeRecords = <T,>(table: Table<T, string>): Promise<T[]> =>
        table
          .where("[datasetId+status+createdAt]")
          .between(
            [datasetId, "active", Dexie.minKey],
            [datasetId, "active", Dexie.maxKey],
          )
          .toArray();
      const [
        points,
        observations,
        traverseRuns,
        levelingRuns,
        archivedPointIds,
        archivedObservationCount,
      ] = await Promise.all([
        activeRecords(dbInstance.points),
        activeRecords(dbInstance.observations),
        dbInstance.traverses.where("datasetId").equals(datasetId).toArray(),
        dbInstance.levelingRuns
          .where("datasetId")
          .equals(datasetId)
          .toArray(),
        dbInstance.points
          .where("[datasetId+status]")
          .equals([datasetId, "archived"])
          .primaryKeys(),
        dbInstance.observations
          .where("[datasetId+status]")
          .equals([datasetId, "archived"])
          .count(),
      ]);
      // PS-15 D-190: latest stakeout run, same snapshot.
      const latestStakeoutRun =
        dataset.type === "as-built"
          ? await readLatestStakeoutRun(dbInstance, datasetId)
          : null;
      // P-07 m5: design-side current version for the stale
      // note, read in the same snapshot transaction.
      const designDataset =
        latestStakeoutRun === null
          ? undefined
          : await dbInstance.datasets.get(
              latestStakeoutRun.designDatasetId,
            );
      // PS-16 D-206: latest surface, same snapshot (any
      // dataset type may carry a surface, D-195).
      const latestSurface = await readLatestSurface(
        dbInstance, datasetId,
      );
      // PS-17 D-223: latest volume touching this dataset,
      // same snapshot, with both sides' current versions
      // for the stale judgement.
      const latestVolume = await readLatestVolumeForDataset(
        dbInstance, datasetId, projectId,
      );
      const volumeBaseDataset =
        latestVolume === null
          ? undefined
          : await dbInstance.datasets.get(latestVolume.baseDatasetId);
      const volumeComparisonDataset =
        latestVolume === null ||
        latestVolume.comparisonDatasetId === null
          ? undefined
          : await dbInstance.datasets.get(
              latestVolume.comparisonDatasetId,
            );
      const fieldHandoff = await readFieldHandoffSnapshot(
        dbInstance, projectId, datasetId,
      );
      const snapshot: QaDatasetSnapshot = {
        fieldHandoff,
        datasetCrs: dataset.crs?.id ?? null,
        datasetType: dataset.type,
        datasetVersion: dataset.version,
        latestStakeoutRun,
        latestSurface,
        latestVolume,
        volumeBaseDatasetVersion:
          volumeBaseDataset !== undefined &&
          volumeBaseDataset.projectId === projectId
            ? volumeBaseDataset.version
            : null,
        volumeComparisonDatasetVersion:
          volumeComparisonDataset !== undefined &&
          volumeComparisonDataset.projectId === projectId
            ? volumeComparisonDataset.version
            : null,
        stakeoutDesignDatasetVersion:
          designDataset !== undefined &&
          designDataset.projectId === projectId
            ? designDataset.version
            : null,
        points,
        observations,
        traverseRuns,
        levelingRuns,
        archivedPointIds,
        archivedCounts: {
          points: archivedPointIds.length,
          observations: archivedObservationCount,
        },
      };
      let evaluation;
      try {
        evaluation = runQaChecks(snapshot, parameters);
      } catch (caught) {
        // An invalid parameter is a named error (§5.3), not a
        // storage failure: convert to a Result error before any
        // check ran. Anything else is re-thrown for
        // `withStorageErrors` (and aborts the read transaction).
        if (caught instanceof QaError) {
          return { ok: false, errors: [caught.message] };
        }
        throw caught;
      }
      return {
        ok: true,
        value: {
          datasetId,
          // The version the verdict was computed on (§4.1, D-61),
          // read in the same snapshot as the data it labels (M5).
          datasetVersion: dataset.version,
          crs: snapshot.datasetCrs,
          units: { distance: "metres" },
          parameters: evaluation.parameters,
          examined: evaluation.examined,
          checkResults: evaluation.checkResults,
          verdict: evaluation.verdict,
          issueCounts: evaluation.issueCounts,
          computedAt: now(),
          issues: evaluation.issues,
        },
      };
    },
  );
}

export const runQaQc = withStorageErrors("runQaQc", runQaQcImpl);

export { saveQaRun, listQaRuns, getQaRun } from "./qa-save";
export { resolveQaIssue, listQaIssues, getQaIssue } from "./qa-issues";
