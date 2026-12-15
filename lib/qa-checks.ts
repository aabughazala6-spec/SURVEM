/**
 * QA/QC pure evaluation — SURVEM-PS-06 P-02 (§5, §6.3).
 *
 * `runQaChecks` is the whole pure engine: read records +
 * parameters in, issues + verdict out. No Dexie, no scope, no
 * permissions — those are the application layer's job (P-03),
 * exactly the PS-04/PS-05 pure/app split. Deterministic (§4.1):
 * same data + same parameters = same issues bit-for-bit, in the
 * same order (check catalogue order, then severity, then affected
 * identity), regardless of input record order.
 *
 * The checks live in sibling modules by subject: point checks
 * in `lib/qa-checks-points.ts`, proximity/z-outlier in
 * `lib/qa-checks-proximity.ts`, traverse/observation/leveling
 * checks in `lib/qa-checks-records.ts`. This module validates parameters,
 * dispatches, orders, and aggregates the verdict (D-53).
 */
import {
  QA_CHECK_IDS,
  QA_ISSUE_STORAGE_CAP_PER_CHECK,
  QA_PARAMETER_BOUNDS,
  QaError,
  type QaCheckId,
  type QaCheckOutcome,
  type QaCheckResult,
  type QaDatasetSnapshot,
  type QaEvaluation,
  type QaIssueDraft,
  type QaParameters,
  type QaSeverity,
  type QaVerdict,
} from "./qa-types";
import {
  checkAccuracyVerdict,
  checkAttributeCompleteness,
  checkCoordinateRange,
  checkHeightKindMix,
  checkUnitCrs,
} from "./qa-checks-points";
import {
  checkDuplicateProximity,
  checkZOutlier,
} from "./qa-checks-proximity";
import {
  checkLevelingClosure,
  checkObservationConsistency,
  checkTraverseClosure,
} from "./qa-checks-records";
import { checkAsbuiltDeviation } from "./qa-checks-stakeout";
import { checkSurfaceCoverage } from "./qa-checks-surface";
import { checkVolumeConsistency } from "./qa-checks-volume";
import { checkFieldHandoff } from "./qa-checks-field";
import { normalizeStationCode } from "./traverse";

// ---------------------------------------------------------------------------
// Parameter validation (§4.4, §5.3) — named error before any check runs
// ---------------------------------------------------------------------------

function invalidParameter(detail: string): QaError {
  return new QaError("invalid-qa-parameter", `invalid QA parameter: ${detail}`);
}

function checkBound(
  name: string,
  value: number,
  bound: { minExclusive?: number; min?: number; max: number },
): void {
  if (!Number.isFinite(value)) {
    throw invalidParameter(`${name} must be a finite number`);
  }
  if (bound.minExclusive !== undefined && value <= bound.minExclusive) {
    throw invalidParameter(`${name} must be > ${bound.minExclusive}`);
  }
  if (bound.min !== undefined && value < bound.min) {
    throw invalidParameter(`${name} must be >= ${bound.min}`);
  }
  if (value > bound.max) {
    throw invalidParameter(`${name} must be <= ${bound.max}`);
  }
}

/**
 * Validate parameters against their declared bounds (§4.4) and
 * return them normalized: `enabledChecks` deduplicated into
 * catalogue order, so the recorded parameters are canonical and
 * recompute from a saved run is exact (AC-02). Throws `QaError`
 * (`invalid-qa-parameter`) on the first violation — no partial
 * evaluation, no silent correction (§5.3).
 *
 * An empty `enabledChecks` is invalid: a run that examines
 * nothing must not report a verdict (invariant 6 — no false
 * pass). Disabling individual checks stays allowed; each reports
 * `skipped` with its declared reason.
 */
