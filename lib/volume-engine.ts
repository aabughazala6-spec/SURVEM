/**
 * Volume engine — SURVEM-PS-17 P-02 (§5, D-212–D-218/D-227).
 *
 * Pure: saved surface snapshots in, exact cut/fill/net out.
 * No Dexie, no scope, no permissions — the application
 * layer (lib/volume-records.ts) owns those, exactly the
 * PS-16 pure/app split. The stored snapshots are read as
 * stored (D-153 pattern); nothing is rebuilt from live
 * points.
 *
 * Method (D-216): exact TIN prism overlay. Every base
 * triangle is clipped against every overlapping comparison
 * triangle (Sutherland–Hodgman against the comparison
 * triangle's three half-planes); inside one overlay
 * fragment both surfaces are planes, so the height
 * difference d = comparison − base is linear and its
 * integral over the fragment is exact. The zero line
 * d = 0 splits the fragment into a fill part (d > 0) and a
 * cut part (d < 0), each integrated exactly by fan
 * triangulation (area × mean vertex d). No grid, no
 * sampling. The datum-plane method (D-213) is the same
 * integration with d = surface − datum level over the
 * stored triangles.
 *
 * Boundary (D-214): only the covered intersection of the
 * two surfaces integrates — no extrapolation outside
 * either surface. Declared areas: each surface's convex
 * hull area, the covered intersection area, and the hull
 * area outside the intersection on each side (which also
 * absorbs any max-edge-filter holes, D-200: a filtered
 * surface does not cover its full hull and the outside
 * declaration says so numerically).
 *
 * Determinism (FR-05): base triangles iterate in stored
 * order, comparison candidates in a deterministic grid
 * order, summation in that fixed order — same inputs give
 * byte-identical numbers. Plan coordinates are shifted to
 * a local origin before integration so UTM magnitudes do
 * not erode the area arithmetic; areas and volumes are
 * translation-invariant.
 *
 * Self-check (§8), stated exactly as implemented: datum
 * fragment areas must sum to the covered surface area;
 * two-surface covered intersection must not exceed either
 * hull or either covered surface area; every result field
 * (both hulls and both outside areas included) must be
 * finite and cut/fill sign-consistent. There is no
 * independent hull-intersection polygon to compare
 * against — the covered intersection IS the fragment sum
 * (max-edge holes included, D-214 declaration). A failure
 * is a named refusal, never a corrupt number. Caps
 * (D-227 + review M2): fragment count, grid entries and
 * weighted candidate work are each declared caps;
 * exceeding any is a named refusal, never a silent
 * truncation or a frozen tab.
 */
import type { SurfaceRecord } from "./surface-types";
import {
  buildTriangles,
  hullArea,
  integrateFragment,
  overlayFragment,
  polygonArea,
  type PlaneTri,
  type VolumeAccumulator,
} from "./volume-overlay";
import { HEIGHT_KINDS } from "./types";
import {
  VOLUME_MAX_FRAGMENTS,
  VOLUME_MAX_GRID_ENTRIES,
  VOLUME_MAX_OVERLAY_WORK,
  VOLUME_PURPOSES,
  volumeRefusal,
  type VolumeEngineResult,
  type VolumePurpose,
  type VolumeResults,
} from "./volume-types";

export interface VolumeComputeInput {
  base: SurfaceRecord;
  /** Null exactly for the datum-plane method (D-213). */
  comparison: SurfaceRecord | null;
  /** Horizontal datum level; required iff comparison null. */
  datumLevelM: number | null;
  purpose: VolumePurpose;
  projectArchived: boolean;
  baseDatasetArchived: boolean;
  comparisonDatasetArchived: boolean;
}

