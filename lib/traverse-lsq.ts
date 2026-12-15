/**
 * Weighted parametric least-squares traverse adjustment — batch7.
 *
 * Pure layer, same contract as `lib/traverse.ts`: numbers in,
 * numbers out, no Dexie/store (§6.3), degenerate inputs throw a
 * named `TraverseError`. Zero dependencies: the normal equations
 * are solved by a hand-written dense Cholesky factorisation and
 * the χ² distribution by a hand-written regularized incomplete
 * gamma (series / continued fraction).
 *
 * Model. Unknowns are the intermediate stations' coordinates; the
 * start and closing stations are held fixed at their known
 * coordinates (in a closed traverse they are the same point).
 * Observations, each weighted by its declared sigma:
 *  - every leg distance;
 *  - every interior angle that constrains the walk — all stations
 *    of a closed loop, the intermediate stations of a link (the
 *    start station's angle is already folded into the start
 *    azimuth, D-40/D-42, so counting it again would double-count
 *    one observation);
 *  - the start azimuth as an azimuth observation of leg 1, with
 *    the angle sigma (a backsight-derived azimuth inherits the
 *    angle observation's precision; a typed azimuth is taken at
 *    the same declared precision — set a small angle sigma if it
 *    is known more precisely);
 *  - for a link traverse with both a closing azimuth and a
 *    closing-station angle, their combination as an azimuth
 *    observation of the last leg
 *    (α_last = α_known_end − 180° + θ_closing, §5.2 sign note).
 *
 * Gauss–Newton from the compass-adjusted coordinates as the
 * approximation; residuals are `observed − adjusted`. The global
 * test is χ² = vᵀPv against the α = 0.05 critical value at
 * r = observations − unknowns degrees of freedom. Standardized
 * residuals use the residual covariance Qvv = P⁻¹ − A·N⁻¹·Aᵀ, so
 * a high-leverage observation is not flagged merely for fitting
 * itself; |standardized| > 3 flags a suspected outlier (a flag
 * for the surveyor, never an automatic rejection).
 *
 * The dense normal matrix caps the method at
 * `MAX_LSQ_TRAVERSE_LEGS` legs (498 unknowns — a Cholesky solve
 * is milliseconds there; the 1,000-leg compass cap would need a
 * banded solver). Beyond the cap the named error says so; the
 * compass method remains available for any size.
 */
import { normalizeAzimuth } from "./cogo-angles";
import {
  chiSquareCdf,
  chiSquareQuantile,
  choleskyFactor,
  choleskySolve,
} from "./traverse-lsq-math";
import { computeTraverse } from "./traverse";
import {
  TraverseError,
  type TraverseComputeInput,
  type TraverseComputeOutput,
  type TraverseLeastSquaresStats,
  type TraverseLsqResidual,
  type TraverseLsqSigmas,
  type TraverseStationCoordinate,
} from "./traverse-types";

export {
  chiSquareCdf,
  chiSquareQuantile,
  regularizedGammaP,
} from "./traverse-lsq-math";

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_ARCSEC = (180 / Math.PI) * 3600;

/** Dense-solver leg cap for the least-squares method (see header). */
export const MAX_LSQ_TRAVERSE_LEGS = 250;
/** Standardized-residual outlier flag threshold. */
export const LSQ_OUTLIER_THRESHOLD = 3;

function validateSigmas(sigmas: TraverseLsqSigmas): void {
  const { angleArcsec, distanceMm, distancePpm } = sigmas;
  if (
    !Number.isFinite(angleArcsec) ||
    !Number.isFinite(distanceMm) ||
    !Number.isFinite(distancePpm)
  ) {
    throw new TraverseError(
      "invalid-input",
      "least squares sigmas must be finite numbers",
    );
  }
  if (angleArcsec <= 0) {
    throw new TraverseError(
      "invalid-input",
      "least squares angle sigma must be positive",
    );
  }
  if (distanceMm < 0 || distancePpm < 0 || (distanceMm === 0 && distancePpm === 0)) {
    throw new TraverseError(
      "invalid-input",
      "least squares distance sigma must be positive (mm and/or ppm)",
    );
  }
}

// ---------------------------------------------------------------------------
// Observation model
// ---------------------------------------------------------------------------

interface Station {
  code: string;
  easting: number;
  northing: number;
}

