/**
 * QA run internal-consistency validation — SURVEM-PS-06 P-07
 * review fix M4 (§4.1/§4.2, §6.3 as amended §10.4).
 *
 * `saveQaRun` deliberately does not recompute the checks (the
 * stored record is what was computed; recompute from its context
 * is deterministic, AC-02) and a genuinely STALE run — computed
 * on an older dataset version — must stay saveable (D-61,
 * staleness displayed). But the stored record IS the quality
 * verdict itself, so save must not persist a self-contradictory
 * one: before this fix, a fabricated run (never evaluated,
 * negative proximity radius, a summary claiming pass/zero issues
 * over an error draft, verdict "pass") saved successfully and
 * the error draft was suppressed by the fabricated summary.
 *
 * This module validates everything that can be checked without
 * re-reading the data: parameter bounds and canonical form,
 * check-result completeness against the catalogue and the
 * enabled set, issue counts against the drafts, stored counts
 * against the FR-07 cap, per-check status against draft
 * severities, verdict aggregation recomputed from the
 * summaries, and draft check/severity/affected/measured
 * validity. The one check that needs the dataset record —
 * `datasetVersion` must not exceed the dataset's current
 * version (a run cannot have been computed on a future version;
 * older is stale-but-genuine) — runs inside the save
 * transaction in `lib/qa-save.ts`.
 *
 * PS-12 AC-10: this shape validation applies to NEW runs being
 * saved (the full 10-check catalogue, leveling parameters and
 * examined count included). Stored pre-PS-12 runs (9 checks, no
 * leveling fields) are never re-validated here — they stay
 * readable, exportable and syncable exactly as stored.
 */

import { validateQaParameters } from "./qa-checks";
import {
  QA_AFFECTED_KINDS,
  QA_CHECK_IDS,
  QA_CHECK_STATUSES,
  QA_ISSUE_STORAGE_CAP_PER_CHECK,
  QA_SEVERITIES,
  QA_VERDICTS,
  QaError,
} from "./qa-types";
import type { ComputedQaRun } from "./qa-runs";

function inconsistent(detail: string): string {
  return `QA run is internally inconsistent: ${detail}`;
}

function isNonNegativeInteger(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}

/**
 * Validate a computed run's internal consistency. Returns the
 * list of violations (empty = consistent). Pure: no Dexie, no
 * recompute — the drafts and summaries must agree with each
 * other and with the parameters they claim.
 */
