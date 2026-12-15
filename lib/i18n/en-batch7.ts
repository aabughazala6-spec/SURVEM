/**
 * Batch7 strings: least-squares traverse adjustment (method
 * selector, sigma inputs, statistics and residuals, named errors).
 */

export const enBatch7 = {
  // Traverse adjustment method (batch7)
  "trav.method": "Adjustment method",
  "trav.method.compass": "Compass (Bowditch)",
  "trav.method.leastSquares": "Least squares (weighted)",
  "trav.lsqSigmaAngle": "Angle sigma σ (arc-seconds)",
  "trav.lsqSigmaDistanceMm": "Distance sigma — constant term (mm)",
  "trav.lsqSigmaDistancePpm": "Distance sigma — proportional term (ppm)",
  "trav.lsqNote":
    "Weighted parametric adjustment: start and closing stations are held fixed; angles, distances and the start azimuth are observations weighted by these sigmas (distance σ = √(mm² + (ppm·d)²)).",
  "trav.resultMetaLsq":
    "CRS {crs} • dataset v{version} • least-squares adjustment • computed {time}",
  "trav.lsqTitle": "Least-squares statistics",
  "trav.lsqChiSquare":
    "χ² test: χ² = {value} against critical {critical} at {dof} degrees of freedom (α = 0.05)",
  "trav.lsqPass":
    "Global test passed — residuals are consistent with the declared sigmas.",
  "trav.lsqFail":
    "Global test failed — residuals are larger than the declared sigmas explain; check for a blunder or understated sigmas before applying.",
  "trav.lsqSigma0": "σ₀̂ = {value} • p-value {p} • {observations} observations, {unknowns} unknowns",
  "trav.lsqResidualsCaption": "Observation residuals (observed − adjusted)",
  "trav.lsqObservation": "Observation",
  "trav.lsqResidual": "Residual",
  "trav.lsqSigma": "σ",
  "trav.lsqStandardized": "Standardized",
  "trav.lsqKind.angle": "Angle at {station}",
  "trav.lsqKind.azimuth": "Azimuth {station} → {to}",
  "trav.lsqKind.distance": "Distance {station} → {to}",
  "trav.lsqOutlier": "suspected outlier",

  // Named least-squares errors (batch7)
  "error.travLsqSigmasFinite": "least squares sigmas must be finite numbers",
  "error.travLsqAngleSigmaPositive":
    "least squares angle sigma must be positive",
  "error.travLsqDistanceSigmaPositive":
    "least squares distance sigma must be positive (mm and/or ppm)",
  "error.travLsqSingular":
    "least squares normal matrix is singular — the traverse geometry does not determine the stations",
  "error.travLsqCoincident":
    "least squares adjustment hit coincident stations — the geometry does not determine the stations",
  "error.travLsqNoConverge": "least squares adjustment did not converge",
  "error.travLsqTooManyLegs":
    "least squares adjustment supports at most {max} legs — use the compass method for longer traverses",
  "error.travLsqFieldRequired": "{field} is required",
  "error.travLsqFieldNumber": "{field} must be a number",
  "error.syncTraverseLsqHeld":
    "cloud adjustment_method CHECK does not know least-squares yet (migration 0016 has not been applied — owner step); this {what} stays pending locally until 0016 widens the cloud CHECK",
};
