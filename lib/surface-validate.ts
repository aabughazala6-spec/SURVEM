/**
 * Surface record internal-consistency validation — SURVEM-PS-16
 * P-03 (D-203/D-204).
 *
 * A stored surface IS the terrain evidence, so save and sync
 * must not persist a self-contradictory one (QA M4 pattern):
 * this module validates everything checkable without
 * re-reading the dataset — point/triangle/excluded shapes,
 * stored ordering (normalized code order, canonical sorted
 * triangles), the D-210 cap and declared size bounds, summary
 * recomputed from the snapshot, and the triangulation
 * integrity check (manifold, CCW, local Delaunay; hull
 * coverage + Euler only when no max-edge filter ran, since a
 * filtered set legitimately has holes). Poison is a named
 * problem, never a throw. The sync converter runs it in both
 * directions; migration 0009 carries the matching structural
 * CHECKs. Pure: no Dexie.
 */
import { isCrsId } from "./crs-types";
import { compareSurfaceCodes, summarizeTriangles } from "./surface-engine";
import { checkTriangulationIntegrity } from "./surface-integrity";
import {
  canonicalTriangle,
  compareTriangles,
} from "./surface-triangulation";
import {
  SURFACE_EXCLUSION_REASONS,
  SURFACE_MAX_DATASET_VERSION,
  SURFACE_MAX_EXCLUDED,
  SURFACE_MAX_POINTS,
  isSaneSurfaceTimestamp,
  type SurfaceExclusionReason,
  type SurfaceRecord,
} from "./surface-types";
import { HEIGHT_KINDS } from "./types";

export { SURFACE_MAX_EXCLUDED };
/** Stored code bound: D-07 codes are 1–64 trimmed; the raw
 *  recorded spelling may carry padding, so the guard is loose. */
export const SURFACE_CODE_MAX_LENGTH = 256;

function isNonNegativeInteger(value: unknown): value is number {
  return (
    typeof value === "number" && Number.isInteger(value) && value >= 0
  );
}

function validCode(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    [...value].length <= SURFACE_CODE_MAX_LENGTH
  );
}

function close(actual: unknown, expected: number): boolean {
  return (
    typeof actual === "number" &&
    Number.isFinite(actual) &&
    Math.abs(actual - expected) <=
      1e-9 * Math.max(1, Math.abs(expected))
  );
}

/**
 * Validate a surface's internal consistency. Returns the list
 * of violations (empty = consistent). `surface` is typed, but
 * every field is re-checked at runtime: cloud rows and
 * poisoned local rows do not honour TypeScript.
 */
