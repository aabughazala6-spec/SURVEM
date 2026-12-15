/**
 * Surface record converters — SURVEM-PS-16 P-03 (D-203/D-204,
 * migration 0009).
 *
 * The StakeoutRun pattern (camelCase<->snake_case,
 * epoch-ms<->timestamptz, closed enums refused by name) PLUS
 * full internal-consistency validation in both directions
 * (lib/surface-validate.ts): snapshot shapes, stored ordering,
 * summary recomputed from the snapshot, the D-210 cap, and
 * triangulation integrity. A poisoned cloud row is refused by
 * name here and never reaches the panel; a poisoned local row
 * is refused before it can push. Migration 0009 carries
 * matching CHECKs and a trigger for the rules that need other
 * rows (dataset exists in the named project, version not from
 * the future, declared projected CRS matches the dataset's).
 */
import {
  isSaneSurfaceTimestamp,
  type SurfaceRecord,
} from "./surface-types";
import { validateSurfaceShape } from "./surface-validate";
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
    `surfaces record${recordId !== undefined ? ` ${recordId}` : ""} cannot sync: ${problem}`,
    {
      entity: "surfaces",
      ...(recordId !== undefined ? { recordId } : {}),
    },
  );
}

function validatedSurface(
  direction: "local" | "cloud",
  surface: SurfaceRecord,
): SurfaceRecord {
  const problems = validateSurfaceShape(surface);
  if (problems.length > 0) {
    fail(direction, surface.id, problems.join("; "));
  }
  if (!isSaneSurfaceTimestamp(surface.createdAt, Date.now())) {
    fail(
      direction,
      surface.id,
      "createdAt is outside the declared timestamp sanity bounds (before 2020, or future beyond the 48h clock-skew allowance) — refused by name, never derived from",
    );
  }
  return surface;
}

export function surfaceRecordToCloud(record: SurfaceRecord): CloudRow {
  const id = reqString("local", "surfaces", undefined, "id", record.id);
  const surface = validatedSurface("local", record);
  return {
    id,
    project_id: surface.projectId,
    dataset_id: surface.datasetId,
    dataset_version: surface.datasetVersion,
    crs: surface.crs,
    height_kind: surface.heightKind,
    parameters: cloneJson(
      "local", "surfaces", id, "parameters", surface.parameters,
    ),
    points: cloneJson("local", "surfaces", id, "points", surface.points),
    triangles: cloneJson(
      "local", "surfaces", id, "triangles", surface.triangles,
    ),
    excluded: cloneJson(
      "local", "surfaces", id, "excluded", surface.excluded,
    ),
    summary: cloneJson("local", "surfaces", id, "summary", surface.summary),
    created_by: surface.createdBy,
    created_at: epochToIso("surfaces", id, "createdAt", surface.createdAt),
  };
}

export function surfaceRecordFromCloud(value: unknown): SurfaceRecord {
  const row = asCloudRow("surfaces", value);
  const id = reqString("cloud", "surfaces", undefined, "id", row.id);
  const surface: SurfaceRecord = {
    id,
    projectId: reqString(
      "cloud", "surfaces", id, "project_id", row.project_id,
    ),
    datasetId: reqString(
      "cloud", "surfaces", id, "dataset_id", row.dataset_id,
    ),
    datasetVersion: row.dataset_version as number,
    crs: reqString("cloud", "surfaces", id, "crs", row.crs),
    heightKind: reqString(
      "cloud", "surfaces", id, "height_kind", row.height_kind,
    ) as SurfaceRecord["heightKind"],
    parameters: cloneJson(
      "cloud", "surfaces", id, "parameters",
      row.parameters as SurfaceRecord["parameters"],
    ),
    points: cloneJson(
      "cloud", "surfaces", id, "points",
      row.points as SurfaceRecord["points"],
    ),
    triangles: cloneJson(
      "cloud", "surfaces", id, "triangles",
      row.triangles as SurfaceRecord["triangles"],
    ),
    excluded: cloneJson(
      "cloud", "surfaces", id, "excluded",
      row.excluded as SurfaceRecord["excluded"],
    ),
    summary: cloneJson(
      "cloud", "surfaces", id, "summary",
      row.summary as SurfaceRecord["summary"],
    ),
    createdBy: reqString(
      "cloud", "surfaces", id, "created_by", row.created_by,
    ),
    createdAt: isoToEpoch("surfaces", id, "created_at", row.created_at),
  };
  return validatedSurface("cloud", surface);
}
