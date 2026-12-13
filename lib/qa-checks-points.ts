/**
 * QA/QC point checks — SURVEM-PS-06 P-02 (§5.2).
 *
 * Five of the nine catalogue checks, all pure functions over read
 * records + parameters: coordinate-range, attribute-completeness,
 * height-kind-mix, accuracy-verdict, unit-crs. The orchestrator in
 * `lib/qa-checks.ts` dispatches them; proximity/z-outlier live in
 * `lib/qa-checks-proximity.ts`, traverse/observation checks in
 * `lib/qa-checks-records.ts`. No Dexie anywhere (§6.3).
 *
 * Severity follows D-53: a breached engineering limit is `error`,
 * a suspicion is `warning`, documentation completeness is `info`.
 * Equality rule (§5.4): quality limits are exceeded only strictly
 * above the limit — a value exactly on the limit is not an issue.
 */
import { findCrsById } from "./crs";
import {
  CRS_RANGES,
  ELEVATION_RANGE,
  SIGMA_MAX_METRES,
} from "./validation-points";
import type {
  QaCheckOutcome,
  QaDatasetSnapshot,
  QaIssueDraft,
  QaParameters,
} from "./qa-types";
import type { SurveyPoint } from "./types";

// CRS family ranges, the elevation guard and the sigma recording
// guard are imported from `lib/validation-points.ts` — the exact
// numbers the PS-02 write paths enforce (§5.3). QA is defense in
// depth over the same guards, never a copy that can drift
// (PS-06 P-07 m4).

function isFiniteNumber(value: number): boolean {
  return Number.isFinite(value);
}

function inRange(value: number, range: readonly [number, number]): boolean {
  return value >= range[0] && value <= range[1];
}

function pointIssue(
  checkId: QaIssueDraft["checkId"],
  severity: QaIssueDraft["severity"],
  point: SurveyPoint,
  measured: QaIssueDraft["measured"],
): QaIssueDraft {
  return {
    checkId,
    severity,
    affected: [{ kind: "point", id: point.id, code: point.code }],
    measured,
  };
}

function outcome(issues: QaIssueDraft[]): QaCheckOutcome {
  // Status aggregation per check (D-53, §5.2): any error = fail,
  // else any warning = warning, else pass (info never lowers it).
  const status = issues.some((i) => i.severity === "error")
    ? "fail"
    : issues.some((i) => i.severity === "warning")
      ? "warning"
      : "pass";
  return { status, issues };
}

function skipped(reason: string): QaCheckOutcome {
  return { status: "skipped", skipReason: reason, issues: [] };
}

// ---------------------------------------------------------------------------
// coordinate-range (§5.2) — defense in depth over the PS-02 §5.3 guards
// ---------------------------------------------------------------------------

export function checkCoordinateRange(
  snapshot: QaDatasetSnapshot,
): QaCheckOutcome {
  const { points, datasetCrs } = snapshot;
  if (points.length === 0) return skipped("no active points to examine");
  // Family ranges need a declared, catalogued CRS. Without one
  // (null or unknown id) only finiteness + elevation can be judged;
  // the missing/unknown CRS itself is unit-crs's issue (D-63).
  const family =
    datasetCrs === null ? undefined : findCrsById(datasetCrs)?.family;
  const issues: QaIssueDraft[] = [];
  for (const point of points) {
    const violations: string[] = [];
    if (!isFiniteNumber(point.easting)) violations.push("easting-not-finite");
    if (!isFiniteNumber(point.northing)) violations.push("northing-not-finite");
    if (family !== undefined) {
      const ranges = CRS_RANGES[family];
      if (
        isFiniteNumber(point.easting) &&
        !inRange(point.easting, ranges.easting)
      ) {
        violations.push("easting-outside-crs-family-range");
      }
      if (
        isFiniteNumber(point.northing) &&
        !inRange(point.northing, ranges.northing)
      ) {
        violations.push("northing-outside-crs-family-range");
      }
    }
    if (point.elevation !== null) {
      if (!isFiniteNumber(point.elevation)) {
        violations.push("elevation-not-finite");
      } else if (!inRange(point.elevation, ELEVATION_RANGE)) {
        violations.push("elevation-outside-range");
      }
    }
    if (violations.length > 0) {
      issues.push(
        pointIssue("coordinate-range", "error", point, {
          easting: isFiniteNumber(point.easting) ? point.easting : null,
          northing: isFiniteNumber(point.northing) ? point.northing : null,
          elevation:
            point.elevation !== null && isFiniteNumber(point.elevation)
              ? point.elevation
              : null,
          crsFamily: family ?? null,
          violations,
        }),
      );
    }
  }
  return outcome(issues);
}

// ---------------------------------------------------------------------------
// attribute-completeness (§5.2) — documentation, severity info
// ---------------------------------------------------------------------------

/**
 * Accuracy counts as recorded for completeness only if it carries
 * at least one sigma. A `fix` label alone is not recorded
 * accuracy: no sigma was judged, so calling it complete would be
 * a false pass (invariant 6, PS-06 P-07 M1).
 */
