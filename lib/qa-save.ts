/**
 * QA run persistence + run-record reads — SURVEM-PS-06 P-03
 * (§6.3, D-52/D-61).
 *
 * Split out of `lib/qa-runs.ts` by the 500-line rule (the
 * traverse-save pattern). `saveQaRun` persists a computed run and
 * its issues in the `qaRuns`/`qaIssues` tables (Dexie v7) in ONE
 * atomic transaction — a run without its issues or issues without
 * their run is a broken state (§6.3) — and bumps NOTHING (D-61).
 * The membership/role and freeze re-checks run INSIDE the write
 * transaction (PS-03 P-08 M1 / PS-04 P-07 M2 lesson), not only at
 * the pre-transaction gates.
 *
 * Gates (§6.5, D-60, P-05): saving (`saveQaRun`) is
 * admin/engineer, reading run records (`viewQaRun`) is any
 * assigned member.
 *
 * Judgment calls (spec-silent — see the P-03 report):
 * - It does NOT re-run the pure checks, and a run computed on an
 *   older dataset version stays saveable — the version travels
 *   in the record and staleness is displayed (D-61; same as
 *   saveTraverseRun). Since the P-07 review (M4) it DOES validate
 *   the computed run's internal consistency
 *   (`lib/qa-run-validation.ts`): parameters, summaries, counts,
 *   verdict and drafts must agree with each other, and the
 *   recorded version must not exceed the dataset's current
 *   version — stale is genuine, self-contradictory is not.
 * - The freeze message names "points": PS-06 §5.3/AC-05 require
 *   only a clear F-03/F-08 freeze refusal and name no QA-specific
 *   noun or exact string, so the established F-08 wording is kept
 *   (P-05 judgment call) rather than inventing a new string.
 */

import Dexie from "dexie";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import {
  openDatasetForWrite,
  requireDatasetWritable,
  requireMembershipInTransaction,
  validateListOptions,
  type ListOptions,
} from "./dataset-write";
import { resolveActingUserId } from "./permissions";
import {
  QA_ISSUE_STORAGE_CAP_PER_CHECK,
  type QaIssue,
  type QaRun,
} from "./qa-types";
import { validateComputedQaRun } from "./qa-run-validation";
import type { SaveQaRunInput, SaveQaRunResult } from "./qa-runs";
import { withStorageErrors } from "./storage-errors";
import { writeSyncHook } from "./sync-hooks";
import { now } from "./time";
import type { ValidationResult } from "./validation";

// saveQaRun — persist a computed run + issues atomically (D-52/D-61)
// ---------------------------------------------------------------------------

