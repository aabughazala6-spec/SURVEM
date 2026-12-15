/**
 * Volume record converters — SURVEM-PS-17 P-03
 * (D-220/D-221, migration 0010).
 *
 * The SurfaceRecord pattern (camelCase<->snake_case,
 * epoch-ms<->timestamptz, closed enums refused by name)
 * PLUS full internal-consistency validation in both
 * directions (lib/volume-validate.ts): method/field
 * pairing, approval-mark shape and version binding,
 * result arithmetic, the fragment cap. A poisoned cloud
 * row is refused by name here and never reaches the
 * panel; a poisoned local row is refused before it can
 * push. Migration 0010 carries matching CHECKs and a
 * trigger for the rules that need other rows (both
 * surfaces exist in the named project, CRS/height-kind
 * match, approval marks verify against review_records).
 */
import {
  isSaneVolumeTimestamp,
  type VolumeRecord,
} from "./volume-types";
import { validateVolumeShape } from "./volume-validate";
import {
  asCloudRow,
  cloneJson,
  epochToIso,
  isoToEpoch,
  reqString,
  type CloudRow,
} from "./sync-convert-shared";
import { SyncError } from "./sync-types";

function fail(
  direction: "local" | "cloud",
  recordId: string | undefined,
  problem: string,
): never {
  throw new SyncError(
    direction === "local" ? "invalid-local-record" : "invalid-cloud-record",
    `volumes record${recordId !== undefined ? ` ${recordId}` : ""} cannot sync: ${problem}`,
    {
      entity: "volumes",
      ...(recordId !== undefined ? { recordId } : {}),
    },
  );
}

function validatedVolume(
  direction: "local" | "cloud",
  volume: VolumeRecord,
): VolumeRecord {
  const problems = validateVolumeShape(volume);
  if (problems.length > 0) {
    fail(direction, volume.id, problems.join("; "));
  }
  if (!isSaneVolumeTimestamp(volume.createdAt, Date.now())) {
    fail(
      direction,
      volume.id,
      "createdAt is outside the declared timestamp sanity bounds (before 2020, or future beyond the 48h clock-skew allowance) — refused by name, never derived from",
    );
  }
  return volume;
}

export function volumeRecordToCloud(record: VolumeRecord): CloudRow {
  const id = reqString("local", "volumes", undefined, "id", record.id);
  const volume = validatedVolume("local", record);
  return {
    id,
    project_id: volume.projectId,
    dataset_id: volume.datasetId,
    method: volume.method,
    purpose: volume.purpose,
    base_surface_id: volume.baseSurfaceId,
    base_dataset_id: volume.baseDatasetId,
    base_dataset_version: volume.baseDatasetVersion,
    comparison_surface_id: volume.comparisonSurfaceId,
    comparison_dataset_id: volume.comparisonDatasetId,
    comparison_dataset_version: volume.comparisonDatasetVersion,
    datum_level_m: volume.datumLevelM,
    crs: volume.crs,
    height_kind: volume.heightKind,
    unknown_height_basis: volume.unknownHeightBasis,
    base_approval: cloneJson(
      "local", "volumes", id, "baseApproval", volume.baseApproval,
    ),
    comparison_approval: cloneJson(
      "local", "volumes", id, "comparisonApproval",
      volume.comparisonApproval,
    ),
    results: cloneJson(
      "local", "volumes", id, "results", volume.results,
    ),
    created_by: volume.createdBy,
    created_at: epochToIso("volumes", id, "createdAt", volume.createdAt),
  };
}

export function volumeRecordFromCloud(value: unknown): VolumeRecord {
  const row = asCloudRow("volumes", value);
  const id = reqString("cloud", "volumes", undefined, "id", row.id);
  const optString = (field: string, raw: unknown): string | null =>
    raw === null || raw === undefined
      ? null
      : reqString("cloud", "volumes", id, field, raw);
  const volume: VolumeRecord = {
    id,
    projectId: reqString(
      "cloud", "volumes", id, "project_id", row.project_id,
    ),
    datasetId: reqString(
      "cloud", "volumes", id, "dataset_id", row.dataset_id,
    ),
    method: reqString(
      "cloud", "volumes", id, "method", row.method,
    ) as VolumeRecord["method"],
    purpose: reqString(
      "cloud", "volumes", id, "purpose", row.purpose,
    ) as VolumeRecord["purpose"],
    baseSurfaceId: reqString(
      "cloud", "volumes", id, "base_surface_id", row.base_surface_id,
    ),
    baseDatasetId: reqString(
      "cloud", "volumes", id, "base_dataset_id", row.base_dataset_id,
    ),
    baseDatasetVersion: row.base_dataset_version as number,
    comparisonSurfaceId: optString(
      "comparison_surface_id", row.comparison_surface_id,
    ),
    comparisonDatasetId: optString(
      "comparison_dataset_id", row.comparison_dataset_id,
    ),
    comparisonDatasetVersion:
      (row.comparison_dataset_version as number | null) ?? null,
    datumLevelM: (row.datum_level_m as number | null) ?? null,
    crs: reqString("cloud", "volumes", id, "crs", row.crs),
    heightKind: reqString(
      "cloud", "volumes", id, "height_kind", row.height_kind,
    ) as VolumeRecord["heightKind"],
    unknownHeightBasis: row.unknown_height_basis as boolean,
    baseApproval: cloneJson(
      "cloud", "volumes", id, "base_approval",
      row.base_approval as VolumeRecord["baseApproval"],
    ),
    comparisonApproval: cloneJson(
      "cloud", "volumes", id, "comparison_approval",
      (row.comparison_approval ??
        null) as VolumeRecord["comparisonApproval"],
    ),
    results: cloneJson(
      "cloud", "volumes", id, "results",
      row.results as VolumeRecord["results"],
    ),
    createdBy: reqString(
      "cloud", "volumes", id, "created_by", row.created_by,
    ),
    createdAt: isoToEpoch("volumes", id, "created_at", row.created_at),
  };
  return validatedVolume("cloud", volume);
}
