/**
 * QA/QC record checks — SURVEM-PS-06 P-02 (§5.2).
 *
 * traverse-closure (D-43 deferred, D-57): the verdict PS-05
 * deliberately did not give. PS-05 computed misclosures and
 * flagged exceedance as information; here exceedance is an
 * `error` issue and an unmeasurable angular misclosure is a
 * "not checked" `warning` — never a claimed pass (PS-05 P-07 m3
 * lesson). All runs are judged, including ones a later run
 * superseded: each stored run is an independent historical
 * verdict (D-57).
 *
 * leveling-closure (PS-12 D-147, appended at the catalogue
 * end): the verdict PS-12 deliberately did not give — exceedance
 * of the declared tolerance (12mm√K with distances, 6mm√n
 * without, D-140) is an `error`, judged against the QA
 * parameters, all runs historically (D-57 pattern). No runs =
 * declared `skipped`, never a claimed pass.
 *
 * observation-consistency (D-51's ninth check, a PS-06
 * interpretation the pack does not name): orphan targets,
 * dangling point links, and values missing their method schema's
 * required keys (PS-03 §4.6).
 */
import {
  type QaCheckOutcome,
  type QaDatasetSnapshot,
  type QaIssueDraft,
  type QaParameters,
} from "./qa-types";
import { normalizeStationCode } from "./traverse";
import { OBSERVATION_VALUE_SCHEMAS } from "./validation-points";

function skipped(reason: string): QaCheckOutcome {
  return { status: "skipped", skipReason: reason, issues: [] };
}

// ---------------------------------------------------------------------------
// traverse-closure (§5.2, D-57)
// ---------------------------------------------------------------------------

export function checkTraverseClosure(
  snapshot: QaDatasetSnapshot,
  parameters: QaParameters,
): QaCheckOutcome {
  const { traverseRuns } = snapshot;
  if (traverseRuns.length === 0) {
    return skipped("no traverse runs to examine");
  }
  const issues: QaIssueDraft[] = [];
  for (const run of traverseRuns) {
    // Station count n as PS-05 defines it: closed = legs (the walk
    // repeats the start), link = legs + 1.
    const stationCount =
      run.type === "closed" ? run.legs.length : run.legs.length + 1;
    const angularLimitArcsec =
      parameters.closureAngularArcsecPerSqrtN * Math.sqrt(stationCount);
    const reasons: string[] = [];
    let severity: QaIssueDraft["severity"] = "warning";
    if (run.angularMisclosure === null) {
      reasons.push("angular-closure-not-checked");
    } else if (
      Math.abs(run.angularMisclosure) * 3600 >
      angularLimitArcsec
    ) {
      // Strictly above the limit is the exceedance (§5.4 equality).
      reasons.push("angular-closure-exceeds-limit");
      severity = "error";
    }
    if (
      run.relativePrecision !== null &&
      run.relativePrecision < parameters.closureLinearRatio
    ) {
      reasons.push("linear-closure-exceeds-limit");
      severity = "error";
    }
    if (reasons.length === 0) continue;
    issues.push({
      checkId: "traverse-closure",
      severity,
      affected: [{ kind: "traverseRun", id: run.id, code: run.name }],
      measured: {
        angularMisclosureArcsec:
          run.angularMisclosure === null
            ? null
            : run.angularMisclosure * 3600,
        angularLimitArcsec,
        relativePrecision: run.relativePrecision,
        linearLimitRatio: parameters.closureLinearRatio,
        linearMisclosureM: run.linearMisclosure,
        stationCount,
        reasons,
      },
    });
  }
  const status = issues.some((i) => i.severity === "error")
    ? "fail"
    : issues.length > 0
      ? "warning"
      : "pass";
  return { status, issues };
}

// ---------------------------------------------------------------------------
// observation-consistency (§5.2, D-51 ninth check)
// ---------------------------------------------------------------------------