export function validateQaParameters(
  parameters: QaParameters,
): QaParameters {
  const enabled = new Set<QaCheckId>();
  for (const checkId of parameters.enabledChecks) {
    if (!QA_CHECK_IDS.includes(checkId)) {
      throw invalidParameter(`unknown check "${String(checkId)}"`);
    }
    enabled.add(checkId);
  }
  if (enabled.size === 0) {
    throw invalidParameter("enabledChecks must enable at least one check");
  }
  checkBound(
    "proximityRadiusM",
    parameters.proximityRadiusM,
    QA_PARAMETER_BOUNDS.proximityRadiusM,
  );
  checkBound(
    "zOutlierThreshold",
    parameters.zOutlierThreshold,
    QA_PARAMETER_BOUNDS.zOutlierThreshold,
  );
  if (!Number.isInteger(parameters.zOutlierMinSample)) {
    throw invalidParameter("zOutlierMinSample must be an integer");
  }
  checkBound(
    "zOutlierMinSample",
    parameters.zOutlierMinSample,
    QA_PARAMETER_BOUNDS.zOutlierMinSample,
  );
  checkBound(
    "accuracyHorizontalLimitM",
    parameters.accuracyHorizontalLimitM,
    QA_PARAMETER_BOUNDS.accuracyHorizontalLimitM,
  );
  checkBound(
    "accuracyVerticalLimitM",
    parameters.accuracyVerticalLimitM,
    QA_PARAMETER_BOUNDS.accuracyVerticalLimitM,
  );
  checkBound(
    "closureAngularArcsecPerSqrtN",
    parameters.closureAngularArcsecPerSqrtN,
    QA_PARAMETER_BOUNDS.closureAngularArcsecPerSqrtN,
  );
  checkBound(
    "closureLinearRatio",
    parameters.closureLinearRatio,
    QA_PARAMETER_BOUNDS.closureLinearRatio,
  );
  checkBound(
    "levelingToleranceMmPerSqrtKm",
    parameters.levelingToleranceMmPerSqrtKm,
    QA_PARAMETER_BOUNDS.levelingToleranceMmPerSqrtKm,
  );
  checkBound(
    "levelingToleranceMmPerSqrtSetup",
    parameters.levelingToleranceMmPerSqrtSetup,
    QA_PARAMETER_BOUNDS.levelingToleranceMmPerSqrtSetup,
  );
  return {
    ...parameters,
    enabledChecks: QA_CHECK_IDS.filter((id) => enabled.has(id)),
  };
}

// ---------------------------------------------------------------------------
// Deterministic ordering (§4.1)
// ---------------------------------------------------------------------------

const SEVERITY_RANK: Record<QaSeverity, number> = {
  error: 0,
  warning: 1,
  info: 2,
};

/** Identity key of an issue's first affected record, for ordering. */
function affectedKey(issue: QaIssueDraft): string {
  const first = issue.affected[0];
  if (first === undefined) return "";
  const identity =
    first.code !== undefined
      ? normalizeStationCode(first.code)
      : (first.id ?? "");
  return `${first.kind}:${identity}:${first.id ?? ""}`;
}

/**
 * Order one check's issues: severity, then affected identity,
 * then measured content as a total-order tiebreak — so the output
 * never depends on input record order or sort stability.
 */
function orderIssues(issues: QaIssueDraft[]): QaIssueDraft[] {
  return [...issues].sort((a, b) => {
    const bySeverity = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (bySeverity !== 0) return bySeverity;
    const keyA = affectedKey(a);
    const keyB = affectedKey(b);
    if (keyA !== keyB) return keyA < keyB ? -1 : 1;
    const measuredA = JSON.stringify(a.measured);
    const measuredB = JSON.stringify(b.measured);
    return measuredA < measuredB ? -1 : measuredA > measuredB ? 1 : 0;
  });
}

/**
 * Sort snapshot records into the canonical examination order
 * (code identity, then id) so cluster membership order and every
 * iteration are input-order independent.
 */
function orderSnapshot(snapshot: QaDatasetSnapshot): QaDatasetSnapshot {
  const byCodeThenId = (
    a: { code: string; id: string },
    b: { code: string; id: string },
  ): number => {
    const codeA = normalizeStationCode(a.code);
    const codeB = normalizeStationCode(b.code);
    if (codeA !== codeB) return codeA < codeB ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  };
  return {
    ...snapshot,
    points: [...snapshot.points].sort(byCodeThenId),
    observations: [...snapshot.observations].sort((a, b) =>
      byCodeThenId(
        { code: a.targetCode, id: a.id },
        { code: b.targetCode, id: b.id },
      ),
    ),
    traverseRuns: [...snapshot.traverseRuns].sort((a, b) =>
      byCodeThenId({ code: a.name, id: a.id }, { code: b.name, id: b.id }),
    ),
    levelingRuns: [...snapshot.levelingRuns].sort((a, b) =>
      byCodeThenId({ code: a.name, id: a.id }, { code: b.name, id: b.id }),
    ),
  };
}

