/**
 * Surface application layer — SURVEM-PS-16 P-03 (§3.3,
 * D-195–D-208).
 *
 * `computeSurfacePreview` writes nothing (any member, D-205);
 * `saveSurface` recomputes INSIDE one transaction that
 * re-reads membership, role, project, dataset and points —
 * then judges the pure engine against that in-transaction
 * picture, so a concurrent edit/archive cannot slip a stale
 * judgement past the write (PS-13 M6 pattern). The record,
 * its outbox intent and its `surface.save` audit row land
 * atomically (D-204). Saving bumps no dataset version (D-73
 * pattern) and there is deliberately no update/delete
 * function (D-203).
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
import {
  computeSurface,
  isSurfaceStale,
  type SurfaceDatasetContext,
} from "./surface-engine";
import {
  isSaneSurfaceTimestamp,
  type SurfaceComputation,
  type SurfaceParameters,
  type SurfaceRecord,
} from "./surface-types";
import { validateSurfaceShape } from "./surface-validate";
import { withStorageErrors } from "./storage-errors";
import { writeSyncHook } from "./sync-hooks";
import { now } from "./time";
import type { Dataset, HeightKind } from "./types";
import type { ValidationResult } from "./validation";

export interface SurfacePreview {
  computation: SurfaceComputation;
  datasetName: string;
}

/**
 * Summary projection of a stored surface (stakeout P-07 M4
 * pattern): everything the history list, report source picker
 * and export source picker render — WITHOUT the point /
 * triangle / excluded snapshots, so a page of history never
 * retains 100 full surfaces (each up to 50k points) in store
 * state. Full records load one at a time via `getSurface`.
 */
export type SurfaceSummaryView = Omit<
  SurfaceRecord,
  "points" | "triangles" | "excluded"
>;

/** A stored surface summary plus derived staleness (D-203). */
export interface SurfaceView {
  surface: SurfaceSummaryView;
  /** Dataset version moved past the bound version. */
  stale: boolean;
  currentDatasetVersion: number | null;
  /** Dataset (or project) is archived now (D-208). */
  archived: boolean;
}

/** One full stored surface plus staleness (detail reads). */
export interface SurfaceDetailView extends Omit<SurfaceView, "surface"> {
  surface: SurfaceRecord;
}

function summarize(surface: SurfaceRecord): SurfaceSummaryView {
  const {
    points: _points,
    triangles: _triangles,
    excluded: _excluded,
    ...summary
  } = surface;
  return summary;
}

function contextOf(dataset: Dataset): SurfaceDatasetContext {
  return {
    id: dataset.id,
    projectId: dataset.projectId,
    type: dataset.type,
    status: dataset.status,
    version: dataset.version,
    crsId: dataset.crs?.id ?? null,
  };
}

async function judge(
  dbInstance: SurvemDb,
  projectId: string,
  dataset: Dataset,
  heightKind: HeightKind,
  parameters: SurfaceParameters,
): Promise<ValidationResult<SurfaceComputation>> {
  const project = await dbInstance.projects.get(projectId);
  const points = await dbInstance.points
    .where("[datasetId+createdAt]")
    .between([dataset.id, Dexie.minKey], [dataset.id, Dexie.maxKey])
    .toArray();
  const judged = computeSurface({
    dataset: contextOf(dataset),
    points,
    heightKind,
    parameters,
    projectArchived: project?.status === "archived",
  });
  if (!judged.ok) return { ok: false, errors: [judged.refusal.message] };
  return { ok: true, value: judged.value };
}

async function computeSurfacePreviewImpl(
  projectId: string,
  datasetId: string,
  heightKind: HeightKind,
  parameters: SurfaceParameters,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<SurfacePreview>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId, datasetId, actor, "computeSurface", dbInstance,
  );
  if (!scope.ok) return scope;
  const computation = await judge(
    dbInstance, projectId, scope.value, heightKind, parameters,
  );
  if (!computation.ok) return computation;
  return {
    ok: true,
    value: {
      computation: computation.value,
      datasetName: scope.value.name,
    },
  };
}

export const computeSurfacePreview = withStorageErrors(
  "computeSurfacePreview",
  computeSurfacePreviewImpl,
);

