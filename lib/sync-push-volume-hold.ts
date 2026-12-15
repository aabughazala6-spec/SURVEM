/**
 * Absent-0010 dependent-record hold — SURVEM-PS-17 P-03
 * (D-221, surface P-07 m4 pattern).
 *
 * With migration 0010 absent, the widened cloud CHECKs do
 * not exist yet: a QA `volume-consistency` issue, a
 * `volume-records` export or a `volume` report would hit
 * the old CHECK and fail its whole push batch. This
 * helper names exactly those records so the push loop can
 * hold them pending by name while the rest of the batch
 * pushes. Split from lib/sync-push.ts by the 500-line
 * rule.
 */
import type { SyncEntity } from "./sync-types";

/** Why this record depends on 0010, or null when it does not. */
export function volumeDependentLabel(
  entity: SyncEntity,
  record: unknown,
): string | null {
  if (record === null || typeof record !== "object") return null;
  const fields = record as {
    checkId?: string;
    kind?: string;
    reportType?: string;
  };
  if (entity === "qaIssues" && fields.checkId === "volume-consistency") {
    return "QA volume-consistency issue";
  }
  if (entity === "exports" && fields.kind === "volume-records") {
    return "volume-records export";
  }
  if (entity === "reports" && fields.reportType === "volume") {
    return "volume report";
  }
  return null;
}

export function volumeHoldReason(what: string): string {
  return (
    `cloud volumes table does not exist yet (migration 0010 ` +
    `has not been applied — owner step); this ${what} stays pending ` +
    `locally until 0010 widens the cloud CHECKs`
  );
}

/**
 * Volume prerequisite hold — PS-17 review M3 (the
 * reviewRecords P-07 M6 pattern): a volume whose surfaces
 * or approval review records have not landed cloud-side
 * yet (e.g. surfaces created by another user who has not
 * synced), or whose base/comparison dataset is archived
 * in the cloud (the 0010 RLS freeze would refuse the
 * insert), is HELD BY NAME — never a whole-batch FK/RLS
 * failure that blocks every other record. The creators
 * sync first / the dataset is unarchived, and the volume
 * lands on a later sync.
 */
export interface VolumePrerequisiteContext {
  /** True when the named record is cloud-side or was
   *  confirmed earlier in this push run. */
  landed: (entity: "surfaces" | "reviewRecords", id: string) => boolean;
  /** Cloud status of a dataset, undefined when unknown. */
  cloudDatasetStatus: (datasetId: string) => string | undefined;
}

export function volumePrerequisiteHoldReason(
  record: unknown,
  context: VolumePrerequisiteContext,
): string | null {
  if (record === null || typeof record !== "object") return null;
  const volume = record as {
    id?: string;
    baseSurfaceId?: string;
    comparisonSurfaceId?: string | null;
    baseDatasetId?: string;
    comparisonDatasetId?: string | null;
    baseApproval?: { status?: string; recordId?: string | null };
    comparisonApproval?: {
      status?: string;
      recordId?: string | null;
    } | null;
  };
  const surfaces: Array<[string, string | null | undefined]> = [
    ["base", volume.baseSurfaceId],
    ["comparison", volume.comparisonSurfaceId],
  ];
  for (const [side, surfaceId] of surfaces) {
    if (
      surfaceId !== null &&
      surfaceId !== undefined &&
      !context.landed("surfaces", surfaceId)
    ) {
      return `volume ${volume.id ?? ""} held: its ${side} surface ${surfaceId} has not landed in the cloud yet — the surface creator must sync first; the volume stays pending, nothing else is blocked`;
    }
  }
  const marks: Array<
    [string, { status?: string; recordId?: string | null } | null | undefined]
  > = [
    ["base", volume.baseApproval],
    ["comparison", volume.comparisonApproval],
  ];
  for (const [side, mark] of marks) {
    if (
      mark?.status === "approved" &&
      mark.recordId !== null &&
      mark.recordId !== undefined &&
      !context.landed("reviewRecords", mark.recordId)
    ) {
      return `volume ${volume.id ?? ""} held: its ${side} approval review record ${mark.recordId} has not landed in the cloud yet — the approver must sync first; the volume stays pending, nothing else is blocked`;
    }
  }
  const datasets: Array<[string, string | null | undefined]> = [
    ["base", volume.baseDatasetId],
    ["comparison", volume.comparisonDatasetId],
  ];
  for (const [side, datasetId] of datasets) {
    if (
      datasetId !== null &&
      datasetId !== undefined &&
      context.cloudDatasetStatus(datasetId) === "archived"
    ) {
      return `volume ${volume.id ?? ""} held: its ${side} dataset ${datasetId} is archived in the cloud — child writes are frozen and refused by name (FR-11); unarchive and sync as admin to lift it, the volume stays pending`;
    }
  }
  return null;
}
