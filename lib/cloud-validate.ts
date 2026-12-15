/**
 * Point-cloud record internal-consistency validation —
 * SURVEM-PS-20 (D-269–D-288).
 *
 * A stored cloud/product record IS the provenance evidence
 * (FR-06), so save and sync must not persist a
 * self-contradictory one (volume M4 pattern): this module
 * validates everything checkable without re-reading the
 * points — closed enums, hash shape, declared caps
 * (D-272), decimation/stats agreement, height-basis mark
 * agreement (D-281), product kind/params/results pairing
 * and result bounds. Poison is a named problem, never a
 * throw. The sync converters run it in both directions;
 * migration 0012 carries the matching structural CHECKs
 * and cross-row triggers. Pure: no Dexie, no engine.
 */
import {
  CLOUD_DECIMATION_METHODS,
  CLOUD_FORMATS,
  CLOUD_MAX_FILE_BYTES,
  CLOUD_MAX_RAW_POINTS,
  CLOUD_MAX_STORED_POINTS,
  CLOUD_SOURCES,
  isGeographicCloudCrs,
  isSaneCloudTimestamp,
  type PointCloudRecord,
} from "./cloud-types";
import { isCrsId } from "./crs-types";
import { HEIGHT_KINDS } from "./types";

export const CLOUD_ID_MAX_LENGTH = 256;
export const CLOUD_HASH_PATTERN = /^[0-9a-f]{64}$/;

export function isId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= CLOUD_ID_MAX_LENGTH &&
    !/[\s\u0000-\u001f\u007f]/.test(value)
  );
}

function isVersion(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 1_000_000
  );
}

export function isCount(value: unknown, max: number): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= max
  );
}

export function isFinite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function isPositiveFinite(value: unknown): value is number {
  return isFinite(value) && value > 0;
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value)
  );
}

export function checkKeys(
  bad: (detail: string) => void,
  label: string,
  value: Record<string, unknown>,
  allowed: readonly string[],
): void {
  const set = new Set(allowed);
  for (const key of Object.keys(value)) {
    if (!set.has(key)) bad(`${label} carries unknown key "${key}"`);
  }
  for (const key of allowed) {
    if (!(key in value)) bad(`${label} is missing key "${key}"`);
  }
}

export function checkCommon(
  bad: (detail: string) => void,
  label: string,
  record: {
    id: unknown;
    projectId: unknown;
    datasetId: unknown;
    datasetVersion: unknown;
    crs: unknown;
    heightKind: unknown;
    heightBasisUncertain: unknown;
    createdBy: unknown;
    createdAt: unknown;
  },
  nowMs: number,
): void {
  if (!isId(record.id)) bad("id must be a bounded non-empty string");
  if (!isId(record.projectId)) {
    bad("projectId must be a bounded non-empty string");
  }
  if (!isId(record.datasetId)) {
    bad("datasetId must be a bounded non-empty string");
  }
  if (!isVersion(record.datasetVersion)) {
    bad("datasetVersion must be an integer in 1..1000000");
  }
  if (typeof record.crs !== "string" || !isCrsId(record.crs)) {
    bad("crs must be a declared catalog CRS id (D-281)");
  }
  if (
    typeof record.heightKind !== "string" ||
    !(HEIGHT_KINDS as readonly string[]).includes(record.heightKind)
  ) {
    bad("heightKind must be orthometric, ellipsoidal or unknown (D-281)");
  }
  // D-281 mark: uncertain exactly when the basis is not a
  // declared orthometric height.
  const expectedUncertain = record.heightKind !== "orthometric";
  if (record.heightBasisUncertain !== expectedUncertain) {
    bad(
      "heightBasisUncertain must be true exactly when heightKind is not orthometric (D-281)",
    );
  }
  if (!isId(record.createdBy)) {
    bad("createdBy must be a bounded non-empty string");
  }
  if (
    !isFinite(record.createdAt) ||
    !isSaneCloudTimestamp(record.createdAt, nowMs)
  ) {
    bad(
      `${label} createdAt is outside the declared timestamp sanity bounds (before 2020, or future beyond the 48h clock-skew allowance)`,
    );
  }
}

const CLOUD_RECORD_KEYS = [
  "id", "projectId", "datasetId", "datasetVersion", "format",
  "formatVersion", "source", "capturedAt", "originalFileName",
  "originalSizeBytes", "originalHash", "crs", "heightKind",
  "heightBasisUncertain", "decimation", "stats",
  "pointsLocalOnly", "createdBy", "createdAt",
] as const;

