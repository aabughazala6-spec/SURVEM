/**
 * Volume queries — SURVEM-PS-17 (split from
 * lib/volume-records.ts by the 500-line rule): selectable
 * project surfaces for the pickers, and the ungated latest
 * read QA uses inside its snapshot transaction.
 */
import Dexie from "dexie";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import { resolveActingUserId } from "./permissions";
import { withStorageErrors } from "./storage-errors";
import type { Dataset } from "./types";
import type { ValidationResult } from "./validation";
import type { VolumeSurfaceOption } from "./volume-records";
import { VOLUME_SURFACE_OPTION_CAP } from "./volume-records";
import {
  isSaneVolumeTimestamp,
  type VolumeRecord,
} from "./volume-types";

/**
 * Selectable saved surfaces across the project (base and
 * comparison pickers), newest first, capped declared.
 */
async function listVolumeSurfaceOptionsImpl(
  projectId: string,
  datasetId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<
  ValidationResult<{
    options: VolumeSurfaceOption[];
    truncated: boolean;
  }>
> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId, datasetId, actor, "viewVolume", dbInstance,
  );
  if (!scope.ok) return scope;
  const surfaces = await dbInstance.surfaces
    .where("projectId")
    .equals(projectId)
    .toArray();
  // Poisoned local surfaces (m1 pattern) never crash the
  // picker: rows without a finite summary/stamp are
  // filtered from the options, declared by omission from
  // a picker that could not label them honestly.
  const usable = surfaces.filter(
    (surface) =>
      surface.summary !== null &&
      typeof surface.summary === "object" &&
      Number.isFinite(surface.summary.usedCount) &&
      Number.isFinite(surface.createdAt),
  );
  usable.sort(
    (a, b) =>
      b.createdAt - a.createdAt ||
      (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
  );
  const truncated = usable.length > VOLUME_SURFACE_OPTION_CAP;
  const page = usable.slice(0, VOLUME_SURFACE_OPTION_CAP);
  const datasetIds = [...new Set(page.map((s) => s.datasetId))];
  const datasets = await dbInstance.datasets.bulkGet(datasetIds);
  const byId = new Map(
    datasets
      .filter((d): d is Dataset => d !== undefined)
      .map((d) => [d.id, d]),
  );
  const project = await dbInstance.projects.get(projectId);
  return {
    ok: true,
    value: {
      truncated,
      options: page.map((surface) => {
        const dataset = byId.get(surface.datasetId);
        return {
          surfaceId: surface.id,
          datasetId: surface.datasetId,
          datasetName: dataset?.name ?? surface.datasetId,
          datasetVersion: surface.datasetVersion,
          crs: surface.crs,
          heightKind: surface.heightKind,
          usedCount: surface.summary.usedCount,
          createdAt: surface.createdAt,
          archived:
            project?.status === "archived" ||
            dataset?.status === "archived",
        };
      }),
    },
  };
}

export const listVolumeSurfaceOptions = withStorageErrors(
  "listVolumeSurfaceOptions",
  listVolumeSurfaceOptionsImpl,
);

/**
 * Latest volume touching a dataset, no gate of its own: QA
 * (D-223) calls this inside its snapshot transaction after
 * its own scope gate, exactly like `readLatestSurface`.
 * Deterministic latest: (createdAt, id). Insane-timestamp
 * volumes are poison and never become "latest".
 */
export async function readLatestVolumeForDataset(
  dbInstance: SurvemDb,
  datasetId: string,
  projectId?: string,
): Promise<VolumeRecord | null> {
  const nowMs = Date.now();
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
  let latest: VolumeRecord | null = null;
  for (const volume of [...baseSide, ...comparisonSide]) {
    // Review m6: a poisoned row naming this dataset from
    // another project is not this project's evidence.
    if (projectId !== undefined && volume.projectId !== projectId) {
      continue;
    }
    if (!isSaneVolumeTimestamp(volume.createdAt, nowMs)) continue;
    if (
      latest === null ||
      volume.createdAt > latest.createdAt ||
      (volume.createdAt === latest.createdAt && volume.id > latest.id)
    ) {
      latest = volume;
    }
  }
  return latest;
}
