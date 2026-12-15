/**
 * Surface build engine — SURVEM-PS-16 P-02 (§3.3, D-195–D-203).
 *
 * Pure: dataset context + points + parameters in, computation
 * or named refusal out. No Dexie, no store, no projectId
 * judgement beyond what the context carries (§6.3 pattern).
 *
 * Selection (D-197/D-199), in declared precedence: archived
 * points, points without elevation, points of another height
 * kind, and duplicate locations are excluded and declared
 * with reason — never mixed, converted, or averaged. Used
 * points are ordered by normalized code (then raw code, then
 * id), which is also the duplicate-keeper order: the first
 * point at a location in that order is kept.
 *
 * CRS (D-198): a declared projected CRS is required; missing
 * CRS and EPSG:4326 (degrees — triangulation/area in degrees
 * are meaningless) are named refusals. Egypt 1907 in its own
 * CRS is allowed; D-99 (converted export block) is untouched.
 */
import { isCrsId } from "./crs-types";
import { checkTriangulationIntegrity } from "./surface-integrity";
import { triangulate } from "./surface-triangulation";
import {
  surfaceDuplicateToleranceM,
  SURFACE_MAX_EXCLUDED,
  SURFACE_MAX_POINTS,
  surfaceRefusal,
  type SurfaceComputation,
  type SurfaceEngineResult,
  type SurfaceExcludedPoint,
  type SurfaceExclusionReason,
  type SurfaceParameters,
  type SurfacePoint,
  type SurfaceSummary,
  type SurfaceTriangle,
} from "./surface-types";
import {
  HEIGHT_KINDS,
  type DatasetStatus,
  type DatasetType,
  type HeightKind,
  type SurveyPoint,
} from "./types";

export interface SurfaceDatasetContext {
  id: string;
  projectId: string;
  type: DatasetType;
  status: DatasetStatus;
  version: number;
  crsId: string | null;
}

export interface SurfaceBuildInput {
  dataset: SurfaceDatasetContext;
  points: readonly SurveyPoint[];
  heightKind: HeightKind;
  parameters: SurfaceParameters;
  projectArchived: boolean;
}

/** Normalized code order (D-07): trimmed, case-insensitive,
 *  then raw codepoint, then id — total and deterministic. */
export function compareSurfaceCodes(
  a: { code: string; id?: string },
  b: { code: string; id?: string },
): number {
  const ka = a.code.trim().toLowerCase();
  const kb = b.code.trim().toLowerCase();
  if (ka !== kb) return ka < kb ? -1 : 1;
  if (a.code !== b.code) return a.code < b.code ? -1 : 1;
  const ia = a.id ?? "";
  const ib = b.id ?? "";
  return ia < ib ? -1 : ia > ib ? 1 : 0;
}

function emptyReasonCounts(): Record<SurfaceExclusionReason, number> {
  return {
    archived: 0,
    "no-elevation": 0,
    "height-kind-mismatch": 0,
    "duplicate-location": 0,
  };
}

/** Plan + surface area and boundary-vertex count of a stored
 *  triangle set; shared by the engine summary and the stored
 *  shape validator so they can never disagree. */
export function summarizeTriangles(
  points: readonly SurfacePoint[],
  triangles: readonly SurfaceTriangle[],
): { planAreaM2: number; surfaceAreaM2: number; hullPointCount: number } {
  let planAreaM2 = 0;
  let surfaceAreaM2 = 0;
  const edgeUse = new Map<number, number>();
  const n = points.length;
  for (const [a, b, c] of triangles) {
    const pa = points[a];
    const pb = points[b];
    const pc = points[c];
    const ux = pb.easting - pa.easting;
    const uy = pb.northing - pa.northing;
    const uz = pb.elevation - pa.elevation;
    const vx = pc.easting - pa.easting;
    const vy = pc.northing - pa.northing;
    const vz = pc.elevation - pa.elevation;
    planAreaM2 += (ux * vy - uy * vx) / 2;
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    surfaceAreaM2 += Math.sqrt(cx * cx + cy * cy + cz * cz) / 2;
    for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
      const key = u < v ? u * n + v : v * n + u;
      edgeUse.set(key, (edgeUse.get(key) ?? 0) + 1);
    }
  }
  const hull = new Set<number>();
  for (const [key, count] of edgeUse) {
    if (count === 1) {
      hull.add(Math.floor(key / n));
      hull.add(key % n);
    }
  }
  return { planAreaM2, surfaceAreaM2, hullPointCount: hull.size };
}