/** Validate a cloud metadata record. Empty list = consistent. */
export function validatePointCloudShape(
  record: PointCloudRecord,
  nowMs: number = Date.now(),
): string[] {
  const errors: string[] = [];
  const bad = (detail: string) => errors.push(detail);
  if (!isObject(record)) return ["point cloud record is not an object"];
  checkKeys(bad, "point cloud record", record, CLOUD_RECORD_KEYS);
  checkCommon(bad, "pointClouds", record, nowMs);
  if (!(CLOUD_FORMATS as readonly string[]).includes(record.format)) {
    bad("format must be las, xyz or csv (D-271; LAZ unsupported, D-275)");
  }
  if (record.format === "las") {
    if (
      typeof record.formatVersion !== "string" ||
      !/^1\.[2-4]$/.test(record.formatVersion)
    ) {
      bad('formatVersion must be a LAS version "1.2".."1.4" for las');
    }
  } else if (record.formatVersion !== null) {
    bad("formatVersion must be null for xyz/csv");
  }
  if (!(CLOUD_SOURCES as readonly string[]).includes(record.source)) {
    bad("source is outside the declared cloud source list");
  }
  if (
    record.capturedAt !== null &&
    (!isFinite(record.capturedAt) ||
      !isSaneCloudTimestamp(record.capturedAt, nowMs))
  ) {
    bad("capturedAt is outside the declared timestamp sanity bounds");
  }
  if (
    typeof record.originalFileName !== "string" ||
    record.originalFileName.trim().length === 0 ||
    record.originalFileName.length > 512 ||
    /[\u0000-\u001f\u007f]/.test(record.originalFileName)
  ) {
    bad("originalFileName must be a bounded non-empty string");
  }
  if (
    !isCount(record.originalSizeBytes, CLOUD_MAX_FILE_BYTES) ||
    record.originalSizeBytes < 1
  ) {
    bad(
      `originalSizeBytes must be an integer in 1..${CLOUD_MAX_FILE_BYTES} (D-272 cap)`,
    );
  }
  if (
    typeof record.originalHash !== "string" ||
    !CLOUD_HASH_PATTERN.test(record.originalHash)
  ) {
    bad("originalHash must be a lowercase SHA-256 hex digest");
  }
  if (record.pointsLocalOnly !== true) {
    bad("pointsLocalOnly must be true in v1 (D-279)");
  }
  validateDecimation(bad, record);
  validateStats(bad, record);
  return errors;
}

function validateDecimation(
  bad: (detail: string) => void,
  record: PointCloudRecord,
): void {
  const params: unknown = record.decimation;
  if (!isObject(params)) {
    bad("decimation must be an object");
    return;
  }
  checkKeys(bad, "decimation", params, [
    "method", "cellSizeM", "seed", "targetCount",
  ]);
  const method = params.method;
  if (
    typeof method !== "string" ||
    !(CLOUD_DECIMATION_METHODS as readonly string[]).includes(method)
  ) {
    bad("decimation.method is outside the declared method list (D-274)");
    return;
  }
  const grid = method === "grid-closest" || method === "grid-lowest";
  if (grid && isGeographicCloudCrs(record.crs)) {
    bad(
      "cloud-geographic-crs: grid decimation cellSizeM assumes metres, but EPSG:4326 coordinates are degrees — use none/seeded-sample or reproject first",
    );
  }
  if (grid && !isPositiveFinite(params.cellSizeM)) {
    bad("decimation.cellSizeM must be positive for grid methods");
  }
  if (!grid && params.cellSizeM !== null) {
    bad("decimation.cellSizeM must be null unless a grid method");
  }
  if (method === "seeded-sample") {
    if (
      typeof params.seed !== "number" ||
      !Number.isInteger(params.seed) ||
      params.seed < 0 ||
      params.seed > 0xffffffff
    ) {
      bad("decimation.seed must be a uint32 for seeded-sample");
    }
  } else if (params.seed !== null) {
    bad("decimation.seed must be null unless seeded-sample");
  }
  if (
    !isCount(params.targetCount, CLOUD_MAX_STORED_POINTS) ||
    params.targetCount < 1
  ) {
    bad(
      `decimation.targetCount must be an integer in 1..${CLOUD_MAX_STORED_POINTS} (D-272 cap)`,
    );
  }
}