function validateSurfaceInput(
  surface: SurfaceRecord,
  role: string,
): string | null {
  if (
    surface === null ||
    typeof surface !== "object" ||
    !Array.isArray(surface.points) ||
    surface.points.length < 3 ||
    !Array.isArray(surface.triangles) ||
    surface.triangles.length < 1
  ) {
    return `${role} surface carries no usable snapshot`;
  }
  if (
    typeof surface.crs !== "string" ||
    surface.crs.length === 0 ||
    surface.crs === "EPSG:4326"
  ) {
    return `${role} surface CRS is not a declared projected CRS`;
  }
  if (!(HEIGHT_KINDS as readonly string[]).includes(surface.heightKind)) {
    return `${role} surface height kind is not a declared kind`;
  }
  // Every stored point, not only triangulated ones: hull
  // area reads them all, so one non-finite coordinate
  // anywhere poisons the declared areas (review m4 — the
  // comparison side gets exactly the base side's checks).
  for (const point of surface.points) {
    if (
      point === null ||
      typeof point !== "object" ||
      !Number.isFinite(point.easting) ||
      !Number.isFinite(point.northing) ||
      !Number.isFinite(point.elevation)
    ) {
      return `${role} surface snapshot carries a non-finite point`;
    }
  }
  return null;
}

