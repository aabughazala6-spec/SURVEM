/**
 * Volume application layer — SURVEM-PS-17 P-03 (§3.3,
 * D-212–D-225).
 *
 * `computeVolumePreview` writes nothing (any member,
 * D-222); `saveVolume` recomputes INSIDE one transaction
 * that re-reads membership, role, project, both datasets,
 * both surfaces and the review records — then judges the
 * pure engine against that in-transaction picture, so a
 * concurrent archive cannot slip a stale judgement past
 * the write (PS-13 M6 pattern). The record, its outbox
 * intent and its `volume.save` audit row land atomically
 * (D-221). Saving bumps no dataset version (D-73 pattern)
 * and there is deliberately no update/delete function
 * (D-220).
 *
 * Scope: the panel/report/export live in the BASE
 * surface's dataset workspace (primary scope, stakeout
 * pattern); the comparison surface may live in any dataset
 * of the same project (D-212). History reads touch both
 * sides: a volume is listed in its base dataset and in
 * its comparison dataset.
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
import { withStorageErrors } from "./storage-errors";
import type { SurfaceRecord } from "./surface-types";
import { validateSurfaceShape } from "./surface-validate";
import { writeSyncHook } from "./sync-hooks";
import { now } from "./time";
import type { Dataset } from "./types";
import type { ValidationResult } from "./validation";
import { computeVolume, isVolumeStale } from "./volume-engine";
import {
  isSaneVolumeTimestamp,
  type VolumeComputation,
  type VolumePurpose,
  type VolumeRecord,
} from "./volume-types";
import { validateVolumeShape } from "./volume-validate";

export interface VolumeRequest {
  baseSurfaceId: string;
  /** Null = datum-plane method (D-213). */
  comparisonSurfaceId: string | null;
  datumLevelM: number | null;
  purpose: VolumePurpose;
}

export interface VolumePreview {
  computation: VolumeComputation;
  baseSurfaceId: string;
  baseDatasetId: string;
  baseDatasetVersion: number;
  comparisonSurfaceId: string | null;
  comparisonDatasetId: string | null;
  comparisonDatasetVersion: number | null;
  baseApproval: ApprovalMark;
  comparisonApproval: ApprovalMark | null;
}

/** A stored volume plus derived staleness (D-220). */
export interface VolumeView {
  volume: VolumeRecord;
  /**
   * Internal-consistency problems (review m1): non-empty
   * for a poisoned local row. Such a view is DECLARED in
   * history as invalid and filtered from report/export
   * source lists — it never crashes a list and never
   * displays as a quantity.
   */
  problems: string[];
  stale: boolean;
  currentBaseDatasetVersion: number | null;
  currentComparisonDatasetVersion: number | null;
  /** Project or either dataset is archived now (D-225). */
  archived: boolean;
}

/** One selectable saved surface for the volume panel. */
export interface VolumeSurfaceOption {
  surfaceId: string;
  datasetId: string;
  datasetName: string;
  datasetVersion: number;
  crs: string;
  heightKind: SurfaceRecord["heightKind"];
  usedCount: number;
  createdAt: number;
  archived: boolean;
}

/** Declared panel option cap (newest first). */
export const VOLUME_SURFACE_OPTION_CAP = 500;

interface Judged {
  preview: VolumePreview;
  base: SurfaceRecord;
  comparison: SurfaceRecord | null;
}

