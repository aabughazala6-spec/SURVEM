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
  triangulate,
} from "./surface-triangulation";
import {
  SURFACE_EXCLUSION_REASONS,
  SURFACE_MAX_DATASET_VERSION,
  SURFACE_MAX_EXCLUDED,
  SURFACE_MAX_POINTS,
  isSaneSurfaceTimestamp,
  surfaceDuplicateToleranceM,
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
    Array.isArray(surface.parameters) ||
    // Exactly the declared key set (review minor): an extra
    // key would enter the sync fingerprint undeclared.
    Object.keys(surface.parameters).length !== 1 ||
    !("maxEdgeLengthM" in surface.parameters) ||
    (maxEdge !== null &&
      (typeof maxEdge !== "number" ||
        !Number.isFinite(maxEdge) ||
        maxEdge <= 0))
  ) {
    bad(
      "parameters must carry exactly maxEdgeLengthM, null or finite and above 0",
    );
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
  const seenExcludedCodes = new Set<string>();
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
    if (typeof entry.code === "string") {
      const key = entry.code.trim().toLowerCase();
      if (seenExcludedCodes.has(key)) {
        bad(`${at} duplicates excluded code "${key}"`);
      }
      seenExcludedCodes.add(key);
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

  if (surface.triangles.length === 0) {
    bad("triangles carries no rows — no surface exists");
    return errors;
  }
  // No two used points at one location (D-199, scale-aware
  // tolerance on the used extent — never above the engine's
  // candidate-extent tolerance, so genuine surfaces pass).
  {
    let minE = Infinity;
    let maxE = -Infinity;
    let minN = Infinity;
    let maxN = -Infinity;
    for (const point of surface.points) {
      if (point.easting < minE) minE = point.easting;
      if (point.easting > maxE) maxE = point.easting;
      if (point.northing < minN) minN = point.northing;
      if (point.northing > maxN) maxN = point.northing;
    }
    const tol = surfaceDuplicateToleranceM(
      Math.max(maxE - minE, maxN - minN),
    );
    const originE = surface.points[0].easting;
    const originN = surface.points[0].northing;
    const cells = new Map<string, number[]>();
    surface.points.forEach((point, index) => {
      const gx = Math.floor((point.easting - originE) / tol);
      const gy = Math.floor((point.northing - originN) / tol);
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          for (const other of cells.get(`${gx + dx},${gy + dy}`) ?? []) {
            const kept = surface.points[other];
            if (
              Math.abs(kept.easting - point.easting) <= tol &&
              Math.abs(kept.northing - point.northing) <= tol
            ) {
              bad(
                `points[${index}] duplicates the location of points[${other}] (D-199)`,
              );
            }
          }
        }
      }
      const key = `${gx},${gy}`;
      const cell = cells.get(key);
      if (cell === undefined) cells.set(key, [index]);
      else cell.push(index);
    });
    if (errors.length > 0) return errors;
  }

  const integrity = checkTriangulationIntegrity(
    surface.points,
    surface.triangles,
    { expectHullCoverage: maxEdge === null },
  );
  if (!integrity.ok) {
    bad(`triangulation integrity failed: ${integrity.reason}`);
    return errors;
  }

  // Max-edge exact tie-out (review M2): with a filter set,
  // hull/Euler proofs do not apply to the holed set, so the
  // validator re-triangulates the stored points with the
  // deterministic engine, re-applies the filter, and demands
  // the exact stored triangle set and removed count. Cost at
  // the 50k cap is one full build (declared §10.4); without a
  // filter the convex-hull integrity proof above is exact.
  let expectedRemoved: number | null = null;
  if (maxEdge !== null && typeof maxEdge === "number") {
    const rebuilt = triangulate(surface.points);
    if (!rebuilt.ok) {
      bad(
        `stored points do not re-triangulate: ${rebuilt.reason}`,
      );
      return errors;
    }
    const kept: typeof rebuilt.triangles = [];
    let removed = 0;
    for (const tri of rebuilt.triangles) {
      const [a, b, c] = tri;
      const pts = surface.points;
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
        removed += 1;
      } else {
        kept.push(tri);
      }
    }
    expectedRemoved = removed;
    const sameSet =
      kept.length === surface.triangles.length &&
      kept.every((tri, i) => {
        const stored = surface.triangles[i];
        return (
          tri[0] === stored[0] &&
          tri[1] === stored[1] &&
          tri[2] === stored[2]
        );
      });
    if (!sameSet) {
      bad(
        "stored triangles are not the deterministic triangulation " +
          "of the stored points under maxEdgeLengthM (D-196/D-200)",
      );
      return errors;
    }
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
  const integerFields = new Set([
    "inputCount",
    "usedCount",
    "excludedCount",
    "triangleCount",
    "hullPointCount",
  ]);
  for (const [field, value] of Object.entries(expected)) {
    const actual: unknown = summary[field as keyof typeof summary];
    // Counts are exact integers (review minor): the close()
    // tolerance is for areas/elevations only, never counts.
    const matches = integerFields.has(field)
      ? actual === value
      : close(actual, value);
    if (!matches) {
      bad(`summary.${field} is ${String(actual)}, expected ${value}`);
    }
  }
  if (!isNonNegativeInteger(summary.removedByMaxEdgeCount)) {
    bad("summary.removedByMaxEdgeCount must be a non-negative integer");
  } else if (maxEdge === null && summary.removedByMaxEdgeCount !== 0) {
    bad(
      "summary.removedByMaxEdgeCount is non-zero with no max-edge filter",
    );
  } else if (
    expectedRemoved !== null &&
    summary.removedByMaxEdgeCount !== expectedRemoved
  ) {
    bad(
      `summary.removedByMaxEdgeCount is ${summary.removedByMaxEdgeCount}, ` +
        `expected ${expectedRemoved} from re-triangulation`,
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
