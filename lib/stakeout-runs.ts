/**
 * Stakeout application layer — SURVEM-PS-15 P-03 (§3.3,
 * D-179–D-191).
 *
 * `computeStakeoutPreview` writes nothing (any member,
 * D-187); `saveStakeoutRun` recomputes INSIDE one transaction
 * that re-reads membership, role, project, both datasets,
 * both point sets and the design approval mark — then judges
 * the pure engine against that in-transaction picture, so a
 * concurrent edit/archive cannot slip a stale judgement past
 * the write (PS-13 M6 pattern). The run, its outbox intent
 * and its `stakeout.save` audit row land atomically (D-186).
 * Saving bumps neither dataset version (D-73 pattern) and
 * there is deliberately no update/delete function (D-185).
 *
 * Scope: the as-built dataset is the primary scope
 * (`datasetId`, §10.4); the design dataset must exist in the
 * same project or the caller gets the dataset not-found
 * error (AC-07 discipline — a foreign design id reveals
 * nothing).
 */
import Dexie from "dexie";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import {
  requireMembershipInTransaction,
  validateListOptions,
  type ListOptions,
} from "./dataset-write";
import { resolveActingUserId } from "./permissions";
import { readApprovalMark } from "./review-records";
import type { ApprovalMark } from "./review-types";
import {
  computeStakeout,
  isStakeoutRunStale,
  type StakeoutDatasetContext,
} from "./stakeout-engine";
import type {
  StakeoutComputation,
  StakeoutRun,
  StakeoutTolerances,
} from "./stakeout-types";
import { validateStakeoutRunShape } from "./stakeout-validate";
import { withStorageErrors } from "./storage-errors";
import { writeSyncHook } from "./sync-hooks";
import { now } from "./time";
import type { Dataset } from "./types";
import type { ValidationResult } from "./validation";

export interface StakeoutPreview {
  computation: StakeoutComputation;
  /** Design approval mark at compute time (D-184). */
  designApproval: ApprovalMark;
  designDatasetName: string;
  asBuiltDatasetName: string;
}

/** A stored run plus its derived staleness (D-185). */
export interface StakeoutRunView {
  run: StakeoutRun;
  /** Either dataset version moved past the bound version. */
  stale: boolean;
  currentDesignVersion: number | null;
  currentAsBuiltVersion: number | null;
  /** Either dataset (or the project) is archived now (D-191). */
  archived: boolean;
}

function contextOf(dataset: Dataset): StakeoutDatasetContext {
  return {
    id: dataset.id,
    projectId: dataset.projectId,
    type: dataset.type,
    status: dataset.status,
    version: dataset.version,
    crsId: dataset.crs?.id ?? null,
  };
}

async function readPoints(dbInstance: SurvemDb, datasetId: string) {
  return dbInstance.points
    .where("[datasetId+createdAt]")
    .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
    .toArray();
}

interface StakeoutPicture {
  design: Dataset;
  asBuilt: Dataset;
  projectArchived: boolean;
  computation: StakeoutComputation;
  designApproval: ApprovalMark;
}

/** Read + judge the whole picture; caller owns the transaction
 *  (or lack of one, for preview). Datasets must already be
 *  scope-checked by the caller. */
async function judge(
  dbInstance: SurvemDb,
  projectId: string,
  design: Dataset,
  asBuilt: Dataset,
  tolerances: StakeoutTolerances,
): Promise<ValidationResult<StakeoutPicture>> {
  const project = await dbInstance.projects.get(projectId);
  const [designPoints, asBuiltPoints, designApproval] =
    await Promise.all([
      readPoints(dbInstance, design.id),
      readPoints(dbInstance, asBuilt.id),
      readApprovalMark(dbInstance, design.id, design.version),
    ]);
  const judged = computeStakeout({
    design: contextOf(design),
    asBuilt: contextOf(asBuilt),
    designPoints,
    asBuiltPoints,
    tolerances,
    projectArchived: project?.status === "archived",
  });
  if (!judged.ok) return { ok: false, errors: [judged.refusal.message] };
  return {
    ok: true,
    value: {
      design,
      asBuilt,
      projectArchived: project?.status === "archived",
      computation: judged.value,
      designApproval,
    },
  };
}

async function scopeBoth(
  dbInstance: SurvemDb,
  projectId: string,
  designDatasetId: string,
  asBuiltDatasetId: string,
  actor: string,
  operation: "computeStakeout" | "saveStakeoutRun",
): Promise<
  ValidationResult<{ design: Dataset; asBuilt: Dataset }>