async function judge(
  dbInstance: SurvemDb,
  projectId: string,
  datasetId: string,
  request: VolumeRequest,
): Promise<ValidationResult<Judged>> {
  const project = await dbInstance.projects.get(projectId);
  const base = await dbInstance.surfaces.get(request.baseSurfaceId);
  if (
    base === undefined ||
    base.projectId !== projectId ||
    base.datasetId !== datasetId
  ) {
    return {
      ok: false,
      errors: [
        `surface ${request.baseSurfaceId} not found in dataset ${datasetId}`,
      ],
    };
  }
  let comparison: SurfaceRecord | null = null;
  if (request.comparisonSurfaceId !== null) {
    const found = await dbInstance.surfaces.get(
      request.comparisonSurfaceId,
    );
    if (found === undefined || found.projectId !== projectId) {
      return {
        ok: false,
        errors: [
          `surface ${request.comparisonSurfaceId} not found in project ${projectId}`,
        ],
      };
    }
    comparison = found;
  }
  for (const surface of [base, comparison]) {
    if (surface === null) continue;
    const problems = validateSurfaceShape(surface);
    if (problems.length > 0) {
      return {
        ok: false,
        errors: [
          `surface record is internally inconsistent: ${problems.join("; ")}`,
        ],
      };
    }
  }
  const baseDataset = await dbInstance.datasets.get(base.datasetId);
  const comparisonDataset =
    comparison === null
      ? undefined
      : await dbInstance.datasets.get(comparison.datasetId);
  if (
    baseDataset === undefined ||
    baseDataset.projectId !== projectId ||
    (comparison !== null &&
      (comparisonDataset === undefined ||
        comparisonDataset.projectId !== projectId))
  ) {
    return {
      ok: false,
      errors: [
        `volume-input-invalid: a surface dataset is missing from project ${projectId}`,
      ],
    };
  }
  const judged = computeVolume({
    base,
    comparison,
    datumLevelM: request.datumLevelM,
    purpose: request.purpose,
    projectArchived: project?.status === "archived",
    baseDatasetArchived: baseDataset.status === "archived",
    comparisonDatasetArchived:
      comparisonDataset?.status === "archived",
  });
  if (!judged.ok) return { ok: false, errors: [judged.refusal.message] };
  const baseApproval = await readApprovalMark(
    dbInstance,
    base.datasetId,
    base.datasetVersion,
  );
  const comparisonApproval =
    comparison === null
      ? null
      : await readApprovalMark(
          dbInstance,
          comparison.datasetId,
          comparison.datasetVersion,
        );
  return {
    ok: true,
    value: {
      base,
      comparison,
      preview: {
        computation: judged.value,
        baseSurfaceId: base.id,
        baseDatasetId: base.datasetId,
        baseDatasetVersion: base.datasetVersion,
        comparisonSurfaceId: comparison?.id ?? null,
        comparisonDatasetId: comparison?.datasetId ?? null,
        comparisonDatasetVersion: comparison?.datasetVersion ?? null,
        baseApproval,
        comparisonApproval,
      },
    },
  };
}

async function computeVolumePreviewImpl(
  projectId: string,
  datasetId: string,
  request: VolumeRequest,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<VolumePreview>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId, datasetId, actor, "computeVolume", dbInstance,
  );
  if (!scope.ok) return scope;
  const judged = await judge(dbInstance, projectId, datasetId, request);
  if (!judged.ok) return judged;
  return { ok: true, value: judged.value.preview };
}

export const computeVolumePreview = withStorageErrors(
  "computeVolumePreview",
  computeVolumePreviewImpl,
);

async function saveVolumeImpl(
  projectId: string,
  datasetId: string,
  request: VolumeRequest,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<VolumeRecord>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId, datasetId, actor, "saveVolume", dbInstance,
  );
  if (!scope.ok) return scope;
  return dbInstance.transaction(
    "rw",
    [
      dbInstance.projects,
      dbInstance.datasets,
      dbInstance.memberships,
      dbInstance.surfaces,
      dbInstance.reviewRecords,
      dbInstance.volumes,
      dbInstance.syncOutbox,
      dbInstance.auditLog,
    ],
    async (): Promise<ValidationResult<VolumeRecord>> => {
      const membership = await requireMembershipInTransaction(
        dbInstance, projectId, datasetId, actor, "saveVolume",
      );
      if (!membership.ok) return membership;
      const judged = await judge(
        dbInstance, projectId, datasetId, request,
      );
      if (!judged.ok) return judged;
      const { preview } = judged.value;
      const computation = preview.computation;
      const volume: VolumeRecord = {
        id: crypto.randomUUID(),
        projectId,
        datasetId,
        method: computation.method,
        purpose: computation.purpose,
        baseSurfaceId: preview.baseSurfaceId,
        baseDatasetId: preview.baseDatasetId,
        baseDatasetVersion: preview.baseDatasetVersion,
        comparisonSurfaceId: preview.comparisonSurfaceId,
        comparisonDatasetId: preview.comparisonDatasetId,
        comparisonDatasetVersion: preview.comparisonDatasetVersion,
        datumLevelM: computation.datumLevelM,
        crs: computation.crs,
        heightKind: computation.heightKind,
        unknownHeightBasis: computation.unknownHeightBasis,
        baseApproval: preview.baseApproval,
        comparisonApproval: preview.comparisonApproval,
        results: computation.results,
        createdBy: actor,
        createdAt: now(),
      };
      const problems = validateVolumeShape(volume);
      if (problems.length > 0) {
        return {
          ok: false,
          errors: [
            `volume record is internally inconsistent: ${problems.join("; ")}`,
          ],
        };
      }
      await dbInstance.volumes.add(volume);
      await writeSyncHook(dbInstance, {
        projectId,
        datasetId,
        actorId: actor,
        action: "volume.save",
        entity: "volumes",
        recordId: volume.id,
        intents: [
          {
            entity: "volumes",
            recordId: volume.id,
            datasetId,
            datasetVersion: volume.baseDatasetVersion,
          },
        ],
        details: {
          method: volume.method,
          purpose: volume.purpose,
          baseSurfaceId: volume.baseSurfaceId,
          comparisonSurfaceId: volume.comparisonSurfaceId,
          datumLevelM: volume.datumLevelM,
          crs: volume.crs,
          heightKind: volume.heightKind,
          unknownHeightBasis: volume.unknownHeightBasis,
          cutM3: volume.results.cutM3,
          fillM3: volume.results.fillM3,
          netM3: volume.results.netM3,
        },
        at: volume.createdAt,
      });
      return { ok: true, value: volume };
    },
  );
}