async function saveQaRunImpl(
  projectId: string,
  datasetId: string,
  input: SaveQaRunInput,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<SaveQaRunResult>> {
  const actor = resolveActingUserId(actingUserId);
  // Saving a run is a write: admin/engineer only (D-60, the
  // named `saveQaRun` row, P-05).
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "saveQaRun",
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
        `QA run belongs to dataset ${input.run.datasetId}, not ${datasetId}`,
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
  // Internal-consistency validation (P-07 M4): the stored record
  // is the verdict itself, so a fabricated or self-contradictory
  // computed run is rejected with zero writes. A stale but
  // self-consistent run passes here and saves (D-61).
  const consistencyErrors = validateComputedQaRun(input.run);
  if (consistencyErrors.length > 0) {
    return { ok: false, errors: consistencyErrors };
  }
  const stamp = now();
  const { issues: drafts, ...computed } = input.run;
  const run: QaRun = {
    ...computed,
    id: crypto.randomUUID(),
    name,
    createdBy: actor,
    createdAt: stamp,
  };
  // FR-07 storage cap: the first `storedIssueCount` issues of each
  // check, in the evaluation's deterministic order (check, then
  // severity, then affected identity — §4.1). Counts in the run
  // summary stay exact even when storage is capped (D-52). The
  // hard cap applies regardless of what the summary claims, so a
  // fabricated run cannot store past it.
  const storedPerCheck = new Map<string, number>();
  const issues: QaIssue[] = [];
  for (const draft of drafts) {
    const summary = run.checkResults.find(
      (result) => result.checkId === draft.checkId,
    );
    const cap = Math.min(
      summary?.storedIssueCount ?? QA_ISSUE_STORAGE_CAP_PER_CHECK,
      QA_ISSUE_STORAGE_CAP_PER_CHECK,
    );
    const kept = storedPerCheck.get(draft.checkId) ?? 0;
    if (kept >= cap) continue;
    storedPerCheck.set(draft.checkId, kept + 1);
    issues.push({
      id: crypto.randomUUID(),
      runId: run.id,
      datasetId,
      checkId: draft.checkId,
      severity: draft.severity,
      status: "open",
      affected: draft.affected,
      measured: draft.measured,
      createdAt: stamp,
    });
  }
  return dbInstance.transaction(
    "rw",
    [
      dbInstance.qaRuns,
      dbInstance.qaIssues,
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
      // carries its CRS context, and an undeclared CRS is a QA
      // finding, not a save refusal (D-63).
      const dataset = await openDatasetForWrite(
        dbInstance,
        projectId,
        datasetId,
        undefined,
        "points",
      );
      if (!dataset.ok) return dataset;
      // A run cannot have been computed on a future dataset
      // version (M4): older is stale-but-genuine and saves
      // (D-61); newer than current is fabricated. Checked against
      // the in-transaction dataset record.
      if (input.run.datasetVersion > dataset.value.version) {
        return {
          ok: false,
          errors: [
            `QA run is internally inconsistent: datasetVersion ${input.run.datasetVersion} exceeds the dataset's current version ${dataset.value.version}`,
          ],
        };
      }
      // Membership + role re-check inside the transaction (M2):
      // the actor may have been removed or demoted after the
      // pre-transaction gate. Same wording as the gate.
      const membership = await requireMembershipInTransaction(
        dbInstance,
        projectId,
        datasetId,
        actor,
        "saveQaRun",
      );
      if (!membership.ok) return membership;
      // Run-name uniqueness within the dataset (§4.2, D-04 pattern,
      // case-insensitive on trimmed names). Runs per dataset are
      // few, so the dataset range + in-memory compare is enough.
      const siblings = await dbInstance.qaRuns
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
          errors: [`QA run name "${name}" already exists in this Dataset`],
        };
      }
      // Run + issues in the SAME transaction (§6.3): a storage
      // failure anywhere aborts both — no partial run, no orphan
      // issues (§8 failure case). No dataset version bump (D-61):
      // saving a QA record is not a material data change.
      await dbInstance.qaRuns.add(run);
      if (issues.length > 0) {
        await dbInstance.qaIssues.bulkAdd(issues);
      }
      await writeSyncHook(dbInstance, {
        projectId,
        datasetId,
        actorId: actor,
        action: "qa.save",
        entity: "qaRuns",
        recordId: run.id,
        intents: [
          { entity: "qaRuns", recordId: run.id, datasetId, datasetVersion: run.datasetVersion },
          ...issues.map((issue) => ({
            entity: "qaIssues" as const,
            recordId: issue.id,
            datasetId,
            datasetVersion: run.datasetVersion,
          })),
        ],
        details: {
          name: run.name,
          verdict: run.verdict,
          storedIssueCount: issues.length,
          datasetVersion: run.datasetVersion,
        },
        at: stamp,
      });
      return { ok: true, value: { run, issues } };
    },
  );
}

export const saveQaRun = withStorageErrors("saveQaRun", saveQaRunImpl);

// ---------------------------------------------------------------------------

// Read paths — run history for the workspace panel (P-04, AC-04)
// ---------------------------------------------------------------------------

async function listQaRunsImpl(
  projectId: string,
  datasetId: string,
  options: ListOptions = {},
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<QaRun[]>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "viewQaRun",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const validated = validateListOptions(options);
  if (!validated.ok) return validated;
  // The `[datasetId+createdAt]` compound index (schema v7), scanned
  // in REVERSE: newest first (PS-05 P-07 m5 pattern). The default
  // page (100) is then the most recent runs — the ones a user
  // views or resolves issues on — and older runs stay reachable
  // through offset pagination instead of being cut off.
  const rows = await dbInstance.qaRuns
    .where("[datasetId+createdAt]")
    .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
    .reverse()
    .offset(validated.offset)
    .limit(validated.limit)
    .toArray();
  return { ok: true, value: rows };
}

export const listQaRuns = withStorageErrors("listQaRuns", listQaRunsImpl);

async function getQaRunImpl(
  projectId: string,
  datasetId: string,
  runId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<QaRun>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "viewQaRun",
    dbInstance,
  );
  if (!scope.ok) return scope;
  const run = await dbInstance.qaRuns.get(runId);
  if (run === undefined || run.datasetId !== datasetId) {
    return {
      ok: false,
      errors: [`QA run ${runId} not found in dataset ${datasetId}`],
    };
  }
  return { ok: true, value: run };
}

export const getQaRun = withStorageErrors("getQaRun", getQaRunImpl);
