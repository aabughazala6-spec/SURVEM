/**
 * Deterministic point-cloud decimation — SURVEM-PS-20
 * (D-272/D-274/D-276). Same input + same params always give
 * the identical output, in original-index order, so a stored
 * decimation can be re-derived and audited from its recorded
 * parameters. Exceeding CLOUD_MAX_STORED_POINTS is a named
 * refusal, never a silent truncation.
 */
import {
  CLOUD_MAX_DISPLAY_POINTS,
  CLOUD_MAX_STORED_POINTS,
  cloudRefusal,
  geographicCrsRefusal,
  isGeographicCloudCrs,
  type CloudDecimationParams,
  type CloudPointArrays,
  type CloudResult,
} from "./cloud-types";

export interface CloudBounds {
  minEasting: number;
  maxEasting: number;
  minNorthing: number;
  maxNorthing: number;
}

export function cloudBounds(points: CloudPointArrays): CloudBounds {
  let minE = Infinity, maxE = -Infinity;
  let minN = Infinity, maxN = -Infinity;
  for (let i = 0; i < points.count; i += 1) {
    const e = points.easting[i] ?? 0;
    const n = points.northing[i] ?? 0;
    if (e < minE) minE = e;
    if (e > maxE) maxE = e;
    if (n < minN) minN = n;
    if (n > maxN) maxN = n;
  }
  return {
    minEasting: minE, maxEasting: maxE,
    minNorthing: minN, maxNorthing: maxN,
  };
}

/** Copy the points at `indices` (assumed ascending) into fresh arrays. */
export function pickPoints(
  points: CloudPointArrays,
  indices: ArrayLike<number>,
): CloudPointArrays {
  const count = indices.length;
  const out: CloudPointArrays = {
    count,
    easting: new Float64Array(count),
    northing: new Float64Array(count),
    elevation: new Float64Array(count),
    classification: new Uint8Array(count),
    intensity: new Float32Array(count),
  };
  for (let k = 0; k < count; k += 1) {
    const i = indices[k] ?? 0;
    out.easting[k] = points.easting[i] ?? 0;
    out.northing[k] = points.northing[i] ?? 0;
    out.elevation[k] = points.elevation[i] ?? 0;
    out.classification[k] = points.classification[i] ?? 0;
    out.intensity[k] = points.intensity[i] ?? NaN;
  }
  return out;
}

function copyAll(points: CloudPointArrays): CloudPointArrays {
  return {
    count: points.count,
    easting: points.easting.slice(),
    northing: points.northing.slice(),
    elevation: points.elevation.slice(),
    classification: points.classification.slice(),
    intensity: points.intensity.slice(),
  };
}

function capRefusal<T>(resultCount: number): CloudResult<T> {
  return cloudRefusal(
    "cloud-cap-exceeded",
    `Decimation would store ${resultCount} points, over the ${CLOUD_MAX_STORED_POINTS} stored-point cap; use a larger grid cell or a smaller sample target.`,
  );
}