export function checkObservationConsistency(
  snapshot: QaDatasetSnapshot,
): QaCheckOutcome {
  const { observations, points, archivedPointIds } = snapshot;
  if (observations.length === 0) {
    return skipped("no active observations to examine");
  }
  // Code identity is D-07's: trimmed, case-insensitive — the same
  // normalization station identity uses (PS-05 P-07 M2).
  const activeCodes = new Set(
    points.map((p) => normalizeStationCode(p.code)),
  );
  const activeIds = new Set(points.map((p) => p.id));
  const archivedIds = new Set(archivedPointIds);
  const issues: QaIssueDraft[] = [];
  for (const observation of observations) {
    const reasons: string[] = [];
    if (!activeCodes.has(normalizeStationCode(observation.targetCode))) {
      reasons.push("target-code-matches-no-active-point");
    }
    if (observation.pointId !== undefined) {
      if (archivedIds.has(observation.pointId)) {
        reasons.push("point-id-references-archived-point");
      } else if (!activeIds.has(observation.pointId)) {
        reasons.push("point-id-references-missing-point");
      }
    }
    // Method schema (PS-03 §4.6): required keys are enforced only
    // on a non-empty values map — empty stays allowed for every
    // method, so an empty map is not an inconsistency.
    const valueKeys = Object.keys(observation.values);
    // The measured record names the actual keys (§4.3: the value
    // measured AND what it was judged against — PS-06 P-07 m3),
    // sorted so the issue content is deterministic.
    let missingKeys: string[] = [];
    if (valueKeys.length > 0) {
      const required = OBSERVATION_VALUE_SCHEMAS[observation.method].required;
      missingKeys = required
        .filter((key) => !(key in observation.values))
        .sort();
      if (missingKeys.length > 0) {
        reasons.push("values-missing-required-keys");
      }
    }
    const nonFiniteKeys = valueKeys
      .filter((key) => !Number.isFinite(observation.values[key]))
      .sort();
    if (nonFiniteKeys.length > 0) {
      reasons.push("values-not-finite");
    }
    if (reasons.length === 0) continue;
    issues.push({
      checkId: "observation-consistency",
      severity: "warning",
      affected: [
        {
          kind: "observation",
          id: observation.id,
          code: observation.targetCode,
        },
      ],
      measured: {
        targetCode: observation.targetCode,
        method: observation.method,
        ...(missingKeys.length > 0
          ? {
              missingValueKeys: missingKeys,
              requiredValueKeys: [
                ...OBSERVATION_VALUE_SCHEMAS[observation.method].required,
              ],
            }
          : {}),
        ...(nonFiniteKeys.length > 0
          ? { nonFiniteValueKeys: nonFiniteKeys }
          : {}),
        reasons,
      },
    });
  }
  return { status: issues.length > 0 ? "warning" : "pass", issues };
}

// ---------------------------------------------------------------------------
// leveling-closure (PS-12 §5.3, D-147)
// ---------------------------------------------------------------------------

export function checkLevelingClosure(
  snapshot: QaDatasetSnapshot,
  parameters: QaParameters,
): QaCheckOutcome {
  const { levelingRuns } = snapshot;
  if (levelingRuns.length === 0) {
    return skipped("no leveling runs to examine");
  }
  const issues: QaIssueDraft[] = [];
  for (const run of levelingRuns) {
    // The limit is recomputed from the QA parameters (D-147),
    // not copied from the run's recorded tolerance: a historical
    // run is re-judged against the parameters this QA run
    // declares, exactly like traverse-closure (D-57). The form
    // follows the run's recorded distributionMethod (D-138) —
    // distance form for a distance-distributed run, setup form
    // for an equal one (P-07 m2).
    //
    // Corrupt-run guard (P-07 m2): a run whose misclosure is
    // non-finite, whose total distance disagrees with its
    // distribution method (distance without a finite positive
    // total, equal with a total present), or with no setups
    // cannot be judged — it is an `error` issue naming the
    // data invalid, never a silent pass through a NaN limit
    // comparison. Non-finite measured values are recorded as
    // null (JSON-safe, D-52 pattern).
    const distanceForm = run.distributionMethod === "distance";
    const dataInvalid =
      !Number.isFinite(run.misclosureM) ||
      run.setups.length < 1 ||
      (distanceForm
        ? run.totalDistanceM === null ||
          !Number.isFinite(run.totalDistanceM) ||
          run.totalDistanceM <= 0
        : run.distributionMethod !== "equal" ||
          run.totalDistanceM !== null);
    const limitM = dataInvalid
      ? null
      : distanceForm
        ? (parameters.levelingToleranceMmPerSqrtKm / 1000) *
          Math.sqrt((run.totalDistanceM as number) / 1000)
        : (parameters.levelingToleranceMmPerSqrtSetup / 1000) *
          Math.sqrt(run.setups.length);
    if (dataInvalid) {
      issues.push({
        checkId: "leveling-closure",
        severity: "error",
        affected: [{ kind: "levelingRun", id: run.id, code: run.name }],
        measured: {
          misclosureM: Number.isFinite(run.misclosureM)
            ? run.misclosureM
            : null,
          toleranceLimitM: null,
          recordedToleranceM: Number.isFinite(run.toleranceM)
            ? run.toleranceM
            : null,
          totalDistanceM:
            run.totalDistanceM !== null &&
            Number.isFinite(run.totalDistanceM)
              ? run.totalDistanceM
              : null,
          setupCount: run.setups.length,
          distributionMethod: run.distributionMethod,
          reasons: ["leveling-run-data-invalid"],
        },
      });
      continue;
    }
    // Strictly above the limit is the exceedance (§5.4 equality).
    if (Math.abs(run.misclosureM) <= (limitM as number)) continue;
    issues.push({
      checkId: "leveling-closure",
      severity: "error",
      affected: [{ kind: "levelingRun", id: run.id, code: run.name }],
      measured: {
        misclosureM: run.misclosureM,
        toleranceLimitM: limitM,
        recordedToleranceM: run.toleranceM,
        totalDistanceM: run.totalDistanceM,
        setupCount: run.setups.length,
        distributionMethod: run.distributionMethod,
        reasons: ["leveling-closure-exceeds-limit"],
      },
    });
  }
  return { status: issues.length > 0 ? "fail" : "pass", issues };
}