async function saveSurfaceImpl(
  projectId: string,
  datasetId: string,
  heightKind: HeightKind,
  parameters: SurfaceParameters,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<SurfaceRecord>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId, datasetId, actor, "saveSurface", dbInstance,
  );
  if (!scope.ok) return scope;
  return dbInstance.transaction(
    "rw",
    [
      dbInstance.projects,
      dbInstance.datasets,
      dbInstance.memberships,
      dbInstance.points,
      dbInstance.surfaces,
      dbInstance.syncOutbox,
      dbInstance.auditLog,
    ],
    async (): Promise<ValidationResult<SurfaceRecord>> => {
      const membership = await requireMembershipInTransaction(
        dbInstance, projectId, datasetId, actor, "saveSurface",
      );
      if (!membership.ok) return membership;
      const dataset = await dbInstance.datasets.get(datasetId);
      if (dataset === undefined || dataset.projectId !== projectId) {
        return {
          ok: false,
          errors: [`dataset ${datasetId} not found in project ${projectId}`],
        };
      }
      const judged = await judge(
        dbInstance, projectId, dataset, heightKind, parameters,
      );
      if (!judged.ok) return judged;
      const computation = judged.value;
      const surface: SurfaceRecord = {
        id: crypto.randomUUID(),
        projectId,
        datasetId,
        datasetVersion: computation.datasetVersion,
        crs: computation.crs,
        heightKind: computation.heightKind,
        parameters: computation.parameters,
        points: computation.points,
        triangles: computation.triangles,
        excluded: computation.excluded,
        summary: computation.summary,
        createdBy: actor,
        createdAt: now(),
      };
      const problems = validateSurfaceShape(surface);
      if (problems.length > 0) {
        return {
          ok: false,
          errors: [
            `surface record is internally inconsistent: ${problems.join("; ")}`,
          ],
        };
      }
      await dbInstance.surfaces.add(surface);
      await writeSyncHook(dbInstance, {
        projectId,
        datasetId,
        actorId: actor,
        action: "surface.save",
        entity: "surfaces",
        recordId: surface.id,
        intents: [
          {
            entity: "surfaces",
            recordId: surface.id,
            datasetId,
            datasetVersion: surface.datasetVersion,
          },
        ],
        details: {
          datasetVersion: surface.datasetVersion,
          crs: surface.crs,
          heightKind: surface.heightKind,
          usedCount: surface.summary.usedCount,
          excludedCount: surface.summary.excludedCount,
          triangleCount: surface.summary.triangleCount,
        },
        at: surface.createdAt,
      });
      return { ok: true, value: surface };
    },
  );
}

export const saveSurface = withStorageErrors(
  "saveSurface",
  saveSurfaceImpl,
);

async function toViews<T extends SurfaceSummaryView>(
  dbInstance: SurvemDb,
  projectId: string,
  surfaces: T[],
): Promise<Array<Omit<SurfaceView, "surface"> & { surface: T }>> {
  const project = await dbInstance.projects.get(projectId);
  const datasetIds = [...new Set(surfaces.map((s) => s.datasetId))];
  const datasets = await dbInstance.datasets.bulkGet(datasetIds);
  const byId = new Map(
    datasets
      .filter((d): d is Dataset => d !== undefined)
      .map((d) => [d.id, d]),
  );
  return surfaces.map((surface) => {
    const dataset = byId.get(surface.datasetId);
    return {
      surface,
      stale: isSurfaceStale(surface, dataset?.version ?? null),
      currentDatasetVersion: dataset?.version ?? null,
      archived:
        project?.status === "archived" ||
        dataset?.status === "archived",
    };
  });
}

/** History for one dataset, newest first (D-203). */
async function listSurfacesImpl(
  projectId: string,
  datasetId: string,
  options: ListOptions = {},
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<SurfaceView[]>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId, datasetId, actor, "viewSurface", dbInstance,
  );
  if (!scope.ok) return scope;
  const validated = validateListOptions(options);
  if (!validated.ok) return validated;
  const rows = await dbInstance.surfaces
    .where("[datasetId+createdAt]")
    .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
    .reverse()
    .offset(validated.offset)
    .limit(validated.limit)
    .toArray();
  return {
    ok: true,
    value: await toViews(dbInstance, projectId, rows.map(summarize)),
  };
}

export const listSurfaces = withStorageErrors(
  "listSurfaces",
  listSurfacesImpl,
);

async function getSurfaceImpl(
  projectId: string,
  datasetId: string,
  surfaceId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<SurfaceDetailView>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId, datasetId, actor, "viewSurface", dbInstance,
  );
  if (!scope.ok) return scope;
  const surface = await dbInstance.surfaces.get(surfaceId);
  if (
    surface === undefined ||
    surface.datasetId !== datasetId ||
    surface.projectId !== projectId
  ) {
    return {
      ok: false,
      errors: [`surface ${surfaceId} not found in dataset ${datasetId}`],
    };
  }
  const [view] = await toViews(dbInstance, projectId, [surface]);
  return { ok: true, value: view as SurfaceDetailView };
}

export const getSurface = withStorageErrors(
  "getSurface",
  getSurfaceImpl,
);

/**
 * Latest surface for a dataset, no gate of its own: QA
 * (D-206) calls this inside its snapshot transaction after
 * its own scope gate, exactly like `readLatestStakeoutRun`.
 * Deterministic latest: (createdAt, id). Insane-timestamp
 * surfaces are poison and never become "latest". Reverse
 * cursor over `[datasetId+createdAt]`, stopping once
 * createdAt drops below the best sane stamp.
 */
export async function readLatestSurface(
  dbInstance: SurvemDb,
  datasetId: string,
): Promise<SurfaceRecord | null> {
  const nowMs = Date.now();
  let latest: SurfaceRecord | null = null;
  await dbInstance.surfaces
    .where("[datasetId+createdAt]")
    .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
    .reverse()
    .until(
      (surface) =>
        latest !== null && surface.createdAt < latest.createdAt,
    )
    .each((surface) => {
      if (!isSaneSurfaceTimestamp(surface.createdAt, nowMs)) return;
      if (
        latest === null ||
        surface.createdAt > latest.createdAt ||
        (surface.createdAt === latest.createdAt &&
          surface.id > latest.id)
      ) {
        latest = surface;
      }
    });
  return latest;
}