function hasRecordedAccuracy(point: SurveyPoint): boolean {
  const accuracy = point.accuracy;
  if (accuracy === undefined) return false;
  return (
    accuracy.sigmaE !== undefined ||
    accuracy.sigmaN !== undefined ||
    accuracy.sigmaH !== undefined
  );
}

/**
 * Points the accuracy check examines: any point carrying an
 * accuracy record with a sigma or a fix label. A fix-only point
 * is examined precisely so it can be flagged as not judged,
 * instead of silently passing (M1).
 */
function hasAccuracyRecord(point: SurveyPoint): boolean {
  const accuracy = point.accuracy;
  if (accuracy === undefined) return false;
  return (
    hasRecordedAccuracy(point) ||
    (accuracy.fix !== undefined && accuracy.fix.trim().length > 0)
  );
}

export function checkAttributeCompleteness(
  snapshot: QaDatasetSnapshot,
): QaCheckOutcome {
  const { points } = snapshot;
  if (points.length === 0) return skipped("no active points to examine");
  // "Most points have an elevation" (§5.2): strictly more than half
  // carry a finite elevation; only then is a missing one notable.
  const withElevation = points.filter(
    (p) => p.elevation !== null && isFiniteNumber(p.elevation),
  ).length;
  const majorityHasElevation = withElevation * 2 > points.length;
  const issues: QaIssueDraft[] = [];
  for (const point of points) {
    const reasons: string[] = [];
    if (point.description === undefined || point.description.trim() === "") {
      reasons.push("missing-description");
    }
    if (!hasRecordedAccuracy(point)) reasons.push("missing-accuracy");
    if (majorityHasElevation && point.elevation === null) {
      reasons.push("missing-elevation");
    }
    if (reasons.length > 0) {
      issues.push(
        pointIssue("attribute-completeness", "info", point, { reasons }),
      );
    }
  }
  return outcome(issues);
}

// ---------------------------------------------------------------------------
// height-kind-mix (§5.2, deferred from PS-02) — one dataset-level warning
// ---------------------------------------------------------------------------

export function checkHeightKindMix(
  snapshot: QaDatasetSnapshot,
): QaCheckOutcome {
  // Only points that actually carry a (finite) elevation have a
  // height kind that can mix; `unknown` counts as a kind (§5.2).
  const counts = { orthometric: 0, ellipsoidal: 0, unknown: 0 };
  for (const point of snapshot.points) {
    if (point.elevation !== null && isFiniteNumber(point.elevation)) {
      counts[point.heightKind] += 1;
    }
  }
  const examined =
    counts.orthometric + counts.ellipsoidal + counts.unknown;
  if (examined === 0) return skipped("no points with an elevation to examine");
  const kindsPresent = Object.values(counts).filter((n) => n > 0).length;
  if (kindsPresent <= 1) return outcome([]);
  return outcome([
    {
      checkId: "height-kind-mix",
      severity: "warning",
      affected: [{ kind: "dataset" }],
      measured: {
        orthometric: counts.orthometric,
        ellipsoidal: counts.ellipsoidal,
        unknown: counts.unknown,
      },
    },
  ]);
}

// ---------------------------------------------------------------------------
// accuracy-verdict (§5.2, D-08/D-56) — sigmas as recorded vs declared limits
// ---------------------------------------------------------------------------

