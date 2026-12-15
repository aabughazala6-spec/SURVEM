/**
 * Numerical helpers for the least-squares traverse adjustment
 * (batch7): the χ² distribution via the regularized incomplete
 * gamma function (series / continued fraction, Lanczos log-gamma)
 * and a dense Cholesky solver for the symmetric positive-definite
 * normal equations. Hand-written, zero dependencies. Split out of
 * lib/traverse-lsq.ts by the 500-line rule.
 */
import { TraverseError } from "./traverse-types";

// ---------------------------------------------------------------------------
// χ² distribution via the regularized incomplete gamma function
// ---------------------------------------------------------------------------

/** Lanczos log-gamma. */
function logGamma(x: number): number {
  const coefficients = [
    0.9999999999998099, 676.5203681218851, -1259.1392167224028,
    771.3234287776531, -176.6150291621406, 12.507343278686905,
    -0.13857109526572012, 9.984369578019572e-6, 1.5056327351493116e-7,
  ];
  if (x < 0.5) {
    return (
      Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x)
    );
  }
  const z = x - 1;
  let sum = coefficients[0];
  for (let i = 1; i < coefficients.length; i++) {
    sum += coefficients[i] / (z + i);
  }
  const t = z + coefficients.length - 1.5;
  return (
    0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(sum)
  );
}

/** Regularized lower incomplete gamma P(a, x), a > 0, x ≥ 0. */
export function regularizedGammaP(a: number, x: number): number {
  if (x <= 0) return 0;
  const gln = logGamma(a);
  if (x < a + 1) {
    // Series representation.
    let ap = a;
    let term = 1 / a;
    let sum = term;
    for (let n = 0; n < 1000; n++) {
      ap += 1;
      term *= x / ap;
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * 1e-15) break;
    }
    return sum * Math.exp(-x + a * Math.log(x) - gln);
  }
  // Continued fraction for Q(a, x) = 1 − P(a, x) (modified Lentz).
  const tiny = 1e-300;
  let b = x + 1 - a;
  let c = 1 / tiny;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 1000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-15) break;
  }
  const q = Math.exp(-x + a * Math.log(x) - gln) * h;
  return 1 - q;
}

/** χ² CDF at `x` with `degreesOfFreedom` degrees of freedom. */
export function chiSquareCdf(x: number, degreesOfFreedom: number): number {
  return regularizedGammaP(degreesOfFreedom / 2, x / 2);
}

/** χ² quantile: the x with CDF(x) = p, by bisection on the CDF. */
export function chiSquareQuantile(
  p: number,
  degreesOfFreedom: number,
): number {
  let lo = 0;
  let hi = Math.max(degreesOfFreedom, 1);
  while (chiSquareCdf(hi, degreesOfFreedom) < p) {
    hi *= 2;
    if (hi > 1e12) break;
  }
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (chiSquareCdf(mid, degreesOfFreedom) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

// ---------------------------------------------------------------------------
// Dense Cholesky solve (normal matrix is symmetric positive definite)
// ---------------------------------------------------------------------------

export function choleskyFactor(matrix: number[][]): number[][] {
  const n = matrix.length;
  const lower: number[][] = Array.from({ length: n }, () =>
    new Array<number>(n).fill(0),
  );
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = matrix[i][j];
      for (let k = 0; k < j; k++) sum -= lower[i][k] * lower[j][k];
      if (i === j) {
        if (!(sum > 0) || !Number.isFinite(sum)) {
          throw new TraverseError(
            "invalid-input",
            "least squares normal matrix is singular — the traverse geometry does not determine the stations",
          );
        }
        lower[i][j] = Math.sqrt(sum);
      } else {
        lower[i][j] = sum / lower[j][j];
      }
    }
  }
  return lower;
}

export function choleskySolve(lower: number[][], rhs: number[]): number[] {
  const n = lower.length;
  const y = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    let sum = rhs[i];
    for (let k = 0; k < i; k++) sum -= lower[i][k] * y[k];
    y[i] = sum / lower[i][i];
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = y[i];
    for (let k = i + 1; k < n; k++) sum -= lower[k][i] * x[k];
    x[i] = sum / lower[i][i];
  }
  return x;
}