interface Observation {
  kind: TraverseLsqResidual["kind"];
  stationCode: string;
  toCode?: string;
  /** Observed value in working units (radians / metres). */
  observed: number;
  /** 1σ in working units. */
  sigma: number;
  /** Display observed value (degrees / metres). */
  observedDisplay: number;
  /** Computed value + partials wrt station coordinates. */
  evaluate: (stations: Station[]) => {
    computed: number;
    partials: Array<{ station: number; dE: number; dN: number }>;
  };
}

/** Wrap an angle difference to (−π, π]. */
function wrapPi(radians: number): number {
  let wrapped = radians % (2 * Math.PI);
  if (wrapped <= -Math.PI) wrapped += 2 * Math.PI;
  if (wrapped > Math.PI) wrapped -= 2 * Math.PI;
  return wrapped;
}

/**
 * Azimuth a→b (radians, clockwise from north) and its partials.
 * az = atan2(dE, dN); ∂az/∂E_b = dN/d², ∂az/∂N_b = −dE/d².
 */
function azimuthPartials(
  stations: Station[],
  a: number,
  b: number,
): {
  azimuth: number;
  partials: Array<{ station: number; dE: number; dN: number }>;
} {
  const dE = stations[b].easting - stations[a].easting;
  const dN = stations[b].northing - stations[a].northing;
  const distSq = dE * dE + dN * dN;
  if (distSq === 0) {
    throw new TraverseError(
      "invalid-input",
      "least squares adjustment hit coincident stations — the geometry does not determine the stations",
    );
  }
  return {
    azimuth: Math.atan2(dE, dN),
    partials: [
      { station: a, dE: -dN / distSq, dN: dE / distSq },
      { station: b, dE: dN / distSq, dN: -dE / distSq },
    ],
  };
}

function buildObservations(
  input: TraverseComputeInput,
  sigmas: TraverseLsqSigmas,
): Observation[] {
  const { type, legs } = input;
  const m = legs.length;
  const angleSigmaRad = (sigmas.angleArcsec / 3600) * DEG_TO_RAD;
  const observations: Observation[] = [];

  // Start azimuth observation on leg 1 (station 0 → station 1).
  observations.push({
    kind: "azimuth",
    stationCode: legs[0].fromCode,
    toCode: legs[0].toCode,
    observed: normalizeAzimuth(input.startAzimuthDeg) * DEG_TO_RAD,
    sigma: angleSigmaRad,
    observedDisplay: normalizeAzimuth(input.startAzimuthDeg),
    evaluate: (stations) => {
      const { azimuth, partials } = azimuthPartials(stations, 0, 1);
      return { computed: azimuth, partials };
    },
  });

  // Interior angles. Closed: every station (leg i's angle sits at
  // station i, between station i−1 — wrapping — and station i+1).
  // Link: intermediate stations only (see header).
  const angleStations =
    type === "closed"
      ? legs.map((_, i) => i)
      : legs.map((_, i) => i).filter((i) => i >= 1);
  for (const i of angleStations) {
    const prev = type === "closed" && i === 0 ? m - 1 : i - 1;
    const next = i + 1;
    observations.push({
      kind: "angle",
      stationCode: legs[i].fromCode,
      observed: legs[i].angleDeg * DEG_TO_RAD,
      sigma: angleSigmaRad,
      observedDisplay: legs[i].angleDeg,
      evaluate: (stations) => {
        // θ = az(vertex→prev) − az(vertex→next) (D-40 convention).
        const back = azimuthPartials(stations, i, prev);
        const fore = azimuthPartials(stations, i, next);
        const partials = [
          ...back.partials,
          ...fore.partials.map((p) => ({
            station: p.station,
            dE: -p.dE,
            dN: -p.dN,
          })),
        ];
        return { computed: back.azimuth - fore.azimuth, partials };
      },
    });
  }

  // Leg distances.
  for (let i = 0; i < m; i++) {
    const distance = legs[i].horizontalDistance;
    const sigma = Math.hypot(
      sigmas.distanceMm / 1000,
      sigmas.distancePpm * 1e-6 * distance,
    );
    observations.push({
      kind: "distance",
      stationCode: legs[i].fromCode,
      toCode: legs[i].toCode,
      observed: distance,
      sigma,
      observedDisplay: distance,
      evaluate: (stations) => {
        const dE = stations[i + 1].easting - stations[i].easting;
        const dN = stations[i + 1].northing - stations[i].northing;
        const computed = Math.hypot(dE, dN);
        if (computed === 0) {
          throw new TraverseError(
            "invalid-input",
            "least squares adjustment hit coincident stations — the geometry does not determine the stations",
          );
        }
        return {
          computed,
          partials: [
            { station: i, dE: -dE / computed, dN: -dN / computed },
            { station: i + 1, dE: dE / computed, dN: dN / computed },
          ],
        };
      },
    });
  }

  // Closing azimuth observation on the last leg (link only, and
  // only when both closing inputs are present — §5.2 rule).
  if (
    type === "link" &&
    input.closingAzimuthDeg !== undefined &&
    input.closingStationAngleDeg !== undefined
  ) {
    const lastLegAzimuthDeg = normalizeAzimuth(
      input.closingAzimuthDeg - 180 + input.closingStationAngleDeg,
    );
    observations.push({
      kind: "azimuth",
      stationCode: legs[m - 1].fromCode,
      toCode: legs[m - 1].toCode,
      observed: lastLegAzimuthDeg * DEG_TO_RAD,
      sigma: angleSigmaRad,
      observedDisplay: lastLegAzimuthDeg,
      evaluate: (stations) => {
        const { azimuth, partials } = azimuthPartials(stations, m - 1, m);
        return { computed: azimuth, partials };
      },
    });
  }

  return observations;
}