export function checkAccuracyVerdict(
  snapshot: QaDatasetSnapshot,
  parameters: QaParameters,
): QaCheckOutcome {
  const withAccuracy = snapshot.points.filter(hasAccuracyRecord);
  if (withAccuracy.length === 0) {
    return skipped("no points with recorded accuracy to examine");
  }
  const issues: QaIssueDraft[] = [];
  for (const point of withAccuracy) {
    const accuracy = point.accuracy;
    if (accuracy === undefined) continue; // narrowed by hasAccuracyRecord
    // A sigma is judgeable only when finite, non-negative and
    // within the PS-02 recording guard. An invalid sigma is an
    // error HERE, in the accuracy check itself — disabling
    // unit-crs must not turn invalid input into a pass (M1).
    const valid = (sigma: number | undefined): sigma is number =>
      sigma !== undefined &&
      isFiniteNumber(sigma) &&
      sigma >= 0 &&
      sigma <= SIGMA_MAX_METRES;
    const reasons: string[] = [];
    let severity: QaIssueDraft["severity"] = "warning";
    const measured: Record<string, number | string | boolean | null | string[]> =
      {};
    const invalidKeys = (["sigmaE", "sigmaN", "sigmaH"] as const).filter(
      (key) => accuracy[key] !== undefined && !valid(accuracy[key]),
    );
    if (invalidKeys.length > 0) {
      reasons.push(...invalidKeys.map((key) => `${key}-invalid-sigma`));
      measured.invalidSigmaKeys = [...invalidKeys];
      measured.sigmaGuardM = SIGMA_MAX_METRES;
      severity = "error";
    }
    const sigmaE = valid(accuracy.sigmaE) ? accuracy.sigmaE : undefined;
    const sigmaN = valid(accuracy.sigmaN) ? accuracy.sigmaN : undefined;
    if (sigmaE !== undefined && sigmaN !== undefined) {
      // Combined horizontal sigma √(σE² + σN²) (D-56).
      const horizontal = Math.hypot(sigmaE, sigmaN);
      measured.horizontalSigmaM = horizontal;
      measured.horizontalLimitM = parameters.accuracyHorizontalLimitM;
      measured.partialHorizontalSigma = false;
      if (horizontal > parameters.accuracyHorizontalLimitM) {
        reasons.push("horizontal-sigma-exceeds-limit");
        severity = "error";
      }
    } else if (sigmaE !== undefined || sigmaN !== undefined) {
      // One horizontal component only: the recorded half is a
      // LOWER BOUND on the combined sigma, never the combined
      // sigma itself — treating the missing component as 0 was
      // the false pass (M1). Incomplete accuracy is a warning
      // even when the partial value is under the limit, so the
      // partial declaration always exists; if the lower bound
      // alone exceeds the limit, the exceedance is certain and
      // the issue is an error.
      const partial = sigmaE ?? sigmaN ?? 0;
      measured.horizontalSigmaM = partial;
      measured.horizontalLimitM = parameters.accuracyHorizontalLimitM;
      measured.partialHorizontalSigma = true;
      measured.missingSigmaKeys = [
        sigmaE === undefined ? "sigmaE" : "sigmaN",
      ];
      reasons.push("horizontal-sigma-incomplete");
      if (partial > parameters.accuracyHorizontalLimitM) {
        reasons.push("horizontal-sigma-exceeds-limit");
        severity = "error";
      }
    } else if (invalidKeys.length === 0) {
      // No horizontal sigma at all (fix-only, or sigmaH only):
      // the horizontal verdict was not judged — declared as a
      // warning, never an unqualified pass (M1). (When a
      // horizontal sigma is present but invalid, the invalid
      // error above already says it.)
      measured.partialHorizontalSigma = true;
      measured.missingSigmaKeys = ["sigmaE", "sigmaN"];
      reasons.push(
        valid(accuracy.sigmaH)
          ? "horizontal-sigma-missing"
          : "no-sigma-recorded",
      );
    }
    if (valid(accuracy.sigmaH)) {
      measured.verticalSigmaM = accuracy.sigmaH;
      measured.verticalLimitM = parameters.accuracyVerticalLimitM;
      if (accuracy.sigmaH > parameters.accuracyVerticalLimitM) {
        reasons.push("vertical-sigma-exceeds-limit");
        severity = "error";
      }
    }
    if (reasons.length > 0) {
      measured.reasons = reasons;
      issues.push(pointIssue("accuracy-verdict", severity, point, measured));
    }
  }
  return outcome(issues);
}

// ---------------------------------------------------------------------------
// unit-crs (§5.2) — consistency, never conversion
// ---------------------------------------------------------------------------

export function checkUnitCrs(snapshot: QaDatasetSnapshot): QaCheckOutcome {
  const issues: QaIssueDraft[] = [];
  const { datasetCrs, points } = snapshot;
  // Empty dataset with a declared, catalogued CRS: nothing to
  // examine — skipped like every other check (§5.3 degenerate
  // table: empty = ALL checks skipped, verdict pass; PS-06 P-07
  // m1). Empty + undeclared/unknown CRS still fails below: D-63
  // makes the missing declaration itself the error, which is
  // more specific than the empty-row shorthand.
  if (
    points.length === 0 &&
    datasetCrs !== null &&
    findCrsById(datasetCrs) !== undefined
  ) {
    return skipped("no active points to examine");
  }
  if (datasetCrs === null) {
    issues.push({
      checkId: "unit-crs",
      severity: "error",
      affected: [{ kind: "dataset" }],
      measured: { reasons: ["dataset-crs-undeclared"], datasetCrs: null },
    });
  } else if (findCrsById(datasetCrs) === undefined) {
    issues.push({
      checkId: "unit-crs",
      severity: "error",
      affected: [{ kind: "dataset" }],
      measured: { reasons: ["dataset-crs-unknown"], datasetCrs },
    });
  }
  for (const point of points) {
    const reasons: string[] = [];
    if (datasetCrs !== null && point.crs !== datasetCrs) {
      reasons.push("point-crs-differs-from-dataset");
    }
    const accuracy = point.accuracy;
    if (accuracy !== undefined) {
      for (const key of ["sigmaE", "sigmaN", "sigmaH"] as const) {
        const sigma = accuracy[key];
        if (sigma === undefined) continue;
        if (!isFiniteNumber(sigma)) reasons.push(`${key}-not-finite`);
        else if (sigma < 0) reasons.push(`${key}-negative`);
        else if (sigma > SIGMA_MAX_METRES) {
          reasons.push(`${key}-above-recording-guard`);
        }
      }
    }
    if (reasons.length > 0) {
      issues.push(
        pointIssue("unit-crs", "error", point, {
          pointCrs: point.crs,
          datasetCrs,
          sigmaGuardM: SIGMA_MAX_METRES,
          reasons,
        }),
      );
    }
  }
  return outcome(issues);
}