export const saveVolume = withStorageErrors(
  "saveVolume",
  saveVolumeImpl,
);

async function toViews(
  dbInstance: SurvemDb,
  projectId: string,
  volumes: VolumeRecord[],
): Promise<VolumeView[]> {
  const project = await dbInstance.projects.get(projectId);
  const datasetIds = [
    ...new Set(
      volumes.flatMap((volume) =>
        [volume.baseDatasetId, volume.comparisonDatasetId].filter(
          (id): id is string => typeof id === "string" && id.length > 0,
        ),
      ),
    ),
  ];
  const datasets = await dbInstance.datasets.bulkGet(datasetIds);
  const byId = new Map(
    datasets
      .filter((d): d is Dataset => d !== undefined)
      .map((d) => [d.id, d]),
  );
  return volumes.map((volume) => {
    const baseDataset = byId.get(volume.baseDatasetId);
    const comparisonDataset =
      volume.comparisonDatasetId === null
        ? undefined
        : byId.get(volume.comparisonDatasetId);
    const currentBase = baseDataset?.version ?? null;
    const currentComparison = comparisonDataset?.version ?? null;
    return {
      volume,
      problems: validateVolumeShape(volume),
      stale: isVolumeStale(volume, currentBase, currentComparison),
      currentBaseDatasetVersion: currentBase,
      currentComparisonDatasetVersion: currentComparison,
      archived:
        project?.status === "archived" ||
        baseDataset?.status === "archived" ||
        comparisonDataset?.status === "archived",
    };
  });
}

function byNewest(a: VolumeRecord, b: VolumeRecord): number {
  // Poisoned rows (m1) may carry non-finite stamps/ids:
  // sort them deterministically instead of NaN-poisoning
  // the whole history order.
  const stamp = (v: VolumeRecord) =>
    Number.isFinite(v.createdAt) ? v.createdAt : 0;
  const id = (v: VolumeRecord) =>
    typeof v.id === "string" ? v.id : "";
  return (
    stamp(b) - stamp(a) ||
    (id(a) < id(b) ? 1 : id(a) > id(b) ? -1 : 0)
  );
}

/** History touching one dataset (either side), newest first. */
async function listVolumesImpl(
  projectId: string,
  datasetId: string,
  options: ListOptions = {},
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<VolumeView[]>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId, datasetId, actor, "viewVolume", dbInstance,
  );
  if (!scope.ok) return scope;
  const validated = validateListOptions(options);
  if (!validated.ok) return validated;
  const [baseSide, comparisonSide] = await Promise.all([
    dbInstance.volumes
      .where("[datasetId+createdAt]")
      .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
      .toArray(),
    dbInstance.volumes
      .where("[comparisonDatasetId+createdAt]")
      .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
      .toArray(),
  ]);
  const byId = new Map<string, VolumeRecord>();
  for (const volume of [...baseSide, ...comparisonSide]) {
    if (volume.projectId === projectId) byId.set(volume.id, volume);
  }
  const rows = [...byId.values()]
    .sort(byNewest)
    .slice(validated.offset, validated.offset + validated.limit);
  return { ok: true, value: await toViews(dbInstance, projectId, rows) };
}

export const listVolumes = withStorageErrors(
  "listVolumes",
  listVolumesImpl,
);

async function getVolumeImpl(
  projectId: string,
  datasetId: string,
  volumeId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<VolumeView>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId, datasetId, actor, "viewVolume", dbInstance,
  );
  if (!scope.ok) return scope;
  const volume = await dbInstance.volumes.get(volumeId);
  if (
    volume === undefined ||
    volume.projectId !== projectId ||
    (volume.datasetId !== datasetId &&
      volume.comparisonDatasetId !== datasetId)
  ) {
    return {
      ok: false,
      errors: [`volume ${volumeId} not found in dataset ${datasetId}`],
    };
  }
  const [view] = await toViews(dbInstance, projectId, [volume]);
  return { ok: true, value: view as VolumeView };
}

export const getVolume = withStorageErrors("getVolume", getVolumeImpl);

export {
  listVolumeSurfaceOptions,
  readLatestVolumeForDataset,
} from "./volume-queries";