export function validateComputedQaRun(run: ComputedQaRun): string[] {
  const errors: string[] = [];

  // Parameters: within declared bounds and in the canonical
  // (normalized) form runQaQc records (§4.4, §5.3).
  try {
    const normalized = validateQaParameters(run.parameters);
    if (
      JSON.stringify(normalized.enabledChecks) !==
      JSON.stringify(run.parameters.enabledChecks)
    ) {
      errors.push(
        inconsistent("parameters.enabledChecks is not in catalogue order"),
      );
    }
  } catch (caught) {
    if (caught instanceof QaError) {
      errors.push(inconsistent(caught.message));
    } else {
      throw caught;
    }
  }
  const enabled = new Set(run.parameters.enabledChecks);

  // Context shape (§4.1): version, CRS, units, examined, stamps.
  if (!Number.isInteger(run.datasetVersion) || run.datasetVersion < 1) {
    errors.push(
      inconsistent(
        `datasetVersion ${run.datasetVersion} is not a positive integer`,
      ),
    );
  }
  if (run.crs !== null && typeof run.crs !== "string") {
    errors.push(inconsistent("crs must be a string or null"));
  }
  if (run.units?.distance !== "metres") {
    errors.push(inconsistent('units.distance must be "metres"'));
  }
  if (
    run.examined.fieldTasks !== undefined &&
    !isNonNegativeInteger(run.examined.fieldTasks)
  ) {
    errors.push(
      inconsistent("examined.fieldTasks is not a non-negative integer"),
    );
  }
  for (const key of [
    "points",
    "observations",
    "traverseRuns",
    "levelingRuns",
    "stakeoutRuns",
    "surfaces",
    "volumes",
    "archivedPoints",
    "archivedObservations",
  ] as const) {
    if (!isNonNegativeInteger(run.examined[key])) {
      errors.push(
        inconsistent(`examined.${key} is not a non-negative integer`),
      );
    }
  }
  if (!Number.isFinite(run.computedAt) || run.computedAt < 0) {
    errors.push(inconsistent("computedAt is not a valid timestamp"));
  }

  // Drafts: catalogue check, severity, affected, measured (§4.3).
  const draftCounts = new Map<string, number>();
  const draftSeverities = { error: 0, warning: 0, info: 0 };
  const severitiesByCheck = new Map<string, Set<string>>();
  run.issues.forEach((draft, index) => {
    if (!QA_CHECK_IDS.includes(draft.checkId)) {
      errors.push(
        inconsistent(`issue ${index} has unknown check "${draft.checkId}"`),
      );
      return;
    }
    if (!QA_SEVERITIES.includes(draft.severity)) {
      errors.push(
        inconsistent(
          `issue ${index} has unknown severity "${draft.severity}"`,
        ),
      );
      return;
    }
    draftCounts.set(draft.checkId, (draftCounts.get(draft.checkId) ?? 0) + 1);
    draftSeverities[draft.severity] += 1;
    const severities = severitiesByCheck.get(draft.checkId) ?? new Set();
    severities.add(draft.severity);
    severitiesByCheck.set(draft.checkId, severities);
    if (!Array.isArray(draft.affected) || draft.affected.length === 0) {
      errors.push(inconsistent(`issue ${index} has no affected records`));
    } else {
      for (const affected of draft.affected) {
        if (!QA_AFFECTED_KINDS.includes(affected.kind)) {
          errors.push(
            inconsistent(
              `issue ${index} has unknown affected kind "${affected.kind}"`,
            ),
          );
        }
      }
    }
    if (
      draft.measured === null ||
      typeof draft.measured !== "object" ||
      Array.isArray(draft.measured)
    ) {
      errors.push(inconsistent(`issue ${index} measured is not an object`));
    } else {
      for (const [key, value] of Object.entries(draft.measured)) {
        const validValue =
          value === null ||
          typeof value === "string" ||
          typeof value === "boolean" ||
          (typeof value === "number" && Number.isFinite(value)) ||
          (Array.isArray(value) &&
            value.every((entry) => typeof entry === "string"));
        if (!validValue) {
          errors.push(
            inconsistent(
              `issue ${index} measured.${key} is not a JSON-safe value`,
            ),
          );
        }
      }
    }
    if (!enabled.has(draft.checkId)) {
      errors.push(
        inconsistent(
          `issue ${index} belongs to disabled check "${draft.checkId}"`,
        ),
      );
    }
  });

  // Check summaries: complete catalogue, counts vs drafts,
  // stored counts vs the FR-07 cap, status vs severities (§4.2).
  if (run.checkResults.length !== QA_CHECK_IDS.length) {
    errors.push(
      inconsistent(
        `checkResults has ${run.checkResults.length} entries, expected ${QA_CHECK_IDS.length}`,
      ),
    );
  }
  run.checkResults.forEach((result, index) => {
    const expectedId = QA_CHECK_IDS[index];
    if (result.checkId !== expectedId) {
      errors.push(
        inconsistent(
          `checkResults[${index}] is "${result.checkId}", expected "${expectedId}"`,
        ),
      );
      return;
    }
    if (!QA_CHECK_STATUSES.includes(result.status)) {
      errors.push(
        inconsistent(
          `check "${result.checkId}" has unknown status "${result.status}"`,
        ),
      );
      return;
    }
    const drafts = draftCounts.get(result.checkId) ?? 0;
    if (!isNonNegativeInteger(result.issueCount)) {
      errors.push(
        inconsistent(
          `check "${result.checkId}" issueCount is not a non-negative integer`,
        ),
      );
    } else if (result.issueCount !== drafts) {
      errors.push(
        inconsistent(
          `check "${result.checkId}" claims ${result.issueCount} issues but carries ${drafts} drafts`,
        ),
      );
    }
    const expectedStored = Math.min(
      drafts,
      QA_ISSUE_STORAGE_CAP_PER_CHECK,
    );
    if (result.storedIssueCount !== expectedStored) {
      errors.push(
        inconsistent(
          `check "${result.checkId}" storedIssueCount ${result.storedIssueCount} does not match ${expectedStored} (drafts under the ${QA_ISSUE_STORAGE_CAP_PER_CHECK} cap)`,
        ),
      );
    }
    if (result.status === "skipped") {
      if (drafts !== 0) {
        errors.push(
          inconsistent(
            `check "${result.checkId}" is skipped but carries ${drafts} drafts`,
          ),
        );
      }
      if (
        result.skipReason === undefined ||
        result.skipReason.trim().length === 0
      ) {
        errors.push(
          inconsistent(
            `check "${result.checkId}" is skipped without a declared reason`,
          ),
        );
      }
    } else {
      if (result.skipReason !== undefined) {
        errors.push(
          inconsistent(
            `check "${result.checkId}" is ${result.status} but carries a skipReason`,
          ),
        );
      }
      if (!enabled.has(result.checkId)) {
        errors.push(
          inconsistent(
            `check "${result.checkId}" is disabled by parameters but reports ${result.status}`,
          ),
        );
      }
      const severities = severitiesByCheck.get(result.checkId);
      const expectedStatus = severities?.has("error")
        ? "fail"
        : severities?.has("warning")
          ? "warning"
          : "pass";
      if (result.status !== expectedStatus) {
        errors.push(
          inconsistent(
            `check "${result.checkId}" reports ${result.status} but its drafts aggregate to ${expectedStatus}`,
          ),
        );
      }
    }
  });

  // Issue totals and verdict aggregation recomputed (D-53).
  for (const severity of QA_SEVERITIES) {
    if (run.issueCounts[severity] !== draftSeverities[severity]) {
      errors.push(
        inconsistent(
          `issueCounts.${severity} claims ${run.issueCounts[severity]} but drafts carry ${draftSeverities[severity]}`,
        ),
      );
    }
  }
  if (!QA_VERDICTS.includes(run.verdict)) {
    errors.push(inconsistent(`unknown verdict "${run.verdict}"`));
  } else {
    const expectedVerdict = run.checkResults.some(
      (result) => result.status === "fail",
    )
      ? "fail"
      : run.checkResults.some((result) => result.status === "warning")
        ? "pass-with-warnings"
        : "pass";
    if (run.verdict !== expectedVerdict) {
      errors.push(
        inconsistent(
          `verdict "${run.verdict}" does not aggregate from the check summaries ("${expectedVerdict}")`,
        ),
      );
    }
  }

  return errors;
}