function validateStats(
  bad: (detail: string) => void,
  record: PointCloudRecord,
): void {
  const stats: unknown = record.stats;
  if (!isObject(stats)) {
    bad("stats must be an object");
    return;
  }
  checkKeys(bad, "stats", stats, [
    "rawCount", "storedCount", "minEasting", "maxEasting",
    "minNorthing", "maxNorthing", "minElevation", "maxElevation",
    "classCounts", "unclassified", "hasIntensity",
  ]);
  if (
    !isCount(stats.rawCount, CLOUD_MAX_RAW_POINTS) ||
    stats.rawCount < 1
  ) {
    bad(
      `stats.rawCount must be an integer in 1..${CLOUD_MAX_RAW_POINTS} (D-272 cap)`,
    );
  }
  if (
    !isCount(stats.storedCount, CLOUD_MAX_STORED_POINTS) ||
    stats.storedCount < 1
  ) {
    bad(
      `stats.storedCount must be an integer in 1..${CLOUD_MAX_STORED_POINTS} (D-272 cap)`,
    );
  }
  if (
    isCount(stats.rawCount, CLOUD_MAX_RAW_POINTS) &&
    isCount(stats.storedCount, CLOUD_MAX_STORED_POINTS) &&
    stats.storedCount > stats.rawCount
  ) {
    bad("stats.storedCount must not exceed stats.rawCount");
  }
  const decimation: unknown = record.decimation;
  if (
    isObject(decimation) &&
    isCount(decimation.targetCount, CLOUD_MAX_STORED_POINTS) &&
    isCount(stats.storedCount, CLOUD_MAX_STORED_POINTS) &&
    stats.storedCount > decimation.targetCount
  ) {
    bad("stats.storedCount must not exceed decimation.targetCount");
  }
  if (
    isObject(decimation) &&
    decimation.method === "none" &&
    isCount(stats.rawCount, CLOUD_MAX_RAW_POINTS) &&
    isCount(stats.storedCount, CLOUD_MAX_STORED_POINTS) &&
    stats.storedCount !== stats.rawCount
  ) {
    bad("decimation none must store every raw point (storedCount = rawCount)");
  }
  for (const [minKey, maxKey] of [
    ["minEasting", "maxEasting"],
    ["minNorthing", "maxNorthing"],
    ["minElevation", "maxElevation"],
  ] as const) {
    if (!isFinite(stats[minKey]) || !isFinite(stats[maxKey])) {
      bad(`stats.${minKey}/stats.${maxKey} must be finite numbers`);
    } else if ((stats[minKey] as number) > (stats[maxKey] as number)) {
      bad(`stats.${minKey} must not exceed stats.${maxKey}`);
    }
  }
  validateClassCounts(bad, stats);
  if (typeof stats.hasIntensity !== "boolean") {
    bad("stats.hasIntensity must be a boolean");
  }
}

function validateClassCounts(
  bad: (detail: string) => void,
  stats: Record<string, unknown>,
): void {
  const counts: unknown = stats.classCounts;
  if (!isObject(counts)) {
    bad("stats.classCounts must be an object");
    return;
  }
  let total = 0;
  let classified = 0;
  for (const [key, value] of Object.entries(counts)) {
    if (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) > 255) {
      bad(`stats.classCounts key "${key}" is not an ASPRS class 0..255`);
      continue;
    }
    if (!isCount(value, CLOUD_MAX_RAW_POINTS)) {
      bad(`stats.classCounts["${key}"] must be a bounded count`);
      continue;
    }
    total += value;
    if (key !== "0" && key !== "1") classified += value;
  }
  // Stats describe the cloud AS RECEIVED (D-277): bounds
  // and class counts are the raw cloud's, so they sum to
  // rawCount, not the decimated storedCount.
  if (
    isCount(stats.rawCount, CLOUD_MAX_RAW_POINTS) &&
    total !== stats.rawCount
  ) {
    bad("stats.classCounts must sum to stats.rawCount");
  }
  if (typeof stats.unclassified !== "boolean") {
    bad("stats.unclassified must be a boolean");
  } else if (stats.unclassified !== (classified === 0)) {
    bad(
      "stats.unclassified must be true exactly when no point carries a class beyond ASPRS 0/1 (D-277)",
    );
  }
}