/** mulberry32: small deterministic PRNG, seed recorded in params. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gridDecimate(
  points: CloudPointArrays,
  cellSizeM: number,
  mode: "grid-closest" | "grid-lowest",
): CloudResult<CloudPointArrays> {
  const bounds = cloudBounds(points);
  const minIx = Math.floor(bounds.minEasting / cellSizeM);
  const minIy = Math.floor(bounds.minNorthing / cellSizeM);
  const height =
    Math.floor(bounds.maxNorthing / cellSizeM) - minIy + 1;
  // Numeric cell key (fast path); falls back to a string key
  // only if the grid is too wide for exact integer keys.
  const width = Math.floor(bounds.maxEasting / cellSizeM) - minIx + 1;
  const numericKeys = width * height < Number.MAX_SAFE_INTEGER;
  const best = new Map<number | string, number>();
  const bestScore = new Map<number | string, number>();
  for (let i = 0; i < points.count; i += 1) {
    const e = points.easting[i] ?? 0;
    const n = points.northing[i] ?? 0;
    const ix = Math.floor(e / cellSizeM);
    const iy = Math.floor(n / cellSizeM);
    const key: number | string = numericKeys
      ? (ix - minIx) * height + (iy - minIy)
      : `${ix},${iy}`;
    let score: number;
    if (mode === "grid-lowest") {
      score = points.elevation[i] ?? 0;
    } else {
      const dx = e - (ix + 0.5) * cellSizeM;
      const dy = n - (iy + 0.5) * cellSizeM;
      score = dx * dx + dy * dy;
    }
    const current = bestScore.get(key);
    // Strictly-less wins, so ties keep the lowest index.
    if (current === undefined || score < current) {
      best.set(key, i);
      bestScore.set(key, score);
    }
  }
  if (best.size > CLOUD_MAX_STORED_POINTS) return capRefusal(best.size);
  const indices = [...best.values()].sort((a, b) => a - b);
  return { ok: true, value: pickPoints(points, indices) };
}

function seededSample(
  points: CloudPointArrays,
  seed: number,
  targetCount: number,
): CloudResult<CloudPointArrays> {
  if (targetCount >= points.count) {
    if (points.count > CLOUD_MAX_STORED_POINTS) {
      return capRefusal(points.count);
    }
    return { ok: true, value: copyAll(points) };
  }
  if (targetCount > CLOUD_MAX_STORED_POINTS) return capRefusal(targetCount);
  const indices = new Uint32Array(points.count);
  for (let i = 0; i < points.count; i += 1) indices[i] = i;
  const rand = mulberry32(seed);
  // Partial Fisher-Yates: only the first targetCount slots
  // need shuffling; the picked set is then index-sorted.
  for (let k = 0; k < targetCount; k += 1) {
    const j = k + Math.floor(rand() * (points.count - k));
    const tmp = indices[k] ?? 0;
    indices[k] = indices[j] ?? 0;
    indices[j] = tmp;
  }
  const picked = [...indices.subarray(0, targetCount)].sort((a, b) => a - b);
  return { ok: true, value: pickPoints(points, picked) };
}

export function decimateCloud(
  points: CloudPointArrays,
  params: CloudDecimationParams,
  crs?: string,
): CloudResult<CloudPointArrays> {
  switch (params.method) {
    case "none": {
      if (points.count > CLOUD_MAX_STORED_POINTS) {
        return capRefusal(points.count);
      }
      return { ok: true, value: copyAll(points) };
    }
    case "grid-closest":
    case "grid-lowest": {
      // Grid cell is metres: degrees refuse by name.
      if (isGeographicCloudCrs(crs)) {
        return geographicCrsRefusal("grid decimation");
      }
      const cell = params.cellSizeM;
      if (cell === null || !Number.isFinite(cell) || cell <= 0) {
        return cloudRefusal(
          "cloud-input-invalid",
          "Grid decimation needs a positive cell size in metres.",
        );
      }
      if (points.count === 0) return { ok: true, value: copyAll(points) };
      return gridDecimate(points, cell, params.method);
    }
    case "seeded-sample": {
      if (
        params.seed === null ||
        !Number.isInteger(params.seed) ||
        params.seed < 0 ||
        params.seed > 0xffffffff
      ) {
        return cloudRefusal(
          "cloud-input-invalid",
          "Seeded sampling needs a fixed uint32 seed.",
        );
      }
      if (
        !Number.isInteger(params.targetCount) ||
        params.targetCount <= 0 ||
        params.targetCount > CLOUD_MAX_STORED_POINTS
      ) {
        return cloudRefusal(
          "cloud-input-invalid",
          `Seeded sampling needs a target count in 1..${CLOUD_MAX_STORED_POINTS}.`,
        );
      }
      return seededSample(points, params.seed, params.targetCount);
    }
    default:
      return cloudRefusal(
        "cloud-input-invalid",
        `Unknown decimation method: ${String(params.method)}`,
      );
  }
}

/**
 * Automatic params (D-274): store everything when it fits;
 * otherwise a grid-closest cell sized from the bounds area
 * to land near the stored cap. The result can still refuse
 * by name if the cloud is pathologically sparse — the user
 * then picks a larger cell explicitly.
 */
export function chooseDecimation(
  count: number,
  bounds: CloudBounds,
  crs?: string,
): CloudDecimationParams {
  if (count <= CLOUD_MAX_STORED_POINTS) {
    return {
      method: "none", cellSizeM: null, seed: null,
      targetCount: Math.max(1, Math.floor(count) || 1),
    };
  }
  // Geographic: grid cell would be degrees-as-metres, so
  // the metre-free seeded sample is the automatic choice.
  if (isGeographicCloudCrs(crs)) {
    return {
      method: "seeded-sample", cellSizeM: null, seed: 1,
      targetCount: CLOUD_MAX_STORED_POINTS,
    };
  }
  const span = (v: number) => (Number.isFinite(v) ? Math.max(0, v) : 0);
  const dx = span(bounds.maxEasting - bounds.minEasting);
  const dy = span(bounds.maxNorthing - bounds.minNorthing);
  const area = dx * dy;
  let cellSizeM: number;
  if (area > 0) {
    cellSizeM = Math.sqrt(area / CLOUD_MAX_STORED_POINTS) * 1.05;
  } else if (Math.max(dx, dy) > 0) {
    cellSizeM = Math.max(dx, dy) / Math.sqrt(CLOUD_MAX_STORED_POINTS);
  } else {
    cellSizeM = 1;
  }
  return {
    method: "grid-closest",
    cellSizeM,
    seed: null,
    targetCount: CLOUD_MAX_STORED_POINTS,
  };
}

export interface DisplayDecimation {
  points: CloudPointArrays;
  shown: number;
  total: number;
}

/**
 * Display subset (D-276): deterministic stride over the
 * stored order, at most `max` points. Returns the input
 * arrays unchanged when everything fits.
 */
export function displayDecimate(
  points: CloudPointArrays,
  max: number = CLOUD_MAX_DISPLAY_POINTS,
): DisplayDecimation {
  const limit = Number.isFinite(max) ? Math.max(1, Math.floor(max)) : 1;
  if (points.count <= limit) {
    return { points, shown: points.count, total: points.count };
  }
  const stride = Math.ceil(points.count / limit);
  const indices: number[] = [];
  for (let i = 0; i < points.count; i += stride) indices.push(i);
  const subset = pickPoints(points, indices);
  return { points: subset, shown: subset.count, total: points.count };
}
