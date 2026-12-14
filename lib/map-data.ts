/**
 * Map application layer — SURVEM-PS-08 P-03 (§6.3, decisions
 * D-79–D-92 approved 2026-12-14).
 *
 * `loadMapSnapshot` reads ONE dataset's points (active and
 * archived together, §4.2 — the archived layer toggles without a
 * re-read) as a declared snapshot (§4.1) for the P-02 pure layer:
 * the scope gate (dataset + membership), the dataset version/CRS
 * the drawing is labelled with, and every point row are read
 * inside a single Dexie readonly transaction, so IndexedDB serves
 * one consistent image (PS-06 P-07 M5 pattern, FR-08). The
 * §4.1 context (units, counts, degenerate assessment) is derived
 * by the pure layer's `assessMapSnapshot` from the very snapshot
 * returned, so the panel context and the scene can never
 * disagree.
 *
 * The map is a read surface (D-82/D-85): every assigned member,
 * Field included, may load a snapshot; a non-member gets exactly
 * the dataset not-found error (AC-07). An archived dataset or
 * project still loads — the freeze gates writes, not reads
 * (invariant 4, PS-06 m7 pattern). Until P-05 lands the named
 * `viewMap` matrix row (§6.5), the gate reuses the existing
 * `viewPoint` row, which carries the identical role set
 * (admin/engineer/field) — the PS-06/PS-07 P-03 pattern.
 *
 * There is no write function in PS-08 (§6.3): loading and the
 * freshness check write nothing and never move the dataset
 * version (FR-09). No Dexie schema change (v8 stays, D-92), no
 * network, no CRS conversion (D-79) — points are converted to
 * the lightweight `MapPoint` shape exactly as stored, non-finite
 * coordinates included; the pure layer excludes and counts them
 * (FR-10), this layer never repairs data.
 */

import Dexie from "dexie";
import { db, type SurvemDb } from "./db";
import { requireDatasetRole } from "./dataset-scope";
import {
  DEFAULT_MAP_LAYERS,
  mapUnitsForCrs,
  type MapAssessment,
  type MapCounts,
  type MapPoint,
  type MapSnapshot,
  type MapUnits,
} from "./map-types";
import { assessMapSnapshot } from "./map-scene";
import { resolveActingUserId } from "./permissions";
import { withStorageErrors } from "./storage-errors";
import type { SurveyPoint } from "./types";
import type { ValidationResult } from "./validation";

/**
 * Declared snapshot size range (D-86): one snapshot of one
 * dataset, up to 50,000 points (active + archived) is the range
 * the AC-09 performance bar covers. The spec defines no refusal
 * or truncation above it — points are never silently dropped
 * (invariant 6) — so an over-cap snapshot loads whole and the
 * context declares it, outside the measured bar.
 */
export const MAP_DECLARED_POINT_CAP = 50_000;

/**
 * §4.1 display context: every drawing carries the context it was
 * read under, so an empty or partial map is always explained by
 * its counts. `counts` and `displayedCount` are the pure
 * assessment's own numbers under the default layers (archived
 * off) — the same object the scene derives from, never a second
 * count that could drift.
 */
export interface MapSnapshotContext {
  datasetId: string;
  /** Dataset version at the snapshot read (§4.1, D-91). */
  datasetVersion: number;
  /** CRS id at load; null when undeclared (D-89). */
  crs: string | null;
  units: MapUnits;
  counts: MapCounts;
  /** Drawable points the default layers display. */
  displayedCount: number;
  /** Pure assessment under the default layers (D-89). */
  assessment: MapAssessment;
  /** Total points loaded (active + archived). */
  totalLoaded: number;
  /** True above the D-86 declared cap — loaded, outside the bar. */
  overDeclaredCap: boolean;
}

/** What `loadMapSnapshot` returns: the snapshot plus its context. */
export interface LoadedMapSnapshot {
  snapshot: MapSnapshot;
  context: MapSnapshotContext;
}

/**
 * Freshness verdict for a held snapshot (D-91): the data layer
 * half of "announce staleness + explicit reload". `stale` is
 * true when anything the drawing is labelled with has moved —
 * dataset version, declared CRS, or total point count — so a
 * metadata CRS declaration (no version bump, D-03) is caught
 * alongside material changes. The store (P-04) announces and
 * offers reload; nothing here reloads or redraws silently.
 */
export interface MapSnapshotFreshness {
  stale: boolean;
  snapshotVersion: number;
  currentVersion: number;
  snapshotCrs: string | null;
  currentCrs: string | null;
  snapshotPointCount: number;
  currentPointCount: number;
}