// ---------------------------------------------------------------------------
// computeTraverseLeastSquares
// ---------------------------------------------------------------------------

/**
 * Evaluate a traverse by weighted parametric least squares. The
 * misclosure fields, unadjusted coordinates and tolerance flag are
 * the compass pipeline's (measured before adjustment, §5.2); the
 * adjusted coordinates, corrections (adjusted − unadjusted) and
 * leg azimuths are the least-squares result, with the statistics
 * in `leastSquares`.
 */
export function computeTraverseLeastSquares(
  input: TraverseComputeInput,
  sigmas: TraverseLsqSigmas,
): TraverseComputeOutput {
  validateSigmas(sigmas);
  if (input.legs.length > MAX_LSQ_TRAVERSE_LEGS) {
    throw new TraverseError(
      "invalid-input",
      `least squares adjustment supports at most ${MAX_LSQ_TRAVERSE_LEGS} legs — use the compass method for longer traverses`,
    );
  }
  // Validates the input (named §5.3 errors) and supplies the
  // approximation, misclosures and unadjusted coordinates.
  const base = computeTraverse(input);
  const m = input.legs.length;
  const stations: Station[] = base.adjustedCoordinates.map((c) => ({
    code: c.stationCode,
    easting: c.easting,
    northing: c.northing,
  }));
  // Fixed ends at their known coordinates exactly.
  stations[0] = { ...stations[0], ...input.start };
  stations[m] = { ...stations[m], ...input.closingPoint };

  const observations = buildObservations(input, sigmas);
  // Unknown index per station: intermediates 1..m−1, two each.
  const unknownIndex = (station: number): number =>
    station >= 1 && station <= m - 1 ? (station - 1) * 2 : -1;
  const unknownCount = (m - 1) * 2;

  const designRow = (
    partials: Array<{ station: number; dE: number; dN: number }>,
  ): number[] => {
    const row = new Array<number>(unknownCount).fill(0);
    for (const p of partials) {
      const index = unknownIndex(p.station);
      if (index < 0) continue;
      row[index] += p.dE;
      row[index + 1] += p.dN;
    }
    return row;
  };

  let iterations = 0;
  let converged = false;
  for (let iteration = 0; iteration < 50; iteration++) {
    iterations = iteration + 1;
    const normal: number[][] = Array.from({ length: unknownCount }, () =>
      new Array<number>(unknownCount).fill(0),
    );
    const rhs = new Array<number>(unknownCount).fill(0);
    for (const observation of observations) {
      const { computed, partials } = observation.evaluate(stations);
      const row = designRow(partials);
      const residual =
        observation.kind === "distance"
          ? observation.observed - computed
          : wrapPi(observation.observed - computed);
      const weight = 1 / (observation.sigma * observation.sigma);
      for (let i = 0; i < unknownCount; i++) {
        if (row[i] === 0) continue;
        rhs[i] += weight * row[i] * residual;
        for (let j = 0; j < unknownCount; j++) {
          if (row[j] !== 0) normal[i][j] += weight * row[i] * row[j];
        }
      }
    }
    const delta = choleskySolve(choleskyFactor(normal), rhs);
    let maxDelta = 0;
    for (let station = 1; station <= m - 1; station++) {
      const index = unknownIndex(station);
      stations[station].easting += delta[index];
      stations[station].northing += delta[index + 1];
      maxDelta = Math.max(
        maxDelta,
        Math.abs(delta[index]),
        Math.abs(delta[index + 1]),
      );
    }
    if (maxDelta < 1e-10) {
      converged = true;
      break;
    }
  }
  if (!converged) {
    throw new TraverseError(
      "invalid-input",
      "least squares adjustment did not converge",
    );
  }

  // Final residuals at the adjusted coordinates (the last
  // iteration's residuals predate its < 1e-10 m correction, but
  // recomputing keeps v, Qvv and the coordinates consistent).
  const finalRows: number[][] = [];
  const finalResiduals: number[] = [];
  const finalComputed: number[] = [];
  for (const observation of observations) {
    const { computed, partials } = observation.evaluate(stations);
    finalRows.push(designRow(partials));
    finalComputed.push(computed);
    finalResiduals.push(
      observation.kind === "distance"
        ? observation.observed - computed
        : wrapPi(observation.observed - computed),
    );
  }
  // Rebuild the normal factor at the final point for Qvv.
  const normal: number[][] = Array.from({ length: unknownCount }, () =>
    new Array<number>(unknownCount).fill(0),
  );
  observations.forEach((observation, obsIndex) => {
    const row = finalRows[obsIndex];
    const weight = 1 / (observation.sigma * observation.sigma);
    for (let i = 0; i < unknownCount; i++) {
      if (row[i] === 0) continue;
      for (let j = 0; j < unknownCount; j++) {
        if (row[j] !== 0) normal[i][j] += weight * row[i] * row[j];
      }
    }
  });
  const factor = choleskyFactor(normal);
  let chiSquare = 0;
  const residuals: TraverseLsqResidual[] = observations.map(
    (observation, obsIndex) => {
      const residual = finalResiduals[obsIndex];
      chiSquare += (residual / observation.sigma) ** 2;
      // Qvv_ii = σ² − aᵀN⁻¹a.
      const solved = choleskySolve(factor, finalRows[obsIndex]);
      let leverage = 0;
      for (let i = 0; i < unknownCount; i++) {
        leverage += finalRows[obsIndex][i] * solved[i];
      }
      const qvv = observation.sigma * observation.sigma - leverage;
      const standardizedResidual =
        qvv > 0 ? Math.abs(residual) / Math.sqrt(qvv) : 0;
      const isAngle = observation.kind !== "distance";
      return {
        kind: observation.kind,
        stationCode: observation.stationCode,
        ...(observation.toCode !== undefined
          ? { toCode: observation.toCode }
          : {}),
        observed: observation.observedDisplay,
        adjusted: isAngle
          ? normalizeAzimuth(finalComputed[obsIndex] / DEG_TO_RAD)
          : finalComputed[obsIndex],
        residual: isAngle ? residual * RAD_TO_ARCSEC : residual,
        sigma: isAngle ? sigmas.angleArcsec : observation.sigma,
        standardizedResidual,
        outlier: standardizedResidual > LSQ_OUTLIER_THRESHOLD,
      };
    },
  );

  const degreesOfFreedom = observations.length - unknownCount;
  const chiSquareCritical95 = chiSquareQuantile(0.95, degreesOfFreedom);
  const stats: TraverseLeastSquaresStats = {
    sigmas: { ...sigmas },
    observationCount: observations.length,
    unknownCount,
    degreesOfFreedom,
    chiSquare,
    chiSquareCritical95,
    pValue: 1 - chiSquareCdf(chiSquare, degreesOfFreedom),
    chiSquarePass: chiSquare <= chiSquareCritical95,
    sigma0Hat: Math.sqrt(chiSquare / degreesOfFreedom),
    iterations,
    residuals,
  };

  const adjustedCoordinates: TraverseStationCoordinate[] = stations.map(
    (station) => ({
      stationCode: station.code,
      easting: station.easting,
      northing: station.northing,
    }),
  );
  const corrections = adjustedCoordinates.map((coordinate, i) => ({
    stationCode: coordinate.stationCode,
    dE: coordinate.easting - base.unadjustedCoordinates[i].easting,
    dN: coordinate.northing - base.unadjustedCoordinates[i].northing,
  }));
  const legAzimuths = input.legs.map((_, i) =>
    normalizeAzimuth(
      Math.atan2(
        stations[i + 1].easting - stations[i].easting,
        stations[i + 1].northing - stations[i].northing,
      ) / DEG_TO_RAD,
    ),
  );

  return {
    ...base,
    legAzimuths,
    corrections,
    adjustedCoordinates,
    leastSquares: stats,
  };
}