// ---------------------------------------------------------------------------
// Dispatch + verdict aggregation (D-53)
// ---------------------------------------------------------------------------

type CheckFn = (
  snapshot: QaDatasetSnapshot,
  parameters: QaParameters,
) => QaCheckOutcome;

const CHECKS: Record<QaCheckId, CheckFn> = {
  "coordinate-range": (snapshot) => checkCoordinateRange(snapshot),
  "attribute-completeness": (snapshot) =>
    checkAttributeCompleteness(snapshot),
  "duplicate-proximity": checkDuplicateProximity,
  "z-outlier": checkZOutlier,
  "height-kind-mix": (snapshot) => checkHeightKindMix(snapshot),
  "traverse-closure": checkTraverseClosure,
  "accuracy-verdict": checkAccuracyVerdict,
  "unit-crs": (snapshot) => checkUnitCrs(snapshot),
  "observation-consistency": (snapshot) =>
    checkObservationConsistency(snapshot),
  "leveling-closure": checkLevelingClosure,
  "asbuilt-deviation": (snapshot) => checkAsbuiltDeviation(snapshot),
  "surface-coverage": (snapshot) => checkSurfaceCoverage(snapshot),
  "volume-consistency": (snapshot) => checkVolumeConsistency(snapshot),
  "field-handoff": (snapshot) => checkFieldHandoff(snapshot),
};

/**
 * Run the catalogue over one dataset snapshot. Disabled checks
 * report `skipped` ("disabled by parameters") — they never vanish
 * from the summary (FR-09). Verdict (D-53): any check `fail` →
 * `fail`; else any `warning` → `pass-with-warnings`; else `pass`.
 * Skipped checks neither raise nor lower the verdict, but they
 * are always visible with their reasons — no false pass by
 * omission (invariant 6).
 */
export function runQaChecks(
  snapshot: QaDatasetSnapshot,
  parameters: QaParameters,
): QaEvaluation {
  const normalized = validateQaParameters(parameters);
  const ordered = orderSnapshot(snapshot);
  const enabled = new Set(normalized.enabledChecks);

  const checkResults: QaCheckResult[] = [];
  const issues: QaIssueDraft[] = [];
  const issueCounts = { error: 0, warning: 0, info: 0 };

  for (const checkId of QA_CHECK_IDS) {
    const outcome: QaCheckOutcome = enabled.has(checkId)
      ? CHECKS[checkId](ordered, normalized)
      : {
          status: "skipped",
          skipReason: "disabled by parameters",
          issues: [],
        };
    const orderedIssues = orderIssues(outcome.issues);
    for (const issue of orderedIssues) {
      issueCounts[issue.severity] += 1;
      issues.push(issue);
    }
    checkResults.push({
      checkId,
      status: outcome.status,
      ...(outcome.skipReason !== undefined
        ? { skipReason: outcome.skipReason }
        : {}),
      ...(outcome.notes !== undefined && outcome.notes.length > 0
        ? { notes: outcome.notes }
        : {}),
      issueCount: orderedIssues.length,
      storedIssueCount: Math.min(
        orderedIssues.length,
        QA_ISSUE_STORAGE_CAP_PER_CHECK,
      ),
    });
  }

  const verdict: QaVerdict = checkResults.some((r) => r.status === "fail")
    ? "fail"
    : checkResults.some((r) => r.status === "warning")
      ? "pass-with-warnings"
      : "pass";

  return {
    parameters: normalized,
    examined: {
      points: snapshot.points.length,
      observations: snapshot.observations.length,
      traverseRuns: snapshot.traverseRuns.length,
      levelingRuns: snapshot.levelingRuns.length,
      stakeoutRuns: snapshot.latestStakeoutRun ? 1 : 0,
      surfaces: snapshot.latestSurface ? 1 : 0,
      volumes: snapshot.latestVolume ? 1 : 0,
      fieldTasks: snapshot.fieldHandoff?.tasks.length ?? 0,
      archivedPoints: snapshot.archivedCounts.points,
      archivedObservations: snapshot.archivedCounts.observations,
    },
    checkResults,
    verdict,
    issueCounts,
    issues,
  };
}
