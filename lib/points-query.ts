/**
 * Points table search + sort — batch6.
 *
 * The default table view keeps the existing O(page) indexed
 * paging (lib/points-read.ts, creation order). Search/sort is
 * the opt-in view: it scans the active dataset's points once
 * through the `datasetId` index, filters/sorts in memory with
 * the pure functions below, and still renders only one capped
 * page (100 rows, FR-02) — a 50k-point dataset sorts in tens
 * of milliseconds and never renders 50k rows. The scan is
 * declared, not hidden: it happens only while a search term or
 * a non-default sort is active.
 *
 * Sort rules (deterministic, total order): code compares
 * natural-numerically (P-2 before P-10), E/N/H numerically,
 * elevation nulls always last in both directions; ties break
 * by creation time then id, so paging a sorted view is stable.
 * Search: whitespace tokens, every token must appear
 * (case-insensitive) in code or description, or match the
 * recorded E/N/H text.
 */

import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import { resolveActingUserId } from "./permissions";
import { withStorageErrors } from "./storage-errors";
import type { SurveyPoint } from "./types";
import type { ValidationResult } from "./validation";

export const POINT_SORT_KEYS = [
  "created",
  "code",
  "easting",
  "northing",
  "elevation",
] as const;
export type PointSortKey = (typeof POINT_SORT_KEYS)[number];
export type PointSortDir = "asc" | "desc";

export interface PointsQuery {
  search: string;
  sortKey: PointSortKey;
  sortDir: PointSortDir;
}

export const DEFAULT_POINTS_QUERY: PointsQuery = {
  search: "",
  sortKey: "created",
  sortDir: "asc",
};

/** True when the query needs the scan path (not default paging). */
export function isPointsQueryActive(query: PointsQuery): boolean {
  return (
    query.search.trim().length > 0 ||
    query.sortKey !== "created" ||
    query.sortDir !== "asc"
  );
}

/** Natural code order: digit runs compare as numbers (P-2 < P-10). */
export function comparePointCodes(a: string, b: string): number {
  const chunksA = a.toLowerCase().split(/(\d+)/);
  const chunksB = b.toLowerCase().split(/(\d+)/);
  const length = Math.max(chunksA.length, chunksB.length);
  for (let i = 0; i < length; i += 1) {
    const chunkA = chunksA[i] ?? "";
    const chunkB = chunksB[i] ?? "";
    if (chunkA === chunkB) continue;
    const numA = /^\d+$/.test(chunkA) ? Number(chunkA) : null;
    const numB = /^\d+$/.test(chunkB) ? Number(chunkB) : null;
    if (numA !== null && numB !== null) {
      if (numA !== numB) return numA - numB;
      continue;
    }
    return chunkA < chunkB ? -1 : 1;
  }
  return 0;
}

function tieBreak(a: SurveyPoint, b: SurveyPoint): number {
  if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Total-order comparator for one sort key/direction. */
export function comparePoints(
  a: SurveyPoint,
  b: SurveyPoint,
  sortKey: PointSortKey,
  sortDir: PointSortDir,
): number {
  const sign = sortDir === "desc" ? -1 : 1;
  let primary = 0;
  switch (sortKey) {
    case "created":
      primary = a.createdAt - b.createdAt;
      break;
    case "code":
      primary = comparePointCodes(a.code, b.code);
      break;
    case "easting":
      primary = a.easting - b.easting;
      break;
    case "northing":
      primary = a.northing - b.northing;
      break;
    case "elevation": {
      // Null elevation (2D point) is always last, either direction.
      if (a.elevation === null && b.elevation === null) primary = 0;
      else if (a.elevation === null) return 1;
      else if (b.elevation === null) return -1;
      else primary = a.elevation - b.elevation;
      break;
    }
  }
  return primary !== 0 ? sign * primary : tieBreak(a, b);
}

/** Every whitespace token must match code/description/E/N/H text. */
export function matchesPointSearch(
  point: SurveyPoint,
  search: string,
): boolean {
  const tokens = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const haystack = [
    point.code,
    point.description ?? "",
    String(point.easting),
    String(point.northing),
    point.elevation === null ? "" : String(point.elevation),
  ]
    .join(" ")
    .toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

/** Pure filter+sort; input array is never mutated. */
export function filterSortPoints(
  points: readonly SurveyPoint[],
  query: PointsQuery,
  includeArchived: boolean,
): SurveyPoint[] {
  return points
    .filter(
      (point) =>
        (includeArchived || point.status === "active") &&
        matchesPointSearch(point, query.search),
    )
    .sort((a, b) => comparePoints(a, b, query.sortKey, query.sortDir));
}

export interface PointsQueryPage {
  points: SurveyPoint[];
  /** Total matching the search/status filter (before paging). */
  total: number;
}

/**
 * One page of the search/sort view. Same role gate as
 * listPoints (viewPoint); reads work on archived datasets.
 */
async function queryPointsPageImpl(
  projectId: string,
  datasetId: string,
  query: PointsQuery,
  options: { includeArchived?: boolean; limit: number; offset: number },
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<PointsQueryPage>> {
  const actor = resolveActingUserId(actingUserId);
  const scope = await requireDatasetRole(
    projectId,
    datasetId,
    actor,
    "viewPoint",
    dbInstance,
  );
  if (!scope.ok) {
    return scope;
  }
  const all = await dbInstance.points
    .where("datasetId")
    .equals(datasetId)
    .toArray();
  const filtered = filterSortPoints(
    all,
    query,
    options.includeArchived === true,
  );
  return {
    ok: true,
    value: {
      points: filtered.slice(options.offset, options.offset + options.limit),
      total: filtered.length,
    },
  };
}

export const queryPointsPage = withStorageErrors(
  "queryPointsPage",
  queryPointsPageImpl,
);