> {
  const asBuiltScope = await requireDatasetRole(
    projectId, asBuiltDatasetId, actor, operation, dbInstance,
  );
  if (!asBuiltScope.ok) return asBuiltScope;
  const designScope = await requireDatasetRole(
    projectId, designDatasetId, actor, "computeStakeout", dbInstance,
  );
  if (!designScope.ok) return designScope;
  return {
    ok: true,
    value: { design: designScope.value, asBuilt: asBuiltScope.value },
  };
}

async function computeStakeoutPreviewImpl(
  projectId: string,
  designDatasetId: string,
  asBuiltDatasetId: string,
  tolerances: StakeoutTolerances,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<StakeoutPreview>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await scopeBoth(
    dbInstance, projectId, designDatasetId, asBuiltDatasetId,
    actor, "computeStakeout",
  );
  if (!scope.ok) return scope;
  const picture = await judge(
    dbInstance, projectId, scope.value.design, scope.value.asBuilt,
    tolerances,
  );
  if (!picture.ok) return picture;
  return {
    ok: true,
    value: {
      computation: picture.value.computation,
      designApproval: picture.value.designApproval,
      designDatasetName: picture.value.design.name,
      asBuiltDatasetName: picture.value.asBuilt.name,
    },
  };
}

export const computeStakeoutPreview = withStorageErrors(
  "computeStakeoutPreview",
  computeStakeoutPreviewImpl,
);

async function saveStakeoutRunImpl(
  projectId: string,
  designDatasetId: string,
  asBuiltDatasetId: string,
  tolerances: StakeoutTolerances,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<StakeoutRun>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await scopeBoth(
    dbInstance, projectId, designDatasetId, asBuiltDatasetId,
    actor, "saveStakeoutRun",
  );
  if (!scope.ok) return scope;
  return dbInstance.transaction(
    "rw",
    [
      dbInstance.projects,
      dbInstance.datasets,
      dbInstance.memberships,
      dbInstance.points,
      dbInstance.reviewRecords,
      dbInstance.stakeoutRuns,
      dbInstance.syncOutbox,
      dbInstance.auditLog,
    ],
    async (): Promise<ValidationResult<StakeoutRun>> => {
      const membership = await requireMembershipInTransaction(
        dbInstance, projectId, asBuiltDatasetId, actor,
        "saveStakeoutRun",
      );
      if (!membership.ok) return membership;
      const [design, asBuilt] = await Promise.all([
        dbInstance.datasets.get(designDatasetId),
        dbInstance.datasets.get(asBuiltDatasetId),
      ]);
      if (
        design === undefined || design.projectId !== projectId ||
        asBuilt === undefined || asBuilt.projectId !== projectId
      ) {
        return {
          ok: false,
          errors: [
            `dataset ${asBuiltDatasetId} not found in project ${projectId}`,
          ],
        };
      }
      const picture = await judge(
        dbInstance, projectId, design, asBuilt, tolerances,
      );
      if (!picture.ok) return picture;
      const { computation } = picture.value;
      const run: StakeoutRun = {
        id: crypto.randomUUID(),
        projectId,
        datasetId: asBuiltDatasetId,
        datasetVersion: computation.datasetVersion,
        designDatasetId,
        designDatasetVersion: computation.designDatasetVersion,
        crs: computation.crs,
        tolerances: computation.tolerances,
        designApproval: picture.value.designApproval,
        results: computation.results,
        unmatchedDesignCodes: computation.unmatchedDesignCodes,
        unmatchedAsBuiltCodes: computation.unmatchedAsBuiltCodes,
        summary: computation.summary,
        createdBy: actor,
        createdAt: now(),
      };
      const problems = validateStakeoutRunShape(run);
      if (problems.length > 0) {
        return {
          ok: false,
          errors: [
            `stakeout run is internally inconsistent: ${problems.join("; ")}`,
          ],
        };
      }
      await dbInstance.stakeoutRuns.add(run);
      await writeSyncHook(dbInstance, {
        projectId,
        datasetId: asBuiltDatasetId,
        actorId: actor,
        action: "stakeout.save",
        entity: "stakeoutRuns",
        recordId: run.id,
        intents: [
          {
            entity: "stakeoutRuns",
            recordId: run.id,
            datasetId: asBuiltDatasetId,
            datasetVersion: run.datasetVersion,
          },
        ],
        details: {
          designDatasetId,
          designDatasetVersion: run.designDatasetVersion,
          datasetVersion: run.datasetVersion,
          crs: run.crs,
          matchedCount: run.summary.matchedCount,
          outsideCount: run.summary.outsideCount,
          verdict: run.summary.verdict,
          designApproved: run.designApproval.status === "approved",
        },
        at: run.createdAt,
      });
      return { ok: true, value: run };
    },
  );
}

