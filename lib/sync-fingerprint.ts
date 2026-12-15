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
  reports: number;
  reviewRecords: number;
  stakeoutRuns: number;
  surfaces: number;
  volumes: number;
  pointClouds: number;
  cloudProducts: number;
  fieldChecks: number;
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
  reports: 0,
  reviewRecords: 0,
  stakeoutRuns: 0,
  surfaces: 0,
  volumes: 0,
  pointClouds: 0,
  cloudProducts: 0,
  fieldChecks: 0,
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

// `approval` (PS-14 P-07 M4/M5): the mark is derived proof,
// cross-validated on pull and legitimately different between
// the cloud row and the local copy (pre-0007 omission,
// fabricated-proof downgrade). Hashing it would fabricate a
// both-sides conflict on every sync after such a pull; the
// decision records themselves are hashed in full.
const VOLATILE_KEYS = new Set([
  "updatedAt", "syncedAt", "localOnly", "approval",
]);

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

type FingerprintDataset = Pick<
  Dataset,
  "name" | "type" | "status" | "ownerId" | "source" | "crs"
>;

function fingerprintOf(
  dataset: FingerprintDataset,
  counts: Record<string, number>,
  sortedContentHashes: readonly string[],
): string {
  const canonical = JSON.stringify({
    name: dataset.name,
    type: dataset.type,
    status: dataset.status,
    ownerId: dataset.ownerId,
    source: dataset.source,
    crs: dataset.crs ?? null,
    counts,
    content: sortedContentHashes,
  });
  return hash64(canonical);
}

/**
 * Stable fingerprint of dataset metadata + counts + record
 * content hashes. Excludes `version` (judged separately,
 * D-110) and every clock. Content hashes are sorted so record
 * order never matters; the entity prefix keeps a point and an
 * observation with equal fields distinct.
 *
 * FORMULA-STABILITY RULE (PS-13 P-07 B1): a count key added by a
 * later spec is OMITTED while it is zero, so a dataset with no
 * records of the new kind fingerprints byte-identically to the
 * previous app version and its stored last-synced fingerprint
 * stays comparable. Adding `reports: 0` unconditionally changed
 * every stored PS-12-era fingerprint at upgrade and fabricated
 * a both-sides conflict on the first sync with a pending local
 * change. `levelingRuns` is NOT omitted at zero: PS-12 stored
 * fingerprints already include it, and omitting it now would
 * re-break those; the pre-PS-12 era is covered by
 * `legacyDatasetFingerprints` instead. Future entity kinds
 * follow the reports rule from day one.
 */
export function datasetFingerprint(
  dataset: FingerprintDataset,
  counts: DatasetEntityCounts,
  contentHashes: readonly string[] = [],
): string {
  // PS-14 follows the reports rule from day one (B1):
  // reviewRecords is omitted while zero, so a PS-13-era stored
  // fingerprint stays comparable byte-for-byte.
  // PS-15 follows the same rule from day one (B1):
  // stakeoutRuns is omitted while zero, so a PS-14-era stored
  // fingerprint stays comparable byte-for-byte.
  // PS-16 follows the same rule from day one (B1): surfaces
  // is omitted while zero, so a PS-15-era stored fingerprint
  // stays comparable byte-for-byte.
  // PS-17 follows the same rule from day one (B1): volumes
  // is omitted while zero, so a PS-16-era stored fingerprint
  // stays comparable byte-for-byte.
  // PS-18 follows the same rule: fieldChecks omitted while
  // zero, so a PS-17-era stored fingerprint stays comparable.
  // PS-20 follows the same rule: pointClouds/cloudProducts
  // omitted while zero, so a PS-19-era fingerprint stays
  // comparable byte-for-byte.
  const {
    reports, reviewRecords, stakeoutRuns, surfaces, volumes,
    pointClouds, cloudProducts, fieldChecks, ...rest
  } = counts;
  const effective: Record<string, number> = { ...rest };
  if (reports > 0) effective.reports = reports;
  if (reviewRecords > 0) effective.reviewRecords = reviewRecords;
  if (stakeoutRuns > 0) effective.stakeoutRuns = stakeoutRuns;
  if (surfaces > 0) effective.surfaces = surfaces;
  if (volumes > 0) effective.volumes = volumes;
  if (pointClouds > 0) effective.pointClouds = pointClouds;
  if (cloudProducts > 0) effective.cloudProducts = cloudProducts;
  if (fieldChecks > 0) effective.fieldChecks = fieldChecks;
  return fingerprintOf(dataset, effective, [...contentHashes].sort());
}