export function computeSurface(
  input: SurfaceBuildInput,
): SurfaceEngineResult {
  const { dataset, heightKind, parameters } = input;
  if (input.projectArchived || dataset.status === "archived") {
    return surfaceRefusal(
      "surface-archived",
      "surface-archived: the project or dataset is archived — no new surface is allowed, the history stays readable",
    );
  }
  if (dataset.crsId === null || dataset.crsId === "") {
    return surfaceRefusal(
      "surface-crs-missing",
      "surface-crs-missing: the dataset must declare a projected CRS before a surface can be built (D-198)",
    );
  }
  if (!isCrsId(dataset.crsId)) {
    return surfaceRefusal(
      "surface-input-invalid",
      `surface-input-invalid: dataset CRS "${dataset.crsId}" is not a declared catalog CRS id`,
    );
  }
  if (dataset.crsId === "EPSG:4326") {
    return surfaceRefusal(
      "surface-crs-geographic",
      "surface-crs-geographic: EPSG:4326 is geographic (degrees) — triangulation and area in degrees are meaningless; declare a projected CRS (D-198), no conversion is performed",
    );
  }
  if (!HEIGHT_KINDS.includes(heightKind)) {
    return surfaceRefusal(
      "surface-height-kind-invalid",
      `surface-height-kind-invalid: height kind "${String(heightKind)}" is not one of ${HEIGHT_KINDS.join(", ")}`,
    );
  }
  const maxEdge = parameters.maxEdgeLengthM;
  if (
    maxEdge !== null &&
    (!Number.isFinite(maxEdge) || maxEdge <= 0)
  ) {
    return surfaceRefusal(
      "surface-max-edge-invalid",
      `surface-max-edge-invalid: max edge length must be finite and above 0 m or null (got ${String(maxEdge)})`,
    );
  }

  const ordered = [...input.points].sort(compareSurfaceCodes);
  const excluded: SurfaceExcludedPoint[] = [];
  const byReason = emptyReasonCounts();
  const exclude = (code: string, reason: SurfaceExclusionReason): void => {
    excluded.push({ code, reason });
    byReason[reason] += 1;
  };
  const used: SurfacePoint[] = [];
  // Pass 1: classify by archived / elevation / height kind
  // (declared precedence); candidates keep code order, which
  // is also the duplicate-keeper order.
  const candidates: SurfacePoint[] = [];
  for (const point of ordered) {
    if (
      !Number.isFinite(point.easting) ||
      !Number.isFinite(point.northing) ||
      (point.elevation !== null && !Number.isFinite(point.elevation))
    ) {
      return surfaceRefusal(
        "surface-input-invalid",
        `surface-input-invalid: point "${point.code}" carries a non-finite coordinate or elevation`,
      );
    }
    if (point.status === "archived") {
      exclude(point.code, "archived");
      continue;
    }
    if (point.elevation === null) {
      exclude(point.code, "no-elevation");
      continue;
    }
    if (point.heightKind !== heightKind) {
      exclude(point.code, "height-kind-mismatch");
      continue;
    }
    candidates.push({
      code: point.code,
      easting: point.easting,
      northing: point.northing,
      elevation: point.elevation,
    });
  }
  // Duplicate-location grid (D-199): cell = tolerance, check
  // the 3x3 neighbourhood of kept points. Tolerance is
  // scale-aware (review minor, see surface-types): sub-um
  // separations in a km site are declared duplicates.
  let candMinE = Infinity;
  let candMaxE = -Infinity;
  let candMinN = Infinity;
  let candMaxN = -Infinity;
  for (const p of candidates) {
    if (p.easting < candMinE) candMinE = p.easting;
    if (p.easting > candMaxE) candMaxE = p.easting;
    if (p.northing < candMinN) candMinN = p.northing;
    if (p.northing > candMaxN) candMaxN = p.northing;
  }
  const tol = surfaceDuplicateToleranceM(
    candidates.length === 0
      ? 0
      : Math.max(candMaxE - candMinE, candMaxN - candMinN),
  );
  // Grid origin at the first candidate: cell indices stay
  // small and exact even at UTM/Egypt 1907 magnitudes.
  const originE = candidates[0]?.easting ?? 0;
  const originN = candidates[0]?.northing ?? 0;
  const keptCells = new Map<string, SurfacePoint[]>();
  const isDuplicate = (e: number, nCoord: number): boolean => {
    const gx = Math.floor((e - originE) / tol);
    const gy = Math.floor((nCoord - originN) / tol);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const cell = keptCells.get(`${gx + dx},${gy + dy}`);
        if (cell === undefined) continue;
        for (const kept of cell) {
          if (
            Math.abs(kept.easting - e) <= tol &&
            Math.abs(kept.northing - nCoord) <= tol
          ) {
            return true;
          }
        }
      }
    }
    return false;
  };
  for (const surfacePoint of candidates) {
    if (isDuplicate(surfacePoint.easting, surfacePoint.northing)) {
      exclude(surfacePoint.code, "duplicate-location");
      continue;
    }
    used.push(surfacePoint);
    const key = `${Math.floor((surfacePoint.easting - originE) / tol)},${Math.floor((surfacePoint.northing - originN) / tol)}`;
    const cell = keptCells.get(key);
    if (cell === undefined) keptCells.set(key, [surfacePoint]);
    else cell.push(surfacePoint);
  }
  // Excluded list back into normalized code order (pass 1
  // exclusions preceded duplicate exclusions).
  excluded.sort(compareSurfaceCodes);

  if (excluded.length > SURFACE_MAX_EXCLUDED) {
    return surfaceRefusal(
      "surface-cap-exceeded",
      `surface-cap-exceeded: more than ${SURFACE_MAX_EXCLUDED} excluded points — a stored surface carries at most ${SURFACE_MAX_EXCLUDED} excluded entries; split the dataset, nothing was truncated`,
    );
  }
  if (used.length > SURFACE_MAX_POINTS) {
    return surfaceRefusal(
      "surface-cap-exceeded",
      `surface-cap-exceeded: more than ${SURFACE_MAX_POINTS} usable points — a stored surface carries at most ${SURFACE_MAX_POINTS} points (D-210); split the dataset, nothing was truncated`,
    );
  }
  if (used.length < 3) {
    return surfaceRefusal(
      "surface-too-few-points",
      `surface-too-few-points: ${used.length} usable point(s) with elevation of kind ${heightKind} — a surface needs at least 3 (excluded: ${excluded.length}, declared by reason)`,
    );
  }
  // All-collinear refusal by name (zero hull area): every
  // point on the line through the first two distinct points.
  const p0 = used[0];
  const p1 = used[1];
  const allCollinear = used.every(
    (p) =>
      (p1.easting - p0.easting) * (p.northing - p0.northing) -
        (p1.northing - p0.northing) * (p.easting - p0.easting) ===
      0,
  );
  if (allCollinear) {
    return surfaceRefusal(
      "surface-collinear",
      "surface-collinear: all usable points are collinear — no surface area exists to triangulate",
    );
  }

  const built = triangulate(used);
  if (!built.ok) {
    return surfaceRefusal(
      "surface-triangulation-failed",
      `surface-triangulation-failed: triangulation integrity check failed (${built.reason}) — no surface was saved (D-196)`,
    );
  }

  let triangles = built.triangles;
  let removedByMaxEdgeCount = 0;
  if (maxEdge !== null) {
    const kept: SurfaceTriangle[] = [];
    for (const tri of triangles) {
      const [a, b, c] = tri;
      const edge = (u: number, v: number): number =>
        Math.hypot(
          used[u].easting - used[v].easting,
          used[u].northing - used[v].northing,
        );
      if (
        edge(a, b) > maxEdge ||
        edge(b, c) > maxEdge ||
        edge(c, a) > maxEdge
      ) {
        removedByMaxEdgeCount += 1;
      } else {
        kept.push(tri);
      }
    }
    triangles = kept;
    if (triangles.length === 0) {
      return surfaceRefusal(
        "surface-triangulation-failed",
        `surface-triangulation-failed: max edge length ${maxEdge} m removed every triangle — no surface remains; increase the limit or clear it (D-200)`,
      );
    }
    // Post-filter integrity: manifold + local Delaunay still
    // hold on the subset; hull coverage no longer applies.
    const integrity = checkTriangulationIntegrity(used, triangles, {
      expectHullCoverage: false,
    });
    if (!integrity.ok) {
      return surfaceRefusal(
        "surface-triangulation-failed",
        `surface-triangulation-failed: post-filter integrity check failed (${integrity.reason}) — no surface was saved (D-196)`,
      );
    }
  }

  const areas = summarizeTriangles(used, triangles);
  let minElevation = Infinity;
  let maxElevation = -Infinity;
  for (const p of used) {
    if (p.elevation < minElevation) minElevation = p.elevation;
    if (p.elevation > maxElevation) maxElevation = p.elevation;
  }
  const summary: SurfaceSummary = {
    inputCount: input.points.length,
    usedCount: used.length,
    excludedCount: excluded.length,
    excludedByReason: byReason,
    triangleCount: triangles.length,
    removedByMaxEdgeCount,
    hullPointCount: areas.hullPointCount,
    minElevation,
    maxElevation,
    planAreaM2: areas.planAreaM2,
    surfaceAreaM2: areas.surfaceAreaM2,
  };
  const value: SurfaceComputation = {
    crs: dataset.crsId,
    heightKind,
    parameters: { maxEdgeLengthM: maxEdge },
    datasetVersion: dataset.version,
    points: used,
    triangles,
    excluded,
    summary,
  };
  return { ok: true, value };
}

/** Staleness (D-203): the dataset version moved past the
 *  bound version. Derived at read, never stored. */
export function isSurfaceStale(
  surface: { datasetVersion: number },
  currentDatasetVersion: number | null,
): boolean {
  return (
    currentDatasetVersion !== null &&
    currentDatasetVersion !== surface.datasetVersion
  );
}
