/**
 * QA asbuilt-deviation check — SURVEM-PS-15 P-05 (D-190).
 *
 * Appended at the catalogue end (PS-12 D-147 pattern) so
 * stored 10-check runs keep their historical order. On an
 * `as-built` dataset the check reads the LATEST stored
 * stakeout run for that dataset (the snapshot carries it;
 * latest is judged by the application layer deterministically)
 * and turns every out-of-tolerance point into an `error`
 * issue carrying the measured deviation AND the tolerance it
 * was judged against. No run = declared `skipped`, never a
 * silent pass (D-53/D-147 pattern). A non-as-built dataset
 * skips declared too. The run's stored verdicts are read as
 * stored (D-153) — QA never recomputes deviations; a run
 * whose stored shape is internally inconsistent is an
 * `error` naming the data invalid, never a silent pass.
 */
import type {
  QaCheckOutcome,
  QaDatasetSnapshot,
  QaIssueDraft,
} from "./qa-types";
import { validateStakeoutRunShape } from "./stakeout-validate";

function skipped(reason: string): QaCheckOutcome {
  return { status: "skipped", skipReason: reason, issues: [] };
}

export function checkAsbuiltDeviation(
  snapshot: QaDatasetSnapshot,
): QaCheckOutcome {
  if (snapshot.datasetType !== "as-built") {
    return skipped(
      "asbuilt-deviation applies to as-built datasets only",
    );
  }
  const run = snapshot.latestStakeoutRun ?? null;
  if (run === null) {
    return skipped(
      "no stakeout run stored for this as-built dataset — deviation against design has not been judged",
    );
  }
  const problems = validateStakeoutRunShape(run);
  const runId =
    typeof run.id === "string" && run.id.length > 0
      ? run.id
      : "(invalid)";
  if (problems.length > 0) {
    return {
      status: "fail",
      issues: [
        {
          checkId: "asbuilt-deviation",
          severity: "error",
          affected: [{ kind: "stakeoutRun", id: runId }],
          measured: {
            problemCount: problems.length,
            reasons: ["stakeout-run-data-invalid"],
          },
        },
      ],
    };
  }
  const notes: string[] = [];
  if (
    snapshot.datasetVersion !== undefined &&
    run.datasetVersion !== snapshot.datasetVersion
  ) {
    notes.push(
      `stakeout-run-stale: latest run is bound to as-built version ${run.datasetVersion}, current version is ${snapshot.datasetVersion} — deviations judge the bound version`,
    );
  }
  // P-07 m5: design-side staleness is declared too, not
  // only the as-built version.
  if (
    snapshot.stakeoutDesignDatasetVersion !== undefined &&
    snapshot.stakeoutDesignDatasetVersion !== null &&
    run.designDatasetVersion !==
      snapshot.stakeoutDesignDatasetVersion
  ) {
    notes.push(
      `stakeout-run-design-stale: latest run is bound to design version ${run.designDatasetVersion}, current design version is ${snapshot.stakeoutDesignDatasetVersion} — deviations judge the bound design version`,
    );
  }
  if (run.designApproval?.status !== "approved") {
    notes.push(
      "stakeout-design-unapproved: the design dataset was not approved on its bound version at run time (D-184)",
    );
  }
  if (
    run.summary.unmatchedDesignCount > 0 ||
    run.summary.unmatchedAsBuiltCount > 0
  ) {
    notes.push(
      `stakeout-unmatched: ${run.summary.unmatchedDesignCount} design and ${run.summary.unmatchedAsBuiltCount} as-built active points had no code match`,
    );
  }
  if (run.summary.horizontalOnlyCount > 0) {
    notes.push(
      `stakeout-horizontal-only: ${run.summary.horizontalOnlyCount} matched points were judged horizontal-only (ΔH unavailable, D-182)`,
    );
  }
  const issues: QaIssueDraft[] = [];
  if (run.summary.verdict === "no-matches") {
    issues.push({
      checkId: "asbuilt-deviation",
      severity: "warning",
      affected: [{ kind: "stakeoutRun", id: run.id }],
      measured: {
        matchedCount: 0,
        unmatchedDesignCount: run.summary.unmatchedDesignCount,
        unmatchedAsBuiltCount: run.summary.unmatchedAsBuiltCount,
        reasons: ["stakeout-no-matches"],
      },
    });
  }
  for (const result of run.results) {
    if (result.verdict !== "outside") continue;
    issues.push({
      checkId: "asbuilt-deviation",
      severity: "error",
      affected: [
        { kind: "stakeoutRun", id: run.id, code: result.code },
      ],
      measured: {
        deltaE: result.deltaE,
        deltaN: result.deltaN,
        horizontalM: result.horizontalM,
        deltaH: result.deltaH,
        toleranceHorizontalM: run.tolerances.horizontalM,
        toleranceVerticalM: run.tolerances.verticalM,
        horizontalOnly: result.horizontalOnly,
        reasons: ["stakeout-deviation-exceeds-tolerance"],
      },
    });
  }
  const status = issues.some((issue) => issue.severity === "error")
    ? "fail"
    : issues.length > 0
      ? "warning"
      : "pass";
  return {
    status,
    ...(notes.length > 0 ? { notes } : {}),
    issues,
  };
}