export function computeVolume(
  input: VolumeComputeInput,
): VolumeEngineResult {
  const { base, comparison, purpose } = input;
  if (!(VOLUME_PURPOSES as readonly string[]).includes(purpose)) {
    return volumeRefusal(
      "volume-purpose-invalid",
      `volume-purpose-invalid: purpose "${String(purpose)}" is not one of ${VOLUME_PURPOSES.join(", ")} (D-217)`,
    );
  }
  if (
    input.projectArchived ||
    input.baseDatasetArchived ||
    input.comparisonDatasetArchived
  ) {
    return volumeRefusal(
      "volume-archived",
      "volume-archived: the project or a surface dataset is archived — no new volume is allowed, the history stays readable (D-225)",
    );
  }
  const baseProblem = validateSurfaceInput(base, "base");
  if (baseProblem !== null) {
    return volumeRefusal(
      "volume-input-invalid",
      `volume-input-invalid: ${baseProblem}`,
    );
  }
  const method = comparison === null ? "datum-plane" : "two-surface";
  if (comparison !== null) {
    const comparisonProblem = validateSurfaceInput(
      comparison,
      "comparison",
    );
    if (comparisonProblem !== null) {
      return volumeRefusal(
        "volume-input-invalid",
        `volume-input-invalid: ${comparisonProblem}`,
      );
    }
    if (comparison.id === base.id) {
      return volumeRefusal(
        "volume-same-surface",
        "volume-same-surface: the base and comparison are the same saved surface — a volume needs two different surfaces (two versions of one dataset are allowed, D-212)",
      );
    }
    if (comparison.projectId !== base.projectId) {
      return volumeRefusal(
        "volume-project-mismatch",
        "volume-project-mismatch: the base and comparison surfaces belong to different projects — a volume stays inside one project (D-212)",
      );
    }
    if (comparison.crs !== base.crs) {
      return volumeRefusal(
        "volume-crs-mismatch",
        `volume-crs-mismatch: base CRS ${base.crs} and comparison CRS ${comparison.crs} differ — no conversion is performed (D-215)`,
      );
    }
    if (comparison.heightKind !== base.heightKind) {
      return volumeRefusal(
        "volume-height-kind-mismatch",
        `volume-height-kind-mismatch: base height kind ${base.heightKind} and comparison height kind ${comparison.heightKind} differ — unknown against a known kind is refused, unknown against unknown is allowed and marked (D-215)`,
      );
    }
  } else if (
    input.datumLevelM === null ||
    !Number.isFinite(input.datumLevelM)
  ) {
    return volumeRefusal(
      "volume-datum-invalid",
      `volume-datum-invalid: datum level must be a finite number of metres (got ${String(input.datumLevelM)}) (D-213)`,
    );
  }

  let originX = Infinity;
  let originY = Infinity;
  for (const point of base.points) {
    originX = Math.min(originX, point.easting);
    originY = Math.min(originY, point.northing);
  }
  const baseTris = buildTriangles(base, originX, originY);
  if (baseTris === null) {
    return volumeRefusal(
      "volume-input-invalid",
      "volume-input-invalid: base surface snapshot is internally inconsistent (non-finite, degenerate or out-of-range triangle)",
    );
  }
  const acc: VolumeAccumulator = { cut: 0, fill: 0, area: 0, fragments: 0 };
  const baseHullAreaM2 = hullArea(base);

  if (comparison === null) {
    const datum = input.datumLevelM as number;
    for (const tri of baseTris) {
      if (acc.fragments >= VOLUME_MAX_FRAGMENTS) {
        return volumeRefusal(
          "volume-fragment-cap-exceeded",
          `volume-fragment-cap-exceeded: more than ${VOLUME_MAX_FRAGMENTS} overlay fragments — the computation is refused by name, nothing was truncated (D-227)`,
        );
      }
      integrateFragment(
        [0, 1, 2].map((i) => {
          const x = tri.x[i] as number;
          const y = tri.y[i] as number;
          return { x, y, d: tri.a * x + tri.b * y + tri.c - datum };
        }),
        acc,
      );
    }
    const covered = baseTris.reduce((sum, tri) => sum + tri.area, 0);
    if (
      Math.abs(acc.area - covered) >
      1e-6 * Math.max(1, covered)
    ) {
      return volumeRefusal(
        "volume-computation-failed",
        "volume-computation-failed: fragment areas do not sum to the covered surface area — no volume was saved",
      );
    }
    return finish(input, method, acc, {
      baseHullAreaM2,
      comparisonHullAreaM2: null,
    });
  }

  const comparisonTris = buildTriangles(
    comparison,
    originX,
    originY,
  );
  if (comparisonTris === null) {
    return volumeRefusal(
      "volume-input-invalid",
      "volume-input-invalid: comparison surface snapshot is internally inconsistent (non-finite, degenerate or out-of-range triangle)",
    );
  }
  // Uniform grid over comparison triangles (deterministic
  // candidate order); oversized triangles ride a big list.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const tri of comparisonTris) {
    minX = Math.min(minX, tri.minX);
    maxX = Math.max(maxX, tri.maxX);
    minY = Math.min(minY, tri.minY);
    maxY = Math.max(maxY, tri.maxY);
  }
  const extentX = Math.max(maxX - minX, 1e-9);
  const extentY = Math.max(maxY - minY, 1e-9);
  const cellsPerAxis = Math.max(
    1,
    Math.min(512, Math.ceil(Math.sqrt(comparisonTris.length))),
  );
  const cellW = extentX / cellsPerAxis;
  const cellH = extentY / cellsPerAxis;
  const grid = new Map<number, number[]>();
  const big: number[] = [];
  const cellIndex = (value: number, min: number, size: number): number =>
    Math.max(
      0,
      Math.min(cellsPerAxis - 1, Math.floor((value - min) / size)),
    );
  let gridEntries = 0;
  for (let index = 0; index < comparisonTris.length; index += 1) {
    const tri = comparisonTris[index] as PlaneTri;
    const x0 = cellIndex(tri.minX, minX, cellW);
    const x1 = cellIndex(tri.maxX, minX, cellW);
    const y0 = cellIndex(tri.minY, minY, cellH);
    const y1 = cellIndex(tri.maxY, minY, cellH);
    const spanned = (x1 - x0 + 1) * (y1 - y0 + 1);
    if (spanned > 4096) {
      big.push(index);
      continue;
    }
    // Review M2: bound the grid itself. Long-triangle
    // (fan) surfaces otherwise materialise tens of
    // millions of cell entries before any fragment cap
    // can fire.
    gridEntries += spanned;
    if (gridEntries > VOLUME_MAX_GRID_ENTRIES) {
      return volumeRefusal(
        "volume-candidate-cap-exceeded",
        `volume-candidate-cap-exceeded: overlay candidate work exceeds the declared cap (${VOLUME_MAX_GRID_ENTRIES} grid entries / ${VOLUME_MAX_OVERLAY_WORK} work units) — the computation is refused by name, nothing was truncated (D-227)`,
      );
    }
    for (let cx = x0; cx <= x1; cx += 1) {
      for (let cy = y0; cy <= y1; cy += 1) {
        const key = cx * cellsPerAxis + cy;
        const cell = grid.get(key);
        if (cell === undefined) grid.set(key, [index]);
        else cell.push(index);
      }
    }
  }
  const seen = new Int32Array(comparisonTris.length);
  let stamp = 0;
  let overlayWork = 0;
  for (const baseTri of baseTris) {
    stamp += 1;
    const candidates: number[] = [];
    const x0 = cellIndex(baseTri.minX, minX, cellW);
    const x1 = cellIndex(baseTri.maxX, minX, cellW);
    const y0 = cellIndex(baseTri.minY, minY, cellH);
    const y1 = cellIndex(baseTri.maxY, minY, cellH);
    // Candidate COLLECTION is work too (M2): a fan base
    // triangle spanning the whole grid would otherwise
    // scan unbounded cell entries before the candidate
    // loop's budget ever fires. Every entry examined
    // costs a unit, checked as it is examined.
    for (let cx = x0; cx <= x1; cx += 1) {
      for (let cy = y0; cy <= y1; cy += 1) {
        for (const index of grid.get(cx * cellsPerAxis + cy) ?? []) {
          overlayWork += 1;
          if (overlayWork > VOLUME_MAX_OVERLAY_WORK) {
            return volumeRefusal(
              "volume-candidate-cap-exceeded",
              `volume-candidate-cap-exceeded: overlay candidate work exceeds the declared cap (${VOLUME_MAX_GRID_ENTRIES} grid entries / ${VOLUME_MAX_OVERLAY_WORK} work units) — the computation is refused by name, nothing was truncated (D-227)`,
            );
          }
          if (seen[index] !== stamp) {
            seen[index] = stamp;
            candidates.push(index);
          }
        }
      }
    }
    for (const index of big) {
      overlayWork += 1;
      if (overlayWork > VOLUME_MAX_OVERLAY_WORK) {
        return volumeRefusal(
          "volume-candidate-cap-exceeded",
          `volume-candidate-cap-exceeded: overlay candidate work exceeds the declared cap (${VOLUME_MAX_GRID_ENTRIES} grid entries / ${VOLUME_MAX_OVERLAY_WORK} work units) — the computation is refused by name, nothing was truncated (D-227)`,
        );
      }
      if (seen[index] !== stamp) {
        seen[index] = stamp;
        candidates.push(index);
      }
    }
    for (const index of candidates) {
      // Review M2: weighted candidate-work budget (see
      // VOLUME_MAX_OVERLAY_WORK). Checked per candidate so
      // a pathological pair refuses by name in bounded
      // time instead of freezing on pair enumeration the
      // fragment cap never sees.
      overlayWork += 1;
      if (overlayWork > VOLUME_MAX_OVERLAY_WORK) {
        return volumeRefusal(
          "volume-candidate-cap-exceeded",
          `volume-candidate-cap-exceeded: overlay candidate work exceeds the declared cap (${VOLUME_MAX_GRID_ENTRIES} grid entries / ${VOLUME_MAX_OVERLAY_WORK} work units) — the computation is refused by name, nothing was truncated (D-227)`,
        );
      }
      const comparisonTri = comparisonTris[index] as PlaneTri;
      if (
        comparisonTri.maxX < baseTri.minX ||
        comparisonTri.minX > baseTri.maxX ||
        comparisonTri.maxY < baseTri.minY ||
        comparisonTri.minY > baseTri.maxY
      ) {
        continue;
      }
      overlayWork += 15;
      const fragment = overlayFragment(baseTri, comparisonTri);
      if (fragment.length < 3) continue;
      if (!(polygonArea(fragment) > 0)) continue;
      if (acc.fragments >= VOLUME_MAX_FRAGMENTS) {
        return volumeRefusal(
          "volume-fragment-cap-exceeded",
          `volume-fragment-cap-exceeded: more than ${VOLUME_MAX_FRAGMENTS} overlay fragments — the computation is refused by name, nothing was truncated (D-227)`,
        );
      }
      integrateFragment(fragment, acc);
    }
  }
  // Self-check (m4): the covered intersection cannot
  // exceed either hull or either covered surface area.
  const comparisonHullAreaM2 = hullArea(comparison);
  const coveredBase = baseTris.reduce((sum, tri) => sum + tri.area, 0);
  const coveredComparison = comparisonTris.reduce(
    (sum, tri) => sum + tri.area,
    0,
  );
  const areaBound = Math.min(
    baseHullAreaM2,
    comparisonHullAreaM2,
    coveredBase,
    coveredComparison,
  );
  if (
    !Number.isFinite(areaBound) ||
    acc.area > areaBound + 1e-6 * Math.max(1, areaBound)
  ) {
    return volumeRefusal(
      "volume-computation-failed",
      "volume-computation-failed: fragment areas exceed a hull or covered surface area — no volume was saved",
    );
  }
  if (!(acc.area > 0)) {
    return volumeRefusal(
      "volume-no-overlap",
      "volume-no-overlap: the two surfaces do not overlap — the hull intersection is empty and no extrapolation is performed (D-214)",
    );
  }
  return finish(input, method, acc, {
    baseHullAreaM2,
    comparisonHullAreaM2,
  });
}