export const saveStakeoutRun = withStorageErrors(
  "saveStakeoutRun",
  saveStakeoutRunImpl,
);

async function toViews(
  dbInstance: SurvemDb,
  projectId: string,
  runs: StakeoutRun[],
): Promise<StakeoutRunView[]> {
  const project = await dbInstance.projects.get(projectId);
  const datasetIds = [
    ...new Set(
      runs.flatMap((run) => [run.datasetId, run.designDatasetId]),
    ),
  ];
  const datasets = await dbInstance.datasets.bulkGet(datasetIds);
  const byId = new Map(
    datasets
      .filter((d): d is Dataset => d !== undefined)
      .map((d) => [d.id, d]),
  );
  return runs.map((run) => {
    const design = byId.get(run.designDatasetId);
    const asBuilt = byId.get(run.datasetId);
    return {
      run,
      stale: isStakeoutRunStale(
        run,
        design?.version ?? null,
        asBuilt?.version ?? null,
      ),
      currentDesignVersion: design?.version ?? null,
      currentAsBuiltVersion: asBuilt?.version ?? null,
      archived:
        project?.status === "archived" ||
        design?.status === "archived" ||
        asBuilt?.status === "archived",
    };
  });
}

/** History for one as-built dataset, newest first (D-185). */
async function listStakeoutRunsImpl(
  projectId: string,
  asBuiltDatasetId: string,
  options: ListOptions = {},
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<StakeoutRunView[]>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId, asBuiltDatasetId, actor, "viewStakeoutRun", dbInstance,
  );
  if (!scope.ok) return scope;
  const validated = validateListOptions(options);
  if (!validated.ok) return validated;
  const rows = await dbInstance.stakeoutRuns
    .where("[datasetId+createdAt]")
    .between([asBuiltDatasetId, Dexie.minKey], [asBuiltDatasetId, Dexie.maxKey])
    .reverse()
    .offset(validated.offset)
    .limit(validated.limit)
    .toArray();
  return { ok: true, value: await toViews(dbInstance, projectId, rows) };
}

export const listStakeoutRuns = withStorageErrors(
  "listStakeoutRuns",
  listStakeoutRunsImpl,
);

async function getStakeoutRunImpl(
  projectId: string,
  asBuiltDatasetId: string,
  runId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<StakeoutRunView>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId, asBuiltDatasetId, actor, "viewStakeoutRun", dbInstance,
  );
  if (!scope.ok) return scope;
  const run = await dbInstance.stakeoutRuns.get(runId);
  if (
    run === undefined ||
    run.datasetId !== asBuiltDatasetId ||
    run.projectId !== projectId
  ) {
    return {
      ok: false,
      errors: [`stakeout run ${runId} not found in dataset ${asBuiltDatasetId}`],
    };
  }
  const [view] = await toViews(dbInstance, projectId, [run]);
  return { ok: true, value: view as StakeoutRunView };
}

export const getStakeoutRun = withStorageErrors(
  "getStakeoutRun",
  getStakeoutRunImpl,
);

/**
 * Latest run for an as-built dataset, no gate of its own:
 * QA (D-190) calls this inside its snapshot transaction after
 * its own scope gate, exactly like `readApprovalMark`.
 * Deterministic latest: (createdAt, id) — every device judges
 * the same run latest (PS-14 minor pattern). Insane-timestamp
 * runs are poison and never become "latest".
 */
export async function readLatestStakeoutRun(
  dbInstance: SurvemDb,
  asBuiltDatasetId: string,
): Promise<StakeoutRun | null> {
  const rows = await dbInstance.stakeoutRuns
    .where("[datasetId+createdAt]")
    .between([asBuiltDatasetId, Dexie.minKey], [asBuiltDatasetId, Dexie.maxKey])
    .toArray();
  const nowMs = Date.now();
  let latest: StakeoutRun | null = null;
  for (const run of rows) {
    if (
      run.createdAt < Date.UTC(2020, 0, 1) ||
      run.createdAt > nowMs + 48 * 60 * 60 * 1000
    ) {
      continue;
    }
    if (
      latest === null ||
      run.createdAt > latest.createdAt ||
      (run.createdAt === latest.createdAt && run.id > latest.id)
    ) {
      latest = run;
    }
  }
  return latest;
}
