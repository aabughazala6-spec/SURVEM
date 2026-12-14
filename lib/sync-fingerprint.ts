/**
 * Content fingerprints — SURVEM-PS-10 review fixes (M1).
 *
 * A dataset fingerprint covers metadata, entity counts AND a
 * hash of every scoped record's content, so a same-id dataset
 * whose records differ (point coordinates, QA resolution,
 * import status, traverse applied state, …) can never read as
 * identical, and both-sides content movement at equal version
 * is a conflict. `updatedAt` is excluded everywhere (a clock
 * never judges, §5.1.8; the cloud trigger rewrites it), as are
 * local transport fields (`syncedAt`, `localOnly`).
 */

import type { Dataset, Project } from "./types";

export interface DatasetEntityCounts {
  points: number;
  observations: number;
  imports: number;
  traverses: number;
  levelingRuns: number;
  qaRuns: number;
  qaIssues: number;
  exports: number;
}

export const EMPTY_DATASET_COUNTS: DatasetEntityCounts = {
  points: 0,
  observations: 0,
  imports: 0,
  traverses: 0,
  levelingRuns: 0,
  qaRuns: 0,
  qaIssues: 0,
  exports: 0,
};

function fnv(text: string, seed: number): string {
  let h = seed;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function hash64(text: string): string {
  return `${fnv(text, 0x811c9dc5)}${fnv(text, 0x01000193)}`;
}

const VOLATILE_KEYS = new Set(["updatedAt", "syncedAt", "localOnly"]);

/** Sorted-key cache by record shape (50k same-shape records
 *  must not re-sort keys per record — AC-09 prepare bar). */
const sortedKeysCache = new Map<string, string[]>();

function sortedKeys(row: Record<string, unknown>): string[] {
  const raw = Object.keys(row);
  const signature = raw.join("\u0001");
  let cached = sortedKeysCache.get(signature);
  if (cached === undefined) {
    cached = raw.filter((key) => !VOLATILE_KEYS.has(key)).sort();
    if (sortedKeysCache.size < 256) sortedKeysCache.set(signature, cached);
  }
  return cached.filter((key) => row[key] !== undefined);
}

function canonicalValue(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) {
    return `[${value.map(canonicalValue).join(",")}]`;
  }
  if (typeof value === "object") {
    const row = value as Record<string, unknown>;
    const keys = sortedKeys(row);
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonicalValue(row[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Hash of one local-shaped record's content (clock-blind). */
export function recordContentHash(record: unknown): string {
  return hash64(canonicalValue(record));
}

/**
 * Stable fingerprint of dataset metadata + counts + record
 * content hashes. Excludes `version` (judged separately,
 * D-110) and every clock. Content hashes are sorted so record
 * order never matters; the entity prefix keeps a point and an
 * observation with equal fields distinct.
 */
export function datasetFingerprint(
  dataset: Pick<
    Dataset,
    "name" | "type" | "status" | "ownerId" | "source" | "crs"
  >,
  counts: DatasetEntityCounts,
  contentHashes: readonly string[] = [],
): string {
  const canonical = JSON.stringify({
    name: dataset.name,
    type: dataset.type,
    status: dataset.status,
    ownerId: dataset.ownerId,
    source: dataset.source,
    crs: dataset.crs ?? null,
    counts,
    content: [...contentHashes].sort(),
  });
  return hash64(canonical);
}

/** Project metadata fingerprint (M1: project-level conflicts). */
export function projectFingerprint(
  project: Pick<Project, "name" | "description" | "status" | "createdBy">,
): string {
  return hash64(
    canonicalValue({
      name: project.name,
      description: project.description ?? null,
      status: project.status,
      createdBy: project.createdBy,
    }),
  );
}