/**
 * Fingerprints of the SAME state under previous formula eras,
 * for comparison against a stored last-synced fingerprint
 * written by an older app version (PS-13 P-07 B1):
 * - PS-12 era: no `reports` count key, no `reports:` hashes.
 * - pre-PS-12 era: additionally no `levelingRuns` count key and
 *   no `levelingRuns:` hashes (a user upgrading straight from
 *   PS-11 hits the analogous leveling trap).
 * A variant is offered ONLY when the excluded entity count is
 * zero on this side: if this side actually carries reports (or
 * leveling runs), an old stored fingerprint cannot represent
 * them, so their presence is real movement and must not be
 * masked by a legacy match. The current fingerprint itself is
 * never repeated here.
 */
export function legacyDatasetFingerprints(
  dataset: FingerprintDataset,
  counts: DatasetEntityCounts,
  contentHashes: readonly string[] = [],
): string[] {
  const variants: string[] = [];
  // Sort once: filtering a sorted list stays sorted, and the
  // 50k prepare bar cannot pay a sort per formula era.
  const sorted = [...contentHashes].sort();
  if (
    counts.reports === 0 &&
    counts.reviewRecords === 0 &&
    counts.stakeoutRuns === 0 &&
    counts.surfaces === 0 &&
    counts.volumes === 0 &&
    counts.pointClouds === 0 &&
    counts.cloudProducts === 0 &&
    counts.fieldChecks === 0
  ) {
    const {
      reports: _reports,
      reviewRecords: _reviewRecords,
      stakeoutRuns: _stakeoutRuns,
      surfaces: _surfaces,
      volumes: _volumes,
      pointClouds: _pointClouds,
      cloudProducts: _cloudProducts,
      fieldChecks: _fieldChecks,
      ...ps12Counts
    } = counts;
    variants.push(
      fingerprintOf(
        dataset,
        ps12Counts,
        sorted.filter(
          (hash) =>
            !hash.startsWith("reports:") &&
            !hash.startsWith("reviewRecords:") &&
            !hash.startsWith("stakeoutRuns:") &&
            !hash.startsWith("surfaces:") &&
            !hash.startsWith("volumes:") &&
            !hash.startsWith("pointClouds:") &&
            !hash.startsWith("cloudProducts:") &&
            !hash.startsWith("fieldChecks:"),
        ),
      ),
    );
    if (counts.levelingRuns === 0) {
      const { levelingRuns: _leveling, ...prePs12Counts } = ps12Counts;
      variants.push(
        fingerprintOf(
          dataset,
          prePs12Counts,
          sorted.filter(
            (hash) =>
              !hash.startsWith("reports:") &&
              !hash.startsWith("reviewRecords:") &&
              !hash.startsWith("stakeoutRuns:") &&
              !hash.startsWith("surfaces:") &&
              !hash.startsWith("volumes:") &&
              !hash.startsWith("pointClouds:") &&
              !hash.startsWith("cloudProducts:") &&
              !hash.startsWith("fieldChecks:") &&
              !hash.startsWith("levelingRuns:"),
          ),
        ),
      );
    }
  }
  const current = datasetFingerprint(dataset, counts, contentHashes);
  return [...new Set(variants)].filter((variant) => variant !== current);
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