/** Full record → lightweight display point (§4.2), as stored. */
function toMapPoint(point: SurveyPoint): MapPoint {
  return {
    id: point.id,
    code: point.code,
    easting: point.easting,
    northing: point.northing,
    elevation: point.elevation,
    heightKind: point.heightKind,
    origin: point.origin,
    status: point.status,
    ...(point.description !== undefined
      ? { description: point.description }
      : {}),
    ...(point.accuracy !== undefined ? { accuracy: point.accuracy } : {}),
  };
}

async function loadMapSnapshotImpl(
  projectId: string,
  datasetId: string,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<LoadedMapSnapshot>> {
  const actor = resolveActingUserId(actingUserId);
  // ONE readonly transaction for gate + version/CRS + points
  // (FR-08, PS-06 M5): a material change or membership
  // revocation landing mid-load can never produce a snapshot
  // labelled with one version while drawing another's points,
  // and membership is judged on the same image as the data.
  return dbInstance.transaction(
    "r",
    dbInstance.datasets,
    dbInstance.memberships,
    dbInstance.points,
    async (): Promise<ValidationResult<LoadedMapSnapshot>> => {
      // Read surface: any assigned member (D-85). The named
      // `viewMap` row lands in P-05; `viewPoint` is the existing
      // row with the identical role set. Archived dataset/project
      // is not refused — invariant 4.
      const scope = await requireDatasetRole(
        projectId,
        datasetId,
        actor,
        "viewPoint",
        dbInstance,
      );
      if (!scope.ok) return scope;
      const dataset = scope.value;
      // Every point of this dataset only (FR-02/AC-03), active
      // and archived in one indexed read (§6.3): the
      // `[datasetId+createdAt]` range is dataset-scoped by
      // construction, so a sibling dataset's points cannot leak.
      const records = await dbInstance.points
        .where("[datasetId+createdAt]")
        .between(
          [datasetId, Dexie.minKey],
          [datasetId, Dexie.maxKey],
        )
        .toArray();
      const snapshot: MapSnapshot = {
        datasetId,
        datasetVersion: dataset.version,
        crs: dataset.crs ?? null,
        points: records.map(toMapPoint),
      };
      const assessment = assessMapSnapshot(snapshot, DEFAULT_MAP_LAYERS);
      return {
        ok: true,
        value: {
          snapshot,
          context: {
            datasetId,
            datasetVersion: dataset.version,
            crs: dataset.crs?.id ?? null,
            units: mapUnitsForCrs(snapshot.crs),
            counts: assessment.counts,
            displayedCount: assessment.displayedCount,
            assessment,
            totalLoaded: snapshot.points.length,
            overDeclaredCap:
              snapshot.points.length > MAP_DECLARED_POINT_CAP,
          },
        },
      };
    },
  );
}

export const loadMapSnapshot = withStorageErrors(
  "loadMapSnapshot",
  loadMapSnapshotImpl,
);

async function checkMapSnapshotFreshnessImpl(
  projectId: string,
  datasetId: string,
  snapshot: Pick<MapSnapshot, "datasetVersion" | "crs" | "points">,
  dbInstance: SurvemDb = db,
  actingUserId?: string,
): Promise<ValidationResult<MapSnapshotFreshness>> {
  const actor = resolveActingUserId(actingUserId);
  // Same single-read-image discipline as the load: gate, current
  // version/CRS, and point count from one readonly transaction,
  // so the verdict never mixes two moments. Read-only: checking
  // freshness writes nothing and bumps nothing (FR-09).
  return dbInstance.transaction(
    "r",
    dbInstance.datasets,
    dbInstance.memberships,
    dbInstance.points,
    async (): Promise<ValidationResult<MapSnapshotFreshness>> => {
      const scope = await requireDatasetRole(
        projectId,
        datasetId,
        actor,
        "viewPoint",
        dbInstance,
      );
      if (!scope.ok) return scope;
      const dataset = scope.value;
      const currentPointCount = await dbInstance.points
        .where("[datasetId+createdAt]")
        .between([datasetId, Dexie.minKey], [datasetId, Dexie.maxKey])
        .count();
      const snapshotCrs = snapshot.crs?.id ?? null;
      const currentCrs = dataset.crs?.id ?? null;
      const stale =
        dataset.version !== snapshot.datasetVersion ||
        currentCrs !== snapshotCrs ||
        currentPointCount !== snapshot.points.length;
      return {
        ok: true,
        value: {
          stale,
          snapshotVersion: snapshot.datasetVersion,
          currentVersion: dataset.version,
          snapshotCrs,
          currentCrs,
          snapshotPointCount: snapshot.points.length,
          currentPointCount,
        },
      };
    },
  );
}

export const checkMapSnapshotFreshness = withStorageErrors(
  "checkMapSnapshotFreshness",
  checkMapSnapshotFreshnessImpl,
);