export function validateSurfaceShape(surface: SurfaceRecord): string[] {
  const errors: string[] = [];
  const bad = (detail: string) => errors.push(detail);
  if (
    surface === null ||
    typeof surface !== "object" ||
    Array.isArray(surface)
  ) {
    return ["surface record must be an object"];
  }

  for (const field of [
    "id",
    "projectId",
    "datasetId",
    "crs",
    "createdBy",
  ] as const) {
    const value: unknown = surface[field];
    if (
      typeof value !== "string" ||
      value.length === 0 ||
      [...value].length > SURFACE_CODE_MAX_LENGTH ||
      /[\s\u0000-\u001f\u007f]/.test(value)
    ) {
      bad(
        `${field} must be a non-empty id without whitespace/control characters`,
      );
    }
  }
  if (typeof surface.crs === "string" && !isCrsId(surface.crs)) {
    bad(`crs "${surface.crs}" is not a declared catalog CRS id`);
  }
  if (surface.crs === "EPSG:4326") {
    bad("crs EPSG:4326 is geographic — a surface needs a projected CRS (D-198)");
  }
  if (
    !isNonNegativeInteger(surface.datasetVersion) ||
    surface.datasetVersion < 1 ||
    surface.datasetVersion > SURFACE_MAX_DATASET_VERSION
  ) {
    bad(
      `datasetVersion must be an integer between 1 and ${SURFACE_MAX_DATASET_VERSION}`,
    );
  }
  if (!isSaneSurfaceTimestamp(surface.createdAt, Date.now())) {
    bad(
      "createdAt is outside the declared timestamp sanity bounds (before 2020, or future beyond the 48h clock-skew allowance)",
    );
  }
  if (!HEIGHT_KINDS.includes(surface.heightKind)) {
    bad(`heightKind "${String(surface.heightKind)}" is unknown`);
  }
  const maxEdge = surface.parameters?.maxEdgeLengthM;
  if (
    surface.parameters === null ||
    typeof surface.parameters !== "object" ||
    (maxEdge !== null &&
      (typeof maxEdge !== "number" ||
        !Number.isFinite(maxEdge) ||
        maxEdge <= 0))
  ) {
    bad("parameters.maxEdgeLengthM must be null or finite and above 0");
  }
  if (!Array.isArray(surface.points)) {
    bad("points must be an array");
    return errors;
  }
  if (!Array.isArray(surface.triangles)) {
    bad("triangles must be an array");
    return errors;
  }
  if (!Array.isArray(surface.excluded)) {
    bad("excluded must be an array");
    return errors;
  }
  if (surface.points.length > SURFACE_MAX_POINTS) {
    bad(
      `points carries ${surface.points.length} rows, above the ${SURFACE_MAX_POINTS} cap (D-210)`,
    );
  }
  if (surface.points.length < 3) {
    bad("points carries fewer than 3 rows — no surface exists");
  }
  if (surface.excluded.length > SURFACE_MAX_EXCLUDED) {
    bad(
      `excluded carries ${surface.excluded.length} rows, above the declared ${SURFACE_MAX_EXCLUDED} bound`,
    );
  }
  if (surface.triangles.length > 2 * SURFACE_MAX_POINTS) {
    bad(
      `triangles carries ${surface.triangles.length} rows, above the declared ${2 * SURFACE_MAX_POINTS} bound`,
    );
  }
  if (errors.length > 0) return errors;

  // Points: shape, finite, normalized-code order, unique codes.
  const seenCodes = new Set<string>();
  surface.points.forEach((point, index) => {
    const at = `points[${index}]`;
    if (point === null || typeof point !== "object") {
      bad(`${at} must be an object`);
      return;
    }
    if (!validCode(point.code)) bad(`${at} carries an invalid code`);
    for (const field of ["easting", "northing", "elevation"] as const) {
      if (!Number.isFinite(point[field])) {
        bad(`${at}.${field} must be finite`);
      }
    }
    const key =
      typeof point.code === "string"
        ? point.code.trim().toLowerCase()
        : "";
    if (seenCodes.has(key)) bad(`${at} duplicates used code "${key}"`);
    seenCodes.add(key);
    if (index > 0) {
      const previous = surface.points[index - 1];
      if (
        validCode(previous.code) &&
        validCode(point.code) &&
        compareSurfaceCodes(previous, point) >= 0
      ) {
        bad(`${at} breaks the stored normalized-code order`);
      }
    }
  });

  // Excluded: shape, reasons, order, disjoint from used codes
  // (a code is used or excluded, never both — D-197).
  const byReason: Record<SurfaceExclusionReason, number> = {
    archived: 0,
    "no-elevation": 0,
    "height-kind-mismatch": 0,
    "duplicate-location": 0,
  };
  surface.excluded.forEach((entry, index) => {
    const at = `excluded[${index}]`;
    if (entry === null || typeof entry !== "object") {
      bad(`${at} must be an object`);
      return;
    }
    if (!validCode(entry.code)) bad(`${at} carries an invalid code`);
    if (!SURFACE_EXCLUSION_REASONS.includes(entry.reason)) {
      bad(`${at} carries an unknown exclusion reason`);
    } else {
      byReason[entry.reason] += 1;
    }
    if (
      typeof entry.code === "string" &&
      seenCodes.has(entry.code.trim().toLowerCase())
    ) {
      bad(`${at} code "${entry.code}" is both used and excluded`);
    }
    if (index > 0) {
      const previous = surface.excluded[index - 1];
      if (
        validCode(previous.code) &&
        validCode(entry.code) &&
        compareSurfaceCodes(previous, entry) > 0
      ) {
        bad(`${at} breaks the stored normalized-code order`);
      }
    }
  });
  if (errors.length > 0) return errors;

  // Triangles: canonical rotation + sorted order (D-196
  // byte-identical storage), then full integrity.
  surface.triangles.forEach((tri, index) => {
    const at = `triangles[${index}]`;
    if (!Array.isArray(tri) || tri.length !== 3) {
      bad(`${at} must be a 3-index array`);
      return;
    }
    const canonical = canonicalTriangle(tri[0], tri[1], tri[2]);
    if (
      canonical[0] !== tri[0] ||
      canonical[1] !== tri[1] ||
      canonical[2] !== tri[2]
    ) {
      bad(`${at} is not in canonical rotation (smallest index first)`);
    }
    if (index > 0) {
      const previous = surface.triangles[index - 1];
      if (
        Array.isArray(previous) &&
        previous.length === 3 &&
        compareTriangles(previous, tri) >= 0
      ) {
        bad(`${at} breaks the stored sorted triangle order`);
      }
    }
    if (maxEdge !== null && typeof maxEdge === "number") {
      const [a, b, c] = tri;
      const pts = surface.points;
      if ([a, b, c].every((i) => pts[i] !== undefined)) {
        const edge = (u: number, v: number): number =>
          Math.hypot(
            pts[u].easting - pts[v].easting,
            pts[u].northing - pts[v].northing,
          );
        if (
          edge(a, b) > maxEdge ||
          edge(b, c) > maxEdge ||
          edge(c, a) > maxEdge
        ) {
          bad(`${at} carries an edge above maxEdgeLengthM (D-200)`);
        }
      }
    }
  });
  if (errors.length > 0) return errors;

  const integrity = checkTriangulationIntegrity(
    surface.points,
    surface.triangles,
    { expectHullCoverage: maxEdge === null },
  );
  if (!integrity.ok) {
    bad(`triangulation integrity failed: ${integrity.reason}`);
    return errors;
  }

  // Summary recomputed from the snapshot.
  const summary = surface.summary;
  if (summary === null || typeof summary !== "object") {
    bad("summary must be an object");
    return errors;
  }
  const areas = summarizeTriangles(surface.points, surface.triangles);
  let minElevation = Infinity;
  let maxElevation = -Infinity;
  for (const p of surface.points) {
    if (p.elevation < minElevation) minElevation = p.elevation;
    if (p.elevation > maxElevation) maxElevation = p.elevation;
  }
  const expected: Record<string, number> = {
    inputCount: surface.points.length + surface.excluded.length,
    usedCount: surface.points.length,
    excludedCount: surface.excluded.length,
    triangleCount: surface.triangles.length,
    hullPointCount: areas.hullPointCount,
    minElevation,
    maxElevation,
    planAreaM2: areas.planAreaM2,
    surfaceAreaM2: areas.surfaceAreaM2,
  };
  for (const [field, value] of Object.entries(expected)) {
    const actual: unknown = summary[field as keyof typeof summary];
    if (!close(actual, value)) {
      bad(`summary.${field} is ${String(actual)}, expected ${value}`);
    }
  }
  if (!isNonNegativeInteger(summary.removedByMaxEdgeCount)) {
    bad("summary.removedByMaxEdgeCount must be a non-negative integer");
  } else if (maxEdge === null && summary.removedByMaxEdgeCount !== 0) {
    bad(
      "summary.removedByMaxEdgeCount is non-zero with no max-edge filter",
    );
  } else if (maxEdge === null) {
    // Euler identity ties the stored counts together.
    const expectedTriangles =
      2 * surface.points.length - 2 - areas.hullPointCount;
    if (surface.triangles.length !== expectedTriangles) {
      bad(
        `triangle count ${surface.triangles.length} disagrees with Euler identity ${expectedTriangles}`,
      );
    }
  }
  const summaryByReason = summary.excludedByReason;
  if (summaryByReason === null || typeof summaryByReason !== "object") {
    bad("summary.excludedByReason must be an object");
  } else {
    for (const reason of SURFACE_EXCLUSION_REASONS) {
      if (summaryByReason[reason] !== byReason[reason]) {
        bad(
          `summary.excludedByReason.${reason} is ${String(summaryByReason[reason])}, expected ${byReason[reason]}`,
        );
      }
    }
  }
  return errors;
}