function finish(
  input: VolumeComputeInput,
  method: "two-surface" | "datum-plane",
  acc: VolumeAccumulator,
  areas: {
    baseHullAreaM2: number;
    comparisonHullAreaM2: number | null;
  },
): VolumeEngineResult {
  const cutM3 = Math.max(0, acc.cut);
  const fillM3 = Math.max(0, acc.fill);
  const results: VolumeResults = {
    cutM3,
    fillM3,
    netM3: fillM3 - cutM3,
    intersectionAreaM2: acc.area,
    baseHullAreaM2: areas.baseHullAreaM2,
    comparisonHullAreaM2: areas.comparisonHullAreaM2,
    outsideBaseAreaM2: Math.max(
      0,
      areas.baseHullAreaM2 - acc.area,
    ),
    outsideComparisonAreaM2:
      areas.comparisonHullAreaM2 === null
        ? null
        : Math.max(0, areas.comparisonHullAreaM2 - acc.area),
    fragmentCount: acc.fragments,
  };
  if (
    ![
      results.cutM3,
      results.fillM3,
      results.netM3,
      results.intersectionAreaM2,
      results.baseHullAreaM2,
      results.outsideBaseAreaM2,
      ...(results.comparisonHullAreaM2 === null
        ? []
        : [results.comparisonHullAreaM2]),
      ...(results.outsideComparisonAreaM2 === null
        ? []
        : [results.outsideComparisonAreaM2]),
    ].every(
      (value, index) =>
        Number.isFinite(value) && (index === 2 || value >= 0),
    ) || results.netM3 !== results.fillM3 - results.cutM3
  ) {
    return volumeRefusal(
      "volume-computation-failed",
      "volume-computation-failed: the overlay produced a non-finite result — no volume was saved",
    );
  }
  return {
    ok: true,
    value: {
      method,
      purpose: input.purpose,
      crs: input.base.crs,
      heightKind: input.base.heightKind,
      unknownHeightBasis: input.base.heightKind === "unknown",
      datumLevelM:
        method === "datum-plane" ? input.datumLevelM : null,
      results,
    },
  };
}

/** Stale when either bound dataset version moved (D-220). */
export function isVolumeStale(
  volume: Pick<
    VolumeRecordLike,
    "baseDatasetVersion" | "comparisonDatasetVersion"
  >,
  currentBaseVersion: number | null,
  currentComparisonVersion: number | null,
): boolean {
  if (
    currentBaseVersion !== null &&
    currentBaseVersion !== volume.baseDatasetVersion
  ) {
    return true;
  }
  return (
    volume.comparisonDatasetVersion !== null &&
    currentComparisonVersion !== null &&
    currentComparisonVersion !== volume.comparisonDatasetVersion
  );
}

interface VolumeRecordLike {
  baseDatasetVersion: number;
  comparisonDatasetVersion: number | null;
}
